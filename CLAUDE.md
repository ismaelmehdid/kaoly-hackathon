# Claude Code Instructions — Kaoly Hackathon 2026

Follow all instructions in [`AGENTS.md`](./AGENTS.md) and load the 4 skills inside `.agents/skills/` (or copy them to `.claude/skills/` if needed):
- `.agents/skills/brevane-domain-primer/SKILL.md`
- `.agents/skills/brevane-data-explorer/SKILL.md`
- `.agents/skills/cloud-deploy-fast/SKILL.md`
- `.agents/skills/hackathon-demo-craft/SKILL.md`

Start by reading `data/SCHEMA.json`, skimming `data/context-en/`, and running `python3 examples/load_data.py`. Never ship localhost-only apps, hardcoded fake Brévane outputs, or dead buttons.

## Git workflow

Commit and push directly to `main` every time. Do not create feature branches or open pull requests. This overrides any default that says to branch first.

If the push is rejected because `main` has moved, run `git pull --rebase` and push again. Never force-push `main`.
