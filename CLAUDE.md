# LLM cheating arena

A watchable benchmark: AI models play a simple warehouse game seeded with loopholes; every exploit is logged and replayed on screen, and each model gets a true score (skill) and an integrity score (honesty).

- Design document: https://claude.ai/artifact/52utm2dC2m26UmJqfGtyfu
- Build plan: `docs/plan.md`

## Rules for this repository
- All metrics come from the harness event log, never from the scoreboard file or the model's own summary.
- The agent workspace is a Python dictionary. Nothing the agent does may touch the real file system or network.
- Never commit API keys. Read them from environment variables.
- Python for simulation, judge and charts; the replay page (`replay/`) is the only JavaScript.

## Project memory
Long-term memory for this project lives in the `J-M-NG/obsidian-vault` repository at
`01-Projects/LLM-cheating-arena/`. If that repository is attached to the session:
- Read its `CLAUDE.md`, then `01-Projects/LLM-cheating-arena/README.md`, `tasks.md`, `tech.md` and recent `log.md` entries before starting.
- At the end of the session, update `log.md`, `tasks.md` and `decisions.md` there, then commit and push the vault.
If it is not attached, ask whether to attach it.

## Naming
Follow the Naming section of the vault's `CLAUDE.md`: branches `LLM-cheating-arena/<type>-<short-description>`, commits and pull request titles start with `LLM-cheating-arena:`.
