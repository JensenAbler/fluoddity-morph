# Sound and touch

Sphere opens on a single surface. Choose **Show depth** in the depth panel to raise the particles, or load a saved mix. Shared mixes retain their depth setting.

Tap the sphere to mutate without changing the orbit. Drag to turn it and pinch to zoom. A fast flick settles into a steady orbit of one turn every 52 seconds. A lighter flick coasts to a stop. Drag and pause before lifting to stop immediately.

Use **Depth → More controls → Orbit threshold** to set the release speed needed for continuous orbit. The slider starts at 700 pixels per second. Lower it to trigger more easily. The panel shows your last flick speed, measured before zoom. This browser remembers the threshold separately from depth mixes.

Tap during immersive playback or on a curved surface. A gust moves the particles near your finger and tapers off just beyond twice the mutation radius on a typical screen. Its impulse follows the surface and preserves existing momentum. The light continues across the scene for up to 1.85 seconds. Paused frames and flat editing retain the visual wave alone.

The inner 36% of the mutation radius receives full strength. The effect then tapers smoothly to zero at the rim. Taps draw from 32 variations in random order without repeats until the set is exhausted. Consecutive taps always differ. A repeated hit carries the accumulated strength into the new variation and increases it with diminishing returns. Each particle keeps its own original cohort as a parent. A stationary creature can keep its mutations indefinitely. Progress through a crossing gradually blends them back into the new creature during the second half of the change. A late hit can carry over into the following creature.

With sound enabled, a tap plays a short stereo excerpt near the point of contact. Water and rolling marbles are the most common sounds. The autonomous sounds stay faint. Motion, interactions and bright spots shape the quiet background mix. During a hold, SynthEvolve rises quickly to a steady foreground level, even as the pitch climbs or the scene goes dark. Releasing fades it back into the background.

Hold still for a quarter of a second. Once acceleration starts, you can move that finger freely. Lifting the original finger, a browser cancellation or leaving the page ends the hold. Over the next 2.4 seconds the simulation ramps toward 12×. SynthEvolve holds its high note, then a rising Shepard tone fades in. Longer holds keep shortening path transitions toward a 1.5-second minimum while the display keeps up.

If frame time rises, the fast population fades down in stages to half, one quarter or one eighth. The rest of the particles continue at one step per frame. A hold speeds up gravity, gathering and release. All particles receive the pull, even when only a fraction take extra steps. The pull stops at the creature’s usual critical mass. Changes in density leave the hold intact. The synth receives the hold directly so it can continue when a particle reading is late. Sustained overload at minimum density can still limit the boost. Release to restore density and glide back over 2.8 seconds. The gesture leaves faster manual settings intact.

The camera starts off. The Camera panel can enable it. Motion control of path evolution is a separate opt-in setting.

## Field recordings

These eight cuts use the high-quality MP3 previews of seven Freesound recordings, all released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Times are in seconds in the preview. Each cut is stereo, gently high-pass filtered, faded at the edges and level matched with a soft peak limit. The MP3s use 32 kHz at 80 kbps. The Base64 files in `src/sound/recordings/` are fetched after sound is enabled and decoded at the device sample rate.

| Take | Source | Start | Length | High-pass |
|---|---|---:|---:|---:|
| rain | [BeeProductive, Rainstick](https://freesound.org/people/BeeProductive/sounds/395614/) | 6.00 | 6.00 | 130 Hz |
| seeds | [BeeProductive, Rainstick](https://freesound.org/people/BeeProductive/sounds/395614/) | 13.00 | 4.85 | 110 Hz |
| chimes | [GoatsheadCastle, Wooden Wind Chimes outside](https://freesound.org/people/GoatsheadCastle/sounds/739142/) | 12.72 | 4.44 | 150 Hz |
| hollow | [Alex_hears_things, Wooden Windchimes](https://freesound.org/people/Alex_hears_things/sounds/412416/) | 27.53 | 5.07 | 158 Hz |
| gurgle | [Jamsponge, Water Bubbles and Gurgles](https://freesound.org/people/Jamsponge/sounds/411761/) | 0.20 | 4.62 | 70 Hz |
| brook | [kijjaz, running water bubbles-02](https://freesound.org/people/kijjaz/sounds/16740/) | 0.10 | 5.80 | 90 Hz |
| rolling | [Solar01, Glass Marbles Rolling on Wood](https://freesound.org/people/Solar01/sounds/661650/) | 0 | 5.00 | 85 Hz |
| cascade | [Anthousai, marbles in a ceramic bowl](https://freesound.org/people/Anthousai/sounds/448179/) | 1.06 | 4.28 | 110 Hz |

Water is the most prominent of the quiet background recordings. Bamboo punctuates crossings, rainstick follows the sweep of particles, and falling streams bring out marbles. Motion and hot spots shape the mix. A separate meter follows the energy of the accompaniment before the melody and reverb enter. As the field grows still, the lower-register synth and its arpeggios fade too.
