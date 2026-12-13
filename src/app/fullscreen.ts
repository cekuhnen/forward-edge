// The full-screen button in the top-left corner of the intro and the pause card (the other
// menus keep their titles there).
//
// A page may only ask for full screen inside the player's own press, so the button listens on
// the game's box itself, ahead of the game's click handling, and asks there and then (a mouse on
// its press, a finger as it lifts). A press on the button never reaches the screen under it.
//
// An iPhone's Safari has no full screen for a page: there the button shows how to put the game
// on the home screen, which opens it full screen (the manifest asks for that). Started from the
// home screen, or in a browser that cannot do either, there is no button.
//
// On a tablet the intro's first tap (the one that starts it) also turns full screen on.

import { textWidth } from '../ui/font';
import type { Gfx } from '../ui/gfx';
import { METAL } from '../ui/theme';

/** What the button does here: full screen, the home-screen hint, or nothing (no button). */
export type FullscreenKind = 'api' | 'hint' | 'none';

export interface FullscreenEnv {
  /** Started from the home screen or installed: already full screen, or as near as it gets. */
  standalone: boolean;
  /** The browser lets a page go full screen. */
  api: boolean;
  /** A finger, not a mouse, is the main pointer. */
  touch: boolean;
}

export function fullscreenKind(e: FullscreenEnv): FullscreenKind {
  if (e.standalone) return 'none';
  if (e.api) return 'api';
  return e.touch ? 'hint' : 'none';
}

/** The icon, in logical pixels. */
export const ICON = { x: 3, y: 3, w: 11, h: 9 };
/** Where a press counts: the icon with room around it for a finger. */
export const HIT = { x: 0, y: 0, w: 20, h: 16 };

export function onButton(x: number, y: number): boolean {
  return x >= HIT.x && x < HIT.x + HIT.w && y >= HIT.y && y < HIT.y + HIT.h;
}

/** How long the home-screen hint stays up after a tap. */
const HINT_MS = 5000;

type Doc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type El = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

function readEnv(): FullscreenEnv {
  const d = document as Doc;
  const media = (q: string) => typeof matchMedia !== 'undefined' && matchMedia(q).matches;
  return {
    standalone: media('(display-mode: fullscreen)') || media('(display-mode: standalone)') || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    api: !!(d.fullscreenEnabled || d.webkitFullscreenEnabled),
    touch: media('(pointer: coarse)'),
  };
}

export function isFullscreen(): boolean {
  const d = document as Doc;
  return !!(d.fullscreenElement ?? d.webkitFullscreenElement);
}

function toggle() {
  const d = document as Doc;
  const call = (f: () => Promise<void> | void) => {
    // a refusal (no press behind it, or the browser said no) leaves the game as it was
    try {
      Promise.resolve(f()).catch(() => {});
    } catch {
      // older prefixed calls throw instead
    }
  };
  if (isFullscreen()) call(() => (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.()));
  else {
    const el = document.documentElement as El;
    call(() => (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.()));
  }
}

/**
 * A tap anywhere on a screen that asks for it (the intro) turns full screen on: only the first
 * one, only with a finger (a tablet or phone; a mouse keeps the page as the player set it), only
 * where the browser can, and not when the game is full screen already.
 */
export function tapGoesFull(kind: FullscreenKind, pointerType: string, alreadyTapped: boolean, full: boolean): boolean {
  return kind === 'api' && pointerType === 'touch' && !alreadyTapped && !full;
}

export class FullscreenButton {
  readonly kind: FullscreenKind;
  /** The screen shows the button this frame (set before drawing). */
  shown = false;
  /** The screen turns full screen on at its first tap this frame (set before drawing). */
  firstTap = false;
  /** The first tap has been used, whatever came of it: once per visit to the page. */
  private tapped = false;
  private hintUntil = 0;
  /** A finger came down on the button, or as the first tap: it acts as it lifts. */
  private armed: { id: number; what: 'button' | 'tap' } | null = null;

  constructor(root: HTMLElement, private toLogical: (x: number, y: number) => [number, number]) {
    this.kind = fullscreenKind(readEnv());
    if (this.kind === 'none') return;
    const hit = (e: { clientX: number; clientY: number }) => this.shown && onButton(...this.toLogical(e.clientX, e.clientY));
    // capture on the box, ahead of the game's own listeners on the canvas inside it
    root.addEventListener('pointerdown', (e) => {
      if (hit(e)) {
        e.preventDefault(); // no mousedown after it, so the screen under the button hears nothing
        e.stopPropagation();
        if (e.pointerType === 'mouse') this.act();
        else this.armed = { id: e.pointerId, what: 'button' };
      } else if (this.firstTap && tapGoesFull(this.kind, e.pointerType, this.tapped, isFullscreen())) {
        // the tap goes on to the screen as well: it starts the intro as ever
        this.armed = { id: e.pointerId, what: 'tap' };
      }
    }, true);
    root.addEventListener('mousedown', (e) => {
      if (hit(e)) e.stopPropagation();
    }, true);
    // a finger acts as it lifts, on touchend, which every browser counts as the player's own
    // press (Safari on an iPad may not count pointerup); a pen on its pointerup
    root.addEventListener('touchend', () => this.lift(), true);
    root.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'touch' && this.armed?.id === e.pointerId) this.lift();
    }, true);
    root.addEventListener('pointercancel', () => (this.armed = null), true);
  }

  private lift() {
    const a = this.armed;
    if (!a) return;
    this.armed = null;
    if (a.what === 'button') this.act();
    else {
      this.tapped = true;
      if (!isFullscreen()) toggle();
    }
  }

  private act() {
    if (this.kind === 'api') toggle();
    else this.hintUntil = performance.now() + HINT_MS;
  }

  /** Draw the button (and the hint while it is up); `mouse` is the pointer in logical pixels. */
  draw(g: Gfx, mouse: [number, number] | null) {
    if (this.kind === 'none' || !this.shown) return;
    const { x, y, w, h } = ICON;
    const over = !!mouse && onButton(mouse[0], mouse[1]);
    const full = isFullscreen();
    g.rect(x - 1, y - 1, w + 2, h + 2, 'rgba(0,0,0,0.55)');
    const c = over ? METAL.title : '#ffffff';
    // four corners: pointing out to go full screen, in to leave it
    const l = 3;
    for (const [cx, sx] of [[x, 1], [x + w - 1, -1]] as const) {
      for (const [cy, sy] of [[y, 1], [y + h - 1, -1]] as const) {
        const ox = full ? cx + sx * (l - 1) : cx;
        const oy = full ? cy + sy * (l - 1) : cy;
        g.rect(Math.min(ox, ox + (full ? -sx : sx) * (l - 1)), oy, l, 1, c);
        g.rect(ox, Math.min(oy, oy + (full ? -sy : sy) * (l - 1)), 1, l, c);
      }
    }
    if (over && this.kind === 'api') label(g, full ? 'LEAVE FULL SCREEN' : 'FULL SCREEN');
    if (performance.now() < this.hintUntil) label(g, 'FOR FULL SCREEN: SHARE, THEN ADD TO HOME SCREEN');
  }
}

function label(g: Gfx, s: string) {
  const x = ICON.x + ICON.w + 4;
  const w = textWidth(s, 'small') + 6;
  g.rect(x - 2, ICON.y - 1, w, ICON.h + 2, 'rgba(0,0,0,0.75)');
  g.text(s, x + 1, ICON.y + 2, '#ffffff', 'small');
}
