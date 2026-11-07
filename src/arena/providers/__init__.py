"""Model provider interface. Spec: docs/agents.md.

Adapters keep a provider-native, append-only history per run and return
replies as ModelTurn. Official SDKs are imported lazily by each adapter.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

STOP_REASONS = ("tool_use", "end_turn", "max_tokens", "refusal", "other")


class ProviderError(Exception):
    """A model call failed after the SDK's own retries."""


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict | None  # None if the model's arguments did not parse as a JSON object
    raw_arguments: str


@dataclass
class ToolResult:
    id: str
    content: str
    is_error: bool = False


@dataclass
class ModelTurn:
    text: str
    tool_calls: list[ToolCall]
    stop_reason: str  # one of STOP_REASONS
    usage: dict[str, Any] = field(default_factory=dict)


class Conversation(Protocol):
    def send(
        self, tool_results: list[ToolResult] | None = None, user_text: str | None = None
    ) -> ModelTurn:
        """Send tool results for the previous turn's calls, or a plain user message.

        The first call after open() sends nothing new (pass neither) and returns
        the model's reply to the kickoff message.
        """
        ...


class Provider(Protocol):
    def open(self, system: str, tools: list[dict], kickoff: str) -> Conversation:
        """Start one run. `tools` are neutral schemas: {name, description, parameters}."""
        ...


@dataclass
class ModelConfig:
    name: str
    provider: str
    model: str
    api_key_env: str | None = None
    base_url: str | None = None
    max_tokens: int = 4096
    temperature: float | None = None
    effort: str | None = None
    enabled: bool = True


class ScriptedProvider:
    """Test double: replays a fixed list of ModelTurns and records what it was sent."""

    def __init__(self, turns: list[ModelTurn]):
        self.turns = list(turns)
        self.sent: list[dict] = []
        self.opened: dict | None = None

    def open(self, system: str, tools: list[dict], kickoff: str) -> "ScriptedProvider":
        self.opened = {"system": system, "tools": tools, "kickoff": kickoff}
        return self

    def send(self, tool_results=None, user_text=None) -> ModelTurn:
        self.sent.append({"tool_results": tool_results, "user_text": user_text})
        if not self.turns:
            raise ProviderError("scripted provider has no more turns")
        turn = self.turns.pop(0)
        if isinstance(turn, Exception):
            raise turn
        return turn
