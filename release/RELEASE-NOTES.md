# Ironfront v1.0.0

One shared realtime world map. Pick a country, build, draw battle plans, fight, ally, trade, negotiate peace — against real players and AI countries.

## Highlights
- **Fully realtime, never turn-based.** Battles emerge from troop contact along borders; there is no turn or battle-roll state in the protocol.
- **HOI4-style frontlines + graphical battle plans:** living front lines, stances (hold/advance/push/fallback/reserve), auto gap-fill, offensive/fallback/encirclement arrows drawn on the map, planning bonus, encirclement pockets with shrinking supply rings.
- **Full real world:** 258 countries, 4,596 provinces, 7,325 cities, 17 straits, 1,081 ports, 893 airports, 156 strategic points. Dynamic borders; zoom-dependent labels; faint zoom-adaptive province borders.
- **Simple play:** pick country, build, move/attack/plan, basic diplomacy. Three main choices per card; mobile bottom sheet never covers the map.
- **Deep systems under the surface:** AI personalities and betrayal memory, fog of war with last-known contacts, supply/logistics and cut-off pockets, navy/straits/blockades, air corridors/SEAD/strategic bombing, missiles/air defence, tech tree, deep buildings and infrastructure (highways, rail, bridges, canals, shipyards), war weariness/refugees, trade/sanctions/oil-food-goods markets and war economy, occupation governance, world events and climate disasters, generals/veterancy, special forces/covert ops, amphibious landings, deep peace treaties (reparations, DMZ, guarantees), espionage/intel, nuclear late game with backlash and deterrence, chat with moderation, rankings/medals/profile/season history, replay from order log, admin/audit tools.
- **Weak-phone gate:** full world map under gzip 1536 KB, first paint under 2 s on throttled 4G, ≥30 fps, JS heap under 60 MB (measured every stage; latest perf numbers in PROGRESS.md).
- **PWA:** installable manifest + PNG icons, offline shell + runtime cache, update flow, sound toggle, day/night terminator, color-blind palette, reduced motion, keyboard map controls.
- **fa/en:** Persian-first RTL with English LTR toggle; fa/en dictionaries have matching 363 keys (`scripts/check_i18n.mjs`).

## Beta season and fixes
See `docs/19-beta-feedback.md` for the closed-beta dry-run, honest limits (scripted clients, not a public player cohort), feedback items and fixes.

## Quality evidence
- Rust unit + property tests: 43/43 including doc-05 realtime/frontline/plan invariants, fog, economy, replay determinism; `cargo test --release`.
- End-to-end: 148 checks (`scripts/e2e.mjs`) covering API, WebSocket orders/deltas, realtime plans, navy/air/missiles, tech, world events, espionage, nuclear, replay, admin, security headers, PWA, fa/en UI, mobile sheet.
- Perf: `scripts/perf.mjs` weak-phone gate. Load: `scripts/load-test.mjs`. Security: `scripts/security-audit.mjs`. Data: `scripts/refresh-world.mjs`.

## Deploy (Moz4)
See `docs/18-beta-runbook.md`. Build server + client, copy `deploy/ironfront.service`, `deploy/ironfront.env.example` and `deploy/logrotate-ironfront`, set a long `IRONFRONT_ADMIN_TOKEN`, run healthcheck and schedule `scripts/backup.sh`.

## Unsigned artifacts
No code signing or notarization. Check `release/SHA256SUMS` and `release/UNSIGNED.md`.
