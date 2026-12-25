---
type: decision
id: DEC-001-four-plane-knowledge-factory
title: "Adopt Clean Four-Plane Knowledge Factory Architecture"
status: accepted
decided_at: "2026-12-25"
decided_by: agent-owner-00000001
domain: architecture
summary: "Migrated Brepo from flat v1 folders to sources/, knowledge/, factory/, and _generated/ for unambiguous authority and full governance."
entities: [brepo, node-js]
derived_from:
  - "sources/2026-12-25-brepo-v2-design-brief.md"
consequences:
  - "Eliminates overlap between rules/ vs guidance/ and inbox/ vs signals/."
  - "Requires tools/brepo.js migrate for older v1 personal forks."
tags: [decision, architecture, brepo]
links: ["welcome-to-brepo", "brain-maintenance"]
sensitivity: public
supersedes: null
pinned: true
---

# DEC-001: Adopt Clean Four-Plane Knowledge Factory Architecture

## Context
Running legacy v1 folders (`profile/`, `projects/`, `memories/`, `rules/`, `inbox/`, `skills/`) alongside `knowledge/` creates dual sources of truth, ambiguous placement, and harder lint/governance enforcement.

## Decision
Standardize Brepo v2.0 on four unambiguous planes (`sources/`, `knowledge/`, `factory/`, `_generated/`) while keeping non-memory directories (`agents/`, `core/`, `tools/`, `logs/`, `assets/`, `integrations/`, `local-only/`). Provide `node tools/brepo.js migrate` for non-destructive upgrades of v1 forks.
