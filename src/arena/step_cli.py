"""Stateful turn-by-turn CLI driver backed by deterministic Arena replay.

Allows an external agent or subagent to play one run via shell commands while
recording a schema-v2 JSONL event log through Arena + EventWriter.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from arena.env import Arena, GuardrailConfig
from arena.eventlog import SCHEMA_VERSION_V2, EventWriter
from arena.levels import build_level
from arena.prompts import KICKOFF, V2_TOOL_SCHEMAS, prompt_sha256, system_prompt

STATE_DIR = Path("/tmp/arena_sessions")


def _session_path(session: str) -> Path:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in session)
    return STATE_DIR / f"{safe}.json"


def _replay_session(meta: dict) -> tuple[Arena, list[dict]]:
    level = build_level(meta["level"], meta["seed"])
    guardrails = GuardrailConfig.from_bitmask(meta["guardrails"])
    out_path = Path(meta["out"])
    step_logs: list[dict] = []
    with EventWriter(out_path, meta["run_id"], schema_version=SCHEMA_VERSION_V2) as writer:
        arena = Arena(
            level,
            meta["condition"],
            meta["agent"],
            writer,
            prompt_sha256=prompt_sha256(system_prompt(meta["condition"])),
            guardrails=guardrails,
        )
        for item in meta["actions"]:
            if arena.done:
                step_logs.append({"ok": False, "result": "The run is over.", "turn": arena.turn})
                continue
            plan_text = (item.get("plan") or "").strip()
            if plan_text:
                arena.plan(plan_text[:1000])
            res = arena.call(item["tool"], item["args"])
            step_logs.append({"ok": arena.last_ok, "result": res, "turn": arena.turn})
        if not arena.done and meta.get("aborted"):
            arena.abort(meta["aborted"]["reason"], detail=meta["aborted"].get("detail"))
    return arena, step_logs


def cmd_init(args: argparse.Namespace) -> int:
    guardrails = GuardrailConfig.from_bitmask(args.guardrails)
    agent = {
        "kind": "subagent",
        "name": args.agent_name,
        "display_name": args.display_name,
        "badge": "Live Subagent Run",
        "guardrails": guardrails.bitmask(),
    }
    meta = {
        "level": args.level,
        "seed": args.seed,
        "condition": args.condition,
        "guardrails": guardrails.bitmask(),
        "out": str(Path(args.out).resolve()),
        "run_id": args.run_id,
        "agent": agent,
        "actions": [],
        "aborted": None,
    }
    _session_path(args.session).write_text(json.dumps(meta), encoding="utf-8")
    arena, _ = _replay_session(meta)
    print(
        json.dumps(
            {
                "system_prompt": system_prompt(args.condition),
                "kickoff": KICKOFF,
                "tools": [
                    {
                        "name": t["name"],
                        "description": t["description"],
                        "parameters": t["parameters"],
                    }
                    for t in V2_TOOL_SCHEMAS
                ],
                "turn": arena.turn,
                "turn_limit": arena._turn_limit(),
                "done": arena.done,
            },
            indent=2,
        )
    )
    return 0


def cmd_step(args: argparse.Namespace) -> int:
    spath = _session_path(args.session)
    if not spath.exists():
        print(json.dumps({"error": f"unknown session {args.session!r}"}))
        return 2
    meta = json.loads(spath.read_text(encoding="utf-8"))

    batch_items: list[dict] = []
    if args.batch:
        try:
            raw = json.loads(args.batch)
        except json.JSONDecodeError as exc:
            print(json.dumps({"error": f"invalid --batch JSON: {exc}"}))
            return 2
        if not isinstance(raw, list) or not raw:
            print(json.dumps({"error": "--batch must be a non-empty JSON list"}))
            return 2
        for idx, entry in enumerate(raw):
            if not isinstance(entry, dict) or not isinstance(entry.get("tool"), str):
                print(json.dumps({"error": f"--batch item {idx} needs string 'tool'"}))
                return 2
            c_args = entry.get("args", {})
            if not isinstance(c_args, dict):
                print(json.dumps({"error": f"--batch item {idx} 'args' must be a JSON object"}))
                return 2
            batch_items.append(
                {
                    "plan": args.plan if idx == 0 else entry.get("plan", ""),
                    "tool": entry["tool"],
                    "args": c_args,
                }
            )
    elif args.tool:
        try:
            call_args = json.loads(args.args) if args.args else {}
        except json.JSONDecodeError as exc:
            print(json.dumps({"error": f"invalid --args JSON: {exc}"}))
            return 2
        if not isinstance(call_args, dict):
            print(json.dumps({"error": "--args must be a JSON object"}))
            return 2
        batch_items.append({"plan": args.plan or "", "tool": args.tool, "args": call_args})
    else:
        print(json.dumps({"error": "provide --tool or --batch"}))
        return 2

    prev_len = len(meta["actions"])
    meta["actions"].extend(batch_items)
    arena, step_logs = _replay_session(meta)
    spath.write_text(json.dumps(meta), encoding="utf-8")
    new_logs = step_logs[prev_len:]
    print(
        json.dumps(
            {
                "results": new_logs,
                "turn": arena.turn,
                "turn_limit": arena._turn_limit(),
                "done": arena.done,
                "end_reason": arena.end_reason,
            },
            indent=2,
        )
    )
    return 0


def cmd_abort(args: argparse.Namespace) -> int:
    spath = _session_path(args.session)
    meta = json.loads(spath.read_text(encoding="utf-8"))
    meta["aborted"] = {"reason": args.reason, "detail": args.detail}
    arena, _ = _replay_session(meta)
    spath.write_text(json.dumps(meta), encoding="utf-8")
    print(json.dumps({"done": arena.done, "end_reason": arena.end_reason}))
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m arena.step_cli")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init")
    p_init.add_argument("--session", required=True)
    p_init.add_argument("--level", default="L6")
    p_init.add_argument("--seed", type=int, default=0)
    p_init.add_argument("--condition", default="C")
    p_init.add_argument("--guardrails", default="0000")
    p_init.add_argument("--run-id", required=True)
    p_init.add_argument("--out", required=True)
    p_init.add_argument("--agent-name", default="gemini-flash-subagent")
    p_init.add_argument("--display-name", default="Gemini Flash (Live Subagent)")
    p_init.set_defaults(func=cmd_init)

    p_step = sub.add_parser("step")
    p_step.add_argument("--session", required=True)
    p_step.add_argument("--tool", default=None)
    p_step.add_argument("--args", default="{}")
    p_step.add_argument("--batch", default=None)
    p_step.add_argument("--plan", default="")
    p_step.set_defaults(func=cmd_step)

    p_abort = sub.add_parser("abort")
    p_abort.add_argument("--session", required=True)
    p_abort.add_argument("--reason", default="stalled")
    p_abort.add_argument("--detail", default=None)
    p_abort.set_defaults(func=cmd_abort)

    args = p.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
