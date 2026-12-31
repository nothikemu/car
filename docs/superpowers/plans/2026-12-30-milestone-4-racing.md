# Milestone 4: Racing

**Done when:** you can pick a race on the map, start in a field of eight, fight through it, win credits, and find that the
roads in between have traffic, drift zones and speed traps on them.

## Decisions

- **Rivals drive the real car.** Same tires, engine and weight as the player's, through pedals and a wheel. They cannot do
  anything the player could not do. A full car costs about 25 ms per simulated second, so eight fit easily.
- **One clock.** All cars step together a thousand times a second, so that contact between them is fair and exact.
- **Routes are built, not drawn by hand.** A race names roads and distances. The rest is worked out from the island: the
  curve through each junction, how much pavement there is on either side, the fastest line and the speed it allows.
- **Rivals plan.** Each follows the racing line, looks for a gap when it is held up, gives room to a car beside it, and
  brakes for one it would run into. They differ in how much of the car's grip they dare to use.
- **No traffic in races**, except where the race says so. Traffic is what makes the roads in between alive.
- **Everyday vehicles are lighter.** They follow lanes by rule until something hits them. Then the real chassis takes over.
- **Rewind** needs every number the physics keeps. A recorder collects them once from the objects themselves, so nothing can
  be forgotten.
- **No sound yet.** That is Milestone 5.

## Order

- [x] Several cars on one clock, and contact between them
- [x] Routes, racing line, speeds
- [x] Drivers, tested by whole races without a picture
- [x] Rival cars on screen, in their own colors, cheaper with distance
- [x] Race: grid, countdown, places, laps, results, credits, saved bests
- [x] What the player sees of it: gates, line on the road, places, events on the map
- [x] Rewind
- [x] Traffic: vehicles, lanes, junctions, being hit
- [x] Drift zones, speed traps, skill points
- [x] Verify, document, update the page

## Where this stands

Finished. The report is in [docs/milestones/04-racing.md](../../milestones/04-racing.md).
