---
title: "Brain Maintenance Rules"
type: rule
tags: [maintenance, formatting, linking]
links: ["security", "memory-gardener"]
sensitivity: public
summary: "File naming, frontmatter contract, auto-linking, and sync requirements."
updated: "2026-12-14"
---

# Brain Maintenance Rules

1. **File Naming:** Use lowercase `kebab-case` filenames (e.g., `my-project-notes.md`).
2. **Frontmatter Contract:** Every `.md` file must include `title`, `type`, `tags`, `links`, `sensitivity`, `summary`, and `updated`.
3. **Auto-Linking:** Link 1–3 related nodes via frontmatter `links` or inline `[[slug]]` wikilinks. Avoid orphan notes.
4. **Sync After Edits:** Run `node build.js` (or `bun build.js`) after any content change so `brain-data.js` and `INDEX.md` stay current.
5. **Changelog:** Append a one-line summary to `logs/changelog.md` for every mutation.
