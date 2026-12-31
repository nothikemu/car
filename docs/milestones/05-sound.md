# Milestone 5: Sound

**Done when:** eyes closed, you can tell rpm, load, gear and place. The measurements say so. Nobody has listened to it yet:
the machine it was built on has no speakers, so every judgment came from spectra and loudness. Yours is the first ear.

## What was built

Nothing here is a recording. Every sample is worked out from what the physics does at that moment.

- **Your engine.** Each cylinder sends a puff into its exhaust, sharp under load and soft when it coasts. A simulation of
  waves in a pipe turns those into the sound at the tail end. The V8 rumbles because its two sides fire unevenly.
- **Around the engine:** intake, valves, turbo whistle, blow-off, gears that sing with speed, knocks in the driveline, a
  starter, a stuttering rev limiter, and pops after you lift.
- **Tires and air:** rubber that squeals as it slides on dry pavement, stones on gravel, a swish on grass, wind, crashes with
  sheet metal and glass, and scraping along rails.
- **The island:** surf by the sea with gulls, birds and cicadas by day, crickets at night, a hum in town. House fronts, rock
  and woods throw your engine back at you.
- **Other cars:** the seven nearest, each with its own engine. Their pitch falls as they pass. Drivers honk when you make
  them stop hard.
- **Inside and outside** sound different. The menu has sliders for everything, your engine, and the rest.
- **Signals** for the start lights, laps, the finish, stars and points.

## Measured

| | |
|---|---|
| Idle to full throttle at the speakers | about 20 dB, which small speakers can still play |
| Pitch | on the engine's speed at 900, 2,500, 4,200 and 6,800 rpm, at least 18 dB above anything in between |
| Work | two seconds of sound with seven other cars take less than 0.7 seconds of one core, usually far less |
| Where a browser gives sound no thread of its own | it plays from the game's thread |

`node tests/visual/listen.mjs` records ten scenes from the built game as WAV files.

## What to test

1. Start the engine, let it idle, then hold W and S and let go of S.
2. Lift at high revs and listen for pops and the blow-off.
3. Press C at full throttle to go in and out of the car.
4. Drift on the airfield, then drive onto the grass.
5. Stop at the beach, then in the woods at night, with the engine off.
6. Drive fast through the town between the houses.
7. Is anything too loud, too quiet or annoying? Say which.

## Known issues, and what still sounds fake

- **Unheard.** The balance is calculated. Expect one or two things to be off.
- Tire squeal and crashes are the hardest to make from nothing, and the likeliest to sound artificial.
- No music or radio yet, and no voices.
- Browsers stay silent until the first click or key.
