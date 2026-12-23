import { depthFields, CURVES, DEPTH_PRESETS, SOURCES, shuffleDepth, validMix, type DepthMix } from '../camera/depth.ts';
import { ORBIT_THRESHOLD } from '../camera/sphere.ts';
import type { CameraState } from '../camera/cameraState.ts';
import { parseDepthCode, type DepthLog } from '../telemetry/sphereDepth.ts';
import { depthShareUrl, parseSharedSpeed, shareDepth } from './depthShare.ts';
import './depthPanel.css';

const STORAGE = 'fluoddity.sphere.mixes.v1';
const ORBIT_STORAGE = 'fluoddity.sphere.orbitThreshold.v1';
interface Saved { name: string; mix: DepthMix }
function loadMixes(): Saved[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE) ?? '[]');
    if (Array.isArray(list)) {
      return list.filter(m => m && typeof m.name === 'string' && validMix(m.mix))
        .map(m => ({ name: m.name, mix: depthFields(m.mix) }));
    }
  } catch { /* Storage is optional. */ }
  return [];
}

/** Bound once alongside orbit gestures. Never writes a save or a simulation preset. */
export function bindDepth(params: URLSearchParams, player: {
  readonly cameraState: CameraState;
  readonly showingTrailMap: boolean;
  readonly depthLog: DepthLog;
  readonly preferences: { readonly physicsSteps: number };
  applyReplaySpeed(steps: number): void;
}): () => void {
  const orbit = player.cameraState.sphere;
  const log = player.depthLog;
  const depth = orbit.depth;
  // A gesture preference belongs to this browser, independent of any mix.
  const { min, max, step } = ORBIT_THRESHOLD;
  try {
    const value = Number(localStorage.getItem(ORBIT_STORAGE));
    if (value >= min && value <= max && (value - min) % step === 0)
      orbit.orbitThreshold = value;
  } catch { /* Keep the default when storage is unavailable. */ }
  const saved = loadMixes();
  const id = params.get('depth');
  const requested = DEPTH_PRESETS.find(p => p.id === id);
  const replay = parseDepthCode(id);
  let message = '';
  if (requested) {
    depth.apply(requested.mix);
    if (orbit.spherical) log.record('preset', undefined, requested.id);
  } else if (orbit.spherical && id === 'latest') {
    // Explicit return link for mixes saved before depth logging existed.
    const last = saved.at(-1);
    if (last) {
      depth.apply(last.mix);
      message = 'Loaded the last mix saved on this device.';
      log.record('latest');
    } else {
      message = 'No saved mix here. Open this link in the browser you saved it in.';
      log.record('missing');
    }
  } else if (orbit.spherical && replay) {
    depth.apply(replay.mix);
    depth.bypass = replay.bypass;
    const speed = parseSharedSpeed(params.get('speed'));
    if (speed !== null) player.applyReplaySpeed(speed);
    log.record('replay');
  }
  if (params.has('nopanel')) return () => {};
  depth.open = orbit.spherical && params.has('ui') && params.has('depth');
  const host = document.createElement('aside');
  host.id = 'sphere-depth';
  host.hidden = true;
  host.setAttribute('aria-label', 'Sphere depth');
  host.innerHTML = `
    <button type="button" data-depth-toggle aria-controls="depth-controls" aria-expanded="false">
      <span class="depth-orb" aria-hidden="true"></span> Depth
    </button>
    <section id="depth-controls" hidden>
      <header>
        <strong><span class="depth-orb" aria-hidden="true"></span> Sphere depth</strong>
        <button data-compare aria-pressed="false" title="Compare with all dots on the surface">Surface only</button>
        <button data-close aria-label="Close sphere depth">×</button>
      </header>
      <div class="depth-row">
        <select aria-label="Depth preset" data-depth-preset></select>
        <button data-depth-shuffle>Shuffle</button>
        <button data-undo aria-label="Undo depth change" title="Undo depth change">Undo</button>
      </div>
      <div class="depth-row depth-channel">
        <select aria-label="First depth source" data-source="a"></select>
        <input aria-label="First depth amount" type="range" min="-75" max="75" data-slider="amount">
        <output data-value="amount"></output>
      </div>
      <div class="depth-row depth-channel">
        <select aria-label="Second depth source" data-source="b"></select>
        <input aria-label="Second depth amount" type="range" min="-75" max="75" data-slider="second">
        <output data-value="second"></output>
      </div>
      <div class="depth-bottom">
        <button data-more aria-expanded="false" aria-controls="depth-details">More controls</button>
        <button data-save>Save mix</button>
        <button data-remove hidden>Remove</button>
        <button data-depth-share title="Share this mix at the current simulation speed">Share <span data-rate></span></button>
      </div>
      <div role="status" class="depth-status"></div>
      <div id="depth-details" hidden>
        <label for="orbit-threshold">Orbit threshold
          <input type="range" id="orbit-threshold" min="${min}" max="${max}" step="${step}"
            aria-label="Orbit threshold" aria-describedby="orbit-hint">
          <output for="orbit-threshold" data-orbit-value></output>
        </label>
        <p id="orbit-hint">Flick faster to keep orbiting. Slower flicks come to rest.<span data-last-flick></span></p>
        <label>Response<select data-source="curve"></select></label>
        <label>Gain<input type="range" data-slider="gain" min="0.1" max="6" step="0.1"><output data-value="gain"></output></label>
        <label><span data-angle>Angle</span><input type="range" data-slider="angle" min="0" max="360"><output data-value="angle"></output></label>
        <label>Dot size<input type="range" data-slider="size" min="0.4" max="3" step="0.05"><output data-value="size"></output></label>
        <label>Perspective<input type="range" data-slider="perspective" min="0" max="0.42" step="0.01"><output data-value="perspective"></output></label>
        <label>Overlap<select data-source="solid"><option value="0">Glow through</option><option value="1">Nearest dot</option></select></label>
        <p data-description></p>
        <p>Amounts are offsets from the sphere’s radius. Negative values reverse the effect. The two layers add together, up to 78% in either direction.</p>
      </div>
    </section>`;
  document.body.append(host);
  const find = <T extends HTMLElement = HTMLElement>(s: string) => host.querySelector<T>(s)!;
  const toggle = find<HTMLButtonElement>('[data-depth-toggle]');
  const controls = find('#depth-controls');
  const presets = find<HTMLSelectElement>('[data-depth-preset]');
  const status = find('.depth-status');
  const rate = find('[data-rate]');
  const compare = find('[data-compare]');
  const undo = find<HTMLButtonElement>('[data-undo]');
  const more = find('[data-more]');
  const details = find('#depth-details');
  status.textContent = message;
  const threshold = find<HTMLInputElement>('#orbit-threshold');
  const thresholdValue = find<HTMLOutputElement>('[data-orbit-value]');
  const lastFlick = find('[data-last-flick]');
  let shownFlick: number | null = null;
  const showThreshold = () => {
    threshold.value = String(orbit.orbitThreshold);
    thresholdValue.value = threshold.value + ' px/s';
    threshold.setAttribute('aria-valuetext', threshold.value + ' pixels per second');
  };
  showThreshold();
  threshold.oninput = () => {
    orbit.orbitThreshold = threshold.valueAsNumber;
    showThreshold();
  };
  threshold.onchange = () => {
    try { localStorage.setItem(ORBIT_STORAGE, String(orbit.orbitThreshold)); }
    catch { /* The slider still works for this visit. */ }
  };
  const history: { mix: DepthMix; bypass: boolean }[] = [];
  const remember = () => {
    history.push({ mix: { ...depth.mix }, bypass: depth.bypass });
    if (history.length > 64) history.shift();
  };
  const rebuild = () => {
    const custom = new Option('Custom mix', 'custom');
    custom.disabled = true;
    presets.replaceChildren(custom);
    if (saved.length) {
      const group = document.createElement('optgroup');
      group.label = 'Saved on this device';
      saved.forEach((entry, i) => group.append(new Option(entry.name, 'saved-' + i)));
      presets.append(group);
    }
    for (const p of DEPTH_PRESETS) presets.add(new Option(p.label, p.id));
  };
  rebuild();
  const options = { a: SOURCES.map(s => s[0]), b: SOURCES.map(s => s[0]), curve: CURVES };
  const selects = host.querySelectorAll<HTMLSelectElement>('[data-source]');
  const sliders = host.querySelectorAll<HTMLInputElement>('[data-slider]');
  type Slider = 'amount' | 'second' | 'angle' | 'gain' | 'size' | 'perspective';
  function show(): void {
    const m = depth.mix;
    const same = (entry: { mix: DepthMix }) => (Object.keys(m) as (keyof DepthMix)[]).every(k => m[k] === entry.mix[k]);
    const idx = saved.findIndex(same);
    presets.value = idx >= 0 ? 'saved-' + idx : DEPTH_PRESETS.find(same)?.id ?? 'custom';
    find('[data-save]').hidden = idx >= 0;
    find('[data-remove]').hidden = idx < 0;
    compare.setAttribute('aria-pressed', String(depth.bypass));
    compare.textContent = depth.bypass ? 'Show depth' : 'Surface only';
    undo.disabled = !history.length;
    for (const sel of selects) sel.value = String(Number(m[sel.dataset.source as keyof DepthMix]));
    for (const slider of sliders) {
      const key = slider.dataset.slider as Slider;
      const v = m[key];
      slider.value = String(v);
      const signed = key === 'amount' || key === 'second';
      const display = signed ? (v > 0 ? '+' : '') + v + '%' : key === 'angle' ? v + '°' :
        key === 'perspective' ? Math.round(100 * v) + '%' : Number(v.toFixed(2)) + '×';
      find('[data-value="' + key + '"]').textContent = display;
      slider.setAttribute('aria-valuetext', display);
    }
    const hue = [0, 24].includes(m.a) || (!!m.second && [0, 24].includes(m.b));
    find('[data-angle]').textContent = hue ? 'Hue angle' : 'Angle';
    find('[data-slider="angle"]').classList.toggle('depth-hue', hue);
    find('[data-description]').textContent = SOURCES[m.a]![1] + (m.second ? ' ' + SOURCES[m.b]![1] : '');
  }
  function apply(m: DepthMix): void {
    remember();
    status.textContent = '';
    depth.apply(m);
    show();
  }
  for (const sel of selects) {
    const key = sel.dataset.source as keyof typeof options | 'solid';
    if (key !== 'solid') options[key].forEach((label, i) => sel.add(new Option(label, String(i))));
    sel.onchange = () => {
      const next = { ...depth.mix };
      if (key === 'solid') next.solid = sel.value === '1';
      else next[key] = Number(sel.value);
      if (key === 'b' && !next.second) next.second = 15;
      if (key === 'a' && !next.amount) next.amount = 30;
      apply(next);
      log.record('edit', key);
    };
  }
  for (const slider of sliders) {
    const key = slider.dataset.slider as Slider;
    let editing = false;
    slider.oninput = () => {
      if (!editing) remember();
      editing = true;
      depth.bypass = false;
      depth.mix[key] = slider.valueAsNumber;
      log.slide(key);
      status.textContent = '';
      show();
    };
    slider.onchange = slider.onblur = () => {
      if (editing) log.endSlide();
      editing = false;
    };
  }
  presets.onchange = () => {
    const id = presets.value;
    const source = id.startsWith('saved-') ? saved[Number(id.slice(6))] : DEPTH_PRESETS.find(p => p.id === id);
    if (source) {
      apply(source.mix);
      if (id.startsWith('saved-')) log.record('restore');
      else log.record('preset', undefined, id);
    }
  };
  find('[data-depth-shuffle]').onclick = () => {
    apply(shuffleDepth(depth.mix));
    log.record('shuffle');
  };
  compare.onclick = () => {
    status.textContent = '';
    depth.bypass = !depth.bypass;
    show();
    log.record('compare');
  };
  undo.onclick = () => {
    const previous = history.pop();
    if (previous) {
      depth.apply(previous.mix);
      depth.bypass = previous.bypass;
      log.record('undo');
    }
    status.textContent = '';
    show();
  };
  more.onclick = () => {
    details.hidden = !details.hidden;
    more.textContent = details.hidden ? 'More controls' : 'Mix controls';
    details.scrollTop = 0;
    more.setAttribute('aria-expanded', String(!details.hidden));
  };
  function persist(next: Saved[]): void {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(next));
      const added = next.length > saved.length;
      status.textContent = added ? 'Saved on this device.' : 'Mix removed.';
      log.record(added ? 'save' : 'remove');
      saved.splice(0, saved.length, ...next);
      rebuild();
      show();
    } catch { status.textContent = 'This browser could not store the mix.'; }
  }
  find('[data-depth-share]').onclick = async () => {
    const speed = player.preferences.physicsSteps;
    const url = depthShareUrl(location, depth.mix, depth.bypass, speed);
    status.textContent = '';
    status.textContent = await shareDepth(url, speed);
  };
  find('[data-save]').onclick = () => {
    const name = window.prompt('Name this depth mix', SOURCES[depth.mix.a]![0])?.trim();
    if (name) persist([...saved, { name: name.slice(0, 55), mix: { ...depth.mix } }]);
  };
  find('[data-remove]').onclick = () => {
    const idx = Number(presets.value.slice(6));
    if (saved[idx] && window.confirm('Remove “' + saved[idx].name + '” from this device?')) {
      persist(saved.filter((_, i) => i !== idx));
    }
  };
  toggle.onclick = () => { player.cameraState.showSphereDepth(); refresh(); };
  find('[data-close]').onclick = () => { depth.open = false; refresh(); };
  host.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { depth.open = false; refresh(); toggle.focus(); }
  });
  // The immersive stylesheet hides the panel with all other controls.
  function refresh(): void {
    if (orbit.spherical && player.showingTrailMap) depth.open = false;
    if (host.hidden === orbit.spherical) host.hidden = !orbit.spherical;
    if (orbit.spherical && depth.open) {
      if (!details.hidden && orbit.lastFlick !== null && orbit.lastFlick !== shownFlick) {
        shownFlick = orbit.lastFlick;
        lastFlick.textContent = ' Last flick ' + Math.round(shownFlick) + ' px/s.';
      }
      const label = player.preferences.physicsSteps + '×';
      if (rate.textContent !== label) rate.textContent = label;
    }
    if (orbit.spherical && controls.hidden === depth.open) {
      controls.hidden = !depth.open;
      toggle.hidden = depth.open;
      toggle.setAttribute('aria-expanded', String(depth.open));
      if (depth.open) show();
    }
  }
  return refresh;
}
