# Military and Combat

## Units (visible stacks on the map, never hidden lists)
Infantry, armor, artillery, air wings, naval fleets, missile batteries. Each stack: strength, morale,
supply state, fuel, experience, commander (later stages), route line when moving.
Movement follows roads/rail (land), sea zones (navy, straits are chokepoints that can be blocked),
air corridors between airbases (range rings on map).

## Combat
Attack order → armies meet in province/sea zone → live battle: progress bar, casualty ticker,
morale, terrain modifiers (mountain/desert/jungle/river crossing), fortification, air support,
naval bombardment, supply state. Retreat order always available. Siege for fortified capitals.
Occupation is gradual: control percentage rises, resistance spawns, full annexation only by peace treaty.

## Supply and fuel
Supply lines traced on map from capital/industrial provinces along roads/rail/ports; cut lines
(strangle a strait, take a port, bomb a rail hub) starve armies: morale and combat power decay.
Fuel consumption for armor/air/navy from oil stockpile; empty stockpile = grounded/slow units.

## Missiles, air defense, nuclear (late game)
Missile batteries with range rings, air-defense coverage shown on map, interception chances.
Nuclear programme: very late, very expensive, heavy political cost (sanctions, coalition, world event),
deterrence and limited use with catastrophic province effects and global backlash. Documented carefully,
no glorification, game-mechanical only.

## Fog of war
Real fog: enemy stacks visible only within sensor range of your provinces/units/allies; last-known
positions fade; espionage and reconnaissance extend vision. Server never sends hidden truth to client.

## Realtime frontline warfare — Amin rule 2026-12-31 01:32 Tehran (binding)

Ironfront is **fully realtime, never turn-based**. There is no end-turn, no battle phase and no
sudden/random battle roll. Battles are never invented by a dice throw: they **emerge from where
troops actually are** — units deployed along a border, their stance, supply, terrain and orders.
If no hostile units are in contact, no battle happens. If two armies face each other across a
border province, pressure builds visibly before and while they fight, so a player can read the
front, react, reinforce, retreat or counter-attack in realtime.

### Frontlines (HOI4-like, kept simple)
- Every war border is drawn as a **frontline** along the border provinces: a living coloured line
  with unit counters sitting on it, strength pips, direction chevrons and a pressure glow showing
  who is pushing. Zoomed out it is one clean line; zoomed in it splits per province.
- Assign an army to a frontline segment in one tap; the server spreads its units along the segment,
  keeps gaps filled from reserves, and re-forms the line automatically as provinces change hands.
  Manual per-unit placement stays available for players who want it.
- Stances per army/front segment: hold, advance, aggressive push, fallback, reserve. Changing a
  stance is instant and visible on the map; movement itself takes real time along roads/terrain.

### Graphical battle plans (drawn on the map, not menus)
- **Offensive line + thrust arrows:** draw a target line inside enemy territory and one or more
  arrows to it. Units prepare (planning bonus grows over time, shown as arrow fill), then execute
  on command or at a set time; arrows animate as the advance progresses and bend/re-route around
  resistance. Plans can be paused, edited or cancelled live.
- **Fallback line:** draw a line behind the front; units retreat to it in order, fighting delaying
  actions, instead of routing.
- **Encirclement / pincer:** two arrows meeting behind an enemy pocket visibly close the ring;
  cut-off units show a shrinking supply ring and decay until relieved, surrendered or broken out.
- **Hold / fortify, naval invasion arrow, air-support zone:** same drawing language — lines, arrows
  and zones on the map with colour and motion, never text-only orders.
- Enemy plans are hidden by fog of war, but troop build-up on a border is detectable: intel shows
  growing stacks and a warning glow, so attacks are telegraphed by positioning, never sudden.

### Continuous combat resolution
- Combat ticks continuously on the server: front width per province, units in contact fight,
  reserves rotate in, morale/organisation drains, breakthroughs open gaps that mobile units pour
  through, and the frontline itself moves province by province. Casualties, morale and control
  percentage update live on the map (battle bubble with both sides, progress and modifiers).
- Terrain, rivers, forts, supply, air/naval support and planning bonus modify the tick — all shown
  as icons on the battle bubble. Retreat, reinforce and counter-attack orders apply immediately.
- Simple default path stays three choices: pick army → draw arrow → execute. Everything deeper
  (stances, fallback, pincers, timing) is optional layers on the same drawing tools.

### Contracts / tests
- Requires: hostile contact or an executed plan crossing into defended provinces for any battle;
  no battle entity may exist without units in contact.
- Ensures: no turn state anywhere in protocol; battle outcome is a function of position, strength,
  supply, terrain, stance and plan — replaying the order log reproduces the same front movement.
- Property tests: random deployments never create battles without contact; frontline segments
  always cover the war border without gaps after province flips; encircled units' supply decays
  monotonically while the ring is closed; plan execution never teleports units.
- Evidence: fa/en desktop+mobile screenshots of a frontline, a drawn offensive plan with arrows,
  a fallback line and an encirclement, plus weak-phone perf numbers, before the stage containing
  this system is called done.
