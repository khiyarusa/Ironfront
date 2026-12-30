# Stage 02 — Combat/occupation, economy and diplomacy on the map

Merged stage (Amin order 2026-12-30: 60 stages merged into 20). Covers former stages 06, 07, 08. Bigger stage, same scope, still one verifiable evidence row: pushed commit + green CI + PROGRESS evidence + fa/en desktop+mobile screenshots + weak-phone perf numbers.

FIRST SLICE: stages 00–03 on the FULL real world map (all countries and provinces, roads, rail, seas, straits, ports, air corridors, terrain, points, country status). After stage 03: HARD STOP for Amin visual approval. Stage 04+ is forbidden before his explicit approval.

### Part: Combat and gradual occupation; battle bar, casualties, retreat, resistance

### Goal
Deliver: Combat and gradual occupation; battle bar, casualties, retreat, resistance. Map-first, Persian-first, weak-phone performance gate applies.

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
7. Screenshots desktop+mobile fa/en committed under screenshots/stage-02/.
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

### Skills/tools for this stage
docs/02-map-and-world-data.md, docs/09-ui-ux-map-first.md, docs/10-tech-architecture.md,
docs/11-performance-weak-phones.md, docs/13-testing-and-contracts.md; Rust, Svelte, Canvas/WebGL,
WebSocket, SQLite, Playwright. Building agent: DeepSeek V4.1 Flash 1214 High, no subagents, on Moz4.
Never read binary files into context.

### Part: Economy: money/industry/manpower/oil-food, build on province, queues

### Goal
Deliver: Economy: money/industry/manpower/oil-food, build on province, queues. Map-first, Persian-first, weak-phone performance gate applies.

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
7. Screenshots desktop+mobile fa/en committed under screenshots/stage-02/.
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

### Skills/tools for this stage
docs/02-map-and-world-data.md, docs/09-ui-ux-map-first.md, docs/10-tech-architecture.md,
docs/11-performance-weak-phones.md, docs/13-testing-and-contracts.md; Rust, Svelte, Canvas/WebGL,
WebSocket, SQLite, Playwright. Building agent: DeepSeek V4.1 Flash 1214 High, no subagents, on Moz4.
Never read binary files into context.

### Part: Diplomacy slice: war, peace with province division, alliance; slice polish + screenshots

### Goal
Deliver: Diplomacy slice: war, peace with province division, alliance; slice polish + screenshots. Map-first, Persian-first, weak-phone performance gate applies.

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
7. Screenshots desktop+mobile fa/en committed under screenshots/stage-02/.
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

### Skills/tools for this stage
docs/02-map-and-world-data.md, docs/09-ui-ux-map-first.md, docs/10-tech-architecture.md,
docs/11-performance-weak-phones.md, docs/13-testing-and-contracts.md; Rust, Svelte, Canvas/WebGL,
WebSocket, SQLite, Playwright. Building agent: DeepSeek V4.1 Flash 1214 High, no subagents, on Moz4.
Never read binary files into context.
