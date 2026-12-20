// Keyboard input by physical key position (KeyboardEvent.code), so the same
// layout works on US, German and other keyboards. A gamepad (gamepad.ts) sends the same key
// codes from its buttons, gives analog sticks for the flight, and moves a pointer in menus.

import { flightAxes, LONG_PRESS, LONG_PRESS_FAST, NO_AXES, PAD_CHORDS, PAD_HELD, PAD_KEYS, PAD_LONG, pedalTaps, pressedSince, readPad, shapeAxis, type PadAxes, type PadMode } from './gamepad';
import { W, H } from '../ui/gfx';
import { keyFor, type Bindings } from './keybinds';
import { TouchControls } from './touch';
import { touchOnly } from './orientation';

const GAME_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'Escape', 'Enter', 'Backspace', 'Equal', 'Minus',
  // Firefox's quick find is on / and '; the brackets and comma pick targets
  'Slash', 'Quote', 'Comma', 'BracketLeft', 'BracketRight',
]);

export interface KeyPress {
  code: string;
  char: string | null;
  /** Shift was down at the moment of the press. */
  shift: boolean;
  /** Already an action's code (from the pad or the mouse): not turned by the key bindings. */
  direct?: boolean;
}

export class Input {
  private down = new Set<string>();
  private pressed: KeyPress[] = [];
  private clicks: [number, number][] = [];
  shift = false;
  /** Last mouse position in logical pixels, null once it leaves the screen. */
  mouse: [number, number] | null = null;
  /** Flight sticks of the pad, all 0 without one. */
  private padAxes: PadAxes = NO_AXES;
  /** The last thing touched was the pad (prompts then name pad buttons). */
  padActive = false;
  /** On-screen thumb pads and buttons (touch.ts); the screen sets its mode each frame. */
  readonly touch = new TouchControls();
  /** The last thing used was a finger on the screen: the touch controls are drawn and prompts name them. */
  touchActive = touchOnly();
  private touchPedalPrev = 0;
  /** A pad was just connected: its name, until the game reads it. */
  padConnected: string | null = null;
  /** The pad moved the pointer lately: it is drawn, and A clicks there. */
  padPointer = false;
  private padIndex: number | null = null;
  private padPrev: boolean[] = [];
  private padHeld = new Set<string>();
  /** D-pad buttons pressed as a chord (with LT held): they do nothing else until let go. */
  private padChorded = new Set<number>();
  /** Seconds each button with a long code has been down; -1 once its long code went out. */
  private padHoldTime = new Map<number, number>();
  private pedalPrev = 0;
  private pointerIdle = 0;
  /** Mouse flying: the mouse is captured (pointer lock) and moves the cyclic. */
  locked = false;
  private lockTarget: HTMLElement;
  private mouseMove: [number, number] = [0, 0];
  private mouseHeld = new Set<string>();

  constructor(target: Window, clickTarget: HTMLElement, toLogical: (x: number, y: number) => [number, number]) {
    target.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // leave browser and system shortcuts alone
      this.shift = e.shiftKey;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.push({ code: e.code, char: e.key.length === 1 ? e.key : null, shift: e.shiftKey });
      this.down.add(e.code);
      this.padActive = false;
      this.touchActive = false;
    });
    target.addEventListener('keyup', (e) => {
      this.shift = e.shiftKey;
      this.down.delete(e.code);
    });
    target.addEventListener('blur', () => this.down.clear());
    this.lockTarget = clickTarget;
    clickTarget.addEventListener('mousedown', (e) => {
      if (!this.locked) {
        this.clicks.push(toLogical(e.clientX, e.clientY));
        return;
      }
      // captured: the left button locks and fires (held fires on), the right one picks the next target
      e.preventDefault();
      const code = e.button === 2 ? 'Tab' : e.button === 0 ? 'Space' : null;
      if (!code) return;
      this.pressed.push({ code, char: null, shift: e.shiftKey, direct: true });
      if (code === 'Space') this.mouseHeld.add(code);
    });
    clickTarget.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseHeld.delete('Space');
    });
    clickTarget.addEventListener('contextmenu', (e) => {
      if (this.locked) e.preventDefault();
    });
    clickTarget.addEventListener('wheel', (e) => {
      if (!this.locked) return;
      e.preventDefault();
      // each notch nudges the collective: away from you raises it
      if (e.deltaY !== 0) this.pressed.push({ code: e.deltaY < 0 ? 'KeyW' : 'KeyS', char: null, shift: e.shiftKey, direct: true });
    }, { passive: false });
    // fingers: the touch controls take what lands on them; any other tap stays a click
    // (the browser follows it with mousedown unless the pointerdown was taken)
    clickTarget.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.touchActive = true;
      this.padActive = false;
      const [x, y] = toLogical(e.clientX, e.clientY);
      const code = this.touch.down(e.pointerId, x, y);
      if (code === null) return;
      e.preventDefault();
      if (code) this.pressed.push({ code, char: null, shift: false, direct: true });
      // keep the finger's moves coming here even when it slides off the screen's edge
      try {
        clickTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // a pointer the browser no longer knows: nothing to capture
      }
    });
    clickTarget.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') this.touch.move(e.pointerId, ...toLogical(e.clientX, e.clientY));
    });
    const lift = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      // a tap on a button that also has a hold (TARGET) goes out as the finger lifts
      const code = this.touch.up(e.pointerId);
      if (code) this.pressed.push({ code, char: null, shift: false, direct: true });
    };
    clickTarget.addEventListener('pointerup', lift);
    clickTarget.addEventListener('pointercancel', lift);
    clickTarget.addEventListener('mousemove', (e) => {
      if (this.locked) {
        this.mouseMove[0] += e.movementX;
        this.mouseMove[1] += e.movementY;
        return;
      }
      this.mouse = toLogical(e.clientX, e.clientY);
      this.padPointer = false;
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerlockchange', () => {
        this.locked = document.pointerLockElement === clickTarget;
        if (!this.locked) this.mouseHeld.clear();
      });
    }
    clickTarget.addEventListener('mouseleave', () => (this.mouse = null));
  }

  /** An action's key is down: by its bindings (keybinds.ts) when given, and the pad's and mouse's buttons as they are. */
  held(code: string, binds?: Bindings): boolean {
    return this.down.has(binds ? keyFor(binds, code) : code) || this.padHeld.has(code) || this.mouseHeld.has(code) || this.touch.held.has(code);
  }

  /** The flight sticks: the pad's and the touch pads' added up. */
  get axes(): PadAxes {
    const t = this.touch.axes();
    const p = this.padAxes;
    const add = (a: number, b: number) => Math.max(-1, Math.min(1, a + b));
    return { cyclicX: add(p.cyclicX, t.cyclicX), cyclicY: add(p.cyclicY, t.cyclicY), collective: add(p.collective, t.collective), pedal: add(p.pedal, t.pedal) };
  }

  /** Capture the mouse for mouse flying (a click on the view). */
  lock() {
    if (!this.locked) this.lockTarget.requestPointerLock?.();
  }

  /** Let the mouse go (leaving the flight, or the option turned off). */
  unlock() {
    if (this.locked) document.exitPointerLock?.();
    this.mouseMove = [0, 0];
  }

  /** Mouse movement while captured since the last call, in screen pixels. */
  takeMouseMove(): [number, number] {
    const m = this.mouseMove;
    this.mouseMove = [0, 0];
    return m;
  }

  /**
   * Read the gamepad, once a frame before the screen's update. Its buttons become key presses
   * for the given mode; in menus the sticks move a pointer.
   */
  poll(mode: PadMode, dt: number, pads: (Gamepad | null)[] = navigator.getGamepads?.() ?? []) {
    // the left thumb pad pushed well over taps the tail rotor, as the pad's stick does
    const tp = this.touch.axes().pedal;
    for (const code of pedalTaps(this.touchPedalPrev, tp)) this.pressed.push({ code, char: null, shift: false, direct: true });
    this.touchPedalPrev = tp;
    for (const code of this.touch.tick(dt)) this.pressed.push({ code, char: null, shift: false, direct: true });
    let pad = this.padIndex !== null ? pads[this.padIndex] : null;
    if (!pad?.connected) {
      pad = null;
      // the first pad with a button down becomes ours
      for (const p of pads) {
        if (p?.connected && p.mapping === 'standard' && p.buttons.some((b) => b.pressed)) {
          pad = p;
          this.padIndex = p.index;
          this.padPrev = []; // the press that wakes the pad counts too
          this.padConnected = p.id.replace(/\s*\(.*\)\s*$/, '') || 'CONTROLLER';
          this.padActive = true;
          break;
        }
      }
    }
    if (!pad) {
      this.padIndex = null;
      this.padAxes = NO_AXES;
      this.padHeld.clear();
      this.padHoldTime.clear();
      this.padChorded.clear();
      this.padPointer = false;
      return;
    }
    const r = readPad(pad);
    const keys = mode === 'none' ? {} : PAD_KEYS[mode];
    const long = mode === 'none' ? {} : PAD_LONG[mode] ?? {};
    const pressed = pressedSince(this.padPrev, r.buttons);
    const prev = this.padPrev;
    this.padPrev = r.buttons;
    if (pressed.length) {
      this.padActive = true;
      this.touchActive = false;
    }
    const send = (code: string) => this.pressed.push({ code, char: null, shift: false, direct: true });
    // chords: with the modifier held, these buttons send their chord code and the modifier's own tap or hold is spent
    const chord = mode === 'none' ? undefined : PAD_CHORDS[mode];
    for (const b of [...this.padChorded]) if (!r.buttons[b]) this.padChorded.delete(b);
    if (chord && r.buttons[chord.mod]) {
      for (const b of pressed) {
        const code = chord.keys[b];
        if (!code) continue;
        send(code);
        this.padChorded.add(b);
        this.padHoldTime.delete(b);
        this.padHoldTime.set(chord.mod, -1);
      }
    }
    // buttons with a long code: a tap sends its code when let go, a hold the long code
    // (time -1: spent; -2: held long enough, the long code goes out when let go)
    for (const [k, longCode] of Object.entries(long)) {
      const b = Number(k);
      if (this.padChorded.has(b)) continue;
      const t = this.padHoldTime.get(b);
      if (r.buttons[b]) {
        if (t === undefined) this.padHoldTime.set(b, 0);
        else if (t >= 0 && t + dt >= (LONG_PRESS_FAST[b] ?? LONG_PRESS)) {
          const onRelease = chord?.mod === b;
          this.padHoldTime.set(b, onRelease ? -2 : -1);
          if (longCode && !onRelease) send(longCode);
        } else if (t >= 0) this.padHoldTime.set(b, t + dt);
      } else if (t !== undefined) {
        this.padHoldTime.delete(b);
        if (t === -2 && longCode) send(longCode);
        else if (t >= 0 && prev[b] && keys[b]) send(keys[b]!);
        // the chord's modifier let go after a chord: in flight the radar page's brackets pick (game.ts)
        else if (t === -1 && chord?.mod === b && mode === 'flight') send('PadChordEnd');
      }
    }
    for (const b of this.padHoldTime.keys()) if (!(b in long)) this.padHoldTime.delete(b);
    for (const b of pressed) {
      const code = keys[b];
      if (!code || b in long || this.padChorded.has(b)) continue;
      if (code === 'Shift+Tab') this.pressed.push({ code: 'Tab', char: null, shift: true, direct: true });
      else if (code === 'PadA' && this.padPointer && this.mouse) this.clicks.push([...this.mouse]);
      else this.pressed.push({ code: code === 'PadA' ? 'Enter' : code, char: null, shift: false, direct: true });
    }
    this.padHeld.clear();
    for (let b = 0; b < r.buttons.length; b++) {
      const code = keys[b];
      if (r.buttons[b] && code && PAD_HELD.has(code)) this.padHeld.add(code);
    }
    if (mode === 'flight' || mode === 'map' || mode === 'wingMenu') {
      this.padAxes = flightAxes(r);
      for (const code of pedalTaps(this.pedalPrev, this.padAxes.pedal)) this.pressed.push({ code, char: null, shift: false, direct: true });
      this.pedalPrev = this.padAxes.pedal;
      if (Object.values(this.padAxes).some((v) => v !== 0)) this.padActive = true;
      this.padPointer = false;
      return;
    }
    this.padAxes = NO_AXES;
    this.pedalPrev = 0;
    // menus: either stick moves the pointer
    const a = (i: number) => r.axes[i] ?? 0;
    const pick = (u: number, v: number) => (Math.abs(u) > Math.abs(v) ? u : v);
    const dx = shapeAxis(pick(a(0), a(2))), dy = shapeAxis(pick(a(1), a(3)));
    if (mode !== 'none' && mode !== 'typing' && (dx !== 0 || dy !== 0)) {
      const [x, y] = this.padPointer && this.mouse ? this.mouse : [W / 2, H / 2];
      const speed = 220 * dt;
      this.mouse = [Math.min(W - 1, Math.max(0, x + dx * speed)), Math.min(H - 1, Math.max(0, y + dy * speed))];
      this.padPointer = true;
      this.padActive = true;
      this.pointerIdle = 0;
    } else if (this.padPointer && (this.pointerIdle += dt) > 6) {
      this.padPointer = false;
      this.mouse = null;
    }
  }

  /** Keys pressed since the last call. */
  takePressed(): string[] {
    return this.takeKeys().map((k) => k.code);
  }

  /** Keys pressed since the last call, in order, with the printable character each typed. */
  takeKeys(): KeyPress[] {
    const p = this.pressed;
    this.pressed = [];
    return p;
  }

  /** Put keys back for the next screen to read. */
  requeue(keys: KeyPress[]) {
    this.pressed.unshift(...keys);
  }

  takeClicks(): [number, number][] {
    const c = this.clicks;
    this.clicks = [];
    return c;
  }
}
