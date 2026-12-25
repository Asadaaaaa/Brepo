# Brepo v2.1 — Plan

## Goals
- Zero-intrusion `projects/` workspace (no `.brepo/` inside any project repo).
- Multi-device sync across 4 machines without merge conflicts (`factory/activity/<device>.json`, per-file entities, `generated_policy: local`).
- Constant $O(1)$ AI startup context (~600–1,200 tokens) and focused `project brief <slug>`.
