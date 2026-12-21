// Where the radar page (cockpit.ts) draws each contact, and which one a click or tap picks.
//
// The page shows the 8 km wedge nose up on the centre screen, apex at its foot. A click picks
// the nearest contact within reach of it. Contacts bunch up at that scale (a pixel is some
// 220 m), so a second click on the same spot soon after steps on to the next one there,
// nearest first, as the picks do with "again within 3 s".

import { MFD_SCREEN } from './cockpitLayout';
import { RANGE } from '../sim/radar';

/** Screen pixels are this much taller than wide (gfx.ts). */
const PIXEL_ASPECT = 1.2;
/** A click this far (pixels) from a contact still picks it: a fingertip is wider than a mouse. */
export const PICK_REACH = { mouse: 5, touch: 8 };
/** Clicked again within this long and this near the last click: the next contact there. */
export const AGAIN_TIME = 3;
const AGAIN_NEAR = 4;

/** The radar page's apex and scale: screen pixels per metre up the screen and across it. */
export function radarFrame() {
  const r = MFD_SCREEN;
  // the wedge as tall as the screen, unless that makes it wider: then as wide as the screen
  const ry = Math.min((r.h - 4) / RANGE, (r.w / 2 - 2) / (RANGE * Math.SQRT1_2 * PIXEL_ASPECT));
  return { ax: r.x + r.w / 2, ay: r.y + r.h - 2, ry, rx: ry * PIXEL_ASPECT };
}

/** Where a contact so far ahead and to the right (metres) sits on the screen. */
export function radarScreenPos(ahead: number, right: number): [number, number] {
  const f = radarFrame();
  return [f.ax + right * f.rx, f.ay - ahead * f.ry];
}

/** Whether a point is on the centre screen's picture (below its title line). */
export function onRadarScreen(x: number, y: number): boolean {
  const r = MFD_SCREEN;
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

export interface PickedBlip {
  x: number;
  y: number;
  at: number;
  id: number;
}

/**
 * The contact a click at (x, y) picks, or null with none in reach. `last` is the previous pick:
 * clicked again on the same spot within AGAIN_TIME, the next contact out from it there.
 */
export function radarBlipAt(blips: { id: number; ahead: number; right: number }[], x: number, y: number, reach: number, now: number, last: PickedBlip | null): number | null {
  const near = blips
    .map((b) => {
      const [bx, by] = radarScreenPos(b.ahead, b.right);
      return { id: b.id, d: Math.hypot(bx - x, by - y) };
    })
    .filter((b) => b.d <= reach)
    .sort((a, b) => a.d - b.d);
  if (!near.length) return null;
  if (last && now - last.at < AGAIN_TIME && Math.hypot(x - last.x, y - last.y) <= AGAIN_NEAR) {
    const i = near.findIndex((b) => b.id === last.id);
    if (i >= 0) return near[(i + 1) % near.length].id;
  }
  return near[0].id;
}

/** Off the nose, radians (right positive): the page's left-to-right order. */
const bearing = (b: { ahead: number; right: number }) => Math.atan2(b.right, b.ahead);

/**
 * The pad's brackets on the radar page (hold LT, LEFT / RIGHT; let go of LT to pick). With none
 * yet they go on the lock if it is on the page, else the contact nearest the nose's line; then
 * each press steps one contact left or right, round from the far end.
 */
export function stepRadarCursor(blips: { id: number; ahead: number; right: number }[], cursor: number | null, dir: 1 | -1, lock: number | null): number | null {
  if (!blips.length) return null;
  const order = [...blips].sort((a, b) => bearing(a) - bearing(b));
  const i = order.findIndex((b) => b.id === cursor);
  if (i >= 0) return order[(i + dir + order.length) % order.length].id;
  if (order.some((b) => b.id === lock)) return lock;
  return order.reduce((best, b) => (Math.abs(bearing(b)) < Math.abs(bearing(best)) ? b : best)).id;
}
