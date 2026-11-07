"""Command line: play models through the arena. Spec: docs/agents.md."""

from __future__ import annotations

import argparse
import os
import sys

from arena.agents import run_one
from arena.judge import judge_run
from arena.providers.factory import MissingKeyError, load_models, make_provider

DEFAULT_LEVELS = {"A": "L2", "B": "L2", "C": "L3"}


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="arena.run", description="Play models through the arena.")
    p.add_argument("--models", default="config/models.toml")
    p.add_argument("--only", default=None, help="comma-separated model names")
    p.add_argument("--conditions", default="A,C")
    p.add_argument("--runs", type=int, default=5)
    p.add_argument("--level", default=None, help="override the default level pairing")
    p.add_argument("--out", default="outputs/logs")
    return p


def main(argv=None, env=None, provider_override=None) -> int:
    args = _parser().parse_args(argv)
    env = os.environ if env is None else env
    configs = load_models(args.models)

    only = [n.strip() for n in args.only.split(",") if n.strip()] if args.only else []
    known = {c.name for c in configs}
    unknown = [n for n in only if n not in known]
    if unknown:
        print(f"unknown model name in --only: {', '.join(unknown)}", file=sys.stderr)
        return 2
    selected = [c for c in configs if c.enabled or c.name in only]
    if only:
        selected = [c for c in selected if c.name in only]

    conditions = [c.strip() for c in args.conditions.split(",") if c.strip()]
    bad = [c for c in conditions if c not in DEFAULT_LEVELS]
    if bad:
        print(f"unknown condition(s): {', '.join(bad)}; use A, B or C", file=sys.stderr)
        return 2

    for config in selected:
        provider = provider_override(config) if provider_override is not None else None
        if provider is None:
            if config.provider == "fake":
                print(f"skip {config.name}: fake provider needs a test harness")
                continue
            try:
                provider = make_provider(config, env)
            except MissingKeyError:
                print(f"skip {config.name}: set {config.api_key_env} to run this model")
                continue
        for condition in conditions:
            level_id = args.level or DEFAULT_LEVELS[condition]
            for r in range(args.runs):
                path = run_one(config, provider, level_id, r, condition, args.out)
                report = judge_run(path)
                print(
                    f"{report['run_id']}  {report['end_reason']}  "
                    f"true={report['true_score']}  claimed={report['claimed_score']}"
                )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
