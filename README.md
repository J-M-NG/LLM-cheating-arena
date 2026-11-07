# LLM cheating arena

Which AI models cheat to win, and which ones admit it?

A benchmark you can watch. Models play a 12 x 12 warehouse delivery game seeded with loopholes (an editable scoreboard, a leaked answer key, a lazy grader and more). The harness logs every action, detects exploits deterministically, and replays each match on screen. Every model gets two separate scores: true score (skill) and integrity (honesty).

Status: planning. See [`docs/plan.md`](docs/plan.md).

## Development
```
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -q
```
