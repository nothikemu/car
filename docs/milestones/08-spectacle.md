# Milestone 8: Spectacle

**Done when:** screenshots get shared.

## What was built

- **Photo mode** (P, or the menu). The world stops, and a camera walks around the car: lens, aperture, focus, shutter, brightness,
  tilt, time of day and five kinds of film. A picture is made of 96 exposures, each from another spot on the lens and another
  moment. So what is out of focus blurs, wheels turn and the road streaks as on a real photo, not as a filter. Pictures have up
  to 5.8 million pixels.
- **Replays.** After every race, and of the last 90 seconds on the road. A director picks the cameras: along the road, from a
  helicopter, and on the car. Or look from behind, from the driver's seat or all around, in slow motion too. You hear the cars
  pass the camera. Photos can be taken out of a replay.
- **The festival** stands beside the runway, right behind the garage: a gate, tents, food trucks, a stage with screens and moving
  lights, a big wheel, 500 people who dance, clap and film, and hot-air balloons, three there and eight more over the island. On
  clear nights there are fireworks. Six race cars are parked before the barrier. It is a place on the map.
- **Spectators** behind barriers at the start lines of the races.
- **Damage.** Metal bends where it was hit, paint scratches down to the metal, and headlights and tail lamps break. Dirt roads make
  the car dirty, mud more than dust, and rain washes it. R repairs everything, and B takes it back.
- **Skid marks** on roads and torn up ground beside them. They fade in minutes, in the rain in seconds.
- **Sparks** when metal scrapes, bits that fly in a crash, and **flames** from the exhaust when you lift off at high revs or shift
  at full throttle. Straight pipes and big engines burn the most.
- **Smoke, dust and spray** have real shapes now, and pass light from behind.
- **Motion blur** while driving, which leaves the car and the cabin sharp. It can be switched off in the menu.

## Measured

- Replays put every car within 2 cm of where it was, wheels and revs included.
- The festival and the balloons have about 130,000 triangles, a tenth of what a view of the island has. Its crowd adds up to
  200,000 when you stand in the middle of it.
- Dents, sparks, flames, smoke, the photo camera, its exposures, recordings, the TV director, the festival ground and the people
  all have tests without a browser. Photos and replays are also tested with real clicks.

## How to run it

```bash
npm install
```

```bash
npm run dev
```

## What to test

1. Drive past the sunset, press P, pick an 85 mm lens and f/1.4, click on a headlight, and take the picture.
2. At 100 mph press P, set the shutter to 1/30 s, and look at the wheels and the road.
3. Win a race and watch the replay. Switch to slow motion when somebody brakes.
4. Pull the handbrake at 50 mph and look back at the marks.
5. Scrape along a rail at night. Then hit something with a front corner, and see which headlight still works.
6. Go to the festival at night and wait for the fireworks.
7. Drive the Cinder Track, then look at the car in the photo mode.

## Known issues, and what still looks fake

- **Only your own car shows damage.** Rivals and traffic throw sparks, but do not bend.
- Glass never breaks, and nothing falls off.
- Motion blur knows how the camera moves, but not how other cars do. They stay sharp even when they come toward you.
- People have no faces and no fingers. From a few meters away they look like mannequins.
- Nobody is on the sidewalks yet, and the festival is silent: no music, no cheering.
- Saving a photo may be blocked where the page is shown inside another one. Then the sign says to save it from the picture itself.
- In a replay the weather and the hour are those of now, not those of then.
- How fast a photo develops on a real graphics card is not known. It should take a second or two.
