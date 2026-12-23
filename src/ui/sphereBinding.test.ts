import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SphereOrbit } from '../camera/sphere.ts';
import { bindPlaybackHold, PlaybackHold } from './playbackHold.ts';
import { bindSphere } from './sphereBinding.ts';

test('only a recent single-finger flick launches an orbit', () => {
  const g = globalThis as Record<string, unknown>;
  // Window capture (tap/hold) precedes the canvas handler.
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 400, clientHeight: 700, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 700 }),
  }) as unknown as HTMLCanvasElement;
  const orbit = new SphereOrbit();
  orbit.toggle('sphere');
  const hold = new PlaybackHold();
  let taps = 0;
  const send = (type: string, x: number, time: number, id = 1, y = 300) => {
    const event = Object.assign(new Event('pointer' + type), {
      pointerId: id, isPrimary: id === 1, button: 0, clientX: x, clientY: y,
    });
    Object.defineProperty(event, 'timeStamp', { value: time });
    canvas.dispatchEvent(event);
  };
  try {
    g['window'] = canvas;
    g['document'] = Object.assign(new EventTarget(), { body: { classList: { contains: () => false } } });
    bindPlaybackHold(canvas, hold, () => false, () => taps++);
    bindSphere(canvas, orbit, hold);
    send('down', 100, 0);
    send('move', 109, 20);
    send('up', 110, 60);
    assert.equal(taps, 1);
    assert.equal(orbit.yaw, 0);
    assert.equal(orbit.spinning, false);

    send('down', 100, 100);
    send('move', 130, 144);
    send('up', 150, 166, 1, 280);
    const [yaw, pitch] = [orbit.yaw, orbit.pitch];
    assert.ok(orbit.spinning);
    send('down', 90, 200);
    orbit.advance(.05);
    send('up', 90, 250);
    assert.ok(orbit.spinning && orbit.yaw > yaw && orbit.pitch > pitch);
    assert.equal(taps, 2);

    // A fast drag with a pause before lift stops where it was left.
    send('down', 100, 300);
    send('move', 180, 345);
    send('up', 180, 490);
    assert.ok(!orbit.spinning);
    send('down', 100, 500);
    send('move', 112, 570);
    send('up', 113, 580);
    assert.ok(!orbit.spinning);
    send('down', 100, 600);
    send('move', 160, 650);
    send('cancel', 170, 655);
    assert.ok(!orbit.spinning && !orbit.held);

    send('down', 100, 700);
    send('down', 200, 710, 2);
    send('move', 260, 730, 2);
    send('up', 260, 735, 2);
    send('move', 160, 745);
    send('up', 170, 750);
    assert.ok(orbit.zoom > 1 && !orbit.spinning);

    const atRest = orbit.yaw;
    send('down', 100, 800);
    hold.advance(.3, 1, true);
    send('move', 170, 1120);
    assert.ok(hold.engaged);
    send('up', 200, 1140);
    assert.equal(orbit.yaw, atRest);
    assert.ok(!hold.engaged && !orbit.spinning);
    assert.equal(taps, 2);

    send('down', 100, 1200);
    send('up', 40, 1240);
    assert.ok(orbit.spinning);
    const left = orbit.yaw;
    orbit.advance(.1);
    assert.ok(orbit.yaw < left);
    assert.equal(orbit.lastFlick, 1500);
    orbit.advance(7);
    assert.ok(orbit.spinning);
    // A mutation leaves the ongoing orbit intact.
    send('down', 100, 1300);
    send('up', 100, 1350);
    assert.equal(taps, 3);
    assert.ok(orbit.spinning);
    // Same screen-space speed with different zoom and threshold.
    for (const [time, threshold] of [[1400, 800], [1600, 500]] as const) {
      orbit.orbitThreshold = threshold;
      orbit.magnify(2);
      send('down', 100, time);
      send('move', 114, time + 20);
      send('up', 130, time + 50);
      assert.equal(orbit.lastFlick, 600);
      assert.ok(orbit.spinning);
      orbit.advance(7);
      assert.equal(orbit.spinning, threshold < 600);
    }
    assert.equal(taps, 3);
  } finally {
    delete g['window'];
    delete g['document'];
  }
});
