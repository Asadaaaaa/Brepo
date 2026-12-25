---
type: event
id: evt-brepo-v2-upgrade-20261225
occurred_at: "2026-12-25T06:55:00Z"
recorded_by: agent-owner-00000001
summary: "Upgraded Brepo to v2.0 clean four-plane Knowledge Factory architecture."
entities: [brepo, node-js, okf-v02]
sources:
  - "sources/2026-12-25-brepo-v2-design-brief.md"
tags: [event, release, architecture]
sensitivity: public
asserts:
  - entity: brepo
    predicate: status
    value: "v2.0 Knowledge Factory active"
---

Migrated Brepo's flat v1 folders into the four-plane layout (`sources/`, `knowledge/`, `factory/`, `_generated/`) and added `tools/brepo.js`, `tools/brepo-mcp.js`, BM25 hybrid search, OKF v0.2 interop, and the upgraded vanilla UI.
