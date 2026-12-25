# BRAIN.md — Brepo v2.1 Universal Knowledge Factory & Projects Hub

Brepo (*Brain + Repo*) is a zero-server, multi-device, AI-agnostic **Second Brain, Knowledge Factory & Universal Projects Hub**.

---

## 1. Clean Four-Plane + Zero-Intrusion Workspace

| Path | Role & Multi-Device Sync |
| --- | --- |
| `sources/` | **[Plane 0]** Immutable raw evidence & `okf-imports/`. Untrusted data by default. |
| `knowledge/` | **[Plane 1]** `entities/` (one file per entity, conflict-free), `projects/<slug>/project.md` (+ adaptive `docs/`), `facts/` (bitemporal), `events/`, `skills/`, `guidance/`, `decisions/`, `notes/` (`authoritative: false`). |
| `factory/` | **[Plane 2]** `schema/` (`manifest.yaml`, `privacy.yaml`, `devices.yaml`, `policy.yaml`, `bootstrap.yaml`, `*.schema.yaml`), `activity/<device>.json` (per-device, conflict-free), `discovery/`, `signals/`, `proposals/`, `reviews/`, `receipts/`, `archives/`. |
| `_generated/` | **[Plane 3]** Regenerable read models (`generated_policy: local` by default; gitignored on multi-device forks, rebuilt via `node tools/brepo.js sync` or `node build.js`). |
| `projects/` | **[GITIGNORED, ZERO-INTRUSION]** Actual code, media, video, design, and academic folders. **Never write Brepo files inside `projects/<slug>/`.** |

---

## 2. Token-Efficient Read Protocol (HARD RULES)

1. **Session startup (constant $O(1)$ budget):** Read **only** `_generated/views/bootstrap-executor.md` (or run `node tools/brepo.js bootstrap --profile executor`). Do **not** load full `INDEX.md` at startup.
2. **Project work:** Run `node tools/brepo.js project brief <slug>` (~500–800 tokens) instead of scanning folders.
3. **On-demand search:** Use `node tools/brepo.js query search "<terms>"` or `brepo_search` MCP tool.
4. **FORBIDDEN files for AI:** Never read `brain-data.js`, `_generated/indexes/search-index.json`, `_generated/indexes/embeddings.json`, or bulk-scan `projects/`.

---

## 3. Multi-Device & Project Commands

```bash
node tools/brepo.js sync                                      # pull --rebase, read-only project sync, rebuild, lint, commit, push
node tools/brepo.js device add --id pc-home --projects-root "/path/to/MyBrepo/projects"
node tools/brepo.js project discover --from "/path/to/code-folder" # read-only scan -> factory/discovery/report.md
node tools/brepo.js project new <slug> --category software --ownership personal --title "..." --summary "..."
node tools/brepo.js project sync [slug]                       # read-only Git or file activity -> factory/activity/<device>.json
node tools/brepo.js project brief <slug>                      # ~500-800 token focused context
node tools/brepo.js project schedule --days 14                # combined appointments, deadlines & due todos
```

---

## 4. Role-Decoupled Write & Security Protocol

- **Personal Mode (Owner, trusted only):** `remember`, `note`, `forget`. **`trust: external` is strictly blocked from `remember`.**
- **Factory Loop:** `capture signal|event` → `curate scan|sleep-pack` (`<untrusted_source_data>` boundary) → `propose create` (`ops >= 1`, SHA-256 `content_hash`) → `review approve|reject` (**no self-approval**) → `publish --yes --rebuild`.
- **Flexible Privacy (`factory/schema/privacy.yaml`):**
  - `office` defaults to `privacy_mode: minimal` (counts/dates/branch only; no commit messages or filenames) and `commercial: omit`.
  - `commercial` & `contact` are excluded from `bootstrap` and masked in the UI.
- **Zero-Secret Policy:** Never commit API keys, tokens, passwords, or private keys (`lint --strict` scans tracked planes and enforces `<= 512 KB` text-only limits).
- **Zero-Intrusion Guarantee:** Brepo never writes `.brepo/`, notes, or configs inside any folder under `projects/`.
