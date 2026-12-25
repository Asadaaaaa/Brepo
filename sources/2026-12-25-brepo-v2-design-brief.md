---
type: source
id: src-brepo-v2-blueprint-20261225
title: "Brepo v2.0 Knowledge Factory Design Brief"
source_kind: design-note
trust: owner
sensitivity: public
captured_at: "2026-12-25T06:55:00Z"
tags: [source, brepo, architecture]
summary: "Immutable primary brief recording the four-plane Knowledge Factory upgrade decision for Brepo v2.0."
---

# Brepo v2.0 Knowledge Factory Design Brief

Recorded requirements for upgrading Brepo from a flat v1 context hub to a four-plane Knowledge Factory:

- Preserve zero-server `file://` UI (`index.html`), pure HTML/CSS/JS, and zero external npm dependencies.
- Use Node.js CommonJS (Bun-compatible) instead of Python, with pure-JS BM25 inverted search and optional Ollama embeddings (RRF).
- Adopt a clean four-plane layout (`sources/`, `knowledge/`, `factory/`, `_generated/`) while keeping `agents/`, `logs/`, `assets/`, `core/`, `tools/`, and `integrations/`.
- Enforce anti prompt-injection boundaries (`trust: external` blocked from `remember`, `<untrusted_source_data>` wrapping in `sleep-pack`).
- Include role-separated governance (`executor`, `curator`, `reviewer`, `owner`), bitemporal facts (`[valid_from, valid_until)`), OKF v0.2 export/import, ledger archival, and a zero-dependency stdio MCP server.
