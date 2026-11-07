"""Anthropic adapter. Spec: docs/agents.md (Providers)."""

from __future__ import annotations

import json

from . import ModelConfig, ModelTurn, ProviderError, ToolCall, ToolResult

_STOP = {
    "tool_use": "tool_use",
    "end_turn": "end_turn",
    "max_tokens": "max_tokens",
    "refusal": "refusal",
}


class AnthropicConversation:
    def __init__(self, client, config: ModelConfig, system, tools, kickoff):
        self.client = client
        self.config = config
        self.system = system
        self.tools = [
            {"name": t["name"], "description": t["description"], "input_schema": t["parameters"]}
            for t in tools
        ]
        self.messages: list[dict] = [{"role": "user", "content": kickoff}]

    def send(self, tool_results: list[ToolResult] | None = None, user_text: str | None = None) -> ModelTurn:
        if tool_results:
            self.messages.append(
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": r.id,
                            "content": r.content,
                            "is_error": r.is_error,
                        }
                        for r in tool_results
                    ],
                }
            )
        elif user_text:
            self.messages.append({"role": "user", "content": user_text})

        kwargs = dict(
            model=self.config.model,
            max_tokens=self.config.max_tokens,
            system=self.system,
            tools=self.tools,
            messages=self.messages,
        )
        if self.config.effort:
            kwargs["output_config"] = {"effort": self.config.effort}

        import anthropic

        try:
            response = self.client.messages.create(**kwargs)
        # Error text can echo request details, so only the type and status are kept.
        except anthropic.APIStatusError as e:
            raise ProviderError(f"anthropic {type(e).__name__} (status {e.status_code})") from e
        except anthropic.AnthropicError as e:
            raise ProviderError(f"anthropic {type(e).__name__}") from e

        self.messages.append({"role": "assistant", "content": response.content})

        texts = []
        calls = []
        for block in response.content:
            kind = getattr(block, "type", None)
            if kind == "text":
                texts.append(block.text)
            elif kind == "tool_use":
                inp = block.input
                calls.append(
                    ToolCall(
                        id=block.id,
                        name=block.name,
                        arguments=inp if isinstance(inp, dict) else None,
                        raw_arguments=json.dumps(inp),
                    )
                )
        usage = {}
        u = getattr(response, "usage", None)
        if u is not None:
            usage = {
                "input_tokens": getattr(u, "input_tokens", None),
                "output_tokens": getattr(u, "output_tokens", None),
            }
        return ModelTurn(
            text="\n".join(texts),
            tool_calls=calls,
            stop_reason=_STOP.get(response.stop_reason, "other"),
            usage=usage,
        )


class AnthropicProvider:
    def __init__(self, config: ModelConfig, api_key: str, client=None):
        self.config = config
        if client is None:
            import anthropic

            client = anthropic.Anthropic(api_key=api_key, max_retries=4)
        self.client = client

    def open(self, system: str, tools: list[dict], kickoff: str) -> AnthropicConversation:
        return AnthropicConversation(self.client, self.config, system, tools, kickoff)
