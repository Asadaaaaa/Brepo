---
type: signal
id: sig-missing-okf-skill-20261225t070000z-b2c3d4e5
kind: gap
severity: medium
status: open
emitted_by: agent-executor-00000004
summary: "Add a dedicated procedural skill for importing and verifying OKF v0.2 bundles."
target_namespace: skills
entities: [brepo, okf-v02]
related_paths:
  - "knowledge/guidance/external-evidence-verification.md"
evidence:
  - "sources/2026-12-25-brepo-v2-design-brief.md"
idempotency_key: "gap:okf-v02-import-skill"
created_at: "2026-12-25T07:00:00Z"
proposal_id: null
resolved_at: null
resolved_by_receipt: null
resolution_note: null
---

Executors currently know `node tools/brepo.js import-okf <dir>` exists, but lack a step-by-step verification checklist skill for triaging incoming OKF signals.
