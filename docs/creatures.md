# New creatures: a predictor, a judge and a planner

On by default since Dec 22, 2026. Path 27 now visits creatures nobody has seen before, bred while you watch, among the ones in the pool. The **new creatures** slider in the Evolve panel sets how many (0.5 is every other stop, 0 plays only the pool). `?path=26` still opens Path 26, which knows nothing of this.

Jensen asked for a system that "steers us towards things that feel novel compared to what we've seen recently" and follows his taste "through continual feedback". He agreed to three separate parts, because each learns from something different:

| Part | Question | Learns from |
|---|---|---|
| **Predictor** (`predictor.js`) | What would this creature do in a long run? | simulation |
| **Judge** (`judge.js`) | Would he like it, and is it a change right now? | his thumbs |
| **Planner** (`path27.js`) | Can we get there from here without anything stopping? | rehearsal of the trip |

They meet in `src/creatures/breeder.js`, which runs in a worker during each leg and settles the stop *after* the one on its way.

## The core: creatures that only live in a clump

Added Dec 22, 2026. Jensen: "introduce a gravity field that forces particles together, and as soon as the critical mass is reached it disappears. This should all be in fast forward and time resumes as normal once the creatures emerge from the core."

Some creatures lie still when their particles are scattered and live when they start in a dense dot, which is how the studio starts a save that is loaded from the menu. In the middle of a morph the particles are always scattered. So Flies, Snake, Rhombus and the swimmers either arrived as a stand-in or did not arrive at all. `src/evolve/core.ts` gives them a way in:

1. **Fall**, about 2 seconds. Radial Gravity (Strafe) pulls everything to the middle while the old creature's own push fades out. Left alone, some of them come alive in the core and swim back out.
2. **Critical mass.** 97% of the particles are within 0.03 world units of the middle, measured on a thousand of them (`src/telemetry/gathered.ts`). The pull is gone and the rule, physics, trails and color are the saved creature's, untouched. If a device cannot measure it the fall goes by the clock.
3. **Emerge.** Still in fast forward, for as long as this creature takes: 280 to 2,800 ticks.
4. **Stay.** Normal speed for 0.8 of a stride (20 seconds). Then an ordinary Path 27 leg leaves from it.

Fast forward is 8 physics steps a frame, or fewer on a device that drops below 28 frames a second. A studio already running faster keeps its own rate, and the pull is weakened so that the fall takes as long.

Checked on four simulated journeys, 22 falls in 71 legs: every fall took 1.8 to 2.8 seconds, and no leg out of the core had more than 12% of its particles stop at once. The creatures kept moving for the whole stay, except Blocks2, which only shares a rule with Blocks and was then taken off the list. In Chrome, on the real shaders, 10% of Flies' particles are at rest at normal speed, flat and in simulation alike. From a scattered start it is all of them.

`src/creatures/coreBorn.js` lists 28 creatures, with the time each takes and what it does afterward. `tools/creatures/makeCore.mjs` finds them. The predictor only knows scattered starts, so the judge sees these as they were measured out of a clump. The **cores** slider sets the share of stops (0.25). It is never two in a row. At 0 they are treated like any other creature again.

## Risk: tame and wild newborns

Added Dec 22, 2026, after Jensen said "we need to take more risks, because a lot of this is feeling the same". He was right. His first 76 newborns were only 0.59 apart in looks, where two library creatures are 0.77 apart, and their expected rating was 0.86 where the library's is 0.10. The best of a thousand children by taste is always the same sort of extreme: fast, glittering, heavy-trailed. 75 of the 76 shared one physics family.

- **Wild ones.** The **risk** slider sets what share of newborns are wild (0.5). A wild one is a *leap* (one rule mutated hard), a *chimera* (half of two rules) or a *mosaic* (each wave from a different creature), in a body from any physics family. Parents are drawn from the whole pool, liked or not. They are ranked by how unlike the last forty arrivals they look, and taste only holds back the ones it is sure he would hate. The limits on speed, texture and trails are looser. The ones on stillness are not, and the planner is just as strict.
- **Tame ones** no longer gain anything from being liked beyond 0.6, their parents repeat less, and what was on lately counts for more in every pick.

With his real votes and memory, 24 tries each, looks measured on the 20 traits:

| | Before | Tame | Wild |
|---|---|---|---|
| How far apart they look (his 76: 0.59, library: 0.77) | 0.62 | 0.71 | 0.78 |
| Distance to the nearest of his 76 | 0.27 | 0.31 | 0.45 |
| Expected rating | 0.81 | 0.68 | 0.03 |

An expected rating near zero is the point: those are the thumbs that teach the judge something. On four journeys (152 legs) one leg had a clear sudden stop (43% of particles, into Wild 13 · Peony × Brain Coral) and one just touched the 15% line. Four arrivals were mostly still for a moment. About three wild tries in ten found nothing that could arrive smoothly, before twice as many finalists were let through; then a pool creature plays instead.

## One stop, step by step

1. **Conceive.** `genes.js` makes 1,000 children from creatures the judge fancies: a mutation, a cross of whole waves, a blend, or one creature's rule in another's physics.
   A wild one is made differently (see above).
2. **Forecast.** The predictor drops the ones that would sit still, fall apart into dust or repeat a creature we have. About one in five is left.
3. **Rank.** The judge scores the rest on taste and on how unlike the last forty arrivals they would look.
4. **Rehearse.** The planner plays the trip to the best ones. One that cannot arrive as itself without stopping the particles is passed over.
5. **Grow.** The first two through are simulated for 28 seconds (`grow.wasm`), and the judge picks on what they really did.

When it is a pool creature's turn, the judge picks by likes, taste and novelty, and the planner plays that trip too. If it goes still, the judge's next pick gets its turn. That is new for the whole library, and is the planner's main gain here.

If the worker is late or cannot run, Path 27 picks by likes as before. Nothing waits for it.

## Votes

A thumb while a creature is on screen as itself (the last quarter of a leg, or the first quarter of the next) is about the creature. A thumb in between is about the transition. The toast says which. Only the first kind reaches the judge.

- 👍 on a newborn keeps it in the pool, so it returns and has children. On a pool creature it adds a like.
- 👎 only teaches the judge.
- 👍 on a transition still adds what is on screen to the pool.

The judge learns on the spot and remembers on the device (`fluoddity-morph.judge.v1`). Marks in the log carry `about`, `creature` and its `portrait`. Every newborn is logged as a `newborn` event with its whole rule, parents, forecast and measurements, so any of them can be brought back.

## How good is each part?

Measured on things it had not seen. The numbers come from `tools/creatures/train.py`.

- **Predictor.** Learned from 4,200 children bred at random and grown for 40 seconds each. On 609 children of parents it never saw, it explains 53% of how they differ: 84% of trail strength, 80% of speed, 75% of stillness, under 20% of bursts, burnout and phase changes. It tells mostly-still children from moving ones almost every time (AUC 0.96). That is enough to pick what is worth growing, and not enough to skip growing it.
- **Judge.** On creatures from families it never saw, he had liked 70% of its top third, 37% of its bottom third and 58% of all (AUC 0.71, rank correlation 0.37). The nets behind the second and third nursery generations scored 0.26 and 0.19.
- **Novelty.** The creatures he called derivative were 0.18 away from something he had already seen, the others 0.36 (AUC 0.76).
- **Planner.** Playing the whole trip first turns down 30% of trips, and 21 of the 25 on which particles stopped.

And together, on three journeys of 39 legs that nothing was tuned on. They were played by the studio's own evolver on a field 16 times the size of the rehearsal's:

| | Path 27 before | With the judge and new creatures |
|---|---|---|
| Legs with a sudden stop (over 15% of particles) | 5 of 117 | 1 of 117 |
| Legs that ever go mostly still near the arrival | 5 | 0 |
| Particles at rest, on average | 4.3% | 2.0% |
| Different creatures visited | 86 | 108 |

64 of those legs led to a newborn. None of them had a sudden stop.

Choosing a stop takes 9 seconds on a slow cloud CPU, 15 at most. The leg gives it 25.

## Retraining

```
cc -O3 -march=native -ffast-math -fno-finite-math-only -fopenmp-simd -o grow tools/creatures/grow.c -lm
node tools/creatures/makeCreatures.mjs ./grow 4200 set     # about 45 minutes on two cores
python3 tools/creatures/train.py set --write
npm run build:grow                                          # only after changing grow.c (needs clang and wasm-ld)
```

- `ratings.json` holds his 130 ratings from the review pages. Add new ones there.
- `thumbs.txt` holds what was on screen at each studio thumb up to Dec 20 (`marks.mjs` makes it from the logs): day, vote, and 20 traits as letters, in tenths of a standard deviation (`A` is -3, `e` is the library average, `8` is 3). They set the limits for lively creatures. They are not in the judge's training, because nearly all the thumbs-down were for stillness.

## Limits

- **Taste is the weakest part.** It starts from 130 ratings. It needs thumbs.
- The simulator leaves out gravity, hazard, walls, fences and the camera, and its field is small. A creature whose charm is one huge shape will be judged on less than it is.
- A creature of many cohorts is judged on the average of four of its rules.
- Newborns have one cohort.
