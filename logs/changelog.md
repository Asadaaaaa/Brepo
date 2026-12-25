# Brepo Changelog

One-line audit trail of AI mutations (`YYYY-MM-DD | Action | Files affected — description`).

- 2026-12-14 | Init | `BRAIN.md`, `rules/`, `skills/builtin/`, `profile/`, `memories/`, `agents/`, `inbox/`, `build.js`, `index.html`, `core/` — Initialized Brepo engine, protocols, built-in skills, and seed data
- 2026-12-15 | Create | `agents/jarvis.md` — Added Jarvis bilingual assistant persona and synced index
- 2026-12-15 | Update | `agents/jarvis.md` — Replaced with full J.A.R.V.I.S. personal AI assistant persona and synced index
- 2026-12-25 | Upgrade | `sources/`, `knowledge/`, `factory/`, `_generated/`, `tools/`, `core/`, `index.html`, `tests/eval/` — Upgraded Brepo to v2.0 Clean Four-Plane Knowledge Factory with BM25/Ollama RRF search, OKF v0.2 interop, stdio MCP server, and upgraded vanilla UI
- 2026-12-25 | Remove | `agents/jarvis.md`, `knowledge/facts/jarvis/role.md`, `knowledge/entities.md`, `integrations/antigravity-plugin/`, `README.md` — Removed J.A.R.V.I.S. persona from public Brepo repo and cleaned references
- 2026-12-25 | Upgrade | `tools/lib/{devices,projects,sync,gitignore-template}.js`, `factory/schema/{privacy,devices,project.schema,entity.schema}.yaml`, `knowledge/{entities,projects}/`, `core/projects.js`, `index.html`, `tests/eval/projects-workspace.test.js` — Upgraded Brepo to v2.1 Universal Projects Hub (zero-intrusion projects/, multi-device conflict-free activity & per-file entities, flexible privacy.yaml, polyglot .gitignore, 5-tab UI, O(1) token caps)
- 2026-12-25 | Fix | `.gitignore`, `tools/lib/gitignore-template.js`, `tools/lib/lint.js`, `.aiignore`, `.geminiignore` — Root-anchored `/projects/` so `knowledge/projects/` dossiers stay tracked while root `projects/` stays ignored
