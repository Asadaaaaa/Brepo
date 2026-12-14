# BRAIN.md — Master AI Operating Manual

Brepo (*Brain + Repo*) is a portable, zero-server, AI-agnostic Second Brain and AI Context Hub.
Every AI agent (terminal, IDE, or chat) operating on this repository must follow this manual as the Single Source of Truth.

---

## 1. Read Protocol (Token-Efficient)

1. **Always read first:**
   - `profile/overview.md` — high-level user context.
   - `INDEX.md` — compact map of all nodes (`path`, `title`, `tags`, `sensitivity`, `summary`).
2. **Load on demand:** Only open specific files in `projects/`, `memories/`, `agents/`, `skills/`, `rules/`, or `inbox/` when relevant to the current task.
3. **Never dump everything:** Do not scan or read every file in the repository unless explicitly asked.

---

## 2. Write & Mutation Protocol

### A. Required YAML Frontmatter
Every `.md` file created or edited in `profile/`, `projects/`, `memories/`, `agents/`, `skills/`, `rules/`, or `inbox/` must include YAML frontmatter:

```yaml
---
title: "Note Title"
type: memory # profile | memory | agent | skill | rule | inbox
tags: [tag1, tag2]
links: ["other-file-slug"]
sensitivity: internal # public | internal | private
summary: "One-sentence summary for INDEX.md"
updated: "YYYY-MM-DD"
---
```

### B. Auto-Linking
Before saving a new or updated note, check `INDEX.md` and link **1–3 relevant existing nodes** via frontmatter `links` or inline `[[filename-slug]]` wikilinks.

### C. Auto-Sync
After creating, editing, or deleting any content file, run:
```bash
node build.js
# or
bun build.js
```
This regenerates `brain-data.js` (for `file://` UI) and `INDEX.md` (for AI agents).

### D. Audit Trail
Append a concise one-line entry to `logs/changelog.md`:
```text
YYYY-MM-DD | Action | Files affected — short description
```

---

## 3. Security & Zero-Secret Policy (`rules/security.md`)

- **Strict Prohibition:** Never write API keys, passwords, OAuth tokens, private keys, or database credentials into any tracked file.
- **Auto-Redaction:** If the user pastes secrets in chat, replace them with `[REDACTED_SECRET]` before saving.
- **Local-Only:** Strictly sensitive local files belong in `local-only/` (gitignored).
- **Sensitivity Levels:**
  - `private`: Financial details, salary, family matters, personal health/issues.
  - `internal`: Work projects, architecture notes, personal preferences.
  - `public`: General knowledge, sharable notes, public portfolio items.

---

## 4. Setup & Infinite Onboarding

When a user triggers setup (e.g., *"Setup Brepo"*, *"Mulai setup"*, or *"Interview me"*), read and follow `skills/builtin/interview-me.md`:
1. **Step 0 — Private GitHub Repo Check:** Verify `origin` points to the user's **private** GitHub repository (and `upstream` points to the public Brepo repo, if applicable) before committing any personal data.
2. **Resumable Interview:** Use `profile/coverage.json` to track completion (`empty | partial | detailed`) across life domains, asking **1–2 natural questions per turn**.

---

## 5. Engine vs. Data Separation

- **Engine (upstream-managed):** `index.html`, `build.js`, `core/`, `skills/builtin/`, `.github/workflows/sync-brain.yml`.
- **User Data (origin-owned):** `profile/`, `projects/`, `memories/`, `agents/`, `skills/custom/`, `rules/`, `inbox/`, `logs/`, `assets/`.

Keep personal data out of engine files so users can pull `upstream` updates cleanly.
