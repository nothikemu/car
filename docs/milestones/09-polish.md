# Milestone 9: Polish

**Done when:** 60 fps on a mid-range PC, as far as that can be judged without one.

The processor's share of that is measured and fits, see below. The graphics card's share is not: there is none where this is
built. The benchmark in the menu tells it for your machine in 22 seconds.

## What was built

- **Your own controls.** Every key can be changed. Steering wheels with pedals work after a short set-up that asks you to turn
  and press. Gamepads shake with the curbs, the gravel, the wheels that lock and the crashes. H is the horn, F fills the screen.
- **A radio** with four stations and eight songs, all written for this game and played by its own instruments, without a single
  sample. N changes the station. It plays on like a real one while you are away. On the big stage of the festival there is
  music of its own, and the screens, the lights and the dancers follow its beat.
- **Life in town.** People stroll on the sidewalks, stand around and talk, sit in the cafe and shop at the market by the harbor.
  They leap aside when you come too close. Cars are parked along the streets, and at night and in the rain hardly anybody is out.
- **Things that give way.** Chairs, tables, stalls, signs and street lamps fly when you hit them, count as wreckage for your
  points, and make the sounds of what they are made of. A lamp that lies on the ground is dark. Replays show all of it.
- **The island in the paint.** Houses, woods and hills are mirrored in cars, windows and puddles, lit shops at night included.
- **Everybody bends now.** Rivals, traffic and parked cars crumple where they were hit, lose paint down to the metal, and a broken
  headlight stays dark. They share the way the player's car does it, sixteen of them at a time.
- **Shops with something in them**: books, bottles, clothes and cakes, on shelves and behind the glass.
- **Smaller things.** Spokes blur at speed, rivals have their place and name above them, cars can be sold, trees change from one
  form to the next without a gap, people have faces.
- **Half the work for every frame**, and nothing left to prepare once you drive off.

## A bug that had been there since Milestone 4

The soft dark patch below every other car was drawn in the wrong place, all of them in a heap at one spot of the map. That is why
traffic and rivals always seemed to hover a little. It is fixed, and a test watches over it now.

## Measured

On a 2.1 GHz server core, with everything but the drawing itself, at 1280 by 720:

| | Before | After |
|---|---|---|
| Work per frame, through town with 100 cars around | 40.6 ms | 20 ms |
| The same on the forest road at 56 mph | 38.2 ms | 17.9 ms |
| The same in town on a stormy night | 45.1 ms | 23.0 ms |
| Frames per second through town, without the measuring tool | 30 | 60, and 99 of 100 under 34 ms |
| Objects drawn per frame | 1,536 | 850 |
| Data sent to the graphics card per frame | 3.6 MB | 0.4 MB |
| Shaders that are first needed while driving | 16 | 4, three of them before a race starts |
| Until the start button works, without the download and the graphics driver | 8.5 s | 7.7 s |

A desktop processor is about twice as fast as this core (an estimate), so about 10 ms of the 16.7 that 60 fps allow, and about four
seconds to start, plus the download of some 38 MB and whatever the graphics driver needs. Pictures taken before and after all
this differ by film grain only.

649 automated tests pass, and all 13 parts of the browser test, which plays the finished build with real keys and clicks.

The eight songs are at one loudness, −13 LUFS, and none of them clips. 460 people in town cost 0.3 ms per frame, a cafe full of
flying chairs less than 0.1 ms.

## How to run it

```bash
npm install
```

```bash
npm run dev
```

## What to test

1. Run the benchmark in the menu, and tell the number. It is the one thing this report cannot know.
2. Drive into town by day. Walk the car along the sidewalk, slowly, then not so slowly.
3. Knock over a street lamp at night. Then watch the replay.
4. Press N until you like a station, and drive to the festival with it on.
5. Park in front of a shop at night and look at the hood.
6. Race, look at the signs above the others, and then push one of them into the rail.
7. Menu, Controls: put the handbrake on another key. Plug in a wheel or a gamepad, if you have one.
8. Watch the wheels of the car beside you from standstill to 40 mph.

## Known issues, and what still looks fake

- **Nobody has ever listened to it.** Loudness, pitch, tempo and balance are measured. Whether the engines sound right and the songs
  are any good is for you to say.
- **Never tried on real hardware:** the frame rate on a graphics card, a real gamepad's shaking, a real steering wheel.
- Steering wheels get no force feedback. Browsers do not offer any.
- Glass never breaks, and nothing falls off, however hard the crash.
- All six cars share the shape of one cabin. Trim, steering wheel, dials and light differ.
- People have no fingers, and faces of few lines. Up close they are figures, not people.
- Houses come in a few kinds and repeat. What is behind their windows is painted into the glass.
- At about 50 m a tree changes its form over a few meters, and if you look for it you see dots.
- From outside, the wipers of the cars do not move.
- In a replay the weather and the hour are those of now, not those of then.
- There is nobody else online, and no story. It is one island, eight races, and whatever you make of it.
