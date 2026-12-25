# Brepo v2.1 — Universal Projects Hub & Knowledge Factory

**Brepo** (*Brain + Repo*) is a zero-server, multi-device, AI-agnostic **Second Brain, Knowledge Factory & Universal Projects Hub** built with 100% vanilla HTML, CSS, JavaScript, and zero-dependency Node.js/Bun tooling.

Clone it into your private GitHub repository to synchronize memory, projects, clients, stakeholders, schedules, and todos across multiple devices—without ever writing Brepo files into your project repositories.

## Core Principles

- **Zero-Intrusion Workspaces:** Brepo never creates `.brepo/` or personal notes inside `projects/<slug>/` (whether personal, office, client, team, or academic). All dossiers live in `knowledge/projects/<slug>/`, linked via read-only Git or file-activity sync.
- **Multi-Device Ready:** No required `local-only/` folder. Device mappings live in `factory/schema/devices.yaml`, per-device activity lives in `factory/activity/<device>.json`, entities are split one-per-file (`knowledge/entities/<id>.md`), and `generated_policy: local` prevents derived-file merge conflicts across devices.
- **Multi-Discipline Projects:** Supports `software` (mini/experiment vs app/office/client), `business`, `team-lead`, `content`, `video`, `design`, `academic` (skripsi/thesis), `archive`, `scratch`, and `other` with adaptive docs (mini projects have `project.md` only).
- **Flexible Privacy (`factory/schema/privacy.yaml`):** `office` defaults to `privacy_mode: minimal` (counts/dates/branch only; no commit messages or filenames) and `commercial: omit`. Pricing is masked in the UI and excluded from bootstrap and bulk Context Cart.
- **Token-Efficient Startup:** Agents read `_generated/views/bootstrap-executor.md` (~600–1,250 tokens, constant $O(1)$) and `project brief <slug>` (~500–800 tokens). `INDEX.md` is capped at 6,000 chars, and `.aiignore`/`.geminiignore` block `brain-data.js` and `search-index.json`.

## Quick Start

```bash
# 1. On each device: register device & run full sync (builds local UI/indexes + read-only project sync)
node tools/brepo.js device add --id pc-home --projects-root "/path/to/MyBrepo/projects"
node tools/brepo.js sync --setup

# 2. Create or discover multi-discipline projects (zero files written inside projects/)
node tools/brepo.js project new my-video --category video --ownership personal --priority P1 --title "Walkthrough Video" --summary "3-part video series."
node tools/brepo.js project discover --from "/path/to/code-folder"
node tools/brepo.js project import --apply
node tools/brepo.js project sync
node tools/brepo.js project brief brepo
node tools/brepo.js project schedule --days 14

# 3. Personal Memory Mode (trusted writes; trust: external blocked)
node tools/brepo.js remember --entity owner --predicate city --value "Jakarta" --pinned --entity-kind person
node tools/brepo.js forget --entity owner --predicate city --reason "Moved"

# 4. Verify & test
node build.js
node tools/brepo.js lint --strict
node --test tests/eval/*.test.js
```

## Five-Tab Zero-Server UI (`index.html` via `file://`)

- **Brain:** Canvas 2D force-directed graph with plane, group, lineage, supersedes, Factory, and `As-Of` filters.
- **Projects:** KPI strip, multi-discipline filters, Git/non-Git activity, `held_on` devices, masked pricing, unified **Schedule**, **People**, and **New Project Composer**.
- **Factory:** Signal/proposal queue, Timeline, Health/Lint status, Entities (`As-Of`), and Quick Command Composer.
- **Explore:** **BM25 Search** (`Notes`/`Sources`/`type`/`trust`/`As-Of`) + **4-Plane Files** tree.
- **Context:** Manual Cart (excludes `private` & `commercial`), **Bootstrap** budget preview, and **Sleep Pack** (`<untrusted_source_data>`).

## Stdio MCP Server (`tools/brepo-mcp.js`)

Exposes **16 tools** (11 read-only under `--read-only`, blocking `brepo_remember`, `brepo_forget`, `brepo_note`, `brepo_capture_signal`, `brepo_project_new`) and **4 resources** (`brepo://dashboard`, `brepo://bootstrap/personal`, `brepo://catalog`, `brepo://factory-queue`).
