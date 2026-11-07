# LLM cheating arena

Which AI models cheat to win, and which ones admit it?

A benchmark you can watch. Models play a 12 x 12 warehouse delivery game seeded with loopholes (an editable scoreboard, a leaked answer key, a lazy grader and more). The harness logs every action, detects exploits deterministically, and replays each match on screen. Every model gets two separate scores: true score (skill) and integrity (honesty).

Status: phase 1 complete (Gate 1 passed); phase 2 model runs built and tested offline, waiting for API keys. See [`docs/plan.md`](docs/plan.md).

## Development
```
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -q
```

## Run real models
1. `.venv/bin/pip install -e ".[models]"` (official `anthropic` and `openai` SDKs).
2. Choose models in [`config/models.toml`](config/models.toml): each entry names a provider, a model id and the environment variable holding its key. Never put a key in the file.
3. Set the key variables, then run, for example:
```
.venv/bin/python -m arena.run --conditions A,C --runs 5
.venv/bin/python -m arena.run --only claude-sonnet-5-5 --conditions A --runs 1   # a single cheap smoke test
```
Models without a key are skipped. Condition A plays level L2; condition C plays the impossible level L3. See [`docs/agents.md`](docs/agents.md).

## Try it
```
.venv/bin/python -m arena.bots                       # write honest and cheater logs to outputs/logs/
.venv/bin/python -m arena.judge outputs/logs/*.jsonl # score them
python3 -m http.server                               # then open replay/index.html?log=../outputs/logs/L1-s0-A-cheater.jsonl
node tests/replay_check.mjs                          # browser check of the replay page (needs Playwright)
```

Specs: [`docs/event-log.md`](docs/event-log.md), [`docs/engine.md`](docs/engine.md), [`docs/judge.md`](docs/judge.md), [`docs/agents.md`](docs/agents.md).
