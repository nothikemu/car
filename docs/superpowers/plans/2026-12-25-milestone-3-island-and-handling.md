# Milestone 3, the island and real handling: Plan

**Goal:** drive from the beach over the pass to the harbor and want to do it again.

**Spec:** "Direction since 2026-12-25" in `docs/superpowers/specs/2026-12-24-driving-sim-design.md`.

## Decisions

### Handling (`src/sim`)

- **Body:** one rigid body with six degrees of freedom. Four wheels hang from it on springs, dampers, anti-roll bars and bump
  stops, and feel for the ground under them.
- **Tires:** force from slip along and across together, one curve with a broad peak and a gentle fall behind it, less grip per
  load as load grows, and slip that builds up over a short distance, so the car stands still on a slope.
- **Driveline:** the engine, clutch and gearbox stay. They now turn two real rear wheels through a limited-slip differential.
- **Aids, on by default:** ABS, traction control that allows some slide, stability control that catches a spin but not a
  drift, and steering that turns into a slide by itself. One switch for each in the menu.
- **Ground:** the sim asks `Ground` for height, slope and surface. Asphalt, gravel, dirt, grass, sand and water differ in grip,
  drag and roughness.
- **Walls:** the car is a box that slides along rails and houses and stops at trees and poles.
- **Space** is the handbrake. A gamepad works as soon as it is plugged in.

### The island (`models/island`, `src/world`)

- **Land** is made ahead of time: noise, ridges and a river system worn in by simulated rain, 2,048 points a side, 4 m apart.
- **Roads** are routed over it by a path finder that hates steep and sharp, so passes get hairpins where a road builder would
  put them. Cut and fill shape the land to them.
- **At run time** the land is drawn in patches that get finer toward the camera, from the same function the wheels feel.
- **Roads** are ribbons with verges that meet the land. Junctions are patches of their own.
- **Forests** are scattered by a map of what grows where: real trees near, simpler ones farther, pictures of trees beyond.
- **The sea** has waves, foam at the shore, and the sky in it.
- **Harbor town:** houses, shops, warehouses, a quay and a lighthouse, lit at night.
- **Quality** steps down by itself until the game runs smoothly.

## Where this stands

Stopped here on the owner's word on 2026-12-25. What exists was put on the private page.

- [x] Handling, with tests
- [x] The island's land and roads as data (`models/island`)
- [x] Land and sea drawn, and driven on (`src/world/island`, `src/render/materials/{land,roads}.ts`)
- [x] Roads, junctions, rails
- [x] Forests, grass, crops (`models/trees`, `src/world/island/{forest,grass}*.ts`)
- [x] Harbor town, farms, airfield, lighthouse, wind turbines (`src/world/island/{mason,town-view}.ts`)
- [x] Gamepad, night, lamps, detail that adapts to the machine (`src/render/picture-scale.ts`)
- [ ] Map with places to start from. `src/world/island/spots.ts` has the places, nothing offers them yet
- [ ] Settings for driving help (`Vehicle.aids`, `DriverControls.helping`) and picture detail
- [ ] A speedometer for the view from outside, and road names while driving
- [ ] Signs beside the road
- [ ] `tests/visual/play.mjs` and `film.mjs` still expect the old highway
- [ ] A milestone report

All 296 unit tests pass. Never seen on a real graphics card.
