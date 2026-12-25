---
type: guidance
id: guid-security-zero-secret-v1
slug: security-zero-secret
title: "Security & Zero-Secret Policy"
status: active
domain: security
scope: all
priority: critical
policy_rule: "Never write API keys, passwords, OAuth tokens, private keys, or database credentials into tracked files; redact with [REDACTED_SECRET] and store strictly local secrets in local-only/."
anti_patterns:
  - "Saving bearer tokens or API keys in facts, notes, or signals"
  - "Bulk-adding sensitivity: private records to external AI context bundles"
entities: [brepo]
derived_from: []
tags: [guidance, security, privacy]
links: ["external-evidence-verification", "brain-maintenance"]
sensitivity: public
trust: owner
observed_at: "2026-12-14T03:00:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: true
summary: "Zero-secret storage rules, automatic redaction, and sensitivity classification."
---

# Security & Zero-Secret Policy

1. **Zero-Secret Policy:** Never write API keys, passwords, OAuth tokens, private keys, recovery codes, or database connection strings into any tracked file.
2. **Auto-Redaction:** Replace pasted secrets with `[REDACTED_SECRET]` before writing to disk.
3. **Local-Only Storage:** Place strictly sensitive local documents or credentials in `local-only/` (gitignored).
4. **Sensitivity Classification:**
   - `private`: Financial details, salary, family matters, personal health/issues. Excluded from bulk Context Cart additions unless explicitly toggled.
   - `internal`: Work projects, architecture notes, personal preferences.
   - `public`: General knowledge, sharable notes, built-in skills, public portfolio items.
