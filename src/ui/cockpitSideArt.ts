// Static art for the side views (Q / E): the view straight out of the side canopy.
//
// The canopy frame is painted for the left view (nose to the right) and mirrored for the
// right view, so the sill runs low at the front and rises towards the rear on both sides.
// Each side has its own console below the sill: the collective lever and a switch panel on
// the left, the keyboard unit, a clock and a knob panel on the right.

import { ART, bezel, fillPath, housing, linear, paintShieldPicks, plate, screw, strut, ticks, type ArtView } from './cockpitArt';
import { KEYPAD_DISPLAY, SIDE, SIDE_PICKS, sillY, type Dial, type PickButton, type Rect } from './cockpitLayout';
import { Gfx, W, H, PIXEL_ASPECT } from './gfx';

/** Right console clock (live hands). */
export const SIDE_CLOCK: Dial = { x: 136, y: 180, r: 11 };

export function paintSideArt(g: Gfx, view: Exclude<ArtView, 'front'>) {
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
  sidePicks(g, SIDE_PICKS.modern[view], '#262b31', ART.light, ART.shadow, ART.label);
}

/** A side view's stack of target pick buttons, in a recessed housing (modern Apache and Kiowa). */
export function sidePicks(g: Gfx, picks: PickButton[], fill: string, hi: string, lo: string, text: string) {
  const a = picks[0].box, b = picks[picks.length - 1].box;
  housing(g, { x: a.x - 2, y: a.y - 2, w: a.w + 4, h: b.y + b.h - a.y + 4 }, false);
  paintShieldPicks(g, fill, hi, lo, text, picks);
}

/** Canopy frame, sill and side wall, left-view coordinates. */
function paintFrame(g: Gfx) {
  const c = g.ctx;
  const R = SIDE.rail;

  // faint glare across the side glass
  c.fillStyle = 'rgba(255,255,255,0.045)';
  c.beginPath();
  c.moveTo(70, 14);
  c.lineTo(120, 14);
  c.lineTo(60, sillY(60));
  c.lineTo(20, sillY(20));
  c.fill();

  // side wall below the sill
  fillPath(
    g,
    () => {
      c.moveTo(0, sillY(0) + R - 1);
      c.lineTo(W, sillY(W) + R - 1);
      c.lineTo(W, H);
      c.lineTo(0, H);
    },
    linear(g, 0, SIDE.sillRear, 0, H, [[0, '#3a4148'], [0.25, '#2a3036'], [1, '#121518']]),
  );
  // trim strip and its shadow under the rail
  g.line(0, sillY(0) + R + 1, W, sillY(W) + R + 1, 'rgba(0,0,0,0.55)', 2.5);
  g.line(0, sillY(0) + R + 6, W, sillY(W) + R + 6, '#4a525a', 0.6);

  // canopy rail along the sill, lit along its top edge
  strut(g, -10, sillY(-10) + R / 2 - 1, W + 10, sillY(W + 10) + R / 2 - 1, R);
  g.line(-10, sillY(-10) - 1, W + 10, sillY(W + 10) - 1, '#6a747e', 0.6);
  for (let x = 14; x < W; x += 26) screw(g, x, sillY(x) + R / 2 - 1);

  // roof frame and the canopy frames at either end of the side window
  strut(g, -10, SIDE.roofRear - 1, W + 10, SIDE.roofFront + 1, SIDE.roof);
  const [, topX] = SIDE.rearPillar;
  strut(g, 38, sillY(38), 18 + topX, 0, 11);
  strut(g, 316, sillY(316), 302, 0, 9);

  // grab handle under the roof, like the real canopy
  strut(g, 224, 12, 226, 24, 3);
  strut(g, 258, 13, 256, 25, 3);
  strut(g, 225, 24, 257, 25, 3.2);
}

export function stripes(g: Gfx, r: Rect) {
  g.clip(r.x, r.y, r.w, r.h, () => {
    g.rect(r.x, r.y, r.w, r.h, '#d8b020');
    for (let x = r.x - r.h; x < r.x + r.w; x += 4) {
      g.poly([[x, r.y + r.h], [x + 2, r.y + r.h], [x + 2 + r.h, r.y], [x + r.h, r.y]], '#111');
    }
  });
  g.rect(r.x + 3, r.y + 2.5, r.w - 6, r.h - 5, '#111');
}

export function toggle(g: Gfx, x: number, y: number) {
  fillPath(g, () => g.ctx.ellipse(x, y, 1.6, 1.6 / PIXEL_ASPECT, 0, 0, Math.PI * 2), '#5c656e');
  g.line(x, y, x + 0.6, y - 3.2, '#c9d0d6', 0.9);
}

export function knob(g: Gfx, x: number, y: number, r = 3) {
  fillPath(g, () => g.ctx.ellipse(x + 0.5, y + 0.5, r + 0.4, (r + 0.4) / PIXEL_ASPECT, 0, 0, Math.PI * 2), ART.shadow);
  fillPath(g, () => g.ctx.ellipse(x, y, r, r / PIXEL_ASPECT, 0, 0, Math.PI * 2), linear(g, x - r, y - r, x + r, y + r, [[0, '#9aa3ab'], [1, '#2c3238']]));
  g.line(x, y, x + r * 0.7, y - (r * 0.7) / PIXEL_ASPECT, '#e8ecef', 0.6);
}

/** Left: canopy jettison placard, collective lever, switch panel. */
function paintLeftConsole(g: Gfx) {
  stripes(g, { x: 90, y: 140, w: 24, h: 10 });

  // switch panel towards the nose
  const p: Rect = { x: 218, y: 170, w: 94, h: 26 };
  housing(g, p);
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 6; i++) toggle(g, p.x + 12 + i * 13.5, p.y + 9 + row * 10);
  }
  g.rect(p.x + 5, p.y + 6, 2.5, 2, '#d98a1a');
  g.rect(p.x + 5, p.y + 16, 2.5, 2, '#2fbf55');

  // collective lever rising from the floor, grip and switch head
  strut(g, 40, H + 8, 168, 166, 8);
  strut(g, 160, 170, 204, 155, 12);
  for (let i = 0; i < 6; i++) {
    const t = 0.15 + i * 0.13;
    const x = 160 + 44 * t, y = 170 - 15 * t;
    g.line(x - 1.5, y - 5, x + 1.5, y + 4, 'rgba(0,0,0,0.6)', 0.7);
  }
  g.poly([[200, 147], [216, 143], [219, 157], [204, 162]], '#1c2024');
  g.poly([[200, 147], [216, 143], [216.6, 145], [200.6, 149]], '#4a535b');
  g.rect(205, 150, 3, 2.5, '#c0302a');
  knob(g, 212, 151, 2);
}

/** Right: keyboard unit, clock, knob panel. */
function paintRightConsole(g: Gfx) {
  paintKeyboardAndClock(g);

  // knob panel
  const p: Rect = { x: 168, y: 165, w: 108, h: 31 };
  housing(g, p);
  for (let row = 0; row < 2; row++) {
    g.rect(p.x + 6, p.y + 6 + row * 13 - 3, p.w - 12, 1.2, 'rgba(47,191,85,0.55)');
    for (let i = 0; i < 6; i++) knob(g, p.x + 13 + i * 16.5, p.y + 9 + row * 13);
  }
  stripes(g, { x: 290, y: 128, w: 22, h: 10 });
}

/** The keyboard unit round its live display, and the clock face its live hands turn on. */
export function paintKeyboardAndClock(g: Gfx) {
  const k: Rect = { x: 30, y: 160, w: 76, h: 37 };
  housing(g, k);
  const d = KEYPAD_DISPLAY;
  g.rect(d.x - 0.5, d.y - 0.5, d.w + 1, d.h + 1, '#3a4249');
  g.rect(d.x, d.y, d.w, d.h, '#020a04');
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 9; col++) {
      const x = k.x + 5 + col * 7.4, y = k.y + 14 + row * 7;
      g.rect(x + 0.5, y + 0.5, 5, 5, ART.shadow);
      g.ctx.fillStyle = linear(g, 0, y, 0, y + 5, [[0, '#5a636c'], [1, '#2a3036']]);
      g.ctx.fillRect(x, y, 5, 5);
    }
  }

  // clock on a plate
  const cl = SIDE_CLOCK;
  plate(g, cl);
  bezel(g, cl);
  ticks(g, cl, 0, 330, 11, 1.6, ART.marking, 0.7);
}
