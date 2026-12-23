# Sound and touch

A tap creates a 1.85-second wave in the assembled image. The shader bends and brightens the existing particle light, including bloom. All particle coordinates, velocities and trail textures stay intact.

Hold still on the image for a quarter of a second. The shared envelope rises over 1.45 seconds, then eases back over 2.8 seconds on release. A full hold bends the synth up a perfect fifth and plays an ordinary 75-second transition in 15 seconds. It raises a lower physics rate toward five steps per frame. Faster user settings and the automatic birth ramp keep their own rates. The gravity controller still uses real time and the measured concentration.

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

The strongest interaction layer is water. Bamboo punctuates crossings, rainstick follows the sweep of particles, and falling streams bring out marbles. Motion and hot spots shape the mix. A separate meter follows the energy of the accompaniment before the melody and reverb enter. As the field grows still, the lower-register synth and its arpeggios fade too.
