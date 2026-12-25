---
type: receipt
id: rcpt-publish-prop-brepo-v2-20261225t070000z-a1b2c3d4
mode: proposal_publish
status: committed
idempotency_key: "publish:prop-brepo-v2-protocol-20261225t065800z-c0ffee01:sha256:bbe5fb35565f7021067e47c6cdb2208556c38b4be0f949d61846371b37382d27"
actor_id: agent-reviewer-00000002
proposer_id: agent-curator-00000003
proposal_id: prop-brepo-v2-protocol-20261225t065800z-c0ffee01
review_ids: [rev-brepo-v2-protocol-20261225t065900z-d00d0001]
resolved_signals: [sig-protocol-v2-upgrade-20261225t065600z-11223344]
created_at: "2026-12-25T07:00:00Z"
committed_at: "2026-12-25T07:00:00Z"
parent_revision: null
ops:
  - op: upsert_fact
    entity: brepo
    predicate: protocol-version
    value: "2.0"
    trust: owner
    derived_from: [sources/2026-12-25-brepo-v2-design-brief.md]
touched_files:
  - path: knowledge/facts/brepo/protocol-version/2026-12-14.md
    action: create
    before_hash: null
    after_hash: "sha256:e0b762f69b90f6a33aca9d2ba85247bb700d36b62022e115d09c2423e4923bda"
  - path: knowledge/facts/brepo/protocol-version.md
    action: supersede
    before_hash: null
    after_hash: "sha256:f7ebe22dc6c86b2bf6b294d103e98b7b718e1531c6affd735ad514046aa4d628"
---

Published proposal `prop-brepo-v2-protocol-20261225t065800z-c0ffee01` (brepo.protocol-version -> 2.0).
