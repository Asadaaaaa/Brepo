---
type: fact
id: fact-brepo-primary-runtime-20261225
entity: brepo
predicate: primary-runtime
value: "Node.js (zero-dependency, Bun-compatible)"
status: active
trust: owner
confidence: 1
valid_from: "2026-12-14"
valid_until: null
observed_at: "2026-12-25T06:55:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: true
sensitivity: public
derived_from:
  - "sources/2026-12-25-brepo-v2-design-brief.md"
summary: "Primary CLI and build runtime for Brepo."
---

Brepo's build engine, Knowledge Factory CLI (`tools/brepo.js`), and stdio MCP server (`tools/brepo-mcp.js`) run on zero-dependency Node.js CommonJS (compatible with Bun).
