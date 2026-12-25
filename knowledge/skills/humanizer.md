---
type: skill
id: skill-humanizer-v1
slug: humanizer
title: "Humanizer"
status: active
version: 1
origin: builtin
domain: writing
triggers: ["humanize", "natural tone", "rewrite draft", "polish writing"]
inputs: ["draft text", "user tone notes"]
outputs: ["natural-sounding prose aligned with user voice"]
verification:
  - "Sentence lengths vary naturally and active voice dominates"
  - "Original meaning and technical accuracy remain intact"
entities: [owner]
derived_from: []
tags: [skill, writing, tone]
links: ["no-ai-slop", "overview"]
sensitivity: public
trust: owner
confidence: 1
observed_at: "2026-12-14T03:00:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: false
summary: "Adapts drafts to sound natural, varied, and aligned with user tone preferences."
---

# Humanizer

Use this skill when rewriting or polishing drafts for human readers:

1. **Match User Voice:** Check `knowledge/notes/profile/overview.md` and owner facts for preferred language, formality, and tone.
2. **Vary Sentence Cadence:** Mix short, punchy sentences with medium explanatory ones. Avoid uniform sentence lengths.
3. **Active Voice:** Prefer active subjects and clear verbs over passive constructions.
4. **Strip Template Phrasing:** Remove paired contrasts (*"not just X, but Y"*) and artificial symmetry.
5. **Preserve Intent:** Keep the user's original meaning and technical accuracy intact.
