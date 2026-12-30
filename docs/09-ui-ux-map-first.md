# UI/UX — Map First, Simple, Alive

## Amin correction 2026-12-30
The first slice looked dry, like an admin panel, and obviously AI-made: flat colors, plain
panels, filler text. That is rejected. The game must look like a real game a human programmer
and artist made: rich map colors, depth, flags and icons drawn properly, smooth animation,
panels that feel part of the game world, not office software.

## Simplicity cap (hard rule)
The game must not get complicated. The whole game is a few clear actions:
1. Pick your country.
2. Build things in your provinces.
3. Move armies and attack from the map.
4. Basic diplomacy: ally, peace, declare war.
Anything that does not serve these four actions is cut or hidden. At most three main choices
on any card. If a new player needs a tutorial longer than one minute, it is too complex.

## Map first
Full-screen living map. Thin bars only. On mobile the panel must never cover the map: use a
bottom sheet that leaves most of the map visible, and it closes with one tap. Country labels
must not pile up: in dense areas like Europe, labels appear by zoom level and importance,
never all at once overlapping.

## Text: written like a human
All visible Persian and English text is short, plain game text, the way a programmer writes
for his own game. No AI filler, no marketing sentences, no explaining the obvious, no
repeating the same idea in three ways. Button says what it does. Error says what went wrong.
If a text can be half as long, make it half as long.

## Motion and feel
Smooth camera pan and zoom, armies that visibly move, battles that show on the map, day/night
shading, animated menus. Nothing static and dry. But motion must stay cheap: weak phones
first (doc 11).

## Map labels and borders (Amin addendum 2026-12-30 23:01)
- Labels are zoom-dependent: zoomed out, NO country labels at all, just the clean living
  map. Labels appear only as you zoom in, sized by zoom; in dense Europe they stay small.
- A country name is white and bold only when a player has taken/owns that country.
  An unclaimed country name is faint gray, as if empty, waiting for a player.
- Borders are dynamic: they shift with wars, conquest, occupation and troop positions.
  The map always shows current control, not static real-world borders. When provinces
  change hands, the country shape and border on the map change with them, live.
- The game is very complete and epic in scope, but still simple to play and light on
  weak phones. Completeness lives under the surface; the player's actions stay few.


## Province borders + modern lively theme (Amin, 2026-12-31 01:17 Tehran)
- Province border alpha/width well below country borders; zoom-adaptive fade (hidden zoomed out, gentle fade-in zoomed in); denser/smaller provinces get fainter still. No eye strain.
- Modern dynamic theme everywhere: smooth transitions, color/mood feedback on every interaction, living animated map/panels, optimized light rendering, weak-phone smooth. Feedback must never cost fps.
