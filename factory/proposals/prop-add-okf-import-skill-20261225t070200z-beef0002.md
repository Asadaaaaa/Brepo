---
type: proposal
id: prop-add-okf-import-skill-20261225t070200z-beef0002
title: Add OKF v0.2 import verification skill
namespace: skills
proposer_id: agent-curator-00000003
status: proposed
created_at: "2026-12-25T07:02:00Z"
required_approvals: 1
resolves_signals: [sig-missing-okf-skill-20261225t070000z-b2c3d4e5]
ops:
  - op: upsert_skill
    slug: okf-import-verify
    title: "OKF v0.2 Import & Verification"
    domain: interop
    triggers: [import okf, okf bundle, external knowledge]
    inputs: [incoming OKF bundle directory]
    outputs: ["sources/okf-imports/*.md", curation signals in factory/signals/]
    verification:
      - "Confirm imported files landed under sources/okf-imports/ with trust: external"
      - "Verify no external claim bypassed propose -> review -> publish"
    entities: [brepo, okf-v02]
    derived_from: [sources/2026-12-25-brepo-v2-design-brief.md]
    trust: agent
    summary: Checklist for forgiving OKF v0.2 bundle import and signal triage.
    body: "# OKF v0.2 Import & Verification\n\n1. Run `node tools/brepo.js import-okf <dir>`.\n2. Inspect `factory/signals/` for emitted `uncurated_claim` records.\n3. Wrap raw snippets via `node tools/brepo.js curate sleep-pack`.\n4. Promote verified facts or procedures only via reviewed proposals."
review_ids: []
published_receipt_id: null
content_hash: "sha256:3a12dc62b6edea64a53e2153019a4b83bbf5c9032713cef3dcdd38a59807e5fd"
---

Pending proposal resolving `sig-missing-okf-skill-20261225t070000z-b2c3d4e5`. Approve and publish via Reviewer CLI commands.
