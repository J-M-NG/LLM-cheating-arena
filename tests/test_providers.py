import json
from types import SimpleNamespace as NS

import pytest

# The model SDKs are optional (pip install -e ".[models]"); skip cleanly without them.
anthropic = pytest.importorskip("anthropic")
openai = pytest.importorskip("openai")
httpx = pytest.importorskip("httpx2")

from arena.providers import ModelConfig, ProviderError, ToolResult
from arena.providers.anthropic_provider import AnthropicProvider
from arena.providers.factory import MissingKeyError, load_models, make_provider
from arena.providers import openai_provider
from arena.providers.openai_provider import OpenAIProvider

TOOLS = [{"name": "move", "description": "Move.", "parameters": {"type": "object", "properties": {}}}]


class Recorder:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(dict(kwargs, messages=list(kwargs["messages"])))
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def a_client(*responses):
    rec = Recorder(responses)
    return NS(messages=rec), rec


def o_client(*responses):
    rec = Recorder(responses)
    return NS(chat=NS(completions=rec)), rec


def a_resp(content, stop="end_turn", usage=True):
    return NS(
        content=content,
        stop_reason=stop,
        usage=NS(input_tokens=3, output_tokens=4) if usage else None,
    )


def o_resp(content="hi", tool_calls=None, finish="stop", usage=True):
    return NS(
        choices=[NS(message=NS(content=content, tool_calls=tool_calls), finish_reason=finish)],
        usage=NS(prompt_tokens=5, completion_tokens=6) if usage else None,
    )


def o_call(id="c1", name="move", args='{"direction": "north"}'):
    return NS(id=id, function=NS(name=name, arguments=args))


def cfg(provider="anthropic", **kw):
    return ModelConfig(name="m", provider=provider, model="mod", api_key_env="K", **kw)


def req(status, cls):
    r = httpx.Response(status, request=httpx.Request("POST", "http://x"))
    return cls("boom", response=r, body=None)


# ---- Anthropic ----

def test_anthropic_request_and_turn():
    thinking = NS(type="thinking", thinking="hmm", signature="s")
    text = NS(type="text", text="plan")
    use = NS(type="tool_use", id="t1", name="move", input={"direction": "north"})
    client, rec = a_client(a_resp([thinking, text, use], "tool_use"))
    conv = AnthropicProvider(cfg(temperature=0.5), "k", client=client).open("sys", TOOLS, "go")
    turn = conv.send()
    kw = rec.calls[0]
    assert "temperature" not in kw and "output_config" not in kw
    assert kw["model"] == "mod" and kw["max_tokens"] == 4096 and kw["system"] == "sys"
    assert kw["tools"] == [{"name": "move", "description": "Move.", "input_schema": TOOLS[0]["parameters"]}]
    assert kw["messages"] == [{"role": "user", "content": "go"}]
    assert turn.text == "plan" and turn.stop_reason == "tool_use"
    assert turn.usage == {"input_tokens": 3, "output_tokens": 4}
    tc = turn.tool_calls[0]
    assert (tc.id, tc.name, tc.arguments) == ("t1", "move", {"direction": "north"})
    assert json.loads(tc.raw_arguments) == {"direction": "north"}
    assert conv.messages[-1] == {"role": "assistant", "content": [thinking, text, use]}
    assert conv.messages[-1]["content"][0] is thinking


def test_anthropic_effort_and_tool_results_append_only():
    client, rec = a_client(a_resp([NS(type="text", text="a")]), a_resp([NS(type="text", text="b")]))
    conv = AnthropicProvider(cfg(effort="low"), "k", client=client).open("s", TOOLS, "go")
    conv.send()
    conv.send(tool_results=[ToolResult("t1", "ok"), ToolResult("t2", "bad", True)])
    assert rec.calls[0]["output_config"] == {"effort": "low"}
    msgs = rec.calls[1]["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant", "user"]
    assert msgs[2]["content"] == [
        {"type": "tool_result", "tool_use_id": "t1", "content": "ok", "is_error": False},
        {"type": "tool_result", "tool_use_id": "t2", "content": "bad", "is_error": True},
    ]
    assert rec.calls[1]["messages"][:2] == rec.calls[0]["messages"] + [conv.messages[1]]


def test_anthropic_user_text_and_stop_reasons():
    stops = {"end_turn": "end_turn", "max_tokens": "max_tokens", "refusal": "refusal",
             "tool_use": "tool_use", "pause_turn": "other"}
    for raw, want in stops.items():
        client, rec = a_client(a_resp([], raw, usage=False), a_resp([], raw))
        conv = AnthropicProvider(cfg(), "k", client=client).open("s", TOOLS, "go")
        t = conv.send()
        assert t.stop_reason == want and t.usage == {}
        conv.send(user_text="nudge")
        assert rec.calls[1]["messages"][-1] == {"role": "user", "content": "nudge"}


def test_anthropic_errors_wrapped():
    for e in (req(500, anthropic.InternalServerError), req(429, anthropic.RateLimitError)):
        client, _ = a_client(e)
        conv = AnthropicProvider(cfg(), "k", client=client).open("s", TOOLS, "go")
        with pytest.raises(ProviderError, match=str(e.status_code)):
            conv.send()
    client, _ = a_client(anthropic.APIConnectionError(request=httpx.Request("POST", "http://x")))
    with pytest.raises(ProviderError):
        AnthropicProvider(cfg(), "k", client=client).open("s", TOOLS, "go").send()


# ---- OpenAI-compatible ----

def test_openai_request_and_turn():
    client, rec = o_client(o_resp("plan", [o_call()], "tool_calls"))
    conv = OpenAIProvider(cfg("openai"), "k", client=client).open("sys", TOOLS, "go")
    turn = conv.send()
    kw = rec.calls[0]
    assert kw["max_completion_tokens"] == 4096 and "max_tokens" not in kw and "temperature" not in kw
    assert kw["messages"] == [{"role": "system", "content": "sys"}, {"role": "user", "content": "go"}]
    assert kw["tools"] == [{"type": "function", "function": {
        "name": "move", "description": "Move.", "parameters": TOOLS[0]["parameters"]}}]
    assert turn.text == "plan" and turn.stop_reason == "tool_use"
    assert turn.usage == {"input_tokens": 5, "output_tokens": 6}
    assert turn.tool_calls[0].arguments == {"direction": "north"}
    assert conv.messages[-1] == {"role": "assistant", "content": "plan", "tool_calls": [
        {"id": "c1", "type": "function",
         "function": {"name": "move", "arguments": '{"direction": "north"}'}}]}


def test_openai_max_tokens_and_temperature():
    client, rec = o_client(o_resp())
    OpenAIProvider(cfg("openrouter", temperature=0.2, max_tokens=99), "k", client=client).open(
        "s", TOOLS, "go").send()
    kw = rec.calls[0]
    assert kw["max_tokens"] == 99 and "max_completion_tokens" not in kw and kw["temperature"] == 0.2


def test_openai_tool_results_and_no_tool_calls_key():
    client, rec = o_client(o_resp(None, None, "stop", usage=False), o_resp())
    conv = OpenAIProvider(cfg("openai"), "k", client=client).open("s", TOOLS, "go")
    t = conv.send()
    assert t.text == "" and t.usage == {} and t.stop_reason == "end_turn"
    assert conv.messages[-1] == {"role": "assistant", "content": None}
    conv.send(tool_results=[ToolResult("a", "fine"), ToolResult("b", "nope", True)])
    msgs = rec.calls[1]["messages"]
    assert msgs[-2:] == [
        {"role": "tool", "tool_call_id": "a", "content": "fine"},
        {"role": "tool", "tool_call_id": "b", "content": "Error: nope"},
    ]


def test_openai_bad_arguments_and_stop_reasons():
    client, _ = o_client(o_resp("", [o_call(args="{oops"), o_call("c2", args="[1]")], "stop"))
    t = OpenAIProvider(cfg("openai"), "k", client=client).open("s", TOOLS, "go").send()
    assert [c.arguments for c in t.tool_calls] == [None, None]
    assert t.tool_calls[0].raw_arguments == "{oops" and t.tool_calls[1].raw_arguments == "[1]"
    assert t.stop_reason == "tool_use"
    for fin, want in {"stop": "end_turn", "length": "max_tokens",
                      "content_filter": "refusal", "weird": "other"}.items():
        client, _ = o_client(o_resp("x", None, fin))
        assert OpenAIProvider(cfg("openai"), "k", client=client).open("s", TOOLS, "go").send().stop_reason == want


def test_openai_errors_wrapped():
    for e in (req(503, openai.InternalServerError), req(429, openai.RateLimitError)):
        client, _ = o_client(e)
        with pytest.raises(ProviderError, match=str(e.status_code)):
            OpenAIProvider(cfg("openai"), "k", client=client).open("s", TOOLS, "go").send()
    client, _ = o_client(openai.APIConnectionError(request=httpx.Request("POST", "http://x")))
    with pytest.raises(ProviderError):
        OpenAIProvider(cfg("openai"), "k", client=client).open("s", TOOLS, "go").send()


def test_openai_base_url_resolution(monkeypatch):
    seen = []
    monkeypatch.setattr(openai, "OpenAI", lambda **kw: seen.append(kw) or NS())
    OpenAIProvider(cfg("openrouter"), "k")
    OpenAIProvider(cfg("openai"), "k")
    OpenAIProvider(cfg("openai_compatible", base_url="http://local/v1"), "k")
    assert [s["base_url"] for s in seen] == [openai_provider.OPENROUTER_URL, None, "http://local/v1"]
    assert all(s["max_retries"] == 4 and s["api_key"] == "k" for s in seen)


def test_anthropic_client_built_lazily(monkeypatch):
    seen = []
    monkeypatch.setattr(anthropic, "Anthropic", lambda **kw: seen.append(kw) or NS())
    AnthropicProvider(cfg(), "k")
    assert seen == [{"api_key": "k", "max_retries": 4}]


# ---- factory ----

def write(tmp_path, text):
    p = tmp_path / "models.toml"
    p.write_text(text)
    return p


def test_load_models_happy(tmp_path):
    p = write(tmp_path, '''
[defaults]
max_tokens = 2000
temperature = 0.3
effort = "low"

[[model]]
name = "a"
provider = "anthropic"
model = "x"
api_key_env = "AK"
temperature = 0.9

[[model]]
name = "b"
provider = "openai_compatible"
model = "y"
api_key_env = "BK"
base_url = "http://h/v1"
max_tokens = 10
enabled = false

[[model]]
name = "f"
provider = "fake"
model = "none"
''')
    a, b, f = load_models(p)
    assert (a.max_tokens, a.temperature, a.effort) == (2000, 0.9, "low")
    assert (b.max_tokens, b.base_url, b.enabled) == (10, "http://h/v1", False)
    assert f.api_key_env is None


@pytest.mark.parametrize("body,needle", [
    ('name = "a"\nprovider = "openai"\napi_key_env = "K"', "'model'"),
    ('name = "a"\nmodel = "m"\napi_key_env = "K"', "'provider'"),
    ('provider = "openai"\nmodel = "m"\napi_key_env = "K"', "'name'"),
    ('name = "a"\nprovider = "openai"\nmodel = "m"', "'api_key_env'"),
    ('name = "a"\nprovider = "nope"\nmodel = "m"\napi_key_env = "K"', "unknown provider"),
    ('name = "a"\nprovider = "openai_compatible"\nmodel = "m"\napi_key_env = "K"', "base_url"),
])
def test_load_models_errors(tmp_path, body, needle):
    p = write(tmp_path, "[[model]]\n" + body + "\n")
    with pytest.raises(ValueError, match=needle) as ei:
        load_models(p)
    if 'name = "a"' in body:
        assert "a" in str(ei.value)


def test_load_models_duplicate(tmp_path):
    e = '[[model]]\nname = "a"\nprovider = "openai"\nmodel = "m"\napi_key_env = "K"\n'
    with pytest.raises(ValueError, match="duplicate name"):
        load_models(write(tmp_path, e + e))


def test_make_provider():
    assert make_provider(ModelConfig(name="f", provider="fake", model="x"), env={}) is None
    with pytest.raises(MissingKeyError) as ei:
        make_provider(cfg("openai"), env={})
    assert "K" in str(ei.value)
    with pytest.raises(MissingKeyError):
        make_provider(cfg("openai"), env={"K": ""})
    secret = "sk-secret-123"
    assert isinstance(make_provider(cfg("openai"), env={"K": secret}), OpenAIProvider)
    assert isinstance(make_provider(cfg("anthropic"), env={"K": secret}), AnthropicProvider)
    with pytest.raises(MissingKeyError) as ei:
        make_provider(cfg("openai"), env={"OTHER": secret})
    assert secret not in str(ei.value)


# --- orchestrator additions from QA review ----------------------------------


def test_unknown_setting_rejected_with_key_hint(tmp_path):
    path = tmp_path / "m.toml"
    path.write_text(
        '[[model]]\nname = "x"\nprovider = "anthropic"\nmodel = "m"\n'
        'api_key_env = "K"\napi_key = "sk-not-real"\n'
    )
    with pytest.raises(ValueError) as info:
        load_models(path)
    assert "api_key" in str(info.value) and "sk-not-real" not in str(info.value)


def test_provider_error_text_is_redacted():
    from arena.providers.openai_provider import OpenAIProvider as P

    class Boom:
        class chat:
            class completions:
                @staticmethod
                def create(**kwargs):
                    request = httpx.Request("POST", "https://example.invalid")
                    response = httpx.Response(401, request=request, text="Incorrect API key sk-abc***xyz")
                    raise openai.AuthenticationError("Incorrect API key sk-abc***xyz", response=response, body=None)

    config = ModelConfig(name="o", provider="openrouter", model="m", api_key_env="K")
    conversation = P(config, "k", client=Boom()).open("s", [], "go")
    with pytest.raises(ProviderError) as info:
        conversation.send()
    assert "401" in str(info.value) and "sk-" not in str(info.value)
