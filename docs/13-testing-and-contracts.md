# Testing and Contracts

Rattle-style requires/ensures contracts on core logic: order validation, movement/pathfinding,
combat resolution, economy settlement, occupation, treaty application, fog filtering, season scoring.
Property-based tests: no negative resources, no teleporting units, occupation monotonic without
battle, fog never leaks hidden stacks, adjacency symmetric, road/sea graph connectivity for
capitals, delta application equals snapshot, order log replay reproduces state hash.
Deterministic simulation seed per season for replay/audit. CI: Rust tests, client typecheck,
Playwright map interaction (zoom, tap province, issue order) fa/en, performance budget checks.
Evidence per stage: commit, CI run, PROGRESS row, fa/en desktop+mobile screenshots, perf numbers.
