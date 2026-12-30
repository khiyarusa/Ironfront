# Online: One Shared World

## Amin correction 2026-12-30 (overrides all earlier room/season design)
Everyone plays together on ONE online map. A player picks a country and manages that country.
There are no player-created rooms and no player-created servers. Nobody can start a private
server for themselves. All players share one single world server.

## The one world
- One persistent shared world on one server. All countries on the full real world map.
- One country per player; unclaimed countries are run by AI until a player takes them.
- The world keeps running whether a player is online or not.
- A season reset happens only when the admin decides it. Players cannot reset, fork or copy
  the world.
- The admin panel may add more servers later (for example a second world with different
  speed). That is an admin feature for later, not now. Now there is exactly one server and
  the client must not show any room/server creation UI.

## Accounts
Username + password, Persian-first, simple. Pick a country after signup and play. No long
setup screens, no choices that do not matter.

## Realtime protocol
WebSocket, server authoritative, delta updates only for what changed, reconnect with
snapshot + delta. Client sends orders only; the server decides results.
