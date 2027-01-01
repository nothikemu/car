# Driving sim

An open-world festival racer for the browser: one island, free to roam, seen from a cockpit that is modeled down to the
stitches, or from behind. It was made in nine milestones, and this is in it:

- **The island**: a volcano, cliffs, beaches and forests, 63 km of coast road, highway, mountain passes and dirt tracks, a
  harbor town, farms and an airfield. A paper map has places to start from.
- **The handling**: tires, suspension, differential, brakes with ABS, handbrake, traction and stability control, loose
  surfaces, and rails, trees and houses to hit. It drifts on four keys.
- **The powertrain**: engines with and without turbo, real lag, a clutch that can stall them, and four ways to shift.
- **The cockpit**, ahead of schedule: a full cabin seen from the driver's eyes, with hands, working gauges, mirrors and
  screens, by day and by night.
- **The racing**: eight races against up to seven rivals who drive by the same physics as you, credits, drift zones,
  speed traps, points for style, traffic on every road, and a rewind for the moments that go wrong.
- **The sound**: worked out from the physics, sample by sample. No recordings.
- **The garage**: six made-up cars with front, rear or all-wheel drive, from a hot hatch to a desert truck, with paint, parts,
  set-up, and a rating that says what each is good for.
- **The sky and the weather**: a sun that moves, a night with a moon, clouds, rain, storms and fog, wet roads with puddles,
  wipers, spray, and grip that follows all of it.
- **The spectacle**: a photo mode with a real lens and shutter, replays with TV cameras, a festival with fireworks, smoke, skid
  marks, sparks, flames, dents and motion blur.
- **The life in it**: people on the sidewalks who leap aside, parked cars, a market and a cafe, chairs, signs and lamps that
  fly when hit, and a radio with four stations of music made for this game.
- **Your way to drive it**: keys of your own, gamepads that shake, steering wheels.

What is not in it, and what still looks fake, is listed at the end of
[the last report](docs/milestones/09-polish.md). The full plan is in
[the design](docs/superpowers/specs/2026-12-24-driving-sim-design.md), and each finished milestone has a report in
[docs/milestones](docs/milestones).

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints, usually http://localhost:5173. Any current Chrome, Edge, Firefox or Safari works. It uses
WebGPU where the browser has it and WebGL2 otherwise.

Five keys drive the car, or the arrow keys and Space. A gamepad works as soon as you press a button on it:

| Key | Does |
|---|---|
| W, S | Go, brake; hold S at a stop to reverse |
| A, D | Steer |
| Space | Handbrake |
| Drag with the mouse | Look around, all the way to the back |
| B | Hold to go back in time, up to 25 seconds |
| M | Map: pick a race, a drift zone, a speed trap or a place to start from |
| P | Photo mode |
| N | Next radio station |
| H | Horn |
| F | Full screen |
| Enter | Take the race on offer when you stop at its arch |
| Esc | Menu: time, weather, view, gearbox, driving help, rivals, traffic, picture, seat, sound, keys, replay, benchmark |

All of them can be changed in the menu, under Controls. A steering wheel is set up there too. Some choices have a key of their own,
for those who like them: C for the view, T for the next time of day, R for back to the road,
Z and X to look to the side. With a manual gearbox, picked in the menu, E shifts up and Q down, 1 to 6 and 0 pick a gear, and
Shift is the clutch if you want to work that too. The engine starts by itself, also after a stall.

For the quickest launch, hold W and S at a standstill, let the revs settle, and let go of S.

If the picture cannot keep up with a 60 Hz screen, it is drawn slightly smaller until it does.

**Run benchmark** on the first sign drives itself for 22 seconds and reports the frame rate your machine holds.

## Work on it

| Command | Does |
|---|---|
| `npm test` | Runs the automated tests |
| `MEASURE=field npx vitest run tests/race/measure.test.ts` | Runs whole races, in minutes; the file says what else it can do |
| `npm run typecheck` | Checks the types |
| `npm run build` | Checks types, then writes a static site to `dist/` |
| `npm run preview` | Serves that build |
| `node tests/visual/capture.mjs` | Takes pictures of the build (needs Playwright) |
| `node tests/visual/play.mjs` | Plays the build with real key presses (needs Playwright) |
| `node tests/visual/listen.mjs` | Records what the build sounds like in ten scenes (needs Playwright) |
| `node tests/visual/film.mjs lock` | Films a movement as a strip of pictures (needs Playwright) |

```
src/core/     fixed-step clock, driving session, rewind, recordings for replays, frame statistics
src/sim/      engine, turbo, clutch, gearbox, driveline, heat, body motion; no graphics code
src/world/    sun, weather and the light they give, the sky, roads, land, street lamps, the festival,
              life in town, things that break, traffic, autopilot
src/garage/   the cars for sale, paint, parts, set-up, rating, and which rivals fit
src/race/     routes, racing line, rivals, races, points, drift zones, speed traps, saved progress
src/audio/    engines, tires, wind and places as sound, the radio, and the mix of them
src/render/   renderer, cameras, car model, materials, rain, smoke, dents, photos, TV cameras, night
              lighting, film curve
src/render/cockpit/   the cabin: light, materials, gauges, screens, glass, mirrors, hands
src/input/    keys, gamepads, steering wheels, rumble, and what they make the driver do
src/ui/       map, menu, displays while driving and racing, signs, benchmark
cars/         one data file per car
models/       the 3D models, and the scripts that build them, the textures and the music
public/       the built textures, music and sounds, with credits
tests/        automated tests, and visual checks in tests/visual
```

A few rules keep it workable: SI units in the code, physics at a fixed 1,000 steps per second, and no graphics code in
`src/sim` or `cars`. A test enforces the last one.

Models and textures are original and generated by the scripts in `models/`, except for the hand inside the gloves.
Licenses are in [public/CREDITS.md](public/CREDITS.md).
