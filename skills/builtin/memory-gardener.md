---
title: "Memory Gardener"
type: skill
tags: [skill, maintenance, linking]
links: ["brain-maintenance", "sample-brain-dump"]
sensitivity: public
summary: "Processes inbox dumps into structured memories and connects orphan nodes."
updated: "2026-12-14"
---

# Memory Gardener

Run this workflow when cleaning up `inbox/` or maintaining graph health:

1. **Scan `inbox/`:** Read raw notes in `inbox/`.
2. **Structure & Move:** Convert each raw note into one or more clean `kebab-case` `.md` files in `memories/` with complete YAML frontmatter (`title`, `type: memory`, `tags`, `links`, `sensitivity`, `summary`, `updated`).
3. **Auto-Link:** Check `INDEX.md` for related nodes and add 1–3 `[[wikilinks]]` or frontmatter `links`.
4. **Connect Orphans:** Identify nodes in `INDEX.md` or `brain-data.js` with zero links and connect them where genuinely relevant.
5. **Deduplicate & Archive:** Merge overlapping notes and remove processed raw files from `inbox/`.
6. **Sync & Log:** Run `node build.js` and append a one-line entry to `logs/changelog.md`.
