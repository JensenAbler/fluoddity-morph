/**
 * Immersive mode: every piece of UI off the screen, just the simulation.
 *
 * `X` hides the side panels but deliberately keeps the mutation bar, and
 * `?nopanel` removes everything but only at load. This is the in-between: a
 * temporary, reversible "just the picture" that also asks the browser for real
 * fullscreen where it allows one (desktop, Android, iPad -- iPhone Safari does
 * not, so there it hides the UI and leaves Safari's own bars to the user).
 *
 * HOW IT HIDES: one class on <body> and one stylesheet rule that hides every
 * direct child of <body> except the canvas and the exit button. Every overlay in
 * this app (menu bar, side panels, mutation bar, toasts, tooltips, the Evolve &
 * Morph window) mounts on <body>, so nothing has to be told -- and anything
 * added later is hidden too, which is the right default for "hide all UI".
 *
 * THE WAY BACK is a small button in the bottom-right corner that fades out
 * after a moment and fades back in on any pointer movement or touch, plus
 * Escape. The canvas keeps receiving input, so pinch-zoom and pan still work.
 *
 * AT PAGE LOAD (`enter({ quiet: true })`, Dec 14 2026 at Jensen's ask) the
 * corner buttons start already faded, so nothing at all is on screen until the
 * first touch or pointer movement. And because the browser refuses fullscreen
 * without a gesture, a refused request is retried on the first tap, click or
 * key press. iPhone Safari has no element fullscreen, so there it stays the
 * hidden-UI half only.
 */

const STYLE_ID = 'fm-immersive-style';
const CLASS = 'fm-immersive';
/** On <body> while the corner buttons are faded, so the Inspect controls fade with them. */
const IDLE_CLASS = 'fm-controls-idle';
const IDLE_MS = 2500;

const STYLE = `
body.${CLASS} > *:not(canvas):not([data-immersive-exit]):not([data-immersive-marks]):not([data-explore-map]):not([data-audio-help]):not([data-inspect-ui]) { display: none !important; }
/* In flat mode the backdrop receives the touch. Keep the gesture here
   even when the finger moves. Normal panel scrolling resumes on exit. */
body.${CLASS} { touch-action: none; }
body.${CLASS} > canvas:not([data-sphere]) { pointer-events: none !important; }
[data-immersive-exit] {
  position: fixed; z-index: 1000; display: none;
  right: calc(env(safe-area-inset-right, 0px) + 12px);
  bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);
  width: 40px; height: 40px; border-radius: 20px; padding: 0;
  align-items: center; justify-content: center;
  background: rgba(28,28,30,0.55); border: 1px solid rgba(255,255,255,0.18);
  color: #e8e8ea; cursor: pointer; touch-action: manipulation;
  transition: opacity 400ms ease; opacity: 1;
}
body.${CLASS} [data-immersive-exit] { display: flex; }
[data-immersive-exit].fm-idle { opacity: 0; }
[data-immersive-marks] {
  position: fixed; z-index: 1000; display: none; gap: 8px;
  right: calc(env(safe-area-inset-right, 0px) + 62px);
  bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);
  transition: opacity 400ms ease; opacity: 1;
}
[data-immersive-marks] button {
  width: 40px; height: 40px; border-radius: 20px; padding: 0; font-size: 18px;
  background: rgba(28,28,30,0.55); border: 1px solid rgba(255,255,255,0.18);
  color: #e8e8ea; cursor: pointer; touch-action: manipulation;
}
body.${CLASS} [data-immersive-marks] { display: flex; }
[data-immersive-marks].fm-idle { opacity: 0; }
[data-immersive-about] {
  position: absolute; right: 2px; bottom: 48px; max-width: 72vw; pointer-events: none;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: #e8e8ea; font: 13px system-ui, sans-serif; text-shadow: 0 0 4px #000, 0 0 2px #000;
}
`;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Four corner brackets: "expand" when drawn outward, "collapse" inward. */
export function cornersIcon(outward = true, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.style.display = 'block';
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute(
    'd',
    outward
      ? 'M1 5V1h4M11 1h4v4M15 11v4h-4M5 15H1v-4'
      : 'M5 1v4H1M15 5h-4V1M11 15v-4h4M1 11h4v4',
  );
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

type SoundStatus = import('../sound/soundscape.ts').SoundStatus;

/** The live soundscape, as much of it as a button needs (`sound/soundscape.ts`). */
export interface SoundSwitch {
  toggle(enableOnly?: boolean): void;
  /** Called at once with the present state, then on every change. */
  onChange(watcher: (on: boolean, status: SoundStatus) => void): void;
}

/** A loudspeaker, with waves when on and a stroke through it when off. */
export function soundIcon(on: boolean, size = 16, status?: SoundStatus): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.style.display = 'block';
  const path = document.createElementNS(SVG_NS, 'path');
  svg.style.pointerEvents = 'none';
  const mark = on ? 'M10.4 5.8a3.2 3.2 0 0 1 0 4.4M12.4 3.8a6 6 0 0 1 0 8.4'
    : status === 'starting' ? 'M10 8h.1M12.4 8h.1M14.8 8h.1'
    : status === 'retry' || status === 'waiting' ? 'M12 4v5M12 11.5v.2' : 'M11 6l4 4M15 6l-4 4';
  path.setAttribute('d', 'M2 6v4h2.6L8 13V3L4.6 6z' + mark);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

/** Keep a button's icon and label in step with the sound. */
export function bindSoundButton(button: HTMLButtonElement, sound: SoundSwitch, size: number): void {
  button.dataset['soundToggle'] = '';
  // The indication can change between press and click. A tap on a muted
  // speaker must never mute audio that just started, including on relaunch.
  let enableOnly = false;
  button.addEventListener('pointerdown', e => {
    if (e.isPrimary) enableOnly = button.getAttribute('aria-pressed') !== 'true';
  });
  button.addEventListener('pointercancel', () => { enableOnly = false; });
  button.addEventListener('keydown', () => { enableOnly = false; });
  button.addEventListener('touchend', e => {
    const touch = e.changedTouches[0];
    if (!enableOnly || !touch || e.touches.length) return;
    const r = button.getBoundingClientRect();
    if (touch.clientX < r.left || touch.clientX > r.right || touch.clientY < r.top || touch.clientY > r.bottom) return;
    // Try inside the native release, before WebKit synthesizes a click.
    // The click can still resume a blocked context, without toggling off.
    sound.toggle(true);
  }, { passive: true });
  button.addEventListener('click', () => {
    sound.toggle(enableOnly);
    enableOnly = false;
  });
  sound.onChange((on, status) => {
    const waiting = status === 'waiting' || status === 'retry';
    const label = on ? 'Turn the sound off' : waiting ? 'Retry sound' :
      status === 'starting' ? 'Starting sound' : 'Turn the sound on';
    button.dataset['soundState'] = status;
    button.replaceChildren(soundIcon(on, size, status));
    button.title = label + ' (U)';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-busy', String(status === 'starting'));
    button.setAttribute('aria-pressed', String(on));
  });
}

/** Give a failed launch a way out even when the corner controls fade. */
export function bindSoundRecovery(sound: SoundSwitch): void {
  const notice = document.createElement('div');
  notice.dataset['audioHelp'] = '';
  notice.setAttribute('role', 'status');
  notice.style.cssText = 'position:fixed;z-index:1100;top:calc(env(safe-area-inset-top,0px) + 54px);'
    + 'left:50%;transform:translateX(-50%);width:max-content;max-width:80vw;padding:9px 14px;'
    + 'border-radius:14px;background:rgba(25,25,28,.88);color:#fff;text-align:center;'
    + 'font:14px/1.4 system-ui,sans-serif;pointer-events:none';
  let timer: ReturnType<typeof setTimeout> | undefined;
  sound.onChange((_, status) => {
    clearTimeout(timer);
    notice.remove();
    if (status !== 'retry' || document.hidden) return;
    notice.textContent = 'Sound couldn’t start. Tap the speaker to retry.';
    if ((navigator as Navigator & { standalone?: boolean }).standalone) {
      notice.textContent = 'Sound couldn’t start. Try opening this page in Safari.';
      if (navigator.clipboard) {
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.textContent = 'Copy link';
        copy.style.cssText = 'pointer-events:auto;display:block;margin:auto;border:0;background:none;'
          + 'color:inherit;text-decoration:underline;padding:8px;font:inherit;cursor:pointer';
        copy.addEventListener('click', async () => {
          const url = new URL(location.href);
          url.searchParams.set('sound', '1');
          try {
            await navigator.clipboard.writeText(url.href);
            copy.textContent = 'Copied. Paste into Safari.';
          } catch { copy.textContent = location.host; }
        });
        notice.append(copy);
      }
    }
    document.body.append(notice);
    timer = setTimeout(() => notice.remove(), 10000);
  });
}

export class Immersive {
  private active = false;
  private exitButton: HTMLButtonElement | null = null;
  private marks: HTMLElement | null = null;
  private onMark: ((mark: 'up' | 'down' | 'note', note?: string, tappedAt?: number) => void) | null = null;

  private about: (() => string) | null = null;
  private aboutLabel: HTMLElement | null = null;
  private aboutTimer: ReturnType<typeof setInterval> | null = null;

  /** Say above the thumbs what they are about right now: a creature by name, or the transition. */
  setAbout(about: () => string): void {
    this.about = about;
  }

  private showAbout(said = ''): void {
    if (this.aboutLabel !== null) this.aboutLabel.textContent = said + (this.about?.() ?? '');
  }

  /**
   * Show 👍 / 👎 / 📝 beside the exit button while immersed, so a verdict can
   * be logged without bringing the UI back. See `telemetry/telemetry.ts`.
   */
  setMarkHandler(handler: (mark: 'up' | 'down' | 'note', note?: string, tappedAt?: number) => void): void {
    this.onMark = handler;
  }
  private sound: SoundSwitch | null = null;

  /** Show the soundscape's switch in the corner too. Set before first `enter`. */
  setSoundSwitch(sound: SoundSwitch): void {
    this.sound = sound;
  }
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onActivity = (): void => this.wake();
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.active && !document.querySelector('#particle-inspect.tracking')) {
      e.preventDefault();
      this.exit();
    }
  };
  private readonly onFullscreenChange = (): void => {
    // Leaving browser fullscreen by the browser's own gesture (Esc, swipe)
    // should bring the UI back too, or the user is left in a half-state.
    if (this.active && document.fullscreenElement === null && this.wentFullscreen) {
      this.exit();
    }
  };
  private wentFullscreen = false;
  /** A fullscreen request is in flight; never stack a second one on it. */
  private fullscreenPending = false;
  /** Listening for the first gesture to retry a refused fullscreen request. */
  private gestureArmed = false;
  private readonly onGesture = (e: Event): void => {
    // Fullscreen must not spend the speaker button's user activation.
    if (e.target instanceof Element && e.target.closest('[data-sound-toggle], [data-audio-help], [data-inspect-ui]')) return;
    if (e instanceof KeyboardEvent && e.code === 'KeyU') return;
    // Escape is the way OUT; it must never be the thing that goes fullscreen.
    if (e instanceof KeyboardEvent && e.key === 'Escape') return;
    this.tryFullscreen();
  };

  get isActive(): boolean {
    return this.active;
  }

  toggle(): void {
    if (this.active) this.exit();
    else this.enter();
  }

  /**
   * `quiet`: start with the corner buttons already faded, so the page opens on
   * the picture alone. They come back on the first touch or pointer movement,
   * exactly as they do after the usual idle fade.
   */
  enter(opts: { quiet?: boolean } = {}): void {
    if (this.active) return;
    this.ensureBuilt();
    this.active = true;
    document.body.classList.add(CLASS);
    // Watch during capture so globe controls can consume the event at the canvas.
    window.addEventListener('pointermove', this.onActivity, { capture: true, passive: true });
    window.addEventListener('pointerdown', this.onActivity, { capture: true, passive: true });
    window.addEventListener('touchstart', this.onActivity, { passive: true });
    window.addEventListener('keydown', this.onKey, true);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    if (opts.quiet === true) {
      // Same state the idle timer leaves them in. The buttons go from
      // display:none straight to faded, so there is no fade-out to see.
      this.exitButton?.classList.add('fm-idle');
      this.marks?.classList.add('fm-idle');
      document.body.classList.add(IDLE_CLASS);
    } else {
      this.wake();
    }
    // Real fullscreen where the browser offers it. Best effort: a refusal (or
    // iPhone, which has no element fullscreen) leaves the hidden-UI mode alone,
    // and a refusal for want of a gesture is retried on the first one.
    this.wentFullscreen = false;
    this.tryFullscreen();
  }

  private tryFullscreen(): void {
    const root = document.documentElement;
    if (
      !this.active ||
      this.fullscreenPending ||
      document.fullscreenElement !== null ||
      typeof root.requestFullscreen !== 'function'
    ) {
      return;
    }
    this.fullscreenPending = true;
    root
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => {
        this.fullscreenPending = false;
        this.disarmGesture();
        // Left immersive while the request was in flight: undo it rather than
        // strand the user in a fullscreen nothing will take them out of.
        if (!this.active) {
          void document.exitFullscreen().catch(() => {});
          return;
        }
        this.wentFullscreen = true;
      })
      .catch(() => {
        this.fullscreenPending = false;
        // Hidden UI is still the point. Try again on the next gesture, which is
        // what browsers require before they allow fullscreen.
        if (this.active) this.armGesture();
      });
  }

  private armGesture(): void {
    if (this.gestureArmed) return;
    this.gestureArmed = true;
    // The events that carry user activation: a key, a mouse press (whose
    // activation is still live at pointerup), and the end of a touch.
    window.addEventListener('pointerup', this.onGesture, { capture: true, passive: true });
    window.addEventListener('touchend', this.onGesture, { passive: true });
    window.addEventListener('keydown', this.onGesture);
  }

  private disarmGesture(): void {
    if (!this.gestureArmed) return;
    this.gestureArmed = false;
    window.removeEventListener('pointerup', this.onGesture, true);
    window.removeEventListener('touchend', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    document.body.classList.remove(CLASS, IDLE_CLASS);
    window.removeEventListener('pointermove', this.onActivity, true);
    window.removeEventListener('pointerdown', this.onActivity, true);
    window.removeEventListener('touchstart', this.onActivity);
    window.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    this.disarmGesture();
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.quiet();
    if (this.wentFullscreen && document.fullscreenElement !== null) {
      void document.exitFullscreen().catch(() => {});
    }
    this.wentFullscreen = false;
  }

  dispose(): void {
    this.exit();
    this.exitButton?.remove();
    this.exitButton = null;
    this.marks?.remove();
    this.marks = null;
    this.aboutLabel = null;
    this.quiet();
  }

  private quiet(): void {
    if (this.aboutTimer !== null) clearInterval(this.aboutTimer);
    this.aboutTimer = null;
  }

  private wake(): void {
    const b = this.exitButton;
    if (b === null) return;
    const m = this.marks;
    b.classList.remove('fm-idle');
    m?.classList.remove('fm-idle');
    document.body.classList.remove(IDLE_CLASS);
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.quiet();
    this.showAbout();
    this.aboutTimer = setInterval(() => { this.showAbout(); }, 400);
    this.idleTimer = setTimeout(() => {
      b.classList.add('fm-idle');
      m?.classList.add('fm-idle');
      document.body.classList.add(IDLE_CLASS);
      this.quiet();
    }, IDLE_MS);
  }

  private ensureBuilt(): void {
    if (document.getElementById(STYLE_ID) === null) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = STYLE;
      document.head.append(style);
    }
    if (this.exitButton !== null) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset['immersiveExit'] = '';
    b.title = 'Show the UI again (Esc)';
    b.setAttribute('aria-label', 'Exit full screen');
    b.append(cornersIcon(false, 18));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.exit();
    });
    document.body.append(b);
    this.exitButton = b;

    if (this.onMark !== null) {
      const marks = document.createElement('div');
      marks.dataset['immersiveMarks'] = '';
      if (this.sound !== null) {
        const { sound } = this;
        const sb = document.createElement('button');
        sb.type = 'button';
        sb.style.cssText = 'display:flex;align-items:center;justify-content:center';
        bindSoundButton(sb, sound, 20);
        sb.addEventListener('click', (e) => {
          e.stopPropagation();
          this.wake();
        });
        marks.append(sb);
      }
      for (const [mark, glyph, label] of [
        ['up', '👍', 'This is good'],
        ['down', '👎', 'This is bad'],
        ['note', '📝', 'Describe what you see'],
      ] as const) {
        const mb = document.createElement('button');
        mb.type = 'button';
        mb.textContent = glyph;
        mb.title = label;
        mb.setAttribute('aria-label', label);
        mb.addEventListener('click', (e) => {
          e.stopPropagation();
          if (mark === 'note') {
            const tappedAt = performance.now();
            const note = window.prompt('What are you seeing?');
            if (note !== null && note.trim() !== '') this.onMark?.('note', note, tappedAt);
            this.wake();
          } else {
            this.onMark?.(mark);
            this.wake();
            // Let the answer stand for as long as the buttons do.
            this.quiet();
            this.showAbout(`${glyph} `);
          }
        });
        marks.append(mb);
      }
      this.aboutLabel = document.createElement('span');
      this.aboutLabel.dataset['immersiveAbout'] = '';
      marks.append(this.aboutLabel);
      document.body.append(marks);
      this.marks = marks;
    }
  }
}
