---
type: guidance
id: guid-brain-maintenance-v1
slug: brain-maintenance
title: "Brain Maintenance & Lineage Discipline"
status: active
domain: governance
scope: curator
priority: high
policy_rule: "Keep one canonical home per concept across the four planes; link 1-3 related nodes, never hand-edit _generated/, and run node build.js after mutations."
anti_patterns:
  - "Editing _generated/ files manually"
  - "Creating empty proposals with ops: [] instead of emitting signals"
  - "Self-approving proposals authored by the same actor"
entities: [brepo]
derived_from: ["sources/2026-12-25-brepo-v2-design-brief.md"]
tags: [guidance, maintenance, governance]
links: ["security-zero-secret", "memory-gardener"]
sensitivity: public
trust: owner
observed_at: "2026-12-14T03:00:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: false
summary: "Four-plane placement, auto-linking, non-empty proposal rule, and rebuild discipline."
---

# Brain Maintenance & Lineage Discipline

1. **Naming:** Use lowercase `kebab-case` filenames.
2. **One Plane, One Role:** Raw immutable evidence in `sources/`, canonical knowledge in `knowledge/`, governance records in `factory/`, derived read models in `_generated/`.
3. **Signals vs Proposals:** Diagnostic gaps belong in `factory/signals/`. Every proposal in `factory/proposals/` must contain `ops >= 1` and a valid SHA-256 `content_hash`.
4. **Sync & Lint:** Run `node build.js` (or pass `--rebuild` on `publish`) and verify with `node tools/brepo.js lint --strict`.
