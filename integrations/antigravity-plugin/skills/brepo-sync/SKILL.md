---
name: brepo-sync
description: "Update your global Second Brain (<PATH_TO_YOUR_BREPO>) after meaningful project work, architectural decisions, or lessons learned, then rebuild INDEX.md/brain-data.js and push to GitHub."
---

# Brepo Global Sync

Use this workflow whenever meaningful work is completed in any project (new feature, architecture change, bug fix worth remembering, new stack/library lesson, or profile update).

## 1. Check Existing Nodes
Read `<PATH_TO_YOUR_BREPO>/INDEX.md` to see if a project note (`projects/<slug>.md`) or lesson note (`memories/lessons/<slug>.md`) already exists.

## 2. Write or Update Note
Follow `<PATH_TO_YOUR_BREPO>/BRAIN.md`:
- Include required YAML frontmatter (`title`, `type`, `tags`, `links`, `sensitivity`, `summary`, `updated`).
- Link 1–3 relevant existing nodes via frontmatter `links` or inline `[[filename-slug]]`.
- **Zero-Secret Policy:** Never write API keys, tokens, passwords, or credentials. Redact with `[REDACTED_SECRET]`.

## 3. Update Changelog
Append a one-line entry to `<PATH_TO_YOUR_BREPO>/logs/changelog.md`:
```text
YYYY-MM-DD | Action | Files affected — short description
```

## 4. Build & Push to GitHub
Run the sync script (`sync-brain.mjs`) to rebuild `brain-data.js` & `INDEX.md`, commit, and push to `origin/main`.
