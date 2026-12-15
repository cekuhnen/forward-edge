// The Classic cockpit (pause card, L): a flat 16-colour panel in the spirit of the late-80s
// helicopter sims. Our own drawing: a straight grey panel with raised shoulders, a row of
// lettered lamps under the glare shield, round dials in square mounts, hard one-pixel bevels
// and no gradients, so it stays crisp in the retro pixel look. The live layer (cockpit.ts)
// draws into the same slots as the modern panel; cockpitLayout.ts moves the boxes for it.
// The side views are in cockpitClassicSideArt.ts.

import { AIRSPEED, ALTIMETER, ATTITUDE, BARS, BAR_SLOTS, CLASSIC_PICKS, CLOCK_BOX, COMPASS, COMPASS_BOX, DAMAGE_STRIP, LAMP_BOX, LAMP_I, LAMP_R, MFD, MFD_SCREEN, MFD_TITLE, NAV_BOX, STORES, THREAT, THREAT_BOX, VSI, type Dial, type Rect } from './cockpitLayout';
import { ellipse, fillPath, label, ticks } from './cockpitArt';
import { Gfx, W, H, PIXEL_ASPECT } from './gfx';

/** An EGA-like set: greys, black, white and a few lamp colours. */
export const CL = {
  black: '#000000',
  frameLo: '#141414',
  frame: '#2c2c2c',
  frameHi: '#6a6a6a',
  panel: '#5e5e5e',
  panelHi: '#a2a2a2',
  panelLo: '#343434',
  mount: '#4c4c4c',
  well: '#0c0c0c',
  bezelHi: '#c4c4c4',
  bezel: '#828282',
  bezelLo: '#2a2a2a',
  marking: '#ffffff',
  label: '#d0d0d0',
  dim: '#8a8a8a',
  scope: '#002a10',
  scopeLine: '#00b040',
  red: '#c02018',
  amber: '#e0a020',
};

/** Top of the panel between the shoulders; the shoulders stand higher at the sides. */
const PANEL_Y = 113;
const SHOULDER_Y = 106;
const SHOULDER_X = 42;

// ---------------------------------------------------------------- helpers

export function rivet(g: Gfx, x: number, y: number) {
  g.rect(x - 1, y - 1, 2, 2, CL.panelLo);
  g.rect(x - 1, y - 1, 1, 1, CL.panelHi);
}

/** A recessed box: dark edge top and left, lit edge bottom and right, black inside. */
export function well(g: Gfx, r: Rect, rivets = true) {
  g.rect(r.x - 1, r.y - 1, r.w + 2, r.h + 2, CL.panelHi);
  g.rect(r.x - 1, r.y - 1, r.w + 1, r.h + 1, CL.panelLo);
  g.rect(r.x, r.y, r.w, r.h, CL.well);
  if (!rivets) return;
  for (const [sx, sy] of [[r.x - 3, r.y - 2.5], [r.x + r.w + 3, r.y - 2.5], [r.x - 3, r.y + r.h + 2.5], [r.x + r.w + 3, r.y + r.h + 2.5]]) {
    if (sx > 1 && sx < W - 1 && sy > PANEL_Y + 3 && sy < H - 1) rivet(g, sx, sy);
  }
}

/** A raised plate: lit edge top and left, dark bottom and right. */
export function raised(g: Gfx, x: number, y: number, w: number, h: number, fill = CL.mount) {
  g.bevel(x, y, w, h, fill, CL.panelHi, CL.panelLo);
}

/** A round dial in a square mount: flat bevelled ring, black face, a rivet in each corner. */
export function dial(g: Gfx, d: Dial) {
  const hw = d.r + 4;
  const hh = Math.round(hw / PIXEL_ASPECT);
  raised(g, Math.round(d.x - hw), Math.round(d.y - hh), Math.round(hw * 2), hh * 2);
  for (const [sx, sy] of [[d.x - hw + 2.5, d.y - hh + 2.5], [d.x + hw - 2.5, d.y - hh + 2.5], [d.x - hw + 2.5, d.y + hh - 2.5], [d.x + hw - 2.5, d.y + hh - 2.5]]) rivet(g, sx, sy);
  const { x, y, r } = d;
  fillPath(g, () => ellipse(g, x + 0.6, y + 0.5, r + 2.6), CL.bezelLo);
  fillPath(g, () => ellipse(g, x - 0.6, y - 0.5, r + 2.6), CL.bezelHi);
  fillPath(g, () => ellipse(g, x, y, r + 2), CL.bezel);
  fillPath(g, () => ellipse(g, x, y, r + 0.8), CL.black);
  fillPath(g, () => ellipse(g, x, y, r), CL.black);
}

// ---------------------------------------------------------------- frame and panel

/** Window frame: a bar across the top and two straight posts leaning in. */
function paintFrame(g: Gfx) {
  g.rect(0, 0, W, 5, CL.frame);
  g.rect(0, 4, W, 1, CL.frameLo);
  g.rect(0, 1, W, 1, CL.frameHi);
  for (const side of [0, 1] as const) {
    const m = (x: number) => (side ? W - x : x);
    // outer edge, then the inner one; bottom at the shoulder, top under the bar
    const post: [number, number][] = [[m(0), SHOULDER_Y], [m(9), SHOULDER_Y], [m(17), 5], [m(6), 5]];
    g.poly(post, CL.frame);
    g.line(m(8.5), SHOULDER_Y, m(16.5), 5, CL.frameHi, 1);
    g.line(m(1), SHOULDER_Y, m(7), 5, CL.frameLo, 1);
    // a bolt where the post meets the bar
    g.rect(m(side ? 13 : 10), 6, 3, 2, CL.frameHi);
  }
  // a small mirror bracket in the middle of the bar
  g.rect(W / 2 - 6, 5, 12, 2, CL.frame);
  g.rect(W / 2 - 6, 6, 12, 1, CL.frameLo);
}

function panelOutline(): [number, number][] {
  return [
    [0, H], [0, SHOULDER_Y], [SHOULDER_X, SHOULDER_Y], [SHOULDER_X + 7, PANEL_Y],
    [W - SHOULDER_X - 7, PANEL_Y], [W - SHOULDER_X, SHOULDER_Y], [W, SHOULDER_Y], [W, H],
  ];
}

function paintPanel(g: Gfx) {
  const top = panelOutline().slice(1, -1);
  g.poly(panelOutline(), CL.panel);
  // the glare shield: a dark lip along the top edge, lit along its front
  g.polyline(top.map(([x, y]) => [x, y + 1] as [number, number]), CL.frame, 3);
  g.polyline(top, CL.panelHi, 1);
  g.polyline(top.map(([x, y]) => [x, y + 2.5] as [number, number]), CL.black, 1);
  // seams between the side wings and the main panel
  for (const x of [40, 280]) {
    g.rect(x, SHOULDER_Y + 3, 1, H - SHOULDER_Y - 3, CL.panelLo);
    g.rect(x + 1, SHOULDER_Y + 3, 1, H - SHOULDER_Y - 3, CL.panelHi);
  }
  // the lamp row sits on a raised strip under the lip
  const d = DAMAGE_STRIP;
  raised(g, d.x - 8, d.y - 2, d.w + 16, d.h + 4, CL.panel);
  for (const x of [d.x - 4.5, d.x + d.w + 4.5]) rivet(g, x, d.y + d.h / 2);
  well(g, d, false);
  // rivets along the shoulders
  for (const x of [8, 20, 32, W - 32, W - 20, W - 8]) rivet(g, x, SHOULDER_Y + 6);
}

// ---------------------------------------------------------------- instruments

function paintAirspeed(g: Gfx) {
  const d = AIRSPEED;
  dial(g, d);
  ticks(g, d, -150, 150, 8, 1.6, CL.marking, 0.6);
  ticks(g, d, -150, 150, 4, 3, CL.marking, 0.9);
  for (const [kt, s] of [[0, '0'], [50, '50'], [100, '100'], [150, '150']] as const) label(g, d, 8.5, -150 + (kt / 200) * 300, s, CL.marking);
  g.text('KT', d.x, d.y + 6.5, CL.dim, 'small', 'center');
}

function paintAltimeter(g: Gfx) {
  const d = ALTIMETER;
  dial(g, d);
  ticks(g, d, 0, 360, 10, 2.4, CL.marking, 0.9);
  ticks(g, d, 0, 360, 50, 1, CL.marking, 0.5);
  // the hundreds window sits at the bottom, over 4, 5 and 6
  for (const i of [0, 2, 8]) label(g, d, 9.8, i * 36, String(i), CL.marking);
}

function paintVsi(g: Gfx) {
  const d = VSI;
  dial(g, d);
  for (let k = -3; k <= 3; k++) {
    const a = -90 + k * 45;
    const [x1, y1] = g.polar(d.x, d.y, d.r - 3.2, a);
    const [x2, y2] = g.polar(d.x, d.y, d.r - 0.8, a);
    g.line(x1, y1, x2, y2, CL.marking, 1);
    if (Math.abs(k) < 3) label(g, d, 9.5, a, String(Math.abs(k)), CL.marking);
  }
  ticks(g, d, -225, 45, 12, 1.2, CL.dim, 0.5);
}

function paintCompass(g: Gfx) {
  well(g, COMPASS_BOX);
  const d = COMPASS;
  fillPath(g, () => ellipse(g, d.x, d.y, d.r + 1.6), CL.bezel);
  fillPath(g, () => ellipse(g, d.x, d.y, d.r + 0.6), CL.black);
  ticks(g, d, 0, 360, 12, 1.6, CL.label, 0.6);
  for (const [deg, s] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']] as const) label(g, d, d.r - 4.5, deg, s, deg === 0 ? '#ffd23a' : CL.marking);
}

function paintThreat(g: Gfx) {
  well(g, THREAT_BOX);
  const d = THREAT;
  fillPath(g, () => ellipse(g, d.x, d.y, d.r + 1.6), CL.bezel);
  fillPath(g, () => ellipse(g, d.x, d.y, d.r + 0.6), CL.black);
  fillPath(g, () => ellipse(g, d.x, d.y, d.r), CL.scope);
  g.circle(d.x, d.y, d.r - 0.5, undefined, CL.scopeLine, 0.7);
  g.circle(d.x, d.y, d.r / 2, undefined, CL.scopeLine, 0.5);
  g.line(d.x - d.r, d.y, d.x + d.r, d.y, CL.scopeLine, 0.4);
  g.line(d.x, d.y - d.r / PIXEL_ASPECT, d.x, d.y + d.r / PIXEL_ASPECT, CL.scopeLine, 0.4);
}

function paintBars(g: Gfx) {
  well(g, BARS);
  const s = BAR_SLOTS;
  g.text('F', (s.xs[0] + s.xs[1] + 4) / 2, BARS.y + 2, CL.label, 'small', 'center');
  g.text('T', (s.xs[2] + s.xs[3] + 4) / 2, BARS.y + 2, CL.label, 'small', 'center');
  ['E', 'R', 'E'].forEach((l, i) => g.text(l, s.xs[4 + i] + 2.5, BARS.y + 2, CL.label, 'small', 'center'));
  for (const x of s.xs) {
    g.rect(x - 0.5, s.top - 0.5, s.w + 1, s.h + 1, CL.frame);
    g.rect(x, s.top, s.w, s.h, CL.black);
  }
  for (const f of [0.5, 0.8]) {
    const y = s.top + s.h - Math.round(s.h * f);
    for (const x of [s.xs[2] - 1.5, s.xs[4] - 1.5]) g.rect(x, y, 1, 1, CL.marking);
  }
}

function paintMfd(g: Gfx) {
  raised(g, MFD.x - 1, MFD.y - 2, MFD.w + 2, MFD.h + 4, CL.mount);
  g.rect(MFD_TITLE.x - 1, MFD_TITLE.y - 1, MFD_TITLE.w + 2, MFD_TITLE.h + 2, CL.panelLo);
  g.rect(MFD_TITLE.x, MFD_TITLE.y, MFD_TITLE.w, MFD_TITLE.h, CL.black);
  // screen glass in a black frame, left clear for the target camera and the other pages
  g.rect(MFD_SCREEN.x - 2, MFD_SCREEN.y - 2, MFD_SCREEN.w + 4, MFD_SCREEN.h + 4, CL.panelHi);
  g.rect(MFD_SCREEN.x - 2, MFD_SCREEN.y - 2, MFD_SCREEN.w + 3, MFD_SCREEN.h + 3, CL.panelLo);
  g.rect(MFD_SCREEN.x - 1, MFD_SCREEN.y - 1, MFD_SCREEN.w + 2, MFD_SCREEN.h + 2, CL.black);
  g.ctx.clearRect(MFD_SCREEN.x, MFD_SCREEN.y, MFD_SCREEN.w, MFD_SCREEN.h);
  // square push buttons down both sides
  for (let i = 0; i < 4; i++) {
    const y = MFD_SCREEN.y + 3 + i * 9.5;
    for (const x of [MFD.x + 0.5, MFD.x + MFD.w - 3.5]) g.bevel(Math.round(x), Math.round(y), 3, 5, CL.bezel, CL.bezelHi, CL.bezelLo);
  }
  g.rect(STORES.x, STORES.y, STORES.w, STORES.h, CL.black);
  g.line(STORES.x, STORES.y + 6.5, STORES.x + STORES.w, STORES.y + 6.5, CL.frame, 0.6);
  for (const k of [1, 2]) g.line(STORES.x + (STORES.w * k) / 3, STORES.y, STORES.x + (STORES.w * k) / 3, STORES.y + STORES.h, CL.frame, 0.6);
}

function paintBoxes(g: Gfx) {
  well(g, NAV_BOX);
  for (const [i, s] of ['HDG', 'INS', 'TRK'].entries()) g.text(s, NAV_BOX.x + 6, NAV_BOX.y + 5 + i * 9, CL.label, 'small');
  well(g, LAMP_BOX);
  for (const p of [LAMP_R, LAMP_I]) {
    g.rect(p.x - 1, p.y - 1, 13, 12, CL.frame);
    g.rect(p.x + 13, p.y + 1, 8, 8, CL.frame);
  }
  well(g, CLOCK_BOX);
  g.text('TIME', CLOCK_BOX.x + CLOCK_BOX.w / 2, CLOCK_BOX.y + 5, CL.label, 'small', 'center');
  g.text('GRID', CLOCK_BOX.x + CLOCK_BOX.w / 2, CLOCK_BOX.y + 23, CL.label, 'small', 'center');
}

/** A push-button's unlit face: a dark cap, lit along its top edge, its name in grey. */
export function pickButton(g: Gfx, b: (typeof CLASSIC_PICKS)[number]) {
  const { x, y, w, h } = b.box;
  g.bevel(x, y, w, h, CL.well, CL.panelHi, CL.panelLo, true);
  g.text(b.label, x + w / 2, y + 0.5, CL.label, 'small', 'center');
}

/** The free corners of the wings: the target pick buttons on the right, a row of switches on the left. */
function paintDecor(g: Gfx) {
  // target pick buttons, right wing above the clock
  raised(g, 284, 127, 29, 30);
  for (const b of CLASSIC_PICKS) pickButton(g, b);
  // two toggle switches, left wing under the lamps
  raised(g, 5, 162, 33, 34);
  ['ARM', 'IFF'].forEach((s, i) => {
    const x = 13 + i * 16;
    g.rect(x - 2, 168, 5, 5, CL.panelLo);
    g.rect(x - 1, 169, 3, 3, CL.black);
    // the lever, thrown up
    g.rect(x - 0.5, 163.5, 2, 6, CL.bezelHi);
    g.rect(x + 0.5, 163.5, 1, 6, CL.bezelLo);
    g.text(s, x + 0.5, 176, CL.label, 'small', 'center');
  });
  for (const [x, y] of [[9, 190], [33, 190]]) rivet(g, x, y);
  g.rect(9, 186, 25, 1, CL.panelLo);
}

/** Paint the whole static Classic cockpit in logical coordinates. */
export function paintClassicArt(g: Gfx) {
  paintFrame(g);
  paintPanel(g);
  paintDecor(g);
  paintBoxes(g);
  paintBars(g);
  paintCompass(g);
  paintThreat(g);
  paintMfd(g);
  paintAirspeed(g);
  dial(g, ATTITUDE);
  paintAltimeter(g);
  paintVsi(g);
}
