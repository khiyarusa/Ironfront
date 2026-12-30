# Gameplay Systems

## The loop
Pick a country → see its real provinces, roads, ports, resources and neighbours on the map →
build economy and army → ally or declare war → march armies on roads/sea/air → battle, occupy,
resist, negotiate peace → grow or fall → season ends with ranking and final map.

## Provinces
Each province: owner, controller (occupier), population, industry, resources (oil, food, minerals),
infrastructure level, defense level, terrain, capital flag, port level, airbase level, road/rail links,
strategic points inside it, resistance level when occupied, supply value. Tapping a province on the
map opens its card: everything about it, and every action on it, in at most three main choices.

## Countries and real status
Every real country exists with documented starting status: population, economy size, industry,
manpower pool, military strength tier, resources, geography advantages/weaknesses (landlocked,
island, chokepoint holder, mountain shield, desert expanse), starting alliances/blocs as soft
relations, not forced teams. Small countries survive by diplomacy, terrain defense, and coalition play.

## Orders (all from the map)
Move, attack, defend/hold, retreat, naval patrol, blockade, air strike, air superiority, missile launch,
build, recruit, trade, sanction, aid, declare war, propose peace, form/join alliance. Orders are queued,
visible as arrows/routes on the map, cancellable until execution tick. Server validates everything.

## Time model
Real-time with server ticks: orders execute continuously, battles progress per tick, economy settles
hourly, season clock always visible. Offline protection: defensive stance + AI caretaker limited to
defense, so sleeping is not death; no offensive actions while offline beyond queued orders.

## Victory
Season score: territory, population controlled, industry, alliance standing, war goals achieved,
survival. Hegemon warning triggers coalition mechanics. Final map and ranking are shareable.

## Realtime, positioning-driven war (Amin rule 2026-12-31)
The game is fully realtime and never turn-based. War is positioning: troops deployed on borders
form HOI4-like frontlines, and battles emerge from that contact — never sudden, never a random
event. Players draw graphical plans on the map (offensive lines, thrust arrows, fallback lines,
encirclements) and watch them execute live; see docs/05-military-and-combat.md. Build-up on a
border is visible through intel, so every attack can be read and answered in realtime.
