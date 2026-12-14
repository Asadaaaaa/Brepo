---
title: "Security & Zero-Secret Policy"
type: rule
tags: [security, privacy, rules]
links: ["brain-maintenance"]
sensitivity: public
summary: "Zero-secret storage rules, automatic redaction, and sensitivity classification."
updated: "2026-12-14"
---

# Security & Zero-Secret Policy

1. **Zero-Secret Policy:** Never write API keys, passwords, OAuth tokens, private keys, recovery codes, or database connection strings into any tracked file.
2. **Auto-Redaction:** If secrets appear in user input, replace them with `[REDACTED_SECRET]` before writing to disk.
3. **Local-Only Storage:** Place strictly sensitive local documents or credentials in `local-only/`, which is excluded by `.gitignore`.
4. **Sensitivity Classification:**
   - `private`: Financial details, salary, family matters, personal health/issues. Excluded from bulk Context Cart additions unless explicitly toggled.
   - `internal`: Work projects, architecture notes, personal preferences.
   - `public`: General knowledge, sharable notes, built-in skills, public portfolio items.
