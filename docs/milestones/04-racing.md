# Milestone 4: Racing

**Done when:** you can pick a race on the map, start in a field of eight, fight through it, win credits, and find that the
roads in between have traffic, drift zones and speed traps on them. All of that works and is tested. Whether one more race
is hard to resist is for a person to say.

## What was built

### Races

- **Eight of them**, from three laps around the harbor to 20 km around the island. One runs at night, one on gravel. Pick
  one on the map, or stop at its arch and press Enter.
- **Rivals.** Up to seven, in the same car as yours, with the same tires, engine and weight. They follow a racing line worked
  out from the road, look for gaps, give room to a car beside them and brake for one ahead. They cannot cheat.
- **Three levels.** On Easy a careful driver wins. Hard wants a clean and fast race.
- **On the way:** a traffic light, your place, laps, the gap to the cars around you, a line on the road that turns red where
  you should brake, results, and credits for every finish.

### In between

- **Traffic.** Up to 36 vehicles around you: hatchbacks, sedans, SUVs, vans, pickups and trucks. They keep to their lanes,
  give way, brake for you, and get knocked about by the full physics when you hit them.
- **Six speed traps** with a display that shows your speed, and **five drift zones**. Up to three stars each.
- **Points** for drifts, jumps, speed and near misses. They add up in a chain, and a crash loses it.
- **Rewind.** Hold B and up to 25 seconds run backward, for every car.
- **Progress** is saved in the browser: credits, best times and stars.

### Repaired on the way

A stand-in that races with four keys found faults that had been there for a while:

- The car slid sideways on its own when you steered with the gas down. Now it slides when you ask with the handbrake, or
  with the help switched off. The deepest slide in a quick left and right at 35 mph went from 44 degrees to 8.
- Side roads met the main road with a step of up to 44 cm, enough to throw a car over. The ground also stood up to 4.7 m
  above the pavement drawn in some rounded corners. Now ground and picture agree everywhere, and no step is above 6 cm.
- A car on its roof spun faster and faster. Now it slides to a stop.
- Rock beside the road threw the car into the air. Now it scrapes, and driving help keeps the car from rolling over.

## Measured

| | |
|---|---|
| All eight races with full fields, 60 cars, medium | everyone home, nobody had to be put back on the road |
| Crashes among rivals | at most 4 in a race |
| Field across the line | within 3 to 7 seconds |
| Careful driver with keys (70% of the best speed) on Easy | won 4 races of 4 |
| Decent driver with keys (82%) on Medium | won 1 of 4, 4 to 7 seconds behind the winner in the others |
| Work per frame outside the graphics | 0.6 ms with full traffic, 2.5 ms with eight racing cars |

The drivers with keys are programs. A person will do better in some places and worse in others.

## How to run it

See the [README](../../README.md).

## What to test

1. **Benchmark first**, then **Copy result**. Nothing here has been seen on a real graphics card yet.
2. Open the map, pick Harbor Circuit, and race it on Medium. Was it too easy or too hard?
3. Crash on purpose, then hold B.
4. Crater Climb, then Pass Descent. Do the rivals feel fair when you are side by side?
5. Tap Space in a bend at 40 mph, keep the gas and the direction. Then try the South hairpins drift zone.
6. Pass cars in traffic as closely as you dare and watch the points.
7. Take the highway speed trap flat out.
8. Turn the driving help off in the menu and drive a lap.

## Known issues, and what still looks fake

- **No sound.** That is the next milestone, and the biggest gap.
- **Never seen on a real graphics card.** Frame rate is unknown. A real gamepad has not been tried either.
- Rivals all drive the same coupe in different colors. More cars come with the garage.
- Nothing dents, smokes or leaves marks. Hits have no consequences beyond lost time.
- Traffic has dark windows without people behind them. There are no parked cars and nobody on foot.
- Rivals have no names above their cars. The display lists them.
- Credits cannot be spent yet.
- Toward the sun the haze is too bright, and the volcano looks smooth from afar.
- Trees change over to flat cards with a visible pattern at middle distance, and houses repeat.
- The land does not reflect in the car's paint.
