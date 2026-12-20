# Claude's Second Generation (C17–C32)

Round two of Claude's Nursery, live at `nursery2.html`. Round one (C01–C16) is on `nursery.html`, paired with ChatGPT's N01–N16.

## What the feedback said

Jensen rated all 32 creatures on Two Nurseries (study `nursery-pairs-1`), and earlier pages had 52 more ratings (studies 7, 13 and 14). From his comments:

- Macro motion that keeps going matters. A static macro picture is a minus unless the micro motion is hypnotic (Scale Garden).
- Burnout is a line. Pomegranate "walked right up to the line"; Little Sun crossed it.
- Phase changes and stasis that breaks itself are prized. "Wave after wave" with no change is boring (Sickle).
- Too chaotic is a minus (Mulberry). So is being derivative of the Indigo neighbourhood.
- He asked to see children of Pearls, Orbit, Rosette, Night Sail, Clockbreaker and Moon Jelly.

## How round two was bred

1. **Long-run yardstick.** Every rated creature was grown for 3,600 steps (256 px, 37,500 particles) in Claude's harness, which runs the app's own WGSL through wgpu-native. Features: coarse density turnover early and late, the burnout ratio, the share of frozen particles, how far the macro state wanders, bursts after quiet spells, periodicity, brightness and edge detail.
2. **Preference net.** A small bagged MLP (25 nets, 10 hidden units) was trained on the 84 ratings. Votes count ±1. For comment-only ratings Claude scored the words, with "derivative" alone counted as 0, because novelty is handled separately. It is weak on its own: the leave-one-out correlation is 0.26, and liked/disliked agreement is 61%. So it was combined with hard limits taken from his words: reject anything whose particles freeze (>20%), whose late macro activity drops to about a third of its early level, or whose macro motion stops.
3. **Breeding.** 16 parents: 10 of Claude's round-one children that he liked (C08 included) and 6 of ChatGPT's creatures he asked to explore. Each got 64 children: 48 mutations at strengths 0.08, 0.15 and 0.30, and 16 crosses swapping 2–4 rule centres with another of the 16 parents. That made 1,024 children; 973 passed a 600-step screen.
4. **Selection.** The best 8 per parent got the long run, then a score from the net, novelty against all 84 rated creatures, and a bonus for late macro motion. Claude then looked at the finalists. The 16 picks were re-grown at the app's default size (724 px, 300,000 particles) for 2,400 steps. Three that mostly sat dark, or repeated each other, were swapped for runners-up. Firecracker's children all resembled Satin Falls, so Marble has two.

Feedback from this page logs as study `nursery-gen2-1`, with `parent` and `how` on each event.
