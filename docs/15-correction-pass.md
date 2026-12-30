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

## Map labels and borders (Amin addendum 2026-12-30 23:01)
- Labels are zoom-dependent: zoomed out, NO country labels at all, just the clean living
  map. Labels appear only as you zoom in, sized by zoom; in dense Europe they stay small.
- A country name is white and bold only when a player has taken/owns that country.
  An unclaimed country name is faint gray, as if empty, waiting for a player.
- Borders are dynamic: they shift with wars, conquest, occupation and troop positions.
  The map always shows current control, not static real-world borders. When provinces
  change hands, the country shape and border on the map change with them, live.
- The game is very complete and epic in scope, but still simple to play and light on
  weak phones. Completeness lives under the surface; the player's actions stay few.


## Amin approval + note — 2026-12-31 01:17 Tehran
Correction pass APPROVED. Continue stages 04-19.
- Province borders: MUCH fainter/thinner than country borders; zoom-adaptive — invisible zoomed out, fade in only when zoomed in; extra faint where provinces are small/dense; eye-friendly, never a harsh web of lines. Country borders stay clear and dynamic.
- Overall theme: modern, lively, dynamic, optimized. Every interaction gives color/mood feedback (hover/select/attack/build/diplomacy states animate smoothly), alive map and panels, light and smooth on weak phones. Simple stays simple.
