# Milestone 2 and the cockpit: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A real powertrain, and a first-person cockpit detailed enough that a night screenshot passes for a real game's.

**Why together:** the owner approved Milestone 2 and asked for the full first-person view with it, with free creative
rein. So Milestones 4 and 5 (cockpit) move ahead of Milestone 3 (tires and suspension).

**Spec:** `docs/superpowers/specs/2026-12-24-driving-sim-design.md`

## Global Constraints

- Everything in the spec's architecture rules still holds: no graphics code in `src/sim` or `cars`, SI units, 1,000 Hz.
- Gauges, lights and animations read `VehicleState` only. Nothing on the dash is decorative.
- Every cockpit asset is original and generated, except the hand mesh (MIT, WebXR Input Profiles, listed in CREDITS).
- Both backends work. Everything must survive the artifact viewer: no `.glb` requests, own files only.

## Part A: powertrain

`src/sim/{engine,turbo,engine-heat,clutch,gearbox,driveline,vehicle}.ts`, data in `cars/coupe.ts`.
`PlaceholderVehicle` becomes `Vehicle`: new drive, the same stand-in cornering until Milestone 3.

Decisions:

- **Engine torque** = full-load table x air charge above a threshold, minus friction and pumping. The table is met exactly
  on a steady dyno; lag comes from the throttle, the manifold and the turbo.
- **Turbo**: shaft speed driven by exhaust flow, wastegate at 1.25 bar, blow-off valve when the throttle shuts on boost.
- **Driveline**: engine and gearbox joined by a stick-slip clutch; a sprung shaft with 1.4 degrees of lash to the wheels,
  so power on and off shunts and clunks.
- **Grip** is still a simple limit (friction 1.4, load transfer, shared with cornering). Traction control holds the
  engine to it. Milestone 3 replaces this with the tire model.
- **Shift modes**: automatic (default), paddles, manual with automatic clutch, manual with clutch pedal. The car is a real
  six-speed, so except with paddles the driver's hand does the shifting.
- **Launch control**: brake and throttle together at a stop hold 3,800 rpm and build boost.
- **Mistakes cost**: stalling, and a money shift past 8,000 rpm wears the engine until it loses power or dies. R repairs.

Tests: dyno peak 700 hp and 650 lb-ft within 2%; idle 850 +/- 50; limiter bounce; boost rise at 2,500 and 5,000 rpm; blow-off;
0-60 in 3.0 +/- 0.15 s with launch control and one-foot rollout; 62, 89, 119, 151, 187 mph in gears 1 to 5 at 7,500 rpm;
top speed 205 +/- 5 in 6th; full-throttle upshifts between 7,200 and 7,500 rpm; stall and restart; money shift damages only
where the driver has the clutch; shunt decays; heat settles; 10 minutes of random driving stays finite.

## Part B: cockpit

**Look.** Left-hand drive. Black leather upper dash and headliner suede; saddle-tan leather on the lower dash, doors and
seats; carbon and brushed aluminum in between. A thin aluminum blade runs the full width and echoes the tail light. Three deep
dials: speedometer, a large tachometer with a round display inside it, and boost over fuel. Three small gauges (oil
temperature, oil pressure, coolant) sit on the center of the dash, turned to the driver. Below them a wide screen, metal
toggles, three climate knobs. An open six-speed gate stands on a raised console a hand's width from the wheel.

**Model.** Blender scripts in `models/cockpit/`. Panels are smooth spline surfaces with rolled edges, so every gap catches
light. Stitches are real geometry. Texture coordinates are meters along the surface.

**Light.** This is what makes or breaks it:

- *Sky and bounce:* a small Rust program (`models/bake`) traces the closed cabin and stores, per vertex, how much sky
  light arrives through the windows from each direction, bounces included, and how much sun bounce. At run time that is
  a few multiplications, and it follows the sky as the car turns.
- *Reflections:* a baked cabin panorama with a window mask, corrected for position, so glossy parts mirror real windows.
- *Sun:* its own shadow map fixed to the cabin, one millimeter per pixel.
- *Moving parts* (wheel, hands, needles) read the same light from a small 3D grid.

**Live parts.** Needles as sprung masses; canvas-drawn dial faces and screens; three mirrors rendered from the driver's eye;
windshield with dash reflection, dust that flares near the sun, and a tint band; gloved hands that hold the wheel, pull
paddles and shift; a head that moves with g-forces.

**Night.** T cycles afternoon, dusk and night: moonlit sky, own headlights, lamp posts whose light sweeps through the cabin,
dials that glow and dim. The done-when picture is the night cockpit.

## Review Focus

1. Shifting or stalling at a standstill, and every mode switch while moving: no stuck states, no jumps in rpm.
2. Reset during a shift, a stall or a blown engine: a healthy car, idling.
3. Very low frame rates and long stalls: needles and hands stay stable.
4. Narrow windows and phones: the cockpit still frames the wheel and dials.
5. WebGL2 fallback: every cockpit effect either works there or is absent without errors.

## Where this stands

Kept current so work can resume on a fresh machine. Rebuilding the cockpit needs `pip install bpy==5.3.1 numpy scipy pillow`
and Rust, then `PYTHON=python3 models/cockpit/make.sh`. Look at it with `npm run build` and
`node tests/visual/capture.mjs webgl cockpit right left`.

The priority changed on the way: cockpit realism now comes before the night drive.

- [x] Powertrain, shift modes, keys, readout
- [x] Material textures, cockpit model, light baker, cabin lighting, dials, icons, screens, needles, windshield
- [x] Driver camera with head motion, view toggle on C, look left and right on Z and X
- [x] Three live mirrors, checked in the engine
- [x] Clean roof lining, model down to 700,000 triangles
- [x] Gloves and sleeves built and posed on the rim and the knob: `python models/cockpit/hands.py` writes `models/hands.bin`
      and the glove texture, `--preview DIR` renders them
- [x] Hands in the game: steering with re-gripping, reaching for the lever, two-bone arms, contact shade
- [x] The rest of the driver: jacket and jeans from a cloth simulation, skinned sleeves, seat belt, shoes, a neck to turn on
- [x] Body on its springs, road roughness, steady eyes, seat and mouse look
- [x] Glare, falloff, grain; adaptive resolution
- [x] Night: moon, stars, lamps, headlights, retro-reflection, dial and strip glow baked by aiming at the lamps
- [x] Start sign, README, credits, models guide, design changes, report in `docs/milestones/02-powertrain-and-cockpit.md`
- [x] Final bake (`models/cockpit/make.sh 560`), all checks
- [ ] Private page
