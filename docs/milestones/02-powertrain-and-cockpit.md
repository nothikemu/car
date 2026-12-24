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
- **Hands.** Leather gloves fitted to the rim by a solver. The wheel turns at the speed of a person. In a tight turn the hands
  pull and push, one always holding, and when the wheel runs back it slides through loose fingers. Fingers pull the paddles.
  The gearbox waits for the hand to reach the lever, so hand, lever and gears move together.
- **Feet.** One for throttle and brake, one for the clutch and its rest. Pedals and knees move with them.
- **The driver.** Look down or over a shoulder and there is a person: a jacket, jeans and a fastened seat belt. The clothes
  come from a cloth simulation, so they crease at the elbows and hips the way real ones do, and the sleeves bend and twist
  with the arms.
- **Instruments.** Seven needles with weight, that overshoot and tremble. Shift lights, warning lights, a round display
  with gear, trip and tire pressures, and a screen with a moving map of the real road.
- **Mirrors.** Three, live, drawn from the driver's eyes, so they shift as the head moves.
- **Eyes.** The head sways with the forces, shivers with engine and road, turns into corners, and looks where you drag. It
  turns on a neck, so near things shift against far ones, and all the way back, leaning between the seats.
- **Start.** The dash sleeps until the engine starts. Then screens greet the driver, needles sweep, and the engine rocks the
  car as it catches.
- **Controls.** W A S D and the mouse. Everything else is in one menu, and the world stands still behind it.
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
4. Press Esc, pick **Lever**, then shift with E and Q. The hand should let go of the wheel and work the lever.
5. Pick **Clutch** in the menu. Hold Shift, press 1, and let go of Shift gently while pressing W. Too fast and it should stall.
6. Hold A at walking pace to full lock, then let go. The hands should trade places without ever both letting go, and let the
   wheel slide back through their fingers.
7. Press T on the main straight and drive to the far side of the loop, where the street lamps end.
8. Drag the mouse to look around, all the way to the back. Say what breaks the illusion first.

## Known issues

- **The driver has no visible head,** only its shadow.
- **Cornering is still a stand-in.** Grip is a fixed limit until Milestone 3.
- Tire pressures are plausible numbers, not simulated. Climate buttons, toggles and stalks do nothing.
- Traffic, sound and gamepad do not exist yet, and the menu's choices are forgotten when the page closes.
- At night only one street lamp at a time throws shadows in the cabin, and headlights throw none at all.

## What still looks fake

- **The world outside.** The cabin now shows it up: flat grass, bare horizon, no trees, buildings or cars.
- **Reflections in metal and gloss** come from one picture of the cabin, taken without the wheel and the hands in it.
- **Fingertips behind the rim** pass into the spokes a little. You have to look from the passenger's side to see it.
- **Hands on the move** keep a stiff wrist. Real ones bend and roll on the way.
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
