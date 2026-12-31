# Milestone 3: The island and real handling

**Done when:** you can drive from the beach over the pass to the harbor and want to do it again. The first half is true and
tested: an autopilot drives every road end to end without touching anything. The second half is for a person to say.

## What was built

### The car

- **Tires.** They grip up to a peak and then slide, share their grip between turning and driving, and need a moment to build
  force. Asphalt, gravel, grass and sand differ.
- **Suspension and body.** Four wheels on springs, dampers and anti-roll bars, and a free body: it can jump, lean and roll.
- **Help.** Anti-lock brakes, traction and stability control, each a real controller. The menu has three levels. With full
  help the car still drifts: the traction control lets the rear go when you ask for it with the handbrake.
- **Things to hit.** Rails, walls, trees, poles and houses. The car bounces and scrapes. It does not dent yet.

### The island

- **Land.** 7 by 5 km with a volcano, worn by simulated rain. Roads were laid by a path finder and cut into the land.
- **Roads.** 63 km: a coast road, a four-lane highway, two mountain passes, lanes, town streets and dirt tracks, with rails,
  walls, a bridge, lamps, arrows at tight bends, and signs that name the roads ahead.
- **What stands on it.** 140,000 trees and bushes of eight kinds, grass and crops around the car, 618 buildings, a harbor, farms, an
  airfield, a lighthouse and wind turbines. Windows light up at night and have rooms behind them.

### Around it

- **Map.** The whole island as a paper road map. Eight places to start from.
- **Outside view.** Speed, gear, revs and a small map that turns with the car. Road names go up on a street sign.
- **Gamepad.** Triggers, sticks and buttons, also in the menu and on the map.
- **Settings** stay when the page is closed, where the browser allows it.
- **Slow machines.** The picture shrinks and grass and trees thin out, step by step, until it runs smoothly.

## Measured

| | |
|---|---|
| 0 to 60 mph | 2.8 s with a launch, 3.5 s without |
| Top speed | 206 mph |
| 60 to 0 mph | about 100 ft |
| Cornering | 1.1 to 1.3 g |
| Drift | holds 20 to 40 degrees on the keys, from 24 to 80 mph |
| Lap of the Ring Road by autopilot | 12.8 miles, never more than 0.3 m off its line |

## How to run it

See the [README](../../README.md).

## What to test

1. **Benchmark first**, then **Copy result**. It drives the east coast in the best picture.
2. Start at the harbor and drive the coast road to Vesper Pass, then down into town.
3. Drift: at 40 mph turn in, tap Space, keep the gas and the direction. Let go to straighten.
4. Set help to None on the runway and floor it.
5. Hit a rail at an angle, then a tree head on.
6. Drive a dirt track, then grass, then sand.
7. Drive the pass at night.
8. If you have a gamepad, plug it in. It was tested with a pretend one only.

## Known issues, and what still looks fake

- **Never seen on a real graphics card.** Frame rate is unknown.
- Toward the sun the haze is too bright, and the volcano looks smooth from afar.
- Cracks in dark rock look like cells. Trees change over to cards with a visible pattern at middle distance.
- Walls of the same house type repeat. There are no people, animals or parked cars.
- Nothing dents, smokes or leaves marks, and there is no sound.
- The land does not reflect in the car's paint.
