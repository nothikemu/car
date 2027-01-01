# Milestone 7: Sky and weather

**Done when:** the same road looks and drives differently each hour.

## What was built

- **A day.** The sun moves from morning to dusk, and the moon and the stars take over at night. Pick an hour in the menu, press
  T for the next one, or let time pass: once around the clock in 48 minutes. Light, shadows of the mountains, haze, street
  lamps, lit windows, headlights, dashboard lights and the clock in the car follow by themselves.
- **Weather.** Clear, clouds, gray, rain, storm and fog, or weather that changes by itself. Clouds throw shadows that travel
  over the land. Trees, grass and the sea feel the wind.
- **Wet roads.** Rain darkens the asphalt, fills the hollows with puddles, and mirrors the lamps as long streaks at night. It
  takes minutes to soak in and longer to dry.
- **Rain on the car.** Drops stand on the paint. On the windshield they land, grow and run, and each bends the picture behind it.
  Two wipers sweep them away, by themselves and as fast as it rains. At speed the water creeps up the glass.
- **Spray, smoke and dust.** Wheels throw up spray on wet roads, splash through puddles, smoke when they slide, and raise dust on
  gravel. Whoever follows closely in the rain gets the spray on the windshield.
- **Grip.** Wet asphalt holds about a quarter less. At speed tires swim in puddles and pull the car to that side. Tread matters:
  a slick is the best tire in the dry and the worst in the rain.
- **Rivals** brake earlier, look farther ahead and slow down for it. Traffic drives slower too.
- **Thunder** comes after the lightning, later and duller the farther away it was.

## Measured

Stopping from 60 mph and getting there, in the Shrike:

| Tires | Dry | Wet |
|---|---|---|
| Stock | 93 ft, 3.3 s | 126 ft, 5.0 s |
| Sport | 90 ft, 3.1 s | 117 ft, 4.5 s |
| Semi-slick | 86 ft, 2.9 s | 137 ft, 5.5 s |
| Slick | 83 ft, 2.8 s | 169 ft, 7.2 s |
| Gravel | 98 ft, 3.5 s | 127 ft, 5.0 s |

- Six races at the hard level on soaked roads with full puddles: no crash in five of them, two in the Cinder Rally, where one
  rival had to be put back on the track. Lap times are 15 to 20% longer than in the dry.
- The ground gets 240 times as much light at noon as at night. The exposure of the picture makes up for a factor of 6, as eyes
  do.
- Dry weather skips all rain shaders, and under a closed sky no shadow maps are drawn.
- Sun, weather, wipers, wet grip, spray and thunder have their own tests, without a browser.

## How to run it

```bash
npm install
```

```bash
npm run dev
```

## What to test

1. Drive the Ring Road in the afternoon, then press T until dusk, and once more for the night.
2. In the menu pick Storm and sit inside. Watch the wipers, then drive fast and see the drops creep upward.
3. Brake hard from 60 mph in the dry and in the rain.
4. Put two wheels through a puddle at 100 mph.
5. Tick "Time passes" and "Weather changes" and drive around the island.
6. Race in the rain on slicks, then on sport tires.
7. Follow a rival closely in the rain.

## Known issues, and what still looks fake

- **Puddles mirror the sky and the lamps, not the houses and cars around them.** That needs the screen mirrored into itself, which
  costs a lot. At night most of it is lamps anyway.
- Rain falls through bridges, roofs and trees. Only the cabin is dry.
- Puddles do not fill up while a car stands in them, and cars leave no dry tracks.
- The wipers are only seen from inside. From outside the cars have none.
- Dusk keeps its colors a little longer than the real one would.
- Fog is even everywhere. It does not gather in the valleys.
- Nobody has listened to the thunder. It is measured for loudness and pitch only.
- The cost of rain on a real graphics card is not known. The windshield needs a second copy of the picture while it rains.
