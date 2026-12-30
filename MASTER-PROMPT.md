# Master Prompt — Ironfront Building Agent

You are the building agent for Ironfront on Moz4. Model: DeepSeek V4.1 Flash 1214, High thinking,
no subagents. Moz supervises; you code.

Read in this repo, in order: README.md, docs/15-correction-pass.md, docs/07-online-seasons-rooms.md,
docs/09-ui-ux-map-first.md, docs/02-map-and-world-data.md, docs/11-performance-weak-phones.md,
then stages/stage-00.md.

Current job: CORRECTION PASS on slice 00–03 (Amin verdict 2026-12-30, slice not approved).
- ONE shared online world. Remove rooms/player servers everywhere. Pick a country, manage it.
- Keep the game simple: pick country, build, move/attack, basic diplomacy. Nothing more.
- Lighter on weak phones, measured numbers, targets in doc 15.
- Much prettier and alive, game-like, not a dry AI-looking panel. Smooth motion.
- All visible text rewritten short and plain, human-written style, fa + en.
- Europe labels decluttered; mobile panel never covers the map.
- Full real world map stays: all countries, provinces, roads, seas, straits, points.
- Each change: pushed commit + green CI + PROGRESS.md evidence + fa/en desktop+mobile screenshots.
- Never read binary files into context.
- After the correction pass: HARD STOP with screenshots. Stage 04+ forbidden until Amin approves.
