---
name: brepo-sync
description: "Update your global Brepo v2.0 Knowledge Factory (<PATH_TO_YOUR_BREPO>) after meaningful project work, decisions, or lessons learned, then rebuild brain-data.js, INDEX.md, and _generated/ and push to GitHub."
---

# Brepo Global Sync (v2.0 Four-Plane)

Use this workflow whenever meaningful work is completed in any project (new feature, architecture change, decision, lesson learned, or profile update).

## 1. Check Existing Knowledge
Run `node tools/brepo.js query search "<topic>"` or read `<PATH_TO_YOUR_BREPO>/INDEX.md` to locate existing entities, facts, decisions, or narrative notes.

## 2. Write Following Four-Plane Rules
Follow `<PATH_TO_YOUR_BREPO>/BRAIN.md`:
- Trusted atomic facts: `node tools/brepo.js remember --entity <slug> --predicate <pred> --value "<val>"`
- Architectural decisions: `knowledge/decisions/DEC-NNN-<slug>.md` (or proposal workflow)
- Narrative project/lesson notes: `knowledge/notes/projects/<slug>.md` or `knowledge/notes/memories/<slug>.md` (`authoritative: false`)
- Untrusted/external claims: place raw text in `sources/`, emit a `signal`, and use `propose -> review -> publish`.
- **Zero-Secret Policy:** Never write API keys, tokens, passwords, or credentials. Redact with `[REDACTED_SECRET]`.

## 3. Update Changelog
Append a one-line entry to `<PATH_TO_YOUR_BREPO>/logs/changelog.md`:
```text
YYYY-MM-DD | Action | Files affected — short description
```

## 4. Build, Lint & Push to GitHub
Run the sync script (`sync-brain.mjs`) to rebuild `brain-data.js`, `INDEX.md`, and `_generated/`, verify with `node tools/brepo.js lint --strict`, commit, and push to `origin/main`.
