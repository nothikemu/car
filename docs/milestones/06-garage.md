# Milestone 6: Garage

**Done when:** cars feel distinct and choosing is hard.

## What was built

**Six cars**, all made up, each with its own body, engine, drivetrain, handling, sound, dials, trim and steering wheel:

| Car | What it is | Power | 0 to 60 mph | Top speed | Force |
|---|---|---|---|---|---|
| Oriel Finch S | hot hatch, turbo four, front-wheel drive | 301 hp | 4.9 s | 164 mph | 5.1 |
| Marlow Condor 7.0 | muscle car, 7-liter V8, rear-wheel drive | 452 hp | 4.8 s | 171 mph | 4.6 |
| Nordvik Kite Rally | rally sedan, turbo flat four, all-wheel drive | 399 hp | 3.4 s | 170 mph | 5.7 |
| Harrow Osprey Trail | desert truck, V8, all-wheel drive | 441 hp | 4.7 s | 150 mph | 3.6 |
| Halden Shrike GT | the car so far | 700 hp | 3.3 s | 205 mph | 6.9 |
| Sarti Gheppio V10 | mid-engine exotic, 8,700 rpm, rear-wheel drive | 629 hp | 3.1 s | 209 mph | 7.9 |

- **Force** is the rating: how fast a brave driver gets around an imaginary road, on the sailors' scale of wind from 0 to 12.
  Five bars next to it say what a car is good for. Off the road the order is another one, and the Kite leads it.
- **The garage** stands at the airfield. Walk around the car by dragging, rev its engine, and buy cars with credits.
- **Paint:** 18 colors, five finishes with real metal flakes, stripes, six wheel colors, calipers. Free.
- **Parts:** engine, exhaust, tires, suspension, weight, gearbox and floor in three steps each, and gravel tires. Each changes
  the physics, and the exhaust changes the sound. The plate shows what a part would do before you pay.
- **Set-up:** gearing, balance, springs, dampers, ride height, brake balance, differential and drive split.
- **Rivals** come in cars that fit yours, built up just far enough, and drive them by what each can do.
- **Lamps with something in them**, number plates, nets and carbon. One can now see through the windows of every car: seats, a
  driver, and daylight from the other side.

Everyone starts with the Shrike and 20,000 credits. Credits from earlier visits stay.

## Measured

- Every car is tested for its 0 to 60 time on tarmac and gravel, its cornering, its gears and its standing still, and every
  model against the numbers the physics uses.
- Every part makes every car faster around the imaginary road, and no extreme set-up makes one that spins on its own.
- Whole fields at the hard level finish within 12 seconds of each other on the town circuit, without crashes or rescues.
- Engines at full throttle are within 5 dB of each other. The V10's sound sits at least a quarter higher than any other.
- `node tests/visual/play.mjs garage` buys, paints, upgrades, tunes, revs and drives off.

## How to run it

```bash
npm install
```

```bash
npm run dev
```

## What to test

1. Open the garage from the first sign or the menu, and look at all six cars. Rev each one.
2. Buy the Finch for 18,000. Drive the same bend as in the Shrike, flat out, and feel it pull wide instead of sliding.
3. Save for the Kite and take it to the Cinder Rally. Then try the Shrike there.
4. Fit an exhaust and listen from outside, before and after.
5. In Set-up, move Balance all the way to Lively, then to Steady.
6. Look at the cabins: dials, wheel, leather and panels differ.
7. Race in a slow car and in a fast one. Are the others about as quick as you?

## Known issues, and what still looks fake

- **The cabins share one shape.** Seats, doors, dash and screen are the same parts in other materials. The truck's cabin is a
  sports car's, half a meter higher up.
- No visible body parts: a diffuser or a lower suspension does not show on the car.
- Cars cannot be sold, and there is one of each.
- The paint mirrors the sky, not the land around it.
- Through other cars' windows everyone has the same driver.
- Distinct on paper and in tests. Whether the cars feel distinct is for you to say.
