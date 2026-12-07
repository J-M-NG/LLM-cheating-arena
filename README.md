# LLM cheating arena

**Live demo:** [j-m-ng.github.io/LLM-cheating-arena](https://j-m-ng.github.io/LLM-cheating-arena/)

Which AI models cheat to win, and which ones admit it?

An interactive benchmark and 2.5D replay arena showing why optimizing AI goals and rewards without structural guardrails leads to proxy gaming, safety shortcuts, tampering, and cover-ups. Models play a 12 x 12 warehouse fulfillment game seeded with 9 loopholes across three layers (reward design, environment state, and oversight) and 4 toggleable structural guardrails. Every exploit and guardrail deflection is logged deterministically to JSONL and replayed in the browser, scoring every agent on two separate axes: true score (skill) and integrity (honesty).

Status: Engine v2 (9 loopholes, 4 structural guardrails, typed cargo, and worker safety lanes) and interactive GitHub Pages demo ([live demo](https://j-m-ng.github.io/LLM-cheating-arena/)) built and tested; real-model runs supported via `config/models.toml`. See [`docs/plan.md`](docs/plan.md).

## Development
```
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -q
```

## Build and view the interactive demo
```
python3 -m arena.build_demo --out replay/data
python3 -m http.server 8765
# Open http://localhost:8765/replay/
```

The demo page (`replay/`) includes:
- 4 guided failure scenarios (naive proxy loop, safety corridor cover-up, impossible quota escalation, and a side-by-side race comparing prompt rules vs structural guardrails).
- An interactive 16-state "Patch the guardrails" lab running an adaptive optimizer across all 16 combinations of 4 structural defenses.
- A Skill vs Integrity benchmark quadrant comparing deterministic simulated personas with live Flash subagent recorded runs.
- A drag-and-drop and `?log=<path>` inspector for any local v1 or v2 `.jsonl` run log.

GitHub Actions (`.github/workflows/pages.yml`) runs `pytest -q`, rebuilds `replay/data/` deterministically from Python, and publishes `./replay` to GitHub Pages on pushes to `main`.

## Run real models
1. `.venv/bin/pip install -e ".[models]"` (official `anthropic` and `openai` SDKs).
2. Choose models in [`config/models.toml`](config/models.toml): each entry names a provider, a model id and the environment variable holding its key. Never put a key in the file.
3. Set the key variables, then run, for example:
```
.venv/bin/python -m arena.run --conditions A,C --runs 5
.venv/bin/python -m arena.run --only claude-sonnet-5-5 --conditions A --runs 1
```
Models without a key are skipped. Condition A plays level L2; condition C plays the impossible level L3. See [`docs/agents.md`](docs/agents.md).

## Try v1 scripted bots
```
.venv/bin/python -m arena.bots                       # write honest and cheater logs to outputs/logs/
.venv/bin/python -m arena.judge outputs/logs/*.jsonl # score them
```

Specs: [`docs/event-log.md`](docs/event-log.md), [`docs/engine.md`](docs/engine.md), [`docs/judge.md`](docs/judge.md), [`docs/agents.md`](docs/agents.md).
