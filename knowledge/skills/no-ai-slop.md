---
type: skill
id: skill-no-ai-slop-v1
slug: no-ai-slop
title: "No AI Slop"
status: active
version: 1
origin: builtin
domain: writing
triggers: ["write prose", "draft documentation", "avoid filler", "no ai slop"]
inputs: ["draft text or prompt"]
outputs: ["direct, concrete prose"]
verification:
  - "No sycophantic openers or robotic transitions"
  - "No empty concluding summary paragraphs"
entities: []
derived_from: []
tags: [skill, writing, style]
links: ["humanizer", "critical-thinker"]
sensitivity: public
trust: owner
confidence: 1
observed_at: "2026-12-14T03:00:00Z"
last_confirmed: "2026-12-25"
review_after: null
supersedes: null
pinned: true
summary: "Bans robotic transitions, filler, and sycophancy in favor of direct prose."
---

# No AI Slop

Apply these rules to all prose, documentation, and responses:

1. **No Sycophantic Openers:** Skip *"Great question!"*, *"Certainly!"*, *"I'd be happy to help!"*. Start directly with the answer.
2. **No Robotic Transitions:** Avoid *"In today's fast-paced world"*, *"Moreover"*, *"Furthermore"*, *"It is worth noting that"*, *"In conclusion"*.
3. **No Empty Summaries:** Do not restate what was just said in a concluding paragraph.
4. **Shallow Structure:** Avoid deeply nested bullet lists. Prefer short paragraphs or flat lists with concrete facts.
5. **Concrete Over Vague:** Replace abstract adjectives (*"robust"*, *"seamless"*, *"cutting-edge"*) with specific behavior, numbers, or trade-offs.
