import { DRAG_SLOP, HOLD_MS, type PlaybackHold } from './playbackHold.ts';
import { GLOBE_RADIUS, type SphereOrbit } from '../camera/sphere.ts';

// Use the tail of the gesture, including time spent slowing down before lift.
// Thresholds are in CSS pixels, independent of zoom and display density.
const RECENT_MS = 90;
const FLICK_SPEED = 220; // px/s

/** The window handles mutation taps and fast-forward first. Only a drag
 * takes control of the sphere, so a tap cannot interrupt an existing glide. */
export function bindSphere(canvas: HTMLCanvasElement, orbit: SphereOrbit, hold: PlaybackHold): void {
  const pointers = new Map<number, PointerEvent>();
  let origin: PointerEvent | null = null;
  let moved = false;
  let recent: PointerEvent[] = [];
  const consume = (event: Event): void => {
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  };
  const distance = (): number => {
    const [a,b] = pointers.values();
    return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
  };
  const radius = () => Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight) * GLOBE_RADIUS * orbit.zoom / 2);
  const drag = (prev: PointerEvent, e: PointerEvent): void => {
    if (!origin || !orbit.enabled) return;
    const travel = Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY);
    if (!moved && (orbit.spherical ? travel <= DRAG_SLOP : travel < 4)) return;
    const from = moved ? prev : origin;
    moved = true;
    orbit.held = true;
    const r = radius();
    orbit.turn((e.clientX - from.clientX) / r, (from.clientY - e.clientY) / r);
    if (!orbit.spherical) return;
    recent.push(e);
    while (recent.length > 1 && recent[0]!.timeStamp < e.timeStamp - RECENT_MS) recent.shift();
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!orbit.enabled) return;
    consume(e);
    if (e.button !== 0) return;
    if (pointers.size === 0) {
      origin = e;
      moved = false;
      recent = [e];
      orbit.held = orbit.toroidal;
    } else {
      // A pinch owns the whole contact sequence, including staggered lifts.
      origin = null;
      recent = [];
      orbit.held = true;
      if (orbit.spherical) orbit.stop();
    }
    pointers.set(e.pointerId, e);
    canvas.setPointerCapture(e.pointerId);
  }, true);
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    consume(e);
    const before = distance();
    pointers.set(e.pointerId, e);
    if (!orbit.enabled) return;
    if (pointers.size > 1) {
      if (before > 1) orbit.magnify(distance() / before);
      return;
    }
    if (orbit.spherical && hold.engaged) {
      origin = null;
      return;
    }
    drag(prev, e);
  }, true);
  const finish = (e: PointerEvent): void => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.delete(e.pointerId);
    consume(e);
    if (pointers.size) return;
    if (orbit.enabled && e.type === 'pointerup' && origin) {
      const short = e.timeStamp - origin.timeStamp < HOLD_MS;
      if (orbit.toroidal) {
        if (!moved && short && Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) < 4)
          orbit.spinning = !orbit.spinning;
      } else if (moved || short) {
        // Some devices deliver the last movement only on pointerup.
        drag(prev, e);
        const start = recent[0];
        if (moved && start && e.timeStamp > start.timeStamp) {
          const dx = e.clientX - start.clientX, dy = start.clientY - e.clientY;
          const seconds = Math.max(.016, (e.timeStamp - start.timeStamp) / 1000);
          const distancePx = Math.hypot(dx, dy);
          const speed = distancePx / seconds;
          if (distancePx > DRAG_SLOP && speed >= FLICK_SPEED) {
            const scale = 1 / (seconds * radius());
            orbit.flick(dx * scale, dy * scale, speed);
          }
        }
      }
    }
    orbit.held = false;
    origin = null;
    recent = [];
  };
  canvas.addEventListener('pointerup', finish, true);
  canvas.addEventListener('pointercancel', finish, true);
  canvas.addEventListener('lostpointercapture', finish, true);
  const cancel = () => {
    pointers.clear();
    origin = null;
    recent = [];
    orbit.held = false;
  };
  window.addEventListener('blur', cancel);
  window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
  canvas.addEventListener('wheel', (e) => {
    if (!orbit.enabled) return;
    consume(e);
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1);
    orbit.magnify(Math.exp(-Math.max(-0.4, Math.min(0.4, delta * 0.0015))));
  }, { capture: true, passive: false });
}
