# LENS

`lens.html` (live at `/lens.html`) shows what one particle does in one step as
readable equations, with a creature's own numbers in them, and draws its brain
over two of its four senses. Tap any number to drag it; tap a neuron to bend it
or untick it to mute it. Nothing it changes is saved.

It is the first step of LENS, the "equation carousel" Jensen named on Jan 25
2026: drag a term, watch the render change. Here the render is the brain
picture, which runs on the CPU. Driving the live WebGPU simulation from the
equations is the next step.

- `src/lens/lensMath.ts` holds all the arithmetic and, in `SOURCE`, the shader
  lines each equation is read from.
- `src/lens/lensMath.test.ts` checks the brain against `think`
  (`src/sound/brain.ts`, already pinned to `fourier_term`), checks the mirror
  symmetry, and requires every `SOURCE` line to still be in
  `entityUpdate.wgsl` / `canvas.wgsl`. If you change the physics, that test
  tells you to update LENS.
- The page leaves out the parts that do not change what a rule does: sub-step
  integration (`velocity_step`), sensor jitter, spherical worlds, birth
  gravity, cohort fences and the boundary modes.
