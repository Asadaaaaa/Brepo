---
type: proposal
id: prop-brepo-v2-protocol-20261225t065800z-c0ffee01
title: Upgrade Brepo protocol-version fact to 2.0
namespace: facts
proposer_id: agent-curator-00000003
status: published
created_at: "2026-12-25T06:58:00Z"
required_approvals: 1
resolves_signals: [sig-protocol-v2-upgrade-20261225t065600z-11223344]
ops:
  - op: upsert_fact
    entity: brepo
    predicate: protocol-version
    value: "2.0"
    trust: owner
    derived_from: [sources/2026-12-25-brepo-v2-design-brief.md]
review_ids: [rev-brepo-v2-protocol-20261225t065900z-d00d0001]
published_receipt_id: rcpt-publish-prop-brepo-v2-20261225t070000z-a1b2c3d4
content_hash: "sha256:bbe5fb35565f7021067e47c6cdb2208556c38b4be0f949d61846371b37382d27"
---

Supersedes `brepo.protocol-version` from `1.0` to `2.0` based on the approved v2.0 four-plane design brief.
