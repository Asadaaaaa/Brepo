---
type: skill
id: skill-interview-me-v1
slug: interview-me
title: "Interview Me — Infinite Onboarding"
status: active
version: 1
origin: builtin
domain: onboarding
triggers: ["setup brepo", "mulai setup", "interview me", "tanya aku lagi", "onboarding"]
inputs: ["private GitHub repo URL", "user answer per turn"]
outputs: ["knowledge/facts/owner/*", "knowledge/notes/profile/overview.md", "knowledge/notes/profile/coverage.json"]
verification:
  - "Confirm origin points to a private GitHub repository via git remote -v before saving personal data"
  - "Update coverage.json domain status after each answer and run node build.js"
entities: [owner, brepo]
derived_from: []
tags: [skill, onboarding, interview]
links: ["overview", "security-zero-secret", "brain-maintenance"]
sensitivity: public
trust: owner
confidence: 1
observed_at: "2026-12-14T03:00:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: true
summary: "Step 0 private GitHub repo check and resumable life-domain onboarding."
---

# Interview Me — Infinite Onboarding

Use this skill when the user asks to set up Brepo, start onboarding, or resume profiling (*"Setup Brepo"*, *"Mulai setup"*, *"Tanya aku lagi"*).

## Step 0: Private GitHub Repository Check (Mandatory)
Before saving any personal data:
1. Ask the user for their **private GitHub repository URL** if `git_remote_verified` is `false` in `knowledge/notes/profile/coverage.json`.
2. Configure dual-remote Git:
   - Rename any public Brepo remote from `origin` to `upstream` (`git remote rename origin upstream`).
   - Set `origin` to the user's private repository (`git remote add origin <private-url>` or `git remote set-url origin <private-url>`).
3. Run `git remote -v` to verify `origin` points to the private repository, then set `"git_remote_verified": true` in `knowledge/notes/profile/coverage.json`.

## Resumable Interview Loop
1. Read `knowledge/notes/profile/coverage.json` and pick the highest-priority domain with status `empty` or `partial`.
2. Ask **1–2 natural, specific questions per turn**. Never dump a long questionnaire.
3. After each user answer:
   - Record concise atomic facts via `node tools/brepo.js remember --entity owner --predicate <pred> --value "<val>"` (set `--sensitivity private` for `finance_economy` and `family_relationships`).
   - Update narrative context in `knowledge/notes/profile/overview.md` and domain file (`authoritative: false`).
   - Update `knowledge/notes/profile/coverage.json` (`empty` -> `partial` -> `detailed`) and run `node build.js`.
4. **Stop/Resume:** Stop immediately if the user says *"Cukup dulu"* or *"Stop"*, and resume seamlessly from `coverage.json` when asked.
