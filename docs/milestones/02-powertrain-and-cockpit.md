# Milestone 2: Powertrain, and the cockpit

This covers Milestone 2 plus most of Milestones 4 and 5, which were moved ahead of tires and suspension on request.

**Done when, powertrain:** 0-60, gear speeds and shift points match the targets. **They do**, see the table below.

**Done when, cockpit:** driving from the driver's seat feels natural, gauges match the physics, and a night cockpit
screenshot passes for a real game's. The gauges read the simulation and nothing else. The other two are judgments only
someone at a real screen can make: this was built on a machine without a graphics card, where a frame takes seconds.

## What was built

### Powertrain

- **Engine.** A 4.0 L twin-turbo V8 with throttle, manifold and turbo lag, wastegate, blow-off valve, idle control, rev
  limiter, stalling, and wear above 8,000 rpm. Coolant, oil, oil pressure and fuel follow how hard it is driven.
- **Clutch and gears.** A clutch that slips and grabs, six gears and reverse, automatic, paddle, lever and full manual
  modes, rev-matching, over-rev protection, and launch control.
- **Driveline.** Shafts that wind up and clunk when you jump on or off the throttle.
- **Body.** It dives, squats and leans on its springs over a road with measured roughness. This is a simple stand-in for
  Milestone 3's suspension.

### Cockpit

- **The cabin.** Stitched leather with gathered seams, suede, twill carbon, brushed metal, piano black, an open gear gate,
  knurled knobs, seats, visors and wipers. All modelled in code.
- **Light.** How sky, sun, dials and light strips reach 640,000 points of the cabin is worked out ahead of time, with five
  bounces, so tan leather warms what is near it. Direct sun and street lamps are live, with soft shadows that move as the
  car turns.
- **Reflections.** Metal, gloss, screens and glass mirror the cabin, and the sky where there is a window.
- **Glass.** Dust and smears that flare against the sun, wiper arcs, a tint band and a dotted border.
- **Hands.** Leather gloves fitted to the rim by a solver. They follow the wheel, take turns re-gripping in tight turns,
  and reach for the lever when you shift by hand.
- **The driver.** Look down or over a shoulder and there is a person: a jacket, jeans and a fastened seat belt. The clothes
  come from a cloth simulation, so they crease at the elbows and hips the way real ones do, and the sleeves bend and twist
  with the arms.
- **Instruments.** Seven needles with weight, that overshoot and tremble. Shift lights, warning lights, a round display
  with gear, trip and tire pressures, and a screen with a moving map of the real road.
- **Mirrors.** Three, live, drawn from the driver's eyes, so they shift as the head moves.
- **Eyes.** The head sways with the forces, shivers with engine and road, turns into corners, and looks where you drag. It
  turns on a neck, so near things shift against far ones.
- **Night.** Moon and stars, street lamps with one dark stretch, headlights with a proper cutoff, paint and posts that
  throw light back, and lamps that sweep through the cabin one after another.
- **Picture.** Lens glare, light falloff and film grain. On a slow graphics card the picture shrinks until it runs smoothly.

## How to run it

See the [README](../../README.md): `npm install`, then `npm run dev`. All keys are listed there and on the start sign.

## What to test

1. **Benchmark first.** Press **Run benchmark**, then **Copy result**, and send it over. It now measures the cockpit view,
   which costs about four times what Milestone 1 did.
2. Hold W and S together, wait for about 3,800 rpm, let go of S. 60 mph should come in about 3 s.
3. Watch the tach through the gears. It should reach about 7,400, drop with each shift, and never lag behind the sound of
   it in your head.
4. Press M twice for the gear lever, then E and Q. The hand should let go of the wheel and work the lever.
5. Press M once more for your own clutch. Pull away with Shift, W and 1. Let go too fast and it should stall; I restarts it.
6. Hold A at walking pace to full lock. The hands should trade places without ever both letting go.
7. Press T on the main straight and drive to the far side of the loop, where the street lamps end.
8. Look around with Z, X and the mouse. Say what breaks the illusion first.

## Known issues

- **Feet do not move** on the pedals, the driver has no visible head, and the hand reaches the lever a moment after the gears have changed.
- **Cornering is still a stand-in.** Grip is a fixed limit until Milestone 3.
- Tire pressures are plausible numbers, not simulated. Climate buttons, toggles and stalks do nothing.
- Traffic, sound, gamepad and settings do not exist yet.
- At night only one street lamp at a time throws shadows in the cabin, and headlights throw none at all.

## What still looks fake

- **The world outside.** The cabin now shows it up: flat grass, bare horizon, no trees, buildings or cars.
- **Reflections in metal and gloss** come from one picture of the cabin, taken without the wheel and the hands in it.
- **Fingertips behind the rim** pass into the spokes a little. You have to look from the passenger's side to see it.
- **The right hand and arm** move along simple arcs. A real driver's shoulder and wrist would work too.
- **The moon** is about two and a half times its true size. That one is on purpose.

## Measured

| What | Target | Result |
|---|---|---|
| 0-60 mph, launch control, one-foot rollout | 3.0 s | 3.04 s |
| 0-100, 0-150, 0-200 mph | | 6.5, 13.7, 37.0 s |
| Speeds at 7,500 rpm in gears 1 to 5 | 62, 89, 119, 151, 187 mph | Same, by gearing |
| Automatic upshifts at full throttle | 7,200 to 7,500 rpm | 7,410 rpm |
| Top speed | about 205 mph | 207 mph |
| Automated tests | | 249, all passing |
| Physics, camera, needles and hands, per frame | | under 0.1 ms of the 16.7 ms available |
| Drawn per frame from the driver's seat | | About 2.7 million triangles in 530 draw calls, shadows and mirror included |
| Download | | About 22 MB, half of it the cockpit with its light |
| WebGPU against WebGL2 | | Same picture |
| Frame rate on a real graphics card | 60 fps | **Not measured** |
