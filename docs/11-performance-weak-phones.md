# Performance on Weak Phones (Core Gate)

Full world map on a weak 2GB Android phone is a hard gate, not a hope:
vector simplification per LOD, viewport culling, spatial index hit-testing, label declutter,
layer separation (static geometry cached, dynamic fronts/units cheap), precomputed paths,
delta updates only, compressed map data < 6MB initial, RAM < 250MB, 60fps pan/zoom target,
first paint < 2.5s on 4G. Every stage reports numeric measurements (fps, frame time, memory,
payload) on a throttled profile; regressions block the stage. Battery: pause animation when tab
hidden, reduce motion option, no wake locks.
