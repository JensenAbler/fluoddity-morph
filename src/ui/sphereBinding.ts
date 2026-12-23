import { HOLD_MS } from './playbackHold.ts';
import { GLOBE_RADIUS, type SphereOrbit } from '../camera/sphere.ts';

/** Projected surfaces have front and back intersections. Reserve canvas
 * input for orbiting and leave menu and immersive controls available. */
export function bindSphere(canvas: HTMLCanvasElement, orbit: SphereOrbit): void {
  const pointers = new Map<number, PointerEvent>();
  let origin: PointerEvent | null = null;
  let moved = false;
  const consume = (event: Event): void => {
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  };
  const distance = (): number => {
    const [a,b] = pointers.values();
    return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!orbit.enabled) return;
    consume(e);
    if (e.button !== 0) return;
    if (pointers.size === 0) { origin = e; moved = false; }
    else moved = true;
    pointers.set(e.pointerId, e);
    canvas.setPointerCapture(e.pointerId);
    orbit.held = true;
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
    if (!moved && origin && Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) < 4) return;
    const from = moved ? prev : origin ?? prev;
    moved = true;
    const radius = Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight) * GLOBE_RADIUS * orbit.zoom / 2);
    orbit.turn((e.clientX - from.clientX) / radius, (from.clientY - e.clientY) / radius);
  }, true);
  const finish = (e: PointerEvent): void => {
    if (!pointers.delete(e.pointerId)) return;
    consume(e);
    if (pointers.size) return;
    orbit.held = false;
    if (orbit.enabled && e.type === 'pointerup' && origin && !moved && e.timeStamp - origin.timeStamp < HOLD_MS &&
        Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) < 4) {
      orbit.spinning = !orbit.spinning;
    }
    origin = null;
  };
  canvas.addEventListener('pointerup', finish, true);
  canvas.addEventListener('pointercancel', finish, true);
  canvas.addEventListener('lostpointercapture', finish, true);
  window.addEventListener('blur', () => {
    pointers.clear();
    origin = null;
    orbit.held = false;
  });
  canvas.addEventListener('wheel', (e) => {
    if (!orbit.enabled) return;
    consume(e);
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1);
    orbit.magnify(Math.exp(-Math.max(-0.4, Math.min(0.4, delta * 0.0015))));
  }, { capture: true, passive: false });
}
