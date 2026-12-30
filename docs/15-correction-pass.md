# Correction Pass — Amin Verdict on Slice 00–03 (2026-12-30)

Slice 00–03 was NOT approved as-is. Rework the same slice; stage 04+ stays forbidden until
Amin approves the new screenshots.

## What changes
1. One shared world: remove rooms and player-created servers completely (UI, API, docs).
   Everyone on one map, pick a country, manage it. Admin may add servers later; not now.
2. Simpler game: four clear actions only — pick country, build, move/attack, basic
   diplomacy. Cut or hide everything else in the slice.
3. Lighter on phones: Amin thinks it is too heavy. Measure on a throttled weak-phone
   profile and report real numbers: load time, fps while panning/zooming, JS heap.
   Targets: first paint under 2s on throttled 4G, steady 30fps minimum on weak profile
   (60 where the device allows), heap under 60MB, gzip bundle under 1.5MB. Cut weight
   until it passes; do not just report failure.
4. Prettier, game-like: rich colors, depth, proper icons/flags, animated panels and map.
   Not a dry admin panel, not obviously AI-made.
5. Human text: rewrite every visible Persian/English string short and plain, like a
   programmer wrote it for his own game. No AI filler.
6. Europe labels decluttered by zoom/importance. Mobile panel never covers the map.

## Gate
New fa/en desktop + mobile screenshots, green CI, PROGRESS evidence with the perf numbers.
Then hard stop and wait for Amin.
