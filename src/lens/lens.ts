/**
 * lens.html: Fluoddity's physics as readable equations, with one creature's
 * numbers plugged in, and its brain drawn as a picture you can bend.
 *
 * The LENS idea (Jan 25 2026): an equation carousel where dragging a term
 * changes the render. This is its first step -- the math distilled out of
 * entityUpdate.wgsl and canvas.wgsl -- plus the one render that can run
 * without the GPU: the brain's answer over two of its four senses.
 *
 * All arithmetic is in lensMath.ts, which the tests pin to the shader.
 */

import {
  NEURONS, RULE_FLOATS, SOURCE, diffusionWeight, dragHalfLife, gravityExpand, knobsFrom,
  localBehavior, scaledBehavior, terminalSpeed, trailHalfLife, type Knobs,
} from './lensMath.ts';

// --- small helpers -----------------------------------------------------------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return node as T;
}

function fmt(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a < 0.001) return v.toExponential(1);
  return String(Number(v.toPrecision(3)));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// --- what each number is -----------------------------------------------------

interface KnobInfo { label: string; min: number; max: number; step: number; about: string }

const KNOBS: Record<keyof Knobs, KnobInfo> = {
  gain: { label: 'Sensor gain', min: 0, max: 10, step: 0.01, about: 'How loudly the eyes hear the trails.' },
  angle: { label: 'Sensor angle', min: -1, max: 1, step: 0.001, about: 'How far each eye turns from the heading, in half-turns.' },
  distance: { label: 'Sensor distance', min: 0, max: 5, step: 0.01, about: 'How far ahead the eyes look.' },
  globalMult: { label: 'Global force', min: 0, max: 2, step: 0.001, about: 'One volume knob on every push and hop.' },
  drag: { label: 'Drag', min: 0, max: 0.999, step: 0.001, about: 'Share of its velocity a particle keeps each tick.' },
  strafePower: { label: 'Strafe', min: 0, max: 2, step: 0.001, about: 'How much of the hop is used.' },
  axial: { label: 'Axial force', min: 0, max: 2, step: 0.001, about: 'Weight on the ahead/behind part of push and hop.' },
  lateral: { label: 'Lateral force', min: 0, max: 2, step: 0.001, about: 'Weight on the sideways part of push and hop.' },
  hazard: { label: 'Hazard rate', min: 0, max: 0.05, step: 0.0001, about: 'Chance per tick of being reborn.' },
  cohorts: { label: 'Cohorts', min: 1, max: 64, step: 1, about: 'How many twisted copies of the brain share the world.' },
  mutationScale: { label: 'Mutation scale', min: 0, max: 1, step: 0.001, about: 'How far each cohort’s copy is twisted.' },
  gravityForce: { label: 'Gravity (force)', min: -1, max: 1, step: 0.001, about: 'A pull added to velocity.' },
  gravityStrafe: { label: 'Gravity (strafe)', min: -1, max: 1, step: 0.001, about: 'A pull added straight to position.' },
  gravityTrails: { label: 'Gravity (trails)', min: -1, max: 1, step: 0.001, about: 'A pull the eyes see, as if it were a trail.' },
  trailWeight: { label: 'Trail weight', min: 0.1, max: 4, step: 0.01, about: 'How heavily this creature’s own deposits count.' },
  persistence: { label: 'Trail persistence', min: 0.01, max: 0.999, step: 0.001, about: 'Share of the trail field kept each tick.' },
  diffusion: { label: 'Trail diffusion', min: 0.001, max: 1, step: 0.001, about: 'How much the trail field spreads each tick.' },
};

const LANES = ['left eye, ahead', 'left eye, sideways', 'right eye, ahead', 'right eye, sideways'];

// --- state -------------------------------------------------------------------

let knobs: Knobs | null = null;
let shipped: Knobs | null = null;
let rule = new Float64Array(RULE_FLOATS);
let shippedRule = new Float64Array(RULE_FLOATS);
const on: boolean[] = Array.from({ length: NEURONS }, () => true);
let xLane = 0, yLane = 2;
const fixedSenses = [0, 0, 0, 0];
// Off the mirror line on purpose: senses that mirror onto themselves can only
// push straight ahead, which would make a dull first reading.
const probe = [1, 0, -0.5, 0];
let creatureName = '';

// --- the steps ---------------------------------------------------------------

function k(name: keyof Knobs): string {
  const v = knobs![name];
  const changed = shipped && shipped[name] !== v ? ' changed' : '';
  return `<button type="button" class="knob${changed}" data-k="${name}" aria-label="${esc(KNOBS[name].label)} ${fmt(v)}">${fmt(v)}</button>`;
}

const G = (inner: string) => `G(${inner})`;

interface Step { id: keyof typeof SOURCE; title: string; say: string; eq: string; derived: string }

function steps(): Step[] {
  const n = knobs!;
  const life = n.hazard > 0 ? `About ${fmt(1 / n.hazard)} ticks on average before rebirth.` : 'Hazard is 0: particles here never die.';
  const deg = n.angle * 180;
  const K = diffusionWeight(n.diffusion);
  const dh = dragHalfLife(n.drag);
  return [
    { id: 'hazard', title: 'Live or be reborn',
      say: 'Before anything else, a dice roll.',
      eq: `with chance h = ${k('hazard')} per tick, the particle restarts at its starting place`,
      derived: life },
    { id: 'sensors', title: 'Where the eyes are',
      say: 'Two eyes sit ahead of the particle, turned away from its heading v̂ by the same angle, one each way. W is the world size.',
      eq: `d = 0.005 · ${k('distance')} / √W<br>θ = ${k('angle')} · π<br>x<sub>L</sub> = x + R(+θ) v̂ d &nbsp;&nbsp; x<sub>R</sub> = x + R(−θ) v̂ d`,
      derived: `Each eye is ${fmt(Math.abs(deg))}° ${Math.abs(deg) > 90 ? '(so behind) ' : ''}off the heading.` },
    { id: 'reading', title: 'What the eyes read',
      say: 'C is the trail field: the velocities the whole swarm has laid down. ĝ is “down” (or outward, with radial gravity).',
      eq: `L = ${k('gain')} · 38.855 · √W · ( C(x<sub>L</sub>) − ${G(k('gravityTrails'))} ĝ / √W )<br>R = the same at x<sub>R</sub>`,
      derived: `Trail gravity here: G = ${fmt(gravityExpand(n.gravityTrails))}. A particle can’t tell it from a real trail.` },
    { id: 'frame', title: 'Turn it into four senses',
      say: 'Each reading is split into the part along the heading f and the part to the left ℓ.',
      eq: `f = v̂ &nbsp;&nbsp; ℓ = (f<sub>y</sub>, −f<sub>x</sub>)<br>s = ( L·f, L·ℓ, R·f, R·ℓ )`,
      derived: `Four numbers: ${LANES.join('; ')}.` },
    { id: 'brain', title: 'The brain',
      say: 'Ten neurons. Neuron i has a frequency k<sub>i</sub> and an amplitude a<sub>i</sub>, four numbers each.',
      eq: `B(s) = Σ<sub>i=0…9</sub> a<sub>i</sub> ⊙ [ sin(k<sub>i</sub>·s + φ<sub>i</sub>), cos(k<sub>i</sub>·s + 0.7φ<sub>i</sub>), sin(2k<sub>i</sub>·s + 1.3φ<sub>i</sub>), cos(2k<sub>i</sub>·s + 0.5φ<sub>i</sub>) ]<br>φ<sub>i</sub> = 1.2566·i + π·a<sub>i,w</sub>`,
      derived: `These 80 numbers are ${esc(creatureName)}’s rule (drawn below). Each of its ${k('cohorts')} cohorts runs a copy twisted by ${k('mutationScale')}: amplitudes + ${fmt(n.mutationScale)}·U(−1, 1), frequencies × (1 + ${fmt(n.mutationScale)}·U(−½, ½)).` },
    { id: 'mirror', title: 'Ask twice, mirrored',
      say: 'The brain is asked again with the eyes swapped and flipped, and that answer is flipped back and added.',
      eq: `s̃ = ( R·f, −R·ℓ, L·f, −L·ℓ ) &nbsp;&nbsp; ỹ(p, q) = (p, −q)<br>(F<sub>ahead</sub>, F<sub>side</sub>) = B(s)<sub>1,2</sub> + ỹ B(s̃)<sub>1,2</sub> &nbsp;&nbsp; push<br>(S<sub>ahead</sub>, S<sub>side</sub>) = B(s)<sub>3,4</sub> + ỹ B(s̃)<sub>3,4</sub> &nbsp;&nbsp; hop`,
      derived: 'This is why no creature prefers turning clockwise.' },
    { id: 'world', title: 'Back into the world',
      say: 'The ahead and sideways parts get their own weights.',
      eq: `F = ( ${k('axial')} F<sub>ahead</sub> f + ${k('lateral')} F<sub>side</sub> ℓ ) · ${k('globalMult')} / (400 √W)<br>S = ( ${k('axial')} S<sub>ahead</sub> f + ${k('lateral')} S<sub>side</sub> ℓ ) · ${k('globalMult')} / (20 √W)`,
      derived: `Sideways counts ${fmt(n.axial > 0 ? n.lateral / n.axial : Infinity)}× as much as ahead.` },
    { id: 'velocity', title: 'Push',
      say: 'Drag keeps a share of the old velocity; the push and any gravity are added.',
      eq: `v ← ${k('drag')} · v + F − 0.01 · ${G(k('gravityForce'))} ĝ / √W`,
      derived: `With no push, speed halves in ${fmt(dh)} ticks. A steady push settles at ${fmt(terminalSpeed(1, n.drag))}× its own size. (If the push fades below a quarter of what holds the speed, the particle coasts instead and lays no trail.)` },
    { id: 'position', title: 'Move',
      say: 'Velocity moves the particle; the hop moves it directly, with no momentum. Painted walls and the shove tool come last.',
      eq: `x ← x + v + ${k('strafePower')} · S − 0.01 · ${G(k('gravityStrafe'))} ĝ / √W + walls + shove`,
      derived: n.strafePower === 0 ? 'Strafe is 0: this creature only pushes, never hops.' : `Strafe gravity here: G = ${fmt(gravityExpand(n.gravityStrafe))}.` },
    { id: 'trail', title: 'Leave a trail',
      say: 'Each particle drops its velocity into C as a small blur, weighted. Then the whole field spreads and fades.',
      eq: `C ← ${k('persistence')} · blur<sub>K</sub>(C) + Σ ${k('trailWeight')} · v<br>blur<sub>K</sub> = (K · centre + 4 neighbours) / (4 + K) &nbsp;&nbsp; K = 4 / (5<sup>D²</sup> − 1), D = ${k('diffusion')}`,
      derived: `K = ${fmt(K)}. A trail left alone fades to half in ${fmt(trailHalfLife(n.persistence))} ticks.` },
    { id: 'gravity', title: 'The gravity curve G',
      say: 'All three gravity sliders pass through the same curve, so small settings are gentle.',
      eq: 'G(c) = sign(c) · 0.5 · 10<sup>4(|c| − 1)</sup>, and 0 when |c| ≤ 0.05',
      derived: `Here: force ${fmt(gravityExpand(n.gravityForce))}, strafe ${fmt(gravityExpand(n.gravityStrafe))}, trails ${fmt(gravityExpand(n.gravityTrails))}.` },
  ];
}

function renderSteps(): void {
  const box = el('steps');
  box.innerHTML = steps().map((s, i) => `
    <article id="step-${s.id}">
      <h2>${i + 1} · ${s.title}</h2>
      <p class="say">${s.say}</p>
      <div class="eq">${s.eq}</div>
      <p class="derived">${s.derived}</p>
      <details><summary>shader lines (${SOURCE[s.id]!.file})</summary><pre>${SOURCE[s.id]!.lines.map(esc).join('\n')}</pre></details>
    </article>`).join('');
}

// --- the drawer --------------------------------------------------------------

function openDrawer(title: string, body: HTMLElement): void {
  el('drawerTitle').textContent = title;
  const b = el('drawerBody');
  b.replaceChildren(body);
  el('drawer').hidden = false;
}

function slider(label: string, value: number, min: number, max: number, step: number,
  onInput: (v: number) => void, about = ''): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = 'slider';
  const lo = Math.min(min, value), hi = Math.max(max, value);
  wrap.innerHTML = `<span>${esc(label)}</span><input type="range" min="${lo}" max="${hi}" step="${step}" value="${value}"><output>${fmt(value)}</output>${about ? `<small>${esc(about)}</small>` : ''}`;
  const input = wrap.querySelector('input')!, out = wrap.querySelector('output')!;
  input.addEventListener('input', () => { const v = Number(input.value); out.textContent = fmt(v); onInput(v); });
  return wrap;
}

function openKnob(name: keyof Knobs): void {
  const info = KNOBS[name];
  const body = document.createElement('div');
  body.append(slider(info.label, knobs![name], info.min, info.max, info.step, (v) => {
    knobs![name] = v; renderSteps(); drawPlot();
  }, info.about));
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = `Back to ${fmt(shipped![name])}`;
  back.addEventListener('click', () => { knobs![name] = shipped![name]; renderSteps(); drawPlot(); openKnob(name); });
  body.append(back);
  openDrawer(info.label, body);
}

function openNeuron(i: number): void {
  const body = document.createElement('div');
  const names = ['k·x', 'k·y', 'k·z', 'k·w', 'a·x  (push ahead)', 'a·y  (push side)', 'a·z  (hop ahead)', 'a·w  (hop side, and phase)'];
  for (let j = 0; j < 8; j++) {
    const idx = i * 8 + j;
    const range = j < 4 ? 4 : 2;
    body.append(slider(names[j]!, rule[idx]!, -range, range, 0.001, (v) => {
      rule[idx] = v; renderNeurons(); drawPlot();
    }));
  }
  openDrawer(`Neuron ${i}`, body);
}

// --- the brain picture --------------------------------------------------------

const PLOT_N = 96;

function hueRgb(h: number, l: number): [number, number, number] {
  // HSL with full saturation; h in turns.
  const f = (n: number) => {
    const kk = (n + h * 12) % 12;
    const a = Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(kk - 3, 9 - kk, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** Hue for a push in the particle frame: ahead = up on the wheel, left = left. */
const turnsOf = (ahead: number, left: number) => (Math.atan2(left, ahead) / (2 * Math.PI) + 1) % 1;

function senseAt(px: number, py: number, reach: number): number[] {
  const s = [...fixedSenses];
  s[xLane] = (px * 2 - 1) * reach;
  s[yLane] = (1 - py * 2) * reach;
  return s;
}

function pushFor(s: number[]): [number, number] {
  const b = scaledBehavior(localBehavior(rule, s, on), knobs!);
  return el<HTMLSelectElement>('what').value === 'strafe' ? b.strafe : b.force;
}

let scale = 1;

function drawPlot(): void {
  if (!knobs) return;
  const reach = Number(el<HTMLInputElement>('reach').value);
  const ctx = el<HTMLCanvasElement>('plot').getContext('2d')!;
  const img = ctx.createImageData(PLOT_N, PLOT_N);
  const pushes: [number, number][] = [];
  const mags: number[] = [];
  for (let py = 0; py < PLOT_N; py++) {
    for (let px = 0; px < PLOT_N; px++) {
      const p = pushFor(senseAt((px + 0.5) / PLOT_N, (py + 0.5) / PLOT_N, reach));
      pushes.push(p);
      mags.push(Math.hypot(p[0], p[1]));
    }
  }
  const sorted = [...mags].sort((a, b) => a - b);
  scale = sorted[Math.floor(sorted.length * 0.9)]! || sorted[sorted.length - 1]! || 1;
  for (let i = 0; i < pushes.length; i++) {
    const [a, l] = pushes[i]!;
    const [r, g, b] = hueRgb(turnsOf(a, l), 0.5 * Math.min(1, mags[i]! / scale));
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  drawOverlay(reach);
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number): void {
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return;
  const ux = dx / len, uy = dy / len;
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.lineTo(x + dx, y + dy);
  ctx.moveTo(x + dx, y + dy); ctx.lineTo(x + dx - 6 * ux + 4 * uy, y + dy - 6 * uy - 4 * ux);
  ctx.moveTo(x + dx, y + dy); ctx.lineTo(x + dx - 6 * ux - 4 * uy, y + dy - 6 * uy + 4 * ux);
  ctx.stroke();
}

function drawOverlay(reach: number): void {
  const c = el<HTMLCanvasElement>('overlay');
  const ctx = c.getContext('2d')!;
  const W = c.width;
  ctx.clearRect(0, 0, W, W);
  // Zero lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, W); ctx.moveTo(0, W / 2); ctx.lineTo(W, W / 2); ctx.stroke();
  // A sparse field of arrows: screen up = ahead, screen left = left.
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1.5;
  const GRID = 9, cell = W / GRID;
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const [a, l] = pushFor(senseAt((gx + 0.5) / GRID, (gy + 0.5) / GRID, reach));
      const f = Math.min(1, Math.hypot(a, l) / scale) * cell * 0.42 / (Math.hypot(a, l) || 1);
      arrow(ctx, (gx + 0.5) * cell, (gy + 0.5) * cell, -l * f, -a * f);
    }
  }
  // The probe.
  const px = (probe[xLane]! / reach + 1) / 2 * W, py = (1 - probe[yLane]! / reach) / 2 * W;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(px, py, 9, 0, 2 * Math.PI); ctx.stroke();
  const s = [...fixedSenses]; s[xLane] = probe[xLane]!; s[yLane] = probe[yLane]!;
  const [a, l] = pushFor(s);
  const f = Math.min(2, Math.hypot(a, l) / scale) * cell * 0.9 / (Math.hypot(a, l) || 1);
  ctx.lineWidth = 3;
  arrow(ctx, px, py, -l * f, -a * f);
  const b = scaledBehavior(localBehavior(rule, s, on), knobs!);
  const push = Math.hypot(b.force[0], b.force[1]);
  el('probe').innerHTML =
    `Senses (${s.map(fmt).join(', ')}) →<br>` +
    `push ${fmt(b.force[0])} ahead, ${fmt(b.force[1])} left · hop ${fmt(b.strafe[0])} ahead, ${fmt(b.strafe[1])} left (per 1/√W).<br>` +
    `Held steady, that push settles at speed ${fmt(terminalSpeed(push, knobs!.drag))}/√W.`;
}

function drawWheel(): void {
  const c = el<HTMLCanvasElement>('wheel');
  const ctx = c.getContext('2d')!;
  const N = c.width, img = ctx.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1;
      const r = Math.hypot(dx, dy), i = (y * N + x) * 4;
      if (r > 1) { img.data[i + 3] = 0; continue; }
      const [cr, cg, cb] = hueRgb(turnsOf(-dy, -dx), 0.5 * r);
      img.data[i] = cr; img.data[i + 1] = cg; img.data[i + 2] = cb; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function renderNeurons(): void {
  const box = el('neurons');
  box.innerHTML = '<h3>The ten neurons</h3>' + Array.from({ length: NEURONS }, (_, i) => {
    const r = Array.from(rule.slice(i * 8, i * 8 + 8)).map(fmt);
    const bent = rule.slice(i * 8, i * 8 + 8).some((v, j) => v !== shippedRule[i * 8 + j]) ? ' changed' : '';
    return `<div class="neuron${on[i] ? '' : ' off'}${bent}">
      <input type="checkbox" data-on="${i}" ${on[i] ? 'checked' : ''} aria-label="Neuron ${i} on">
      <button type="button" data-n="${i}"><b>${i}</b> k (${r.slice(0, 4).join(', ')}) · a (${r.slice(4).join(', ')})</button>
    </div>`;
  }).join('');
}

function renderLanes(): void {
  const opts = LANES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
  const xs = el<HTMLSelectElement>('xlane'), ys = el<HTMLSelectElement>('ylane');
  xs.innerHTML = opts; ys.innerHTML = opts;
  xs.value = String(xLane); ys.value = String(yLane);
  renderFixed();
}

function renderFixed(): void {
  const box = el('fixed');
  box.replaceChildren();
  const reach = Number(el<HTMLInputElement>('reach').value);
  for (let i = 0; i < 4; i++) {
    if (i === xLane || i === yLane) continue;
    box.append(slider(`Hold ${LANES[i]}`, fixedSenses[i]!, -reach, reach, 0.01, (v) => { fixedSenses[i] = v; drawPlot(); }));
  }
}

// --- loading a creature --------------------------------------------------------

interface ManifestEntry { name: string; path: string }
interface Manifest { categories: { name: string; entries: ManifestEntry[] }[] }

const configUrl = (path: string) => './configs/' + path.split('/').map(encodeURIComponent).join('/');

async function loadCreature(path: string, name: string): Promise<void> {
  const status = el('status');
  status.textContent = `Opening ${name}…`;
  try {
    const res = await fetch(configUrl(path));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = await res.json();
    const config = doc?.configs?.[0];
    if (!config || !Array.isArray(config.rule) || config.rule.length !== RULE_FLOATS) {
      throw new Error('no 80-number rule in it');
    }
    creatureName = name;
    shipped = knobsFrom(config, doc.world);
    knobs = { ...shipped };
    shippedRule = Float64Array.from(config.rule as number[]);
    rule = Float64Array.from(shippedRule);
    on.fill(true);
    status.textContent = (doc.configs.length > 1 ? `${name} has ${doc.configs.length} configs; showing the first. ` : '')
      + (config.rule.slice(0, 4).every((v: number) => v === 0) ? 'This one asks for a random brain at load, so its picture is blank. ' : '');
    const u = new URL(location.href);
    u.searchParams.set('c', path);
    history.replaceState(null, '', u);
    renderSteps(); renderNeurons(); drawPlot();
  } catch (err) {
    status.textContent = `Couldn’t open ${name}: ${(err as Error).message}`;
  }
}

async function start(): Promise<void> {
  drawWheel();
  renderLanes();
  const select = el<HTMLSelectElement>('creature');
  let manifest: Manifest;
  try {
    const res = await fetch('./configs/manifest.json');
    manifest = await res.json();
  } catch {
    el('status').textContent = 'Couldn’t load the creature list.';
    return;
  }
  const order = ['Favorites', 'Jensen'];
  const cats = [...manifest.categories].sort((a, b) => {
    const ia = order.indexOf(a.name), ib = order.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  select.innerHTML = cats.map((c) => `<optgroup label="${esc(c.name)}">${
    c.entries.map((e) => `<option value="${esc(e.path)}">${esc(e.name)}</option>`).join('')}</optgroup>`).join('');
  const all = cats.flatMap((c) => c.entries);
  const asked = new URL(location.href).searchParams.get('c');
  const first = all.find((e) => e.path === asked) ?? all.find((e) => e.path === 'Favorites/Webbed.json') ?? all[0];
  if (!first) { el('status').textContent = 'The creature list is empty.'; return; }
  select.value = first.path;
  select.addEventListener('change', () => {
    const e = all.find((x) => x.path === select.value);
    if (e) void loadCreature(e.path, e.name);
  });
  await loadCreature(first.path, first.name);
}

// --- wiring --------------------------------------------------------------------

el('steps').addEventListener('click', (ev) => {
  const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-k]');
  if (t && knobs) openKnob(t.dataset['k'] as keyof Knobs);
});
el('neurons').addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement;
  const box = t.closest<HTMLInputElement>('[data-on]');
  if (box) { on[Number(box.dataset['on'])] = box.checked; renderNeurons(); drawPlot(); return; }
  const b = t.closest<HTMLElement>('[data-n]');
  if (b) openNeuron(Number(b.dataset['n']));
});
el('drawerClose').addEventListener('click', () => { el('drawer').hidden = true; });
el('resetRule').addEventListener('click', () => {
  rule = Float64Array.from(shippedRule); on.fill(true); renderNeurons(); drawPlot();
});
el('what').addEventListener('change', drawPlot);
el('xlane').addEventListener('change', () => {
  const v = Number(el<HTMLSelectElement>('xlane').value);
  if (v === yLane) yLane = xLane;
  xLane = v; renderLanes(); drawPlot();
});
el('ylane').addEventListener('change', () => {
  const v = Number(el<HTMLSelectElement>('ylane').value);
  if (v === xLane) xLane = yLane;
  yLane = v; renderLanes(); drawPlot();
});
el('reach').addEventListener('input', () => {
  el('reachOut').textContent = el<HTMLInputElement>('reach').value;
  renderFixed(); drawPlot();
});

const overlay = el<HTMLCanvasElement>('overlay');
function probeFrom(ev: PointerEvent): void {
  const r = overlay.getBoundingClientRect();
  const reach = Number(el<HTMLInputElement>('reach').value);
  const fx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
  const fy = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
  probe[xLane] = (fx * 2 - 1) * reach;
  probe[yLane] = (1 - fy * 2) * reach;
  drawOverlay(reach);
}
overlay.addEventListener('pointerdown', (ev) => { overlay.setPointerCapture(ev.pointerId); probeFrom(ev); });
overlay.addEventListener('pointermove', (ev) => { if (overlay.hasPointerCapture(ev.pointerId)) probeFrom(ev); });

void start();
