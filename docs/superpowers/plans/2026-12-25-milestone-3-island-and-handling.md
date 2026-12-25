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

- [x] Handling on a test ground, with tests (`src/sim/{chassis,tire,crash,rigid-body,ground,vehicle}.ts`, `src/input`)
- [x] The island's land and roads as data (`models/island`, a Rust program, writes `models/island.bin`)
- [ ] Land and sea drawn, and driven on (`src/world/island`, `src/render/materials/{land,roads}.ts`): first pictures look right.
      Open: wheels are missing from the car, coarse land pokes through roads after a jump, sand reaches too far inland
- [x] Roads, junctions, rails
- [ ] Signs
- [ ] Forests, grass, rocks (leaf and bark pictures: npm `@dgreenheck/ez-tree` 1.1.0, MIT and CC0)
- [ ] Harbor town, airfield, lighthouse (lots are planned in `island.bin`, nothing draws them yet)
- [ ] Map, start, menu, gamepad (the gamepad works, the rest is untouched)
- [ ] Night, lamps, quality steps (lamps are placed, not checked at night)
- [ ] Films, all tests, docs, private page

Three tests fail for now: rolling over, a full lap without a hit, stopping at a road's end.
