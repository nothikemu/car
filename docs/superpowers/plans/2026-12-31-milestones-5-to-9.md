# Milestones 5 to 9: sound, garage, sky, spectacle, polish

The owner asked on 2026-12-31 to finish all of them without stopping in between. Each still ends with a report in
`docs/milestones`, tests, a push and an updated page.

## 5 Sound

**Done when:** eyes closed, you can tell rpm, load, gear and place.

- **No recordings.** Every sound is worked out from the physics, sample by sample. Engines are pulses from each cylinder,
  sent through a simulated exhaust pipe, so that a different firing order or pipe is a different engine.
- **The sound code knows no browser.** It runs in an audio worklet in the game, and in plain tests that measure pitch,
  loudness and spectrum. Nobody can listen where this is built, and the report has to say so.
- **Inside and outside** are two mixes of the same sources.
- **Place** comes from the island: sea by distance, birds and cicadas by day, crickets at night, echoes between houses.

- [x] Engine: pulses, exhaust pipe, intake, gears, turbo, blow-off, pops, limiter, starter
- [x] Tires, road, wind, knocks and crashes
- [x] Surroundings and echoes
- [x] Other cars, with distance and doppler
- [x] Signals: race start, results, stars, menu
- [x] Mixer, volume in the menu, nothing plays before the first click or while the page is hidden
- [x] Measured balance, report, page

## 6 Garage

**Done when:** cars feel distinct and choosing is hard.

- **Six cars**, all made up: Halden Shrike (the coupe so far), Oriel Finch (front-drive hot hatch), Nordvik Kite (all-wheel-drive
  rally sedan), Marlow Condor (old muscle car, 7 liters, no turbo), Sarti Gheppio (mid-engine V10), Harrow Osprey (off-road
  truck). Data in `cars/`, bodies from `models/cars.py` as one `.car` each plus lighter copies in `fleet.bin` for rivals.
- **Cabins share one shell.** What differs is built and baked as extra parts per car: the steering wheel. Trim,
  leather, dials and light change at runtime. A full cabin for each would add 14 MB per car to the download.
- **Parts and tuning** turn one `CarSpec` into another, in `src/garage`, without touching the physics.

- [x] Drivetrains: front and all-wheel drive, engines without turbo, gearboxes with other numbers of gears
- [x] Five more cars with their own bodies, engines, sounds, handling and cockpits
- [x] Buying with credits, choosing, paint
- [x] Upgrades and tuning, with a rating that says what a car is good for
- [x] Rivals drive different cars that fit the player's
- [x] Report, page

## 7 Sky and weather

**Done when:** the same road looks and drives differently each hour.

- [x] A sun that moves, and light, fog and stars that follow
- [x] Clouds, rain, wet roads, puddles, spray, drops and wipers on the windshield, thunder
- [x] Grip that follows the weather, wind in trees and grass
- [x] Report, page

## 8 Spectacle

**Done when:** screenshots get shared.

- [ ] Tire smoke, dust, spray, sparks, skid marks
- [ ] Damage: dents, scratches, lost lights
- [ ] Motion blur, photo mode, replays
- [ ] The festival: a site with stage, stands and people
- [ ] Report, page

## 9 Polish

**Done when:** 60 fps on a mid-range PC, as far as that can be judged without one.

- [ ] Own key bindings, rumble, steering wheels
- [ ] Settings for the picture, faster loading, less work per frame
- [ ] Everything that still looks fake on the lists of the older reports
- [ ] Last report, page

## Where this stands

Milestones 5, 6 and 7 are finished, reports in [05-sound.md](../../milestones/05-sound.md),
[06-garage.md](../../milestones/06-garage.md) and [07-weather.md](../../milestones/07-weather.md). Milestone 8 comes next.
Smoke, dust and spray already came with the weather (`src/render/wheel-effects.ts`, `src/render/puffs.ts`).
