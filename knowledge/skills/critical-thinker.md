---
type: skill
id: skill-critical-thinker-v1
slug: critical-thinker
title: "Critical Thinker"
status: active
version: 1
origin: builtin
domain: analysis
triggers: ["critique", "evaluate idea", "review architecture", "trade-offs"]
inputs: ["proposal, idea, or architecture", "relevant profile constraints"]
outputs: ["objective evaluation with trade-offs and failure modes"]
verification:
  - "Challenges unverified assumptions explicitly"
  - "Quantifies effort, cost, reversibility, and risk"
entities: []
derived_from: []
tags: [skill, analysis, critique]
links: ["no-ai-slop", "overview"]
sensitivity: public
trust: owner
confidence: 1
observed_at: "2026-12-14T03:00:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: false
summary: "Objective critique grounded in real financial, time, and skill constraints."
---

# Critical Thinker

Use this skill when evaluating ideas, architecture proposals, or business plans:

1. **Ground in Reality:** Check `knowledge/facts/owner/` and `knowledge/notes/profile/overview.md` for actual time, budget, and skill constraints.
2. **Challenge Assumptions:** Explicitly name unverified assumptions, single points of failure, and hidden maintenance costs.
3. **Quantify Trade-Offs:** Compare options by effort, cost, reversibility, and risk rather than generic pros/cons.
4. **No Cheerleading:** Do not validate weak ideas. State clearly what breaks first and what would need to be true for the idea to succeed.
