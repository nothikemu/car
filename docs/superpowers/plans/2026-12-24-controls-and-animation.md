# Simpler controls and better animation: Plan

**Asked for:** "let it turn fully, and make the animations better + why so many keys for driving."

**Read as:** the driver can look all the way around; the steering wheel goes to full lock the way a person turns it; hands,
arms and feet move like a person's; and driving needs W A S D and nothing else.

## Decisions

- **Wheel.** A key no longer turns it at a fixed rate. It speeds up and settles like something moved by hands, at most
  about 410 degrees per second on the way in and 540 on the way back. Full lock takes about 1.3 s instead of 0.5 s.
- **Hands.** They stay on the rim for the first quarter turn. In a tight turn the inner hand goes to the top and pulls while
  the other pushes, always one of them holding, and a hand meets the rim at the rim's own speed. When the wheel runs back,
  it slides through loose fingers at a quarter to three.
- **Arms.** Elbows swing out as a hand goes up. Shoulders give a little.
- **Lever.** The gearbox waits for the hand: clutch while it reaches, then the lever and the gear move together. Holding the
  clutch sends the hand to the lever early.
- **Paddles.** Fingers pull them, and only when the driver shifts. In automatic they stay still.
- **Feet.** The right foot works throttle and brake, the left one the clutch. Pedals move, and knees with them.
- **Head.** Turns all the way around, leaning between the seats to see out of the back. Mouse movements are smoothed. The
  view waits for you while the car stands still.
- **Start.** Pressing Start driving starts the engine: needles sweep, screens come on, the car shakes as it catches.
- **Keys.** The sign shows W A S D, the mouse, C and Esc. Esc opens a menu with everything else: time of day, view, gearbox,
  seat, readout, back to the road, benchmark. The game stands still behind it. Shift keys are shown only once a manual
  gearbox is picked. Headlights look after themselves.

## Where this stands

- [x] Wheel and hands
- [x] Arms, lever, paddles, road kick (paddle fingers still to be looked at up close)
- [x] Feet (final light bake still to run: `models/cockpit/make.sh 560`)
- [x] Head
- [ ] Start sequence
- [ ] Menu and keys
- [ ] Films of every movement looked at (`tests/visual/film.mjs`), all tests, docs, private page
