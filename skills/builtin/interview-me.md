---
title: "Interview Me — Infinite Onboarding"
type: skill
tags: [skill, onboarding, interview]
links: ["overview", "security", "brain-maintenance"]
sensitivity: public
summary: "Step 0 private GitHub repo setup and resumable life-domain onboarding."
updated: "2026-12-14"
---

# Interview Me — Infinite Onboarding

Use this skill when the user asks to set up Brepo, start onboarding, or resume profiling (*"Setup Brepo"*, *"Mulai setup"*, *"Tanya aku lagi"*).

## Step 0: Private GitHub Repository Check (Mandatory)
Before saving any personal data:
1. Ask the user for their **private GitHub repository URL** if `git_remote_verified` is `false` in `profile/coverage.json`.
2. Configure dual-remote Git:
   - Rename any public Brepo remote from `origin` to `upstream` (`git remote rename origin upstream`).
   - Set `origin` to the user's private repository (`git remote add origin <private-url>` or `git remote set-url origin <private-url>`).
3. Run `git remote -v` to verify `origin` points to the private repository, then set `"git_remote_verified": true` in `profile/coverage.json`.

## Resumable Interview Loop
1. Read `profile/coverage.json` and pick the highest-priority domain with status `empty` or `partial`.
2. Ask **1–2 natural, specific questions per turn**. Never dump a long questionnaire.
3. After each user answer:
   - Summarize and save structured notes into the domain's target file (e.g., `profile/career.md`) with proper YAML frontmatter and sensitivity (`private` for `finance_economy` and `family_relationships`).
   - Update `profile/overview.md` with key takeaways.
   - Update `profile/coverage.json` (`empty` -> `partial` -> `detailed`) and `updated` date.
   - Run `node build.js` (or `bun build.js`) and log the update in `logs/changelog.md`.
4. **Stop/Resume:** Stop immediately if the user says *"Cukup dulu"* or *"Stop"*, and resume seamlessly from `coverage.json` when asked.
