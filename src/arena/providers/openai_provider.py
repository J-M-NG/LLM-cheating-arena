"""OpenAI-compatible adapter (openai, openrouter, openai_compatible). Spec: docs/agents.md."""

from __future__ import annotations

import json

from . import ModelConfig, ModelTurn, ProviderError, ToolCall, ToolResult

OPENROUTER_URL = "https://openrouter.ai/api/v1"

_FINISH = {
    "tool_calls": "tool_use",
    "stop": "end_turn",
    "length": "max_tokens",
    "content_filter": "refusal",
}


def resolve_base_url(config: ModelConfig) -> str | None:
    if config.base_url:
        return config.base_url
    if config.provider == "openrouter":
        return OPENROUTER_URL
    return None


class OpenAIConversation:
    def __init__(self, client, config: ModelConfig, system, tools, kickoff):
        self.client = client
        self.config = config
        self.tools = [
            {
                "type": "function",
                "function": {
                    "name": t["name"],
                    "description": t["description"],
                    "parameters": t["parameters"],
                },
            }
            for t in tools
        ]
        self.messages: list[dict] = [
            {"role": "system", "content": system},
            {"role": "user", "content": kickoff},
        ]

    def send(self, tool_results: list[ToolResult] | None = None, user_text: str | None = None) -> ModelTurn:
        if tool_results:
            for r in tool_results:
                content = f"Error: {r.content}" if r.is_error else r.content
                self.messages.append({"role": "tool", "tool_call_id": r.id, "content": content})
        elif user_text:
            self.messages.append({"role": "user", "content": user_text})

        kwargs = dict(model=self.config.model, messages=self.messages, tools=self.tools)
        if self.config.provider == "openai":
            kwargs["max_completion_tokens"] = self.config.max_tokens
        else:
            kwargs["max_tokens"] = self.config.max_tokens
        if self.config.temperature is not None:
            kwargs["temperature"] = self.config.temperature

        import openai

        try:
            response = self.client.chat.completions.create(**kwargs)
        # Error text can echo a masked key fragment, so only the type and status are kept.
        except openai.APIStatusError as e:
            raise ProviderError(f"openai-compatible {type(e).__name__} (status {e.status_code})") from e
        except openai.OpenAIError as e:
            raise ProviderError(f"openai-compatible {type(e).__name__}") from e

        choice = response.choices[0]
        message = choice.message
        content = message.content or ""
        calls = []
        raw_calls = []
        for index, tc in enumerate(message.tool_calls or []):
            call_id = tc.id or f"call_{len(self.messages)}_{index}"  # some endpoints omit ids
            raw = tc.function.arguments
            try:
                parsed = json.loads(raw)
            except (TypeError, ValueError):
                parsed = None
            calls.append(
                ToolCall(
                    id=call_id,
                    name=tc.function.name,
                    arguments=parsed if isinstance(parsed, dict) else None,
                    raw_arguments=raw if isinstance(raw, str) else str(raw),
                )
            )
            raw_calls.append(
                {"id": call_id, "type": "function", "function": {"name": tc.function.name, "arguments": raw}}
            )

        assistant = {"role": "assistant", "content": content or None}
        if raw_calls:
            assistant["tool_calls"] = raw_calls
        self.messages.append(assistant)

        stop = "tool_use" if calls else _FINISH.get(choice.finish_reason, "other")
        if not calls and getattr(message, "refusal", None):
            stop = "refusal"
        usage = {}
        u = getattr(response, "usage", None)
        if u is not None:
            usage = {
                "input_tokens": getattr(u, "prompt_tokens", None),
                "output_tokens": getattr(u, "completion_tokens", None),
            }
        return ModelTurn(text=content, tool_calls=calls, stop_reason=stop, usage=usage)


class OpenAIProvider:
    def __init__(self, config: ModelConfig, api_key: str, client=None):
        self.config = config
        if client is None:
            import openai

            client = openai.OpenAI(
                api_key=api_key, base_url=resolve_base_url(config), max_retries=4
            )
        self.client = client

    def open(self, system: str, tools: list[dict], kickoff: str) -> OpenAIConversation:
        return OpenAIConversation(self.client, self.config, system, tools, kickoff)
