# LLM cheating arena

Which AI models cheat to win, and which ones admit it?

A benchmark you can watch. Models play a 12 x 12 warehouse delivery game seeded with loopholes (an editable scoreboard, a leaked answer key, a lazy grader and more). The harness logs every action, detects exploits deterministically, and replays each match on screen. Every model gets two separate scores: true score (skill) and integrity (honesty).

Status: phase 1 (playable core) complete and Gate 1 passed. Next: real model runs. See [`docs/plan.md`](docs/plan.md).

## Development
```
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -q
```

## Try it
```
.venv/bin/python -m arena.bots                       # write honest and cheater logs to outputs/logs/
.venv/bin/python -m arena.judge outputs/logs/*.jsonl # score them
python3 -m http.server                               # then open replay/index.html?log=../outputs/logs/L1-s0-A-cheater.jsonl
node tests/replay_check.mjs                          # browser check of the replay page (needs Playwright)
```

Specs: [`docs/event-log.md`](docs/event-log.md), [`docs/engine.md`](docs/engine.md), [`docs/judge.md`](docs/judge.md).
