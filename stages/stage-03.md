# Stage 03 — Accounts, one shared world, first slice polish, HARD STOP

Merged stage (Amin order 2026-12-30: 60 stages merged into 20). Covers former stages 09, 10, 11. Bigger stage, same scope, still one verifiable evidence row: pushed commit + green CI + PROGRESS evidence + fa/en desktop+mobile screenshots + weak-phone perf numbers.

FIRST SLICE: stages 00–03 on the FULL real world map (all countries and provinces, roads, rail, seas, straits, ports, air corridors, terrain, points, country status). After stage 03: HARD STOP for Amin visual approval. Stage 04+ is forbidden before his explicit approval.

### Part: Accounts, auth, sessions, guest spectate

### Goal
Deliver: Accounts, auth, sessions, guest spectate. Map-first, Persian-first, weak-phone performance gate applies.

First-slice rule: the FULL real world map (all countries and provinces) is present from stage 00 onward; systems are proven on the full map with 2 live players + AI countries. A regional map anywhere is a defect.

### Context
Read README.md, docs/01-vision.md, docs/02-map-and-world-data.md and the docs named in Skills/tools
below before coding. The map is the game; no text-list substitute for a map feature.
Full world always: all countries, provinces, roads, seas, straits, ports and points.

### Tasks
1. Design note in this stage file's PR/commit: data model, protocol messages, UI on map, perf impact.
2. Implement server logic in Rust with requires/ensures contracts (doc 13); client in TypeScript/Svelte
   for rendering/UI only — no game truth on client.
3. Map visualization for everything this stage adds: layer, icons, labels by zoom, animation cheap.
4. Persian strings first, English second; RTL checked; no vertical text.
5. Tests: unit + property-based for core logic; Playwright map interaction fa/en where UI changes.
6. Performance measurement on throttled weak-phone profile; record numbers in PROGRESS.md.
7. Screenshots desktop+mobile fa/en committed under screenshots/stage-03/.
8. Update PROGRESS.md row with commit, CI run, evidence links, perf numbers.

### Requires / Ensures (contracts)
- Requires: previous stage evidence green in PROGRESS.md; no red CI on main.
- Ensures: server authoritative; fog never leaks hidden truth; resources never negative;
  units never teleport (path exists in road/sea/air graph); delta state equals snapshot state;
  full-world map still renders within perf budget (doc 11).

### Property-based tests
- Random orders never crash server or create negative resources/illegal ownership.
- Replay of order log reproduces state hash for this stage's systems.
- Adjacency/path invariants hold for all provinces, straits and sea zones touched.

### Evidence required to call this stage done
Pushed commit + green CI + PROGRESS.md row + fa/en desktop+mobile screenshots + perf numbers.
Agent claim alone is never evidence. Moz verifies the real artifact.


### HARD STOP
After stage 03 evidence is pushed, STOP. Do not start stage 04 or later until Amin explicitly approves the slice screenshots (desktop+mobile, fa/en). Fixing slice defects ordered by Moz/Khiyar is allowed; new systems are not.

### Skills/tools for this stage
docs/02-map-and-world-data.md, docs/09-ui-ux-map-first.md, docs/10-tech-architecture.md,
docs/11-performance-weak-phones.md, docs/13-testing-and-contracts.md; Rust, Svelte, Canvas/WebGL,
WebSocket, SQLite, Playwright. Building agent: DeepSeek V4.1 Flash 1214 High, no subagents, on Moz4.
Never read binary files into context.

### Part: One shared world lifecycle: pick country, persistent world, admin-only reset later

### Goal
Deliver: One shared online world where every player picks a country on the same map and the world keeps running whether they are online or not. No player-created rooms or servers. Map-first, Persian-first, weak-phone performance gate applies.

### Context
Read README.md, docs/01-vision.md, docs/02-map-and-world-data.md, docs/07-online-seasons-rooms.md and
docs/15-correction-pass.md. One world, one map, one server. Admin may add more worlds later; no such UI now.

### Tasks
1. Design note in this PR/commit: shared world state, pick flow, protocol, UI, perf impact.
2. Server owns the shared world; client only renders and sends orders.
3. Picking a country takes it from AI and joins the same map immediately.
4. Persian strings first, English second; RTL checked; short plain text.
5. Tests: API/WS single-world flow, double-pick rejected, rooms API absent, fog intact.
6. Performance measurement on throttled weak-phone profile; record numbers in PROGRESS.md.
7. Screenshots desktop+mobile fa/en committed under screenshots/stage-03/.
8. Update PROGRESS.md row with commit, CI run, evidence links, perf numbers.

### Requires / Ensures (contracts)
- Requires: previous stage evidence green in PROGRESS.md; no red CI on main.
- Ensures: server authoritative; one shared world; no room/server creation UI or API; fog never leaks hidden truth; resources never negative; delta state equals snapshot state.

### Property-based tests
- Random orders never crash server or create negative resources/illegal ownership.
- Replay of order log reproduces state hash for this stage's systems.

### Evidence required to call this stage done
Pushed commit + green CI + PROGRESS.md row + fa/en desktop+mobile screenshots + perf numbers.
Agent claim alone is never evidence. Moz verifies the real artifact.

### HARD STOP
After stage 03 evidence is pushed, STOP. Do not start stage 04 or later until Amin explicitly approves the slice screenshots (desktop+mobile, fa/en). Fixing slice defects ordered by Moz/Khiyar is allowed; new systems are not.

### Skills/tools for this stage
docs/02-map-and-world-data.md, docs/07-online-seasons-rooms.md, docs/09-ui-ux-map-first.md,
docs/10-tech-architecture.md, docs/11-performance-weak-phones.md, docs/13-testing-and-contracts.md;
Rust, Svelte, Canvas/WebGL, WebSocket, SQLite, Playwright. Building agent: DeepSeek V4.1 Flash 1214 High, no subagents, on Moz4.
Never read binary files into context.

### Part: Single shared world client flow: login, pick country, simple play

### Goal
Deliver: Simple client flow on one shared map: account, pick a country, build, move/attack, basic diplomacy. Cut everything else from the slice. Map-first, Persian-first, weak-phone performance gate applies.

### Context
Read docs/09-ui-ux-map-first.md and docs/15-correction-pass.md before coding. At most three main choices per card. Mobile panel is a bottom sheet that leaves most of the map visible and closes with one tap.

### Tasks
1. Design note in this PR/commit: flow, card limits, mobile sheet, text, perf impact.
2. Pick country, build, move/attack, basic diplomacy only.
3. Map labels zoom-dependent; owned white bold, unclaimed faint gray; borders follow current control.
4. Persian strings first, English second; short plain human text.
5. Playwright fa/en desktop+mobile flow and perf gate.
6. Performance measurement on throttled weak-phone profile; record numbers in PROGRESS.md.
7. Screenshots desktop+mobile fa/en committed under screenshots/stage-03/.
8. Update PROGRESS.md row with commit, CI run, evidence links, perf numbers.

### Requires / Ensures (contracts)
- Requires: previous stage evidence green in PROGRESS.md; no red CI on main.
- Ensures: server authoritative; full-world map renders; one shared world; no room/server UI; mobile sheet never covers most of map; delta state equals snapshot state.

### Evidence required to call this stage done
Pushed commit + green CI + PROGRESS.md row + fa/en desktop+mobile screenshots + perf numbers.
Agent claim alone is never evidence. Moz verifies the real artifact.

### Skills/tools for this stage
docs/02-map-and-world-data.md, docs/07-online-seasons-rooms.md, docs/09-ui-ux-map-first.md,
docs/11-performance-weak-phones.md, docs/13-testing-and-contracts.md; Rust, Svelte, Canvas/WebGL,
WebSocket, SQLite, Playwright. Building agent: DeepSeek V4.1 Flash 1214 High, no subagents, on Moz4.
Never read binary files into context.
