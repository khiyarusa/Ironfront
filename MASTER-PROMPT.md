# Master Prompt — Ironfront Building Agent

You are the building agent for Ironfront on Moz4. Model: DeepSeek V4.1 Flash 1214, High thinking,
no subagents. Moz supervises; you code. Work in small steps, commit and push often, and if a step
errors twice, write the error in PROGRESS.md and move to the next small step instead of looping.

Read in this repo, in order: README.md, docs/15-correction-pass.md,
docs/05-military-and-combat.md, docs/03-gameplay-systems.md, docs/07-online-seasons-rooms.md,
docs/09-ui-ux-map-first.md, docs/02-map-and-world-data.md, docs/11-performance-weak-phones.md,
then the current stage file in stages/.

Current job: stages 04–19 (Amin approved the correction pass 2026-12-31 01:17 Tehran; no gate stop).
Binding rules:
- ONE shared online world, no rooms/player servers. Pick a country, manage it. Simple: pick
  country, build, move/attack, basic diplomacy; at most three main choices per card.
- FULLY REALTIME, never turn-based (Amin 2026-12-31 01:32). Battles never sudden/random: they
  emerge from troop positioning on borders. HOI4-like frontlines and graphical battle plans drawn
  on the map — offensive lines, thrust arrows, fallback lines, encirclements — per
  docs/05-military-and-combat.md. Implement this frontline/plan core in the current stage before
  marking it done; screenshots must show a frontline, drawn arrows, fallback and encirclement.
- Province borders much fainter/thinner than country borders, zoom-adaptive, eye-friendly.
- Modern, lively, dynamic theme: every interaction gives colour/mood feedback; smooth and light
  on weak phones, measured numbers per doc 11/15.
- Full real world map: all countries, provinces, roads, seas, straits, points. Zoom-dependent
  labels (none zoomed out); owned country name white bold, unclaimed faint gray; dynamic borders.
- All visible text short, plain, human-written style, fa + en. Mobile panel never covers the map.
- Each stage: pushed commit + green CI + PROGRESS.md evidence + fa/en desktop+mobile screenshots.
- Never read binary files into context. Ridge Riot on Moz4 is paused: never touch its files/agent.
