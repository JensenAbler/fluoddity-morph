# Path 27: creatures arrive as themselves where they can

The default since Dec 22, 2026. `?path=26` opens the one before. Jensen asked for this on Dec 21, 2026: keep Path 26's smooth ride, no stops, but don't "sand off the edges of things that can still fit".

## Why

Path 26 swaps any creature it thinks might brake for a gliding stand-in (`target26`). That happens to 129 of the 227 library creatures: most of the Archive and Core presets, and only 7 of the 70 Favorites. In the logs, nothing on screen under Paths 25 and 26 pushed backward in empty space, against 46% of the library as saved.

The swap is small in rule space. The median stand-in sits 1.6 away from its save, where two random creatures are 12 apart. It changes the gait more than the shape.

## How

1. **The ride is Path 26's**, between the same stand-ins. With nothing given back, the two are identical (tested).
2. **Over the last 36% of a leg the creature turns into its saved self**, and turns back over the first 36% of the next leg. The strafe and drive can turn together or one can lead, which goes a different way around the point where they cancel.
3. **A rehearsal decides how much comes back.** `trial27.js` plays the end of that exact trip with 659 particles on the CPU, from three starting fields, in a worker. It tries 100%, 80%, 60%, 40% and 20% and keeps the first that is no stiller than the limits, or than Path 26 on the same trip. If nothing passes, or the answer is late, the stand-in stays.

The logs carry `evolve.share`: null before the turn, then the share in force.

## Looking ahead

Since Dec 22 the trip is also played *before* the destination is settled (`foresee`), while the leg before it is still on screen. A trip that goes mostly still, or stops many particles of a cohort at once, is turned down and the next pick gets its turn. The planner's own learned cost could not do this job: across 232 simulated legs it had no relation to which ones stopped (rank correlation 0.04). The rehearsal does: it flagged 12 of the 15 arrivals that went still in four tours, and turned down a quarter of all trips. Who does the picking is in `creatures.md`.

## What the simulation says

Four itineraries of 60 legs through the whole library, the same for both planners, on starting fields the rehearsals never saw:

| | Path 26 | Path 27 |
|---|---|---|
| 14-tick windows with most particles still | 1.9% | 2.0% |
| Separate still spells | 78 | 81 |
| Sudden field-wide stops (over 15% of particles) | 64 | 65 |

Of 131 arrivals at a creature Path 26 changes, 54 got some of it back: 9 all of it, 24 got 60–80%, 21 got 20–40%.

A second check looked only at trips Path 27 changes, in the C++ simulator from Path 26's own tests: 33 legs from a fifth itinerary, two starting fields each. Plays with a sudden stop of over 15% of the particles went from 9 to 13 of 66. That is small, but it points the wrong way. If Jensen sees stops, tighten `STILL`, `GROUP_STILL` and `STOP` in `path27.js` first. At 0.25, 0.5 and 0.12, stops fell slightly below Path 26's and 28 of 94 arrivals got something back.

## Limits

- **Most stand-ins stay.** Some saves stall outright. Others are lively as saved, but every straight way there from a glide crosses a dead stretch. Reaching those needs a different approach, not looser limits.
- It is a reduced model: a small wrapping field, no gravity, hazard, walls, fences or camera. It agrees with the earlier C++ simulator on which saves stall (correlation 0.89 over 65 creatures). It has not been checked against phone footage.
- It assumes one physics step a frame and a 25-second leg.
