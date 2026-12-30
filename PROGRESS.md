# PROGRESS — Ironfront

Stage done = pushed commit + green CI + evidence row here + fa/en desktop+mobile screenshots + perf numbers.

Perf profile for all rows: mobile 390×844 dpr2, 4G 4Mbps / 80ms RTT, CPU 4× throttle (`scripts/perf.mjs`).
Correction targets (doc 15): first paint < 2000 ms, ≥ 30 fps pan/zoom, JS heap < 60 MB, gzip payload < 1536 KB.

## Correction pass 2026-12-30 (slice 00–03 rework for Amin approval)

Code commits: `f57a1cb` (one shared world, lighter map, dynamic borders, human text, fresh screenshots) and `e030f5a` (first-paint `meta-base.json` split for weak phones).
CI: green run [52842758979](https://github.com/khiyarusa/Ironfront/actions/runs/52842758979) (verify all green: world data, Rust tests 8/8, client check/build 0 errors, E2E 46/46, weak-phone perf gate).

- **One shared world:** rooms, private codes, seasonal servers and player-created servers are gone from UI, API and data. `/api/rooms` returns 404; players pick one country on the one persistent shared map.
- **Simple play:** four actions only — pick country, build, move/attack, basic diplomacy. Every card has at most 3 main choices. Ranking clutter removed; text rewritten short and plain in fa/en.
- **Weak-phone perf (CI run 52842758979):** gzip payload **1442.7 KB** (< 1536), first map paint **772 ms** (< 2000), pan/zoom **55.0 fps** (≥ 30), JS heap **19.6 MB** (< 60). Local repeated runs: gzip 1446.9 KB, first paint 1149–1314 ms after split (1726 ms cold start), 39.0–42.6 fps, heap 13.6–19.6 MB.
- **Map labels:** zoomed out = 0 labels at ppd 3.76 desktop / 1.02 mobile; zoomed in = owned country white bold + unclaimed faint gray (desktop 1 owned + 63 unclaimed, mobile 1 owned + 25 unclaimed at ppd 15 / 11).
- **Dynamic borders:** map fills provinces by current controller, occupation hatch for owner ≠ controller, pulsing war fronts, capture ring, and a full province signature check so any control change redraws live. Conquest evidence: Sharur (pid 287) controller changed 63 → 92 (Azerbaijan → Iran) via real WS war + attack order; before/after screenshots and `screenshots/correction/checks.json`.
- **Mobile sheet:** 390×844 sheet is 374×156 px at y=680 (map ~80% visible), closes in one tap; desktop + mobile fa/en screenshots in `screenshots/correction/` and refreshed `screenshots/stage-00..03/`.
- **Full world kept:** 258 countries, 4596 provinces, 7325 cities, 17 straits, 1081 ports, 893 airports, 156 curated points.

| Stage | Title | Commit | CI | Evidence | Perf |
|---|---|---|---|---|---|
| 00 | Skeleton, full-world data pipeline, map renderer | f57a1cb + e030f5a | [green run 52842758979](https://github.com/khiyarusa/Ironfront/actions/runs/52842758979) | [screenshots/stage-00](screenshots/stage-00) + [correction/zoomed-out-*](screenshots/correction) (desktop+mobile fa/en, zero labels); 258 countries, 4596 provinces, 7325 cities, 17 straits, 1081 ports, 893 airports, 156 curated points; `data/PROVENANCE.md`, `data/BORDERS.md` | CI: 1442.7 KB gzip (<1536), first paint 772 ms (<2000), 55.0 fps, heap 19.6 MB (<60); local: 1149–1314 ms, 39–42.6 fps |
| 01 | Labels/RTL shell, real country status, movement graphs, army stacks | f57a1cb + e030f5a | [green run 52842758979](https://github.com/khiyarusa/Ironfront/actions/runs/52842758979) | [screenshots/stage-01](screenshots/stage-01) + [correction/zoomed-in-labels-*](screenshots/correction) (owned white bold, unclaimed gray; fa RTL first + en LTR toggle; fa/en search & fly-to; moving units) | CI: 1442.7 KB gzip, first paint 772 ms, 55.0 fps, heap 19.6 MB |
| 02 | Combat/occupation, economy, diplomacy on the map | f57a1cb + e030f5a | [green run 52842758979](https://github.com/khiyarusa/Ironfront/actions/runs/52842758979) | [screenshots/stage-02](screenshots/stage-02) + [correction/dynamic-border-*](screenshots/correction) (real conquest pid 287 controller 63→92, before/after fa/en desktop+mobile); build/recruit queues, move/attack, war/peace/alliance | CI: 1442.7 KB gzip, 55.0 fps, heap 19.6 MB |
| 03 | Accounts, one shared world, simple play — first slice polish, HARD STOP | f57a1cb + e030f5a | [green run 52842758979](https://github.com/khiyarusa/Ironfront/actions/runs/52842758979) | [screenshots/stage-03](screenshots/stage-03) + [correction/mobile-panel-*](screenshots/correction) (auth fa/en desktop+mobile, one shared world, mobile bottom sheet 156 px leaving map visible); E2E 46/46 (`scripts/e2e.mjs`), rooms API 404 | CI: 1442.7 KB gzip, first paint 772 ms, 55.0 fps, heap 19.6 MB |
| 04 | AI countries, fog, supply + realtime frontlines/battle plans core | f1824ed + b7d326a + f26dfa5 + 0a03899 + 369c810 | [green run 52854623810](https://github.com/khiyarusa/Ironfront/actions/runs/52854623810) | [screenshots/stage-04](screenshots/stage-04) (frontline, offensive arrows, fallback, encirclement pocket; fa/en desktop+mobile; `checks.json`); Rust 18/18 tests incl. doc05 properties (no battle without contact, frontline covers flips, pocket ring/supply monotonic, plan non-teleport replay); E2E 56/56 incl. WS plan execute/pause, no turn state, UI draw/cancel plan, layers | CI: 1456.1 KB gzip (<1536), first paint 1344 ms (<2000), 37.6 fps, heap 18.4 MB (<60); local same |

First slice 00–03: HARD STOP after stage 03 was approved by Amin 2026-12-31 01:17 Tehran; stages 04–19 continue without gate stop.
Stage 04 includes Amin's binding realtime frontline/battle-plan core (docs/05): living front lines, army stances/auto-spread, planning arrows, fallback, encirclement pockets; no turn state and no battle without units in contact.
