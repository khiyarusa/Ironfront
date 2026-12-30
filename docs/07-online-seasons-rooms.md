# Online: Seasons, Rooms, Accounts

## Seasonal servers (main mode)
30–45 day seasons, full world map, one country per player, remaining countries AI. Join window,
country pick with balance tiers (great power slots limited), season clock, end ranking + final map,
season archive. New season resets world; profile, medals and history persist.

## Quick rooms
2–12 players, same full world map (speed options), private codes for friends, faster ticks,
short victory conditions. Regional start options may limit playable countries but the map remains
the full world — the map is never cut down.

## Permanent world
Only after seasonal balance is proven with data. Not in v1 scope; documented as future gate.

## Accounts
Username+password, optional email recovery, device sessions, Persian-first auth UI, rate-limited login,
no pay-to-win purchases. Guest spectate of public season map (fog-limited) to show the living world.

## Realtime protocol
WebSocket, server authoritative ticks, delta updates (only changed provinces/stacks), order
acknowledgements with reason codes in Persian, reconnect with snapshot+delta catch-up, order log per
player for dispute/audit. Client prediction only for camera/UI, never for game truth.
