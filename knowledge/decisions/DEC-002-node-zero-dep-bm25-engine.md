---
type: decision
id: DEC-002-node-zero-dep-bm25-engine
title: "Use Zero-Dependency Node.js BM25 Search + Optional Ollama RRF"
status: accepted
decided_at: "2026-12-25"
decided_by: agent-owner-00000001
domain: search
summary: "Chosen because Node 22.13.1 node:sqlite lacks FTS5 and Python is absent; pure-JS BM25 works identically in CLI and file:// UI."
entities: [brepo, node-js]
derived_from:
  - "sources/2026-12-25-brepo-v2-design-brief.md"
consequences:
  - "Zero native compilation or external npm packages required."
  - "Optional local Ollama embeddings fuse with BM25 via Reciprocal Rank Fusion (RRF)."
tags: [decision, search, architecture]
links: ["project-stack", "DEC-001-four-plane-knowledge-factory"]
sensitivity: public
supersedes: null
pinned: false
---

# DEC-002: Use Zero-Dependency Node.js BM25 Search + Optional Ollama RRF

Verification on Node `v22.13.1` showed `node:sqlite` ships without `fts5` compiled in. Rather than forcing a Python dependency or native npm bindings, Brepo uses a deterministic pure-JavaScript inverted BM25 index (with NFKD accent folding and lightweight EN/ID stemming) that works identically in Node, Bun, and inside `index.html` over `file://`, plus optional local Ollama embeddings (`nomic-embed-text`) fused via RRF.
