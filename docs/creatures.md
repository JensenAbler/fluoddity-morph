# New creatures: a predictor, a judge and a planner

On by default since Dec 22, 2026. Path 27 now visits creatures nobody has seen before, bred while you watch, among the ones in the pool. The **new creatures** slider in the Evolve panel sets how many (0.5 is every other stop, 0 plays only the pool). `?path=26` still opens Path 26, which knows nothing of this.

Jensen asked for a system that "steers us towards things that feel novel compared to what we've seen recently" and follows his taste "through continual feedback". He agreed to three separate parts, because each learns from something different:

| Part | Question | Learns from |
|---|---|---|
| **Predictor** (`predictor.js`) | What would this creature do in a long run? | simulation |
| **Judge** (`judge.js`) | Would he like it, and is it a change right now? | his thumbs |
| **Planner** (`path27.js`) | Can we get there from here without anything stopping? | rehearsal of the trip |

They meet in `src/creatures/breeder.js`, which runs in a worker during each leg and settles the stop *after* the one on its way.

## Transition preference in Path 27

The Dec 23 transition vote at 37.25% of the glide from New 2 (Nodules4 × Gas-blue-flame) to Velvet Surge trained a 42-weight output on the existing motion encoder. A thumb in mid-crossing describes a change. It gives neither creature a vote. The new output measures resemblance to that change, not the probability of a thumbs-up.

Reproduce this fit on Alpha with `node tools/trainTransition27.mjs /var/lib/fluoddity-morph/logs/2026-12-23.jsonl --write`. The trainer selects the one explicitly praised mark, rejects missing or discontinuous data and interpolates encoded controller snapshots over the last 8% of the leg (six seconds at default speed). There was no particle trace. The generated weights contain no session identifiers. The fit is offline. For another round retain the original example and fit the combined set.

The worker scans ordered windows before choosing an ordinary pool stop. A quarter of the time, an extra proposal drawn from the same eligible pool gets a chance proportional to the learned score. Otherwise it draws normally. Candidates still face the same rehearsal. A small bonus can also separate two already viable tame newborns. Wild breeding, core births, the stillness limits and the saved rules are unchanged.

In the training example's reconstruction the planned crossing scored 0.661, versus 0.093 in reverse. Velvet Surge scored highest from this starting point among the 73 Favorites at the time. This is an in-sample check. It cannot establish how well the preference predicts future votes.

## Wild births

The risk slider sets how often a newborn is Wild. Two in three Wild searches aim beyond familiar appearances. They can rewire sensors at two scales, try unlikely pairs of traits and explore directions that the taste model would normally avoid. The worker grows the candidate first and checks all 20 measured traits. It requires at least 0.40 visual distance from the closest member of the pool and 0.45 from recent arrivals. The path still has to pass rehearsal. When no candidate qualifies within the search budget the tour can use a regular stop.

See [Sound and touch](sound-and-touch.md) for the 75-second default stride, live controls, and recording credits.

## Birth gravity

Some creatures move freely from a dense start but barely move when scattered. Path 27 brings these in through a moving patch of radial gravity. The **cores** slider controls the share of stops (default 0.25). At zero the planner treats them as ordinary creatures. The rules and saved physics stay intact.

1. Just before gathering, take one snapshot of the trail field and follow the strongest visible ridge. The path stays in world coordinates even when the camera moves. If there is no usable trail or readback takes longer than 750 ms, use a bowed orbit. The sphere uses great-circle distances and the flat field respects wrapping.
2. Ease the local pull in over four seconds at normal playback speed. Widen its reach while a seed is missing. Each particle settles at its own radius inside the seed so a dense patch can keep its shape.
3. Use the first sample to choose a grouped or scattered target from [the measured table](../src/evolve/gathering.ts) using the rule and physics identity in `coreBorn.js`. Keep that target for the entire birth.
4. Measure up to 1,024 distances. Slow the approach as the last particle needed for the target nears a radius of 0.03. The first sufficient reading removes the pull. Without GPU readings, estimate radial travel. A 14-second limit prevents a stuck birth.
5. Blend the rules, color and local drive over 1.25 seconds. Hold the selected speed for the first second after release, ease up over four seconds and stay fast through the creature. Ease back down over four seconds as the next transition starts. The planner excludes the last creature by birth identity and by matching rule and physics, including aliases such as Pearls and Whisker Pearls.

Holding the canvas advances gathering, travel, and release with the boost, up to 12×. The release blend keeps at least five frames at typical display rates. Even when extra ticks run on fewer particles, the first tick moves the others by their full share of the pull, with the same soft stop. The probe still samples the entire population. Formation counts actual physics ticks only once.

With sound enabled, projected movement controls the continuous bed. Nearby particles moving across one another and differences in their sensor readings drive impacts. A handful of bright patches in the rendered image determine how loud and layered the result can get. Transitions favor rainstick, bamboo, water and rolling marble gestures. These can also surface during a stay.

### How little gathering is enough?

The December 22 study used the 28 identities found by `tools/creatures/makeCore.mjs`. Run `node tools/creatures/measureGathering.mjs > results.json` with a C compiler to repeat the initial screen. Add `--quick` to try Blanket alone.

- The first 1,008 trials used 12 release levels from scattered to 97%, three seeds and 10,544 particles. Radially displace a matched initial field, switch gravity off and let the saved rule run for 2,800 ticks. Compare four late windows with a 97% release from the same seed. A particle counts as still if its net travel is under one pixel in 14 ticks.
- Look for at most 32% still, within ten percentage points of the control, at least 80% of its mean log travel, and a difference of at most log(2) in log-transformed excess density at four pixels. Require a second passing level immediately above the candidate. Refine the lower edge and check a fresh seed at 42,192 particles. The individual thresholds can vary with floating-point behavior. Blanket passed at 2.5% on one CPU and 5% on another, so the table uses 5%.
- Rank correlations with the initial thresholds across 28 rules were −0.05 for predicted scattered stillness, +0.12 for empty-space drive and −0.27 for the response to eight faint trails. The last measure uses RMS change in the four outputs from the empty-input response. These exploratory associations are too weak to choose a reliable cutoff for a new rule. Use a measured entry or fall back to 97%.

### Moving source checks

[Paired simulations](../tools/creatures/gatheringResults.csv) compare each chosen target with a 97% target on the **same moving path algorithm**. Both use the slower ramp. The moving trials kept incoming velocity and trails after 1,000 ticks of Chopper and VVV from a clump, or Cars and swimmers2 from scatter. The 10,544-particle CPU approximation used 60 frames per second, a starting rate of one tick, a maximum of eight and a 1,024-particle probe. It sampled every third frame, then every frame near release. Each row records fall seconds, sampled and actual share inside, then late stillness, log travel and log clumping. The last six columns repeat those measures for the control.

The first sample measures concentration by the length of the mean unit vector on the sphere, or the root mean square of the two circular resultant lengths in flat coordinates. Below 0.25 counts as scattered. This keeps a clump crossing a seam together. Cars started below 0.07 and Chopper above 0.45. The sphere uses the same thresholds as a first approximation.

VVV and swimmers2 were held back for the first comparison. They revealed weak releases including Rainbow-glider-vortex from VVV (71% still at an 80% cutoff, 8% at 84.2%). We used those results to revise the table. These final figures describe the four calibration starts. They cannot establish reliability on unseen starts.

| Across 112 pairs | Adaptive | Fixed 97% |
|---|---:|---:|
| Mean fall duration | 5.25 s | 6.34 s |
| Mean share at rest afterward | 15.8% | 14.1% |
| Trials above 32% still | 11 | 11 |
| Falls reaching the time limit | 1 | 8 |

The actual gathered share averaged 65.9%. Sampling and tightly traveling groups can overshoot. Four creatures kept the original 97% target (Circ, Tubeworm, Whisker Pearls and Wiggles). Spindle was often quiet on the small field even at 97%. The thresholds are working estimates. The study measures motion and density, and cannot tell whether the result looks right to a viewer.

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
