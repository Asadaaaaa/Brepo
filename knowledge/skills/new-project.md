---
type: skill
id: skill-new-project-v1
slug: new-project
title: "New Project — Adaptive Multi-Discipline Scaffold"
status: active
version: 1
origin: builtin
domain: projects
triggers: ["buat project baru", "new project", "mulai project", "create project", "scaffold project"]
inputs: ["category", "ownership", "title", "summary", "optional stakeholder/pricing/schedule/todos"]
outputs: ["knowledge/projects/<slug>/project.md", "adaptive docs/", "knowledge/entities/<slug>.md"]
verification:
  - "Never write .brepo/ or any Brepo file inside projects/<slug>/"
  - "Mini/experiment/scratch projects contain project.md only (no empty business-plan/srs)"
  - "Check factory/schema/privacy.yaml defaults for office (minimal/omit) and client"
entities: [brepo, owner]
derived_from: []
tags: [skill, projects, workflow]
links: ["brain-maintenance", "security-zero-secret"]
sensitivity: public
trust: owner
confidence: 1
observed_at: "2026-12-25T07:53:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: true
summary: "Guides creation of standardized, zero-intrusion dossiers for software, team-lead, content, video, design, academic, and business projects."
---

# New Project — Adaptive Multi-Discipline Scaffold

Use this skill whenever the user says *"buat project baru"* or starts any new initiative (code, mini experiment, office work, client freelance, team leadership, YouTube/content, video editing, design, or skripsi/thesis).

## Steps
1. Ask **1–2 short natural questions** only for missing essential details:
   - Category (`software`, `business`, `team-lead`, `content`, `video`, `design`, `academic`, `other`), ownership (`personal`, `office`, `client`, `team`, `academic`), and a 1-sentence summary.
   - If `business`/`client`: stakeholder name, pricing (respecting `privacy.yaml`), target date, and 2–3 initial todos.
   - If `academic`: advisor name, target defense/milestone, and initial outline tasks.
2. Run:
   ```bash
   node tools/brepo.js project new <slug> --category <cat> --ownership <own> --title "<title>" --summary "<summary>" --priority <P0-P3>
   ```
3. **Zero-Intrusion Rule:** Never create `.brepo/` or personal notes inside `projects/<slug>/`. Keep all dossiers strictly in `knowledge/projects/<slug>/`.
4. Confirm the created dossier path, adaptive docs, and first actionable todo.
