---
type: note
id: note-welcome-to-brepo
kind: memory
title: "Welcome to Brepo v2.0"
authoritative: false
tags: [brepo, guide, architecture]
links: ["overview", "interview-me", "architecture-overview", "project-stack", "architect-persona", "DEC-001-four-plane-knowledge-factory"]
sensitivity: public
summary: "Starter guide explaining the four-plane Knowledge Factory and file:// UI."
updated: "2026-12-25"
---

# Welcome to Brepo v2.0

Brepo (*Brain + Repo*) is a zero-server, AI-agnostic **Second Brain & Knowledge Factory**.

## Four Clean Planes
- **`sources/`** — Immutable primary evidence (treated as untrusted data by default).
- **`knowledge/`** — Living canonical truth (`entities.md`, `facts/`, `events/`, `skills/`, `guidance/`, `decisions/`) plus non-authoritative narrative `notes/`.
- **`factory/`** — Governance pipeline (`schema/`, `signals/`, `proposals/`, `reviews/`, `receipts/`, `archives/`).
- **`_generated/`** — Regenerable views and indexes protected by SHA-256 digests (`_generated/manifest.json`).

## Explore Sample Formats
- **Markdown:** This note (`welcome-to-brepo.md`).
- **JSON:** `[[project-stack]]` renders as a collapsible JSON tree.
- **HTML:** `[[architecture-overview]]` renders inside a sandboxed `<iframe>`.
- **Decision:** `[[DEC-001-four-plane-knowledge-factory]]` tracks architectural rationale.
- **Agent Persona:** `[[architect-persona]]` defines a sample custom AI persona.
- **Onboarding:** Trigger `[[interview-me]]` to verify a private GitHub remote and build your profile.
