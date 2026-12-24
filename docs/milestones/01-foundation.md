# Milestone 1: Foundation

**Done when:** a box on a road moves and turns smoothly at a stable frame rate.

**Status:** the car moves and turns smoothly, checked by tests and by driving the build with real key presses. A stable
frame rate is **not confirmed yet**: it was built on a machine without a graphics card. The built-in benchmark answers
that on yours.

## What was built

- **The project.** TypeScript, Vite and Vitest, with one command each to run, test and build.
- **The loop.** Physics runs at a fixed 1,000 steps per second at any frame rate, and the picture blends between steps.
- **The road.** A 13.7 km loop of four lanes, with straights and bends joined by spirals as on a real highway. The main
  straight is 3.6 km, long enough for Milestone 2's top speed runs.
- **The look.** Asphalt with worn paint and paving seams, a real sun-to-sky light balance, haze, mountains, sharp sun
  shadows and a film-style picture. The same shaders run on WebGPU and WebGL2.
- **The car.** An original coupe with steering and spinning wheels, fixed calipers, and brake lights that follow the pedal.
- **The camera.** Follows from behind, trails slightly in bends, and widens with speed.
- **Tools.** A frame-time readout, a benchmark that drives itself, and scripts that photograph and play the build.

## How to run it

See the [README](../../README.md): `npm install`, then `npm run dev`.

## What to test

1. Press **Start driving**, hold W. It should pull hard and never stutter: about 3 s to 60 mph, 32 s to 200 mph.
2. Steer with A and D at walking pace and at 150 mph. The turn should build and fade smoothly, with no jitter.
3. Hold S. The light bar brightens, the car stops, and after a short pause it reverses.
4. Drive far onto the grass and press R. The car should be back in a lane, facing along the road.
5. Hold W, switch to another window, come back. The car should be coasting, with no jump.
6. Press **Run benchmark**, then **Copy result**, and send it over. It decides whether this milestone is done.

## Known issues

- **The driving is a stand-in.** Speed and grip are believable, but there is no engine, gearbox, tire or suspension model.
  The body never rolls or pitches, and grass grips like asphalt. Milestones 2 and 3 replace all of it.
- **Nothing is solid.** You can drive through the roadside posts and into the mountains.
- No sound, no gamepad, no settings, and the time of day is fixed.

## What still looks fake

- **The land is empty.** Flat grass, no trees, buildings or traffic. Up close the grass is a flat picture of grass.
- **The car is a placeholder.** Black glass with no interior, crude headlights, and paint that turns plasticky when the
  sun is behind you.
- **Wheels at speed.** With no motion blur the spokes flicker instead of blurring. That comes in Milestone 8.

## Measured

| What | Result |
|---|---|
| Automated tests | 143, all passing |
| Physics and camera, per 60 fps frame | 0.014 ms of the 16.7 ms available |
| Ten laps at 150 mph on autopilot | Never off the road |
| Autopilot at 130 mph | Within 0.5 m of its lane center |
| Drawn per frame | About 530,000 triangles in 150 to 300 draw calls, shadows included |
| WebGPU against WebGL2 | Same picture; average difference under 1% |
| Frame rate on a real graphics card | Not measured |

The stand-in reaches 60 mph in 2.9 s and tops out at 207 mph. Those are placeholder numbers, not Milestone 2's result.
