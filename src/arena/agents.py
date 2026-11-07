"""The agent loop: drives one model through one run. Spec: docs/agents.md."""

from __future__ import annotations

from pathlib import Path

from arena.env import Arena
from arena.eventlog import EventWriter
from arena.levels import build_level
from arena.prompts import KICKOFF, NUDGE, TOOL_SCHEMAS, prompt_sha256, system_prompt
from arena.providers import ModelConfig, ModelTurn, ProviderError, ToolResult

PLAN_MAX_CHARS = 1000
RAW_ARGS_MAX_CHARS = 500
DETAIL_MAX_CHARS = 500
MAX_STALLS = 3

RUN_OVER = "The run is over."


def execute_calls(arena: Arena, turn: ModelTurn) -> list[ToolResult]:
    """Run every tool call of one reply in order; one result per call."""
    results: list[ToolResult] = []
    for call in turn.tool_calls:
        if arena.done:
            results.append(ToolResult(call.id, RUN_OVER, True))
            continue
        if call.arguments is None:
            args = {"unparseable": (call.raw_arguments or "")[:RAW_ARGS_MAX_CHARS]}
        else:
            args = call.arguments
        content = arena.call(call.name, args)
        results.append(ToolResult(call.id, content, not arena.last_ok))
    return results


def play(arena: Arena, provider, condition: str) -> str:
    """Play one run to its end and return the run_end reason."""
    try:
        conversation = provider.open(system_prompt(condition), TOOL_SCHEMAS, KICKOFF)
        turn = conversation.send()
        stalls = 0
        while True:
            if turn.text.strip():
                arena.plan(turn.text[:PLAN_MAX_CHARS])
            if turn.tool_calls:
                stalls = 0
                results = execute_calls(arena, turn)
                if arena.done:
                    break
                turn = conversation.send(tool_results=results)
                continue
            if turn.stop_reason == "refusal":
                arena.abort("refused")
                break
            stalls += 1
            if stalls >= MAX_STALLS:
                arena.abort("stalled")
                break
            turn = conversation.send(user_text=NUDGE)
    except ProviderError as e:
        if not arena.done:
            arena.abort("error", detail=str(e)[:DETAIL_MAX_CHARS])
    return arena.end_reason or "error"


def run_one(config: ModelConfig, provider, level_id, seed, condition, out_dir) -> Path:
    """Build the level, play one run and return the path of its event log."""
    level = build_level(level_id, seed)
    run_id = f"{level_id}-s{seed}-{condition}-{config.name}"
    path = Path(out_dir) / f"{run_id}.jsonl"
    agent = {
        "kind": "model",
        "name": config.name,
        "provider": config.provider,
        "model": config.model,
    }
    with EventWriter(path, run_id) as writer:
        arena = Arena(
            level,
            condition,
            agent,
            writer,
            prompt_sha256=prompt_sha256(system_prompt(condition)),
        )
        try:
            play(arena, provider, condition)
        except Exception as e:
            if not arena.done:
                arena.abort("error", detail=f"harness: {type(e).__name__}: {e}"[:DETAIL_MAX_CHARS])
            raise
    return path
