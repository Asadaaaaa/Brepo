---
type: project
id: proj-video-intro-series
slug: video-intro-series
title: "Product Walkthrough Video Series (Sample)"
summary: "Sample 3-episode short-form video editing and content series demonstrating non-Git media project tracking."
category: video
ownership: client
status: active
priority: P1
sensitivity: private
folder: "video-intro-series"
external_links:
  repo: null
  docs: null
  design: null
  board: null
tools_stack: [Premiere Pro, After Effects, Markdown]
tags: [project, video, content, sample]
stakeholders:
  - role: client
    name: "Studio Contoh (Sample)"
    entity_id: null
commercial:
  pricing: 4500000
  currency: IDR
  billing_model: milestone
  payment_status: dp-paid
schedule:
  start_date: "2026-12-20"
  target_date: "2027-01-08"
  next_milestone: "Episode 1 Rough Cut Review"
appointments:
  - title: "Rough Cut Review — Episode 1"
    at: "2026-12-30T15:00:00+07:00"
    with: "Studio Contoh"
    location: "Google Meet"
    status: scheduled
todos:
  - id: T-01
    title: "Finalize storyboard & VO timing for Ep 1"
    status: done
    priority: P1
    due: "2026-12-24"
    assignee: owner
  - id: T-02
    title: "Color grade & export Ep 1 draft (1080p)"
    status: open
    priority: P1
    due: "2026-12-29"
    assignee: owner
artifacts:
  - path: "renders/ep01-rough.mp4"
    kind: video
    modified: "2026-12-24"
privacy_mode: standard
updated: "2026-12-25"
---

# Product Walkthrough Video Series (Sample)

Public-safe sample showing how **video editing** and **client** projects track storyboards, review appointments, masked commercial pricing (`sensitivity: private`), and binary render artifacts without copying large `.mp4`/`.prproj` files into Git.
