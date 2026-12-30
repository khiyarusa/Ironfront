# PROGRESS — Ironfront

Stage done = pushed commit + green CI + evidence row here + fa/en desktop+mobile screenshots + perf numbers.

Perf profile for all rows: mobile 390×844 dpr2, 4G 4Mbps / 80ms RTT, CPU 4× throttle (`scripts/perf.mjs`).

| Stage | Title | Commit | CI | Evidence | Perf |
|---|---|---|---|---|---|
| 00 | Skeleton, full-world data pipeline, map renderer | c7bce3b | [green run 52820475062](https://github.com/khiyarusa/Ironfront/actions/runs/52820475062) | [screenshots/stage-00](screenshots/stage-00) (desktop+mobile fa/en); 258 countries, 4596 provinces, 7325 cities, 17 straits, 1081 ports, 893 airports, 156 curated points, 10,740 land / 10,886 road / 2,719 rail / 1,192 air / 683 sea edges; `data/PROVENANCE.md`, `data/BORDERS.md`, `data/straits.json`, `data/curated_points.json` | local 18:32 run: payload 3430.2 KB gzip (< 6144), first paint 1807 ms (< 2500), 43.3 fps, avg 23.11 ms, p95 66.6 ms, heap 31.6 MB (< 250); CI run: payload 3419.1 KB gzip, first paint 1434 ms, 54.8 fps, heap 24.8 MB |
| 01 | Labels/RTL shell, real country status, movement graphs, army stacks | c7bce3b | [green run 52820475062](https://github.com/khiyarusa/Ironfront/actions/runs/52820475062) | [screenshots/stage-01](screenshots/stage-01) (desktop+mobile fa/en); fa RTL first + en LTR toggle, fa/en search & fly-to, country/province status + resources, roads/rail/sea/air graphs, visible moving army stacks | payload 3419.1 KB gzip; first paint 1434 ms; 54.8 fps; heap 24.8 MB (CI) |
| 02 | Combat/occupation, economy, diplomacy on the map | c7bce3b | [green run 52820475062](https://github.com/khiyarusa/Ironfront/actions/runs/52820475062) | [screenshots/stage-02](screenshots/stage-02) (desktop+mobile fa/en); battle bar/casualties/retreat/resistance, money/industry/manpower/oil/food + build queues, war/peace province transfer/alliance; Rust tests cover proptest random orders, replay state hash, fog, delta==snapshot | payload 3419.1 KB gzip; 54.8 fps; heap 24.8 MB (CI) |
| 03 | Accounts, seasonal servers, quick rooms — slice polish, HARD STOP | c7bce3b | [green run 52820475062](https://github.com/khiyarusa/Ironfront/actions/runs/52820475062) | [screenshots/stage-03](screenshots/stage-03) (desktop+mobile fa/en, plus auth modal fa/en); register/login/guest sessions, guest spectate, seasonal lifecycle (create/join/country pick/end/archive), quick rooms 2–12 with private codes and speed options; E2E 34/34 checks (`scripts/e2e.mjs`) | payload 3419.1 KB gzip; first paint 1434 ms; 54.8 fps; heap 24.8 MB (CI) |

CI fix commit (perf report path): a830737. Branch `main` CI green: check_world_data → WORLD_DATA_OK; Rust tests 8/8 (incl. proptest); client `npm run check` 0 errors + build OK; Playwright E2E 34/34 E2E_OK; weak-phone perf PERF_OK.

First slice 00–03: HARD STOP after stage 03 for Amin visual approval. No stage 04+ before that.
