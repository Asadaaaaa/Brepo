# Antigravity Global Plugin for Brepo

Make your personal Brepo repository **global** across every workspace and conversation in Antigravity, with automatic `build.js` + GitHub sync.

## Setup

1. Copy this folder to your global Antigravity plugins directory:
   - **Windows:** `%USERPROFILE%\.gemini\config\plugins\brepo-brain\`
   - **macOS / Linux:** `~/.gemini/config/plugins/brepo-brain/`

2. Replace `<PATH_TO_YOUR_BREPO>` with the absolute path to your private Brepo clone (e.g. `d:/Code/MyBrepo` or `/Users/you/MyBrepo`) in:
   - `rules/AGENTS.md` (also replace `<PATH_TO_PLUGIN>` with `~/.gemini/config/plugins/brepo-brain`)
   - `skills/brepo-sync/SKILL.md`
   - `scripts/sync-brain.mjs` (or set the `BREPO_DIR` environment variable)

3. Restart or open a new Antigravity conversation. The plugin is discovered automatically.

## What It Includes

- `rules/AGENTS.md` — Always-on global rules instructing the agent to read `_generated/views/bootstrap-executor.md` + `INDEX.md`, optionally load a persona from `agents/`, and update your Brepo after meaningful project work.
- `skills/brepo-sync/SKILL.md` — Structured workflow for updating project notes, lessons learned, and `logs/changelog.md`.
- `scripts/sync-brain.mjs` — Pulls `origin/main`, runs `node build.js`, commits, and pushes to GitHub.
- `hooks.json` — `Stop` hook that automatically syncs any uncommitted Brepo changes at the end of a turn.
