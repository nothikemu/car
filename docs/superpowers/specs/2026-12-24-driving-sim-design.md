# Driving sim: design

Approved 2026-12-24. This condenses the project's master build prompt and the decisions made from it.
Where the two differ, the difference is listed under "Changes to the brief".

## Direction since 2026-12-25

The owner wants a full open-world festival racer of the Forza Horizon and The Crew Motorfest kind. That replaces the
highway simulator as the goal. What was built so far carries over: the car, its engine, the cockpit and the light.

**The game:** Vesper Island, a volcanic island of about 8 by 7 km that closes its roads for a week of racing. Drive
anywhere: coast highway, mountain pass, harbor town, forest tracks, beach, airfield. Races, drift zones, speed traps and
jumps are out in the world. Winning buys cars, and every car drives differently. Afternoon turns into night.

**What one browser page can hold,** compared to those games: the same kind of game at a fraction of the size. One island
instead of a country, a handful of detailed cars instead of hundreds, tens of megabytes instead of a hundred thousand.
Nothing is copied from them: the island, cars, names and events are original.

**Handling** stays honest physics, with help switched on by default: it should be easy to drive fast and to hold a drift with
four keys or a gamepad. Every aid can be switched off for the serious sim of the original brief.

| # | Builds | Done when |
|---|---|---|
| 3 The island and real handling | Tires, suspension, differential, aero, brakes, handbrake, aids, surfaces, walls; the island's land, sea, roads, forests, harbor town; map; gamepad; quality that adapts to the machine | You can drive from the beach over the pass to the harbor and want to do it again |
| 4 Racing | Rivals, traffic, races, drift zones, speed traps, jumps, checkpoints, results, credits, rewind, guidance, saved progress | One more race is hard to resist |
| 5 Sound | Engine, turbo, pops, tires, wind, surroundings, inside and outside | Eyes closed, you can tell rpm, load, gear and place |
| 6 Garage | Five more cars of different kinds with their own engines and cockpits, paint, upgrades, tuning | Cars feel distinct and choosing is hard |
| 7 Sky and weather | Time that passes, rain, wet roads, fog, wind | The same road looks and drives differently each hour |
| 8 Spectacle | Smoke, skid marks, sparks, dust, motion blur, photo mode, replays, damage, festival | Screenshots get shared |
| 9 Polish | Settings, rumble, wheels, remapping, optimization | 60 fps on a mid-range PC |

This table replaces the one under "Milestones" from its third row on.

## Intent

A first-person driving simulator whose cockpit could pass for recorded footage: fast highway runs through
dense traffic at night, shot from the driver's seat. It is a serious sim, not an arcade racer.

Priorities, in order: realism over quantity, the cockpit as the star, a real drivetrain and tire model with
gauges tied to real values, sound as half the experience, and a first car that is very fast.

**It has failed if** the handling feels like an arcade game, sound is canned loops, gauges are decorative, or a
milestone is called finished while something in it still looks fake.

## Working rules

- One milestone at a time. Each ends with a summary, run instructions, a test checklist and known issues, then
  stops for approval.
- Anything that looks or feels fake is rebuilt before moving on. Never claim something is finished if it is not.
- If a feature cannot be done realistically in the browser, say so and propose the best alternative.
- Fictional brands only: no real manufacturer names, logos or copied designs.
- Every third-party asset needs a CC0, CC-BY, MIT or commercial license (fonts may be OFL), and is listed in
  `public/CREDITS.md`.

## Platform

| Approach | For | Against |
|---|---|---|
| **Browser, Three.js on WebGPU (picked)** | Can be built, run, looked at and fixed at every step; opens from a link | Lowest visual ceiling: no Lumen-style bounce light, no ray tracing |
| Unreal Engine 5 | Best visuals | Needs a GPU, an Epic sign-in and a local editor; none available where this is built |
| Unity HDRP | Strong visuals, text-based scenes | Same limits as Unreal |

Known ceilings, accepted with the choice:

- Midday cabin light will look weaker than a AAA game. The Milestone 5 test shot is a **night** cockpit.
- Hands are the likeliest thing to look fake, so they are gloved, on an MIT-licensed rigged hand model.
- Browsers expose gamepad rumble only. Wheel force feedback needs per-device WebHID code; Logitech G-series first.
- Engine sound is synthesized from the physics, because no suitable licensed recordings are known.
- Frame rate cannot be measured where this is built. A built-in benchmark reports it from the player's machine.

## First car

A fictional front-engine, rear-drive coupe. Brutal, loud, twitchy with a sloppy throttle.

| Spec | Target |
|---|---|
| Engine | 3.8 to 4.0 L twin-turbo V8, about 700 hp and 650 lb-ft, 7,500 rpm redline |
| Driveline | Rear drive, limited-slip differential, 6-speed manual with paddle and automatic modes |
| Mass | 1,600 kg, 52/48 front/rear |
| 0-60 mph | About 3.0 s |
| Top speed | About 205 mph |
| Steering | About 14:1, 2.5 turns lock to lock (32 degrees at the wheels) |
| Tires | 275/35R20 front, 325/30R20 rear |
| Brakes | Large vented discs with heat and fade |

## Changes to the brief

- **0-60 in 3.0 s** means warm track tires (peak friction about 1.4), launch control on, and magazine timing with
  a one-foot rollout. With this layout, normal performance tires give roughly 3.8 to 4.2 s.
- **Milestone 2's 0-60 gate** needs a tire that only arrives in Milestone 3. Milestone 2 uses a simple grip limit;
  Milestone 3 repeats the same test with the real tire model.
- **Gear speeds and shift points** were never given. Targets: 62, 89, 119, 151 and 187 mph in gears 1 to 5 at
  7,500 rpm, about 205 mph drag-limited in 6th, upshifts between 7,200 and 7,500 rpm.

- **The cockpit came before tires and suspension.** Milestones 4 and 5 were built together with Milestone 2, on request.
  Milestone 3 is next. Day and night, headlights, bloom and head motion came along from Milestones 7 and 8.

## Architecture

```
src/core/     fixed-step clock, frame statistics, shared math
src/sim/      vehicle state and dynamics; engine, transmission, differential, tires,
              suspension, brakes, aero, assists
src/render/   renderer, floating origin, cameras, car model, materials, post, night, presets
              cockpit/: cabin light, materials, gauges, screens, glass, mirrors, hands
src/audio/    engine, turbo, tires, wind, mixer
src/world/    road, traffic, sky, weather
src/input/    keyboard, gamepad, wheel
src/ui/       settings, HUD, debug overlay, benchmark
cars/         one data file per car
models/       Blender and texture build scripts, and the light baker
public/       exported assets and CREDITS.md
tests/        automated tests; tests/visual captures screenshots
docs/         milestone reports
```

Rules every module follows:

- **`src/sim` and `cars` never import graphics or browser code**, so the car runs in plain automated tests.
- **SI units** inside the code: meters, seconds, kilograms, radians. Convert to mph only for display.
- **Axes**: Y up, the car faces -Z, right is +X. Heading is a rotation about +Y, so a left turn is positive.
  Steering input is positive to the right.
- **Car reference point**: ground level, midway between the axles, on the centerline.
- **Physics runs at a fixed 1,000 Hz**, independent of frame rate. Rendering blends the last two states.
  A long stall drops time instead of replaying it.
- **World positions are doubles.** The renderer moves its origin near the car in 480 m steps, so nothing jitters
  kilometers from the start. Procedural patterns repeat on distances that divide 480 m.
- **Both WebGPU and WebGL2 must work**, from the same shader source.

## Milestones

| # | Builds | Done when |
|---|---|---|
| 1 Foundation | Project, fixed-step loop, road, ground, sky, placeholder car, keyboard, chase camera, benchmark | A car on a road moves and turns smoothly at a stable frame rate |
| 2 Powertrain | Torque curve, throttle lag, turbo, limiter, idle, stall, heat; clutch, 6 gears and reverse, shift logic and modes, rev-matching, driveline lash; debug readouts | 0-60, gear speeds and shift points match the targets |
| 3 Chassis and tires | Magic Formula tires with load, heat and wear; suspension, anti-roll bars, bump stops; differential, aero, brakes with fade, ABS, handbrake; traction and stability control (off, sport, full); surfaces | It accelerates hard, corners believably, under- and oversteers predictably, and can be drifted |
| 4 Cockpit v1 | Dash, seats, wheel, cluster; driver's-eye camera; synced steering; tach, speedo, gear | Cockpit driving feels natural and gauges match the physics |
| 5 Cockpit realism | Stitching, carbon, leather, metal; windshield reflections, occlusion, cabin light; hands and shifter; needle physics, night backlight, warnings; mirrors; wear and dust | A night cockpit screenshot passes for a real game's |
| 6 Audio | Engine, turbo, blow-off, pops, limiter; gear whine, clunks, tires, road, wind; inside and outside mixes; doppler | Eyes closed, you can tell rpm, load and gear |
| 7 World and traffic | Long highway with ramps, overpasses, tunnels and a city; AI traffic; day and night; headlights; rain, wet road, wipers, fog | A high-speed weave through traffic is possible and looks good |
| 8 Post and effects | Bloom, motion blur, depth of field, speed FOV; smoke, skid marks, sparks; g-force head motion | Cinematic without hurting readability |
| 9 Input and polish | Gamepad, wheel with force feedback, remapping, settings, presets, optimization | Stable, configurable, 60 fps on a mid-range PC at High |
| 10 Expansion | AWD and FWD cars, tuning menu, maps, photo and replay modes | Cars feel distinct and tuning is noticeable |

## Left to the builder

Internal data structures, shader techniques, test tooling, texture and model build methods, and visual tuning
values, as long as the rules above hold.
