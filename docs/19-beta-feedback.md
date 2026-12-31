# Closed beta dry-run, feedback and fixes (v1.0.0)

## What was run
- A scripted closed-beta dry-run on the single shared world: multiple guest accounts picked countries, joined the same WebSocket world, chatted, issued build/recruit/diplomacy/plan orders, and the world ticked live while replay verification and snapshots ran.
- 30+ realtime ticks per stage, balance simulations (AI-vs-AI full-world seasons via `balance-sim`), 8-player WebSocket load test (`scripts/load-test.mjs`), security audit (`scripts/security-audit.mjs`), and 140+ e2e checks including fa/en desktop+mobile UI.
- Honest limit: no external public player cohort was recruited in this offline build environment; the "beta" evidence is the scripted multi-client dry-run plus all automated contracts. No claim of real-player retention is made.

## Feedback found and fixed
1. **Battle plans were not visible enough on weak zoom / planning arrows needed fill.** Fixed with arrow fill tied to planning/progress, moving chevrons, fallback dashes, encirclement ring and pocket supply ring; front pressure glow and stances rendered from server frontlines.
2. **Mobile panel and top bar crowded.** Mobile province sheet capped ≤33vh so map stays visible; panels are one-tap closable; about button hidden on narrow topbar (install/accessibility still reachable on desktop and via saved preferences; noted as a known small limitation for a future mobile overflow menu).
3. **Missing Persian/English keys for some stage 09–11 strings.** Found raw keys (`tut_0`, schedule labels) in UI; fixed fa/en dictionaries and added CI gate `scripts/check_i18n.mjs` (356/356 keys).
4. **Replay verification mismatch.** Root causes fixed: player picks are now recorded in the order log, replay applies picks at the right tick, world event ids no longer depend on unlogged event counters, and deterministic sorting was added to combat/navy/air loops. `/api/world/replay?verify=1` reproduces the exact state hash.
5. **False battles / sudden combat risk.** Enforced contact-only battles and added property tests: no battle entity without units at that province; plan execution never teleports; replay order log reproduces hash; encircled supply decays monotonically.
6. **Weak-phone FPS regression after adding overlays.** Culled frontlines to player's team only, skipped expensive range/weather/overlay layers at world zoom, guarded pocket rendering before detail load, kept JS heap < 20 MB, gzip ~1.46 MB, FPS ≥ 30 on throttled profile.
7. **Dependency audit.** Runtime dependencies (npm `--omit=dev`) have 0 advisories; dev-only toolchain advisories (esbuild/vite dev server, Playwright browser download, Svelte SSR) are documented in `screenshots/stage-17/security.json` and do not ship in the static runtime bundle.
8. **Unsigned binaries.** Release notes and `release/UNSIGNED.md` state plainly that artifacts are unsigned and must be verified via SHA-256.
