// The OH-58D Kiowa Warrior's side views (Q / E), co-op. Both drawn with the nose to the right
// for the left view and to the left for the right view, as the Apache's are.
//
// The pilot sits in the right seat of a side-by-side cabin:
//   right (E): out of the pilot's own door, close by: a big door window with a low sill, the
//              door panel and its handle below.
//   left (Q):  across the cabin: the far door's window beyond the empty left seat and its
//              cyclic, the left end of the instrument panel towards the nose, and the centre
//              console between the seats with the keyboard unit and the clock (the live slots
//              KEYPAD_DISPLAY and SIDE_CLOCK, drawn by cockpit.ts in the Kiowa's left view).

import { ART, bezel, fillPath, housing, linear, plate, screw, strut, ticks, type ArtView } from './cockpitArt';
import { SIDE_PICKS, type Dial, type Rect } from './cockpitLayout';
import { knob, paintKeyboardAndClock, sidePicks, toggle } from './cockpitSideArt';
import { Gfx, W, H } from './gfx';

const CABIN = {
  wallTop: '#3a3f3a',
  wallBottom: '#1a1d1a',
  seat: '#2c2f2a',
  seatHi: '#4a4f46',
  belt: '#5a5236',
};

export function paintKiowaSideArt(g: Gfx, view: Exclude<ArtView, 'front'>) {
  if (view === 'right') paintDoor(g);
  else paintAcross(g);
  sidePicks(g, SIDE_PICKS.kiowa[view], '#24282c', '#4e565e', '#101214', '#8c949c');
}

// ---------------------------------------------------------------- right: the pilot's door

/** Sill of the pilot's door window: low and nearly level, a little higher towards the nose (left). */
const DOOR_SILL = (x: number) => 140 + (x / W) * 6;

function paintDoor(g: Gfx) {
  const c = g.ctx;
  // faint glare across the door glass
  c.fillStyle = 'rgba(255,255,255,0.04)';
  c.beginPath();
  c.moveTo(200, 12);
  c.lineTo(250, 12);
  c.lineTo(190, DOOR_SILL(190));
  c.lineTo(140, DOOR_SILL(140));
  c.fill();

  // the door panel under the window
  fillPath(g, () => {
    c.moveTo(0, DOOR_SILL(0) + 4);
    c.lineTo(W, DOOR_SILL(W) + 4);
    c.lineTo(W, H);
    c.lineTo(0, H);
  }, linear(g, 0, 140, 0, H, [[0, CABIN.wallTop], [1, CABIN.wallBottom]]));
  // window frame round the glass: sill, roof, front (the windscreen post, left) and rear
  strut(g, -10, DOOR_SILL(-10) + 1, W + 10, DOOR_SILL(W + 10) + 1, 8);
  g.line(-10, DOOR_SILL(-10) - 3, W + 10, DOOR_SILL(W + 10) - 3, '#6a747e', 0.6);
  strut(g, -10, 5, W + 10, 9, 10);
  strut(g, 22, DOOR_SILL(22), 34, 0, 10);
  strut(g, 300, DOOR_SILL(300), 290, 0, 12);
  for (let x = 50; x < 290; x += 40) screw(g, x, DOOR_SILL(x) + 1);

  // door handle and its recess, at the rear edge
  const hx = 234, hy = 166;
  g.rect(hx - 2, hy - 4, 34, 9, ART.shadow);
  g.rect(hx - 1, hy - 3, 32, 7, '#14171a');
  strut(g, hx, hy, hx + 28, hy - 1, 3.5);
  // map pocket along the bottom
  const p: Rect = { x: 48, y: 172, w: 150, h: 26 };
  g.rect(p.x, p.y, p.w, p.h, '#262a24');
  g.rect(p.x, p.y, p.w, 1.5, '#4a5046');
  g.line(p.x, p.y + 2, p.x + p.w, p.y + 2, ART.shadow, 0.6);
  g.rect(p.x + 12, p.y - 6, 40, 9, '#c8c2a8'); // a folded map sticking out
  g.line(p.x + 22, p.y - 6, p.x + 22, p.y + 3, '#8a846c', 0.5);
  g.line(p.x + 36, p.y - 6, p.x + 36, p.y + 3, '#8a846c', 0.5);
  // the door's hinge edge at the front
  g.line(38, DOOR_SILL(38) + 5, 38, H, ART.shadow, 1);
}

// ---------------------------------------------------------------- left: across the cabin

/** Sill of the far door's window: higher than the near one, across the cabin. */
const FAR_SILL = 112;

function paintAcross(g: Gfx) {
  const c = g.ctx;
  // the far door's frame round its window
  fillPath(g, () => {
    c.moveTo(0, FAR_SILL);
    c.lineTo(W, FAR_SILL + 6);
    c.lineTo(W, H);
    c.lineTo(0, H);
  }, linear(g, 0, FAR_SILL, 0, H, [[0, CABIN.wallTop], [1, CABIN.wallBottom]]));
  strut(g, -10, FAR_SILL - 1, W + 10, FAR_SILL + 5, 6);
  strut(g, -10, 8, W + 10, 16, 14);
  strut(g, 30, FAR_SILL, 40, 0, 9);
  strut(g, 262, FAR_SILL + 4, 274, 0, 8);

  // the left end of the instrument panel, towards the nose
  fillPath(g, () => {
    c.moveTo(276, 96);
    c.lineTo(W, 92);
    c.lineTo(W, H);
    c.lineTo(268, H);
  }, linear(g, 276, 0, W, 0, [[0, '#2a2d30'], [1, '#1a1c1e']]));
  fillPath(g, () => {
    c.moveTo(272, 92);
    c.lineTo(W, 86);
    c.lineTo(W, 94);
    c.lineTo(276, 99);
  }, '#0c0d0e');
  for (const [y, r] of [[118, 10], [146, 10]] as const) {
    const d: Dial = { x: 298, y, r };
    plate(g, d);
    bezel(g, d);
    ticks(g, d, -140, 140, 8, 1.6);
  }

  // the empty left seat: its back, headrest and harness
  fillPath(g, () => {
    c.moveTo(70, 150);
    c.lineTo(78, 98);
    c.quadraticCurveTo(110, 90, 146, 98);
    c.lineTo(152, 150);
  }, linear(g, 70, 0, 152, 0, [[0, CABIN.seat], [0.5, CABIN.seatHi], [1, CABIN.seat]]));
  fillPath(g, () => {
    c.moveTo(90, 98);
    c.lineTo(92, 82);
    c.quadraticCurveTo(111, 78, 130, 82);
    c.lineTo(132, 98);
  }, linear(g, 90, 0, 132, 0, [[0, CABIN.seat], [0.5, CABIN.seatHi], [1, CABIN.seat]]));
  for (const x of [98, 124]) strut(g, x, 90, x + (x < 111 ? 4 : -4), 150, 4);
  g.rect(106, 128, 10, 7, '#9aa0a4'); // harness buckle

  // the left seat's cyclic, rising from the floor
  strut(g, 224, H + 6, 232, 128, 5);
  fillPath(g, () => {
    c.moveTo(226, 128);
    c.lineTo(228, 112);
    c.quadraticCurveTo(236, 108, 240, 114);
    c.lineTo(238, 130);
  }, linear(g, 226, 0, 240, 0, [[0, '#14171a'], [0.5, '#3a4046'], [1, '#14171a']]));
  g.rect(233, 114, 3, 2, '#c0302a');

  // the centre console between the seats: keyboard unit, clock and a switch row
  const con: Rect = { x: 20, y: 154, w: 198, h: 46 };
  fillPath(g, () => {
    c.moveTo(con.x - 6, H);
    c.lineTo(con.x, con.y);
    c.lineTo(con.x + con.w, con.y);
    c.lineTo(con.x + con.w + 6, H);
  }, linear(g, 0, con.y, 0, H, [[0, '#3a3f44'], [1, '#202428']]));
  g.line(con.x, con.y, con.x + con.w, con.y, '#6a747e', 0.6);
  paintKeyboardAndClock(g);
  const sw: Rect = { x: 156, y: 162, w: 56, h: 32 };
  housing(g, sw);
  for (let i = 0; i < 3; i++) toggle(g, sw.x + 10 + i * 18, sw.y + 11);
  for (let i = 0; i < 3; i++) knob(g, sw.x + 10 + i * 18, sw.y + 24, 2.5);
}
