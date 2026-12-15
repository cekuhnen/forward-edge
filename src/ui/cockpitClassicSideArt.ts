// Classic side views (Q / E): the view out of the side canopy in the flat 16-colour style of
// the Classic panel (cockpitClassicArt.ts). The frame is painted for the left view (nose to
// the right) and mirrored for the right view; each side has its own console. The live parts
// stay where the modern side views have them: the keyboard display and the clock hands.

import type { ArtView } from './cockpitArt';
import { ticks } from './cockpitArt';
import { CL, dial, pickButton, raised, rivet, well } from './cockpitClassicArt';
import { KEYPAD_DISPLAY, SIDE_PICKS, type Rect } from './cockpitLayout';
import { SIDE_CLOCK } from './cockpitSideArt';
import { Gfx, W, H } from './gfx';

/** Sill line, left-view coordinates: a little lower towards the nose. */
const SILL_REAR = 116;
const SILL_FRONT = 132;
const RAIL = 6;
const sill = (x: number) => SILL_REAR + ((SILL_FRONT - SILL_REAR) * x) / W;

export function paintClassicSideArt(g: Gfx, view: Exclude<ArtView, 'front'>) {
  const c = g.ctx;
  c.save();
  if (view === 'right') {
    c.translate(W, 0);
    c.scale(-1, 1);
  }
  paintFrame(g);
  c.restore();
  if (view === 'left') paintLeftConsole(g);
  else paintRightConsole(g);
  // the target pick buttons, stacked on a plate as on the front panel
  const picks = SIDE_PICKS.classic[view];
  raised(g, picks[0].box.x - 2, picks[0].box.y - 1.5, 29, 30);
  for (const b of picks) pickButton(g, b);
}

/** A straight frame member of even width, flat, lit along one edge. */
function post(g: Gfx, x1: number, y1: number, x2: number, y2: number, width: number, fill = CL.frame) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const nx = (-dy / len) * (width / 2), ny = (dx / len) * (width / 2);
  g.poly([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]], fill);
  g.line(x1 - nx * 0.7, y1 - ny * 0.7, x2 - nx * 0.7, y2 - ny * 0.7, CL.frameHi, 1);
  g.line(x1 + nx * 0.8, y1 + ny * 0.8, x2 + nx * 0.8, y2 + ny * 0.8, CL.frameLo, 1);
}

/** Roof bar, the posts at either end of the side window, the sill rail and the wall under it. */
function paintFrame(g: Gfx) {
  // side wall
  g.poly([[0, sill(0) + RAIL], [W, sill(W) + RAIL], [W, H], [0, H]], CL.mount);
  g.polyline([[0, sill(0) + RAIL + 9], [W, sill(W) + RAIL + 9]], CL.panelLo, 1);
  g.polyline([[0, sill(0) + RAIL + 10], [W, sill(W) + RAIL + 10]], CL.panel, 1);
  // sill rail with a row of rivets
  g.poly([[0, sill(0)], [W, sill(W)], [W, sill(W) + RAIL], [0, sill(0) + RAIL]], CL.frame);
  g.polyline([[0, sill(0)], [W, sill(W)]], CL.frameHi, 1);
  g.polyline([[0, sill(0) + RAIL], [W, sill(W) + RAIL]], CL.black, 1);
  for (let x = 14; x < W; x += 26) {
    g.rect(x - 1, sill(x) + 2, 2, 2, CL.frameLo);
    g.rect(x - 1, sill(x) + 2, 1, 1, CL.frameHi);
  }
  // roof bar
  g.rect(0, 0, W, 8, CL.frame);
  g.rect(0, 1, W, 1, CL.frameHi);
  g.rect(0, 7, W, 1, CL.frameLo);
  // rear post (a broad one behind the seat) and front post
  post(g, 30, sill(30) + 1, 44, 8, 12);
  post(g, 308, sill(308) + 1, 296, 8, 8);
  // grab handle under the roof
  g.rect(226, 8, 3, 12, CL.frame);
  g.rect(255, 8, 3, 12, CL.frame);
  g.rect(226, 19, 32, 3, CL.frame);
  g.rect(226, 19, 32, 1, CL.frameHi);
}

/** A yellow and black jettison placard. */
function stripes(g: Gfx, r: Rect) {
  g.clip(r.x, r.y, r.w, r.h, () => {
    g.rect(r.x, r.y, r.w, r.h, '#e0c000');
    for (let x = r.x - r.h; x < r.x + r.w; x += 4) g.poly([[x, r.y + r.h], [x + 2, r.y + r.h], [x + 2 + r.h, r.y], [x + r.h, r.y]], CL.black);
  });
  g.rect(r.x + 3, r.y + 2.5, r.w - 6, r.h - 5, CL.black);
}

function toggle(g: Gfx, x: number, y: number) {
  g.rect(x - 1.5, y - 1, 3, 3, CL.panelLo);
  g.rect(x - 0.5, y - 4, 1.5, 4, CL.bezelHi);
}

function knob(g: Gfx, x: number, y: number, r = 3) {
  g.circle(x + 0.6, y + 0.5, r, CL.black);
  g.circle(x, y, r, CL.bezel);
  g.circle(x - 0.5, y - 0.4, r * 0.55, CL.bezelHi);
  const [px, py] = g.polar(x, y, r, 45);
  g.line(x, y, px, py, CL.black, 0.7);
}

/** Left: jettison placard, collective lever, switch panel. */
function paintLeftConsole(g: Gfx) {
  stripes(g, { x: 90, y: 140, w: 24, h: 10 });

  const p: Rect = { x: 218, y: 170, w: 94, h: 26 };
  well(g, p);
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 6; i++) toggle(g, p.x + 12 + i * 13.5, p.y + 9 + row * 10);
  }
  g.rect(p.x + 5, p.y + 6, 3, 2, CL.amber);
  g.rect(p.x + 5, p.y + 16, 3, 2, CL.scopeLine);

  // collective lever rising from the floor, its grip and the switch head
  post(g, 40, H + 8, 168, 166, 8, CL.frameLo);
  post(g, 160, 170, 204, 155, 12, CL.black);
  for (let i = 0; i < 6; i++) {
    const t = 0.15 + i * 0.13;
    const x = 160 + 44 * t, y = 170 - 15 * t;
    g.line(x - 1.5, y - 5, x + 1.5, y + 4, CL.frame, 0.8);
  }
  g.poly([[200, 147], [216, 143], [219, 157], [204, 162]], CL.frame);
  g.poly([[200, 147], [216, 143], [216.6, 145], [200.6, 149]], CL.frameHi);
  g.rect(205, 150, 3, 3, CL.red);
  knob(g, 212, 152, 2);
}

/** Right: keyboard unit and clock, knob panel, jettison placard. */
function paintRightConsole(g: Gfx) {
  const k: Rect = { x: 30, y: 160, w: 76, h: 37 };
  well(g, k);
  const d = KEYPAD_DISPLAY;
  g.rect(d.x - 1, d.y - 1, d.w + 2, d.h + 2, CL.panelLo);
  g.rect(d.x, d.y, d.w, d.h, '#001400');
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 9; col++) g.bevel(Math.round(k.x + 5 + col * 7.4), k.y + 14 + row * 7, 5, 5, CL.bezel, CL.bezelHi, CL.bezelLo);
  }

  const cl = SIDE_CLOCK;
  dial(g, cl);
  ticks(g, cl, 0, 330, 11, 1.6, CL.marking, 0.7);

  const p: Rect = { x: 168, y: 165, w: 108, h: 31 };
  raised(g, p.x - 2, p.y - 2, p.w + 4, p.h + 4);
  well(g, p, false);
  for (let row = 0; row < 2; row++) {
    g.rect(p.x + 6, p.y + 3 + row * 13, p.w - 12, 1, CL.scopeLine);
    for (let i = 0; i < 6; i++) knob(g, p.x + 13 + i * 16.5, p.y + 9 + row * 13);
  }
  for (const [x, y] of [[p.x - 5, p.y + 4], [p.x - 5, p.y + p.h - 4], [p.x + p.w + 5, p.y + 4], [p.x + p.w + 5, p.y + p.h - 4]]) rivet(g, x, y);
  stripes(g, { x: 290, y: 128, w: 22, h: 10 });
}
