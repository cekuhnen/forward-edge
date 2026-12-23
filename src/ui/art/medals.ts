// Decorations and rank insignia, drawn by us after the public US designs: ribbon stripes in their
// proportions, pendants with the real faces, simplified. The campaign medals are the game's own,
// each after the real service medal nearest it. Struck metal in flat tones, lit from the upper left.

import type { Medal } from '../../sim/career';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { grid, pixelArt, pixelsPerUnit, shows } from './pixel';
import { arcText, at, box, ellipse, facetStar, INK, line, medallion, oval, path, relief, scene, shape, starPts, within, type Ctx, type Pt, type Tones } from './paint';

type Stripes = [string, number][];

const R = '#c81c24', WH = '#f4f4f4', B = '#1c2c8c', Y = '#f0c020', G = '#1c7a34', LB = '#58a0e0', P = '#6a2a8a';
const UB = '#2038b0', OR = '#f09020', SAND = '#d8b878', K = '#181818';

export const RIBBONS: Record<Medal, Stripes> = {
  nds: [[R, 4], [WH, 1], [B, 1], [WH, 1], [R, 1], [Y, 6], [R, 1], [WH, 1], [B, 1], [WH, 1], [R, 4]],
  acm: [[WH, 1], [G, 6], [WH, 1], [G, 1], [WH, 1], [G, 1], [WH, 1], [G, 6], [WH, 1]],
  bsm: [[WH, 1], [R, 18], [WH, 1], [B, 4], [WH, 1], [R, 18], [WH, 1]],
  ss: [[B, 6], [WH, 3], [B, 14], [WH, 7], [R, 8], [WH, 7], [B, 14], [WH, 3], [B, 6]],
  dsc: [[R, 2], [WH, 1], [B, 14], [WH, 1], [R, 2]],
  moh: [[LB, 20]],
  ph: [[WH, 2], [P, 16], [WH, 2]],
  // Air Medal: ultramarine with two golden-orange bands
  am: [[UB, 2], [OR, 1], [UB, 5], [OR, 1], [UB, 2]],
  // our own campaign ribbons: Europe in green, white and blue; the Middle East on sand
  ecm: [[G, 5], [WH, 1], [B, 4], [WH, 1], [G, 5]],
  // ours: sky blue and white for the isthmus between two oceans, a green band for the highlands
  cacm: [[UB, 3], [LB, 4], [WH, 2], [G, 4], [WH, 2], [LB, 4], [UB, 3]],
  // yellow with green edges and three red stripes, after the public Vietnam-era design
  seacm: [[G, 3], [Y, 5], [R, 1], [Y, 1], [R, 1], [Y, 1], [R, 1], [Y, 5], [G, 3]],
  mecm: [[SAND, 6], [G, 1], [WH, 1], [K, 1], [R, 1], [SAND, 2], [R, 1], [K, 1], [WH, 1], [G, 1], [SAND, 6]],
};

/**
 * Stripe widths in whole pixels, `total` across: never less than one, and the same on both sides,
 * as every ribbon mirrors about its middle stripe. The middle takes what is left.
 */
export function stripePixels(s: Stripes, total: number): number[] {
  const units = s.reduce((a, [, n]) => a + n, 0);
  const mid = (s.length - 1) / 2;
  const want = s.map(([, n]) => (n / units) * total);
  const side = want.slice(0, mid).map((v) => Math.max(1, Math.round(v)));
  const left = () => total - 2 * side.reduce((a, v) => a + v, 0);
  // too much rounded up: the widest stripes give way, so the middle keeps its share
  while (left() < Math.max(1, want[mid] - 1.5)) {
    const k = side.indexOf(Math.max(...side));
    if (side[k] <= 1) break;
    side[k]--;
  }
  return [...side, Math.max(1, left()), ...[...side].reverse()];
}

/** The stripes of a ribbon over a box. */
function stripes(c: Ctx, x: number, y: number, w: number, h: number, s: Stripes) {
  const m = grid(c);
  const units = s.reduce((a, [, n]) => a + n, 0);
  const px = m && stripePixels(s, Math.round(w * m.sx));
  let cx = x;
  s.forEach(([col, n], i) => {
    const sw = px ? px[i] / m.sx : (n / units) * w;
    c.fillStyle = col;
    c.fillRect(cx, y, px ? sw : sw + 0.05, h);
    cx += sw;
  });
}

/** A ribbon bar as worn on the chest: the stripes, a lit top edge and a shaded bottom one. */
export function drawRibbon(g: Gfx, b: Box, m: Medal) {
  pixelArt(g, b, `ribbon:${m}`, (g) => {
    // a dark edge one pixel of the art wide, the ribbon inside it
    const e = 0.5;
    g.rect(b.x, b.y, b.w, b.h, '#1c1c1c');
    const x = b.x + e, y = b.y + e, w = b.w - e * 2, h = b.h - e * 2;
    stripes(g.ctx, x, y, w, h, RIBBONS[m]);
    g.rect(x, y, w, e, 'rgba(255,255,255,0.3)');
    g.rect(x, y + h - e, w, e, 'rgba(0,0,0,0.3)');
  });
}

const BRONZE: Tones = { hi: '#f2c878', mid: '#c48a3a', lo: '#7a4c1a' };
const GOLDEN: Tones = { hi: '#fff0a0', mid: '#f0c830', lo: '#a87a10' };
const SILVERY: Tones = { hi: '#ffffff', mid: '#c8c8d4', lo: '#70707e' };
const LAUREL: Tones = { hi: '#5cc070', mid: '#2a8a40', lo: '#16562a' };

/** Eagles for the medals' faces, about 40 units across at k = 1: wings level, raised, or lowered. */
const EAGLES = {
  spread: 'M 0 -9 C 2.4 -9 3.4 -7 3.2 -4.6 L 6 -5.4 L 13 -11 L 20 -14 L 17 -8.6 L 19.6 -8.4 L 14 -3.4 L 16.4 -3 L 9 2 L 4 3 L 5.4 9 L 2 7 L 0 10.4 L -2 7 L -5.4 9 L -4 3 L -9 2 L -16.4 -3 L -14 -3.4 L -19.6 -8.4 L -17 -8.6 L -20 -14 L -13 -11 L -6 -5.4 L -3.2 -4.6 C -3.4 -7 -2.4 -9 0 -9 Z',
  raised: 'M 0 -6 C 2 -6 3 -4.4 2.8 -2.6 L 6 -4 L 12 -14 L 15 -17 L 13.6 -10.6 L 16.6 -11.6 L 12 -4.4 L 14.4 -3.6 L 8 1 L 4 3 L 5.4 9 L 2 7 L 0 10.4 L -2 7 L -5.4 9 L -4 3 L -8 1 L -14.4 -3.6 L -12 -4.4 L -16.6 -11.6 L -13.6 -10.6 L -15 -17 L -12 -14 L -6 -4 L -2.8 -2.6 C -3 -4.4 -2 -6 0 -6 Z',
  // perched, head turned to the left, wings raised at the shoulder and falling to their tips
  perched: 'M -11 -9 L -6.6 -14 C -3.6 -15.4 -0.4 -14 0.6 -11 L 1.4 -8 L 6 -11 C 11 -11.6 15.6 -8.4 17 -3 L 18.6 5 L 14.6 1.6 L 15 7 L 11.6 2.6 L 11.2 7.6 L 7.6 2.6 L 4.4 4 L 5.4 9.6 L 2 7.4 L 0 10 L -2 7.4 L -5.4 9.6 L -4.4 4 L -7.6 2.6 L -11.2 7.6 L -11.6 2.6 L -15 7 L -14.6 1.6 L -18.6 5 L -17 -3 C -15.6 -8.4 -11 -11.6 -6 -11 L -4.6 -8.4 L -6.4 -7.6 Z',
};

function eagle(c: Ctx, x: number, y: number, k: number, t: Tones, pose: keyof typeof EAGLES = 'spread') {
  at(c, x, y, 0, k, () => relief(c, EAGLES[pose], t, 0.9 / k));
}

/** A raised line on a struck face: its shadow, its lit edge, itself. */
function ridge(c: Ctx, pts: Pt[], t: Tones, w: number) {
  const k = pixelsPerUnit(c);
  if (k > 0 && w * k < 2) {
    line(c, pts.map(([x, y]) => [x, y + 1 / k] as Pt), t.lo, 1 / k);
    line(c, pts, t.hi, 1 / k);
    return;
  }
  const d = w * 0.35;
  line(c, pts.map(([x, y]) => [x + d, y + d] as Pt), t.lo, w);
  line(c, pts.map(([x, y]) => [x - d * 0.6, y - d * 0.6] as Pt), t.hi, w);
  line(c, pts, t.mid, w);
}

/** Whether a medal of radius `r` is big enough for the small things on its face; in the game's lists it is not. */
const fine = (c: Ctx, r: number) => shows(c, r * 0.035);

/** Lettering round the top of a medal's face, struck in: the shaded tone of the metal. */
function rim(c: Ctx, x: number, y: number, r: number, text: string, t: Tones) {
  if (!fine(c, r)) return;
  arcText(c, text, x, y, r * 0.7, -Math.PI / 2, `bold ${(r * 0.15).toFixed(2)}px Arial, Helvetica, sans-serif`, t.lo);
}

/** A ring of laurel leaves in pairs, round (x, y) at radius r. */
function wreath(c: Ctx, x: number, y: number, r: number, leaf: number, t: Tones, n = 14) {
  for (let i = 0; i < n; i++) {
    const a = (i * Math.PI * 2) / n;
    for (const side of [-1, 1]) {
      const lx = x + Math.cos(a) * (r + side * leaf * 0.5), ly = y + Math.sin(a) * (r + side * leaf * 0.5);
      oval(c, lx, ly, leaf * 0.7, leaf * 0.35, side < 0 ? t.hi : t.mid, undefined, 1, a + Math.PI / 2 + side * 0.5);
    }
  }
}

/** A polygon of struck metal: a bevelled rim of facets lit by the way they face, a flat face inside. */
function facetPoly(c: Ctx, x: number, y: number, r: number, n: number, t: Tones, rot = -Math.PI / 2) {
  const v = (i: number, rr: number): Pt => [x + Math.cos(rot + (i * 2 * Math.PI) / n) * rr, y + Math.sin(rot + (i * 2 * Math.PI) / n) * rr];
  for (let i = 0; i < n; i++) {
    const a = rot + ((i + 0.5) * 2 * Math.PI) / n;
    const d = Math.cos(a + (3 * Math.PI) / 4);
    shape(c, [[x, y], v(i, r), v(i + 1, r)], d > 0.35 ? t.hi : d < -0.35 ? t.lo : t.mid);
  }
  shape(c, Array.from({ length: n }, (_, i) => v(i, r * 0.8)), t.mid);
  shape(c, Array.from({ length: n }, (_, i) => v(i, r)), undefined, INK, 1);
}

/** The suspension ribbon: stripes, the sheen of silk down one side, the fold through the ring. */
function hangingRibbon(c: Ctx, m: Medal, rh: number) {
  let x0 = 10, w = 80;
  const px = grid(c);
  if (px) {
    // whole pixels, the same distance in from both sides
    const inset = Math.round(x0 * px.sx) / px.sx;
    w = 100 - inset * 2;
    x0 = inset;
    rh = Math.round(rh * px.sy) / px.sy;
    // the dark outline first, round the ribbon rather than over its edge stripes
    c.fillStyle = INK;
    c.fillRect(x0 - 1 / px.sx, 0, w + 2 / px.sx, rh + 1 / px.sy);
  }
  stripes(c, x0, 0, w, rh, RIBBONS[m]);
  // the sheen ends where a stripe does, if one ends near: not halfway across it
  let sheen = w * 0.18;
  if (px) {
    let edge = 0;
    for (const n of stripePixels(RIBBONS[m], Math.round(w * px.sx))) {
      edge += n / px.sx;
      if (Math.abs(edge - w * 0.18) < w * 0.07) sheen = edge;
    }
  }
  box(c, x0, 0, sheen, rh, 'rgba(255,255,255,0.14)');
  box(c, x0 + w - sheen, 0, sheen, rh, 'rgba(0,0,0,0.16)');
  // the fold at the bottom where it loops through the ring
  box(c, x0, rh - 7, w, 7, 'rgba(0,0,0,0.3)');
  line(c, [[x0, rh - 7], [x0 + w, rh - 7]], 'rgba(255,255,255,0.35)', 0.8);
  if (!px) box(c, x0, 0, w, rh, undefined, 0, INK, 1);
}

/** The Medal of Honor's neck ribbon: light blue, thirteen white stars in three chevrons, narrowing to the eagle bar. */
function neckRibbon(c: Ctx, rh: number) {
  const band: Pt[] = [[10, 0], [90, 0], [62, rh], [38, rh]];
  shape(c, band, '#58a0e0');
  within(c, band, () => {
    shape(c, [[64, 0], [90, 0], [62, rh], [56, rh]], '#3c80c4');
    // the pad of stars: rows of 5, 4 and 3 pointing down, and one at the bottom
    const rows: [number, number][] = [[5, 0.16], [4, 0.3], [3, 0.44], [1, 0.58]];
    for (const [n, v] of rows) {
      for (let i = 0; i < n; i++) shape(c, starPts(50 + (i - (n - 1) / 2) * 10, rh * v, 4, 1.7), '#ffffff');
    }
  });
  shape(c, band, undefined, INK, 1);
  // the bar with VALOR on it, the eagle perched above with its wings spread
  box(c, 28, rh - 2, 44, 9, GOLDEN.mid, 1, INK, 0.8);
  box(c, 29, rh - 1, 42, 2.4, GOLDEN.hi);
  c.save();
  c.fillStyle = GOLDEN.lo;
  c.font = 'bold 6px Arial, Helvetica, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('VALOR', 50, rh + 3.4, 38);
  c.restore();
  eagle(c, 50, rh - 6, 0.8, GOLDEN);
}

/** Medal hanging from its ribbon, filling the box (about 1 wide : 2 tall). */
export function drawMedal(g: Gfx, b: Box, m: Medal) {
  pixelArt(g, b, `medal:${m}`, (g) => paintMedal(g, b, m), 1);
}

function paintMedal(g: Gfx, b: Box, m: Medal) {
  scene(g, b, (c, h) => {
    const rh = h * 0.42;
    if (m === 'moh') neckRibbon(c, rh);
    else hangingRibbon(c, m, rh);
    // the Medal of Honor's star hangs below its bar, points and all
    const R = Math.min(40, (h - rh - 10) * (m === 'moh' ? 0.42 : 0.48));
    const cx = 50;
    let cy = rh + 8 + R * (m === 'moh' ? 1.32 : 1);
    if (m !== 'moh') {
      // the ring the pendant hangs from
      oval(c, cx, rh + 4, 4, 4.4, undefined, INK, 3.6);
      oval(c, cx, rh + 4, 4, 4.4, undefined, GOLDEN.mid, 2);
    }
    if (m === 'am') {
      // the Air Medal hangs from a fleur-de-lis
      const top = rh + 8;
      at(c, cx, top, 0, R / 40, () => relief(c, 'M 0 0 C 3 3 4 7 2 10 L 7 9 C 10 7 12 10 9 12 L 2 12 L 2 15 L -2 15 L -2 12 L -9 12 C -12 10 -10 7 -7 9 L -2 10 C -4 7 -3 3 0 0 Z', BRONZE, 0.8));
      cy += (R / 40) * 10;
    }
    PENDANT[m](c, cx, cy, R);
  }, false);
}

/** A campaign or service medal: the bronze disc, its name round the top, its scene below. */
function campaign(name: string, art: (c: Ctx, x: number, y: number, r: number) => void) {
  return (c: Ctx, x: number, y: number, r: number) => {
    medallion(c, x, y, r, BRONZE);
    rim(c, x, y, r, name, BRONZE);
    within(c, ellipse(x, y, r * 0.84, r * 0.84), () => art(c, x, y, r));
  };
}

const PENDANT: Record<Medal, (c: Ctx, x: number, y: number, r: number) => void> = {
  // National Defense Service: the eagle, wings lowered, standing on a sword and a palm branch
  nds: (c, x, y, r) => {
    medallion(c, x, y, r, BRONZE);
    rim(c, x, y, r, 'NATIONAL DEFENSE', BRONZE);
    if (!fine(c, r)) {
      // the eagle over its sword
      ridge(c, [[x - r * 0.5, y + r * 0.46], [x + r * 0.5, y + r * 0.46]], BRONZE, r * 0.045);
      eagle(c, x, y - r * 0.02, r / 27, BRONZE);
      return;
    }
    // the palm branch curving below, its fronds; the sword across it, hilt to the left
    ridge(c, [[x - r * 0.42, y + r * 0.56], [x - r * 0.1, y + r * 0.5], [x + r * 0.36, y + r * 0.56]], BRONZE, r * 0.035);
    for (let i = 0; i < 6; i++) {
      const px = x - r * 0.3 + i * r * 0.12;
      oval(c, px, y + r * 0.47, r * 0.06, r * 0.022, BRONZE.hi, BRONZE.lo, 0.3, -0.6);
      oval(c, px + r * 0.02, y + r * 0.6, r * 0.06, r * 0.022, BRONZE.mid, BRONZE.lo, 0.3, 0.6);
    }
    ridge(c, [[x - r * 0.34, y + r * 0.36], [x + r * 0.54, y + r * 0.36]], BRONZE, r * 0.045);
    ridge(c, [[x - r * 0.34, y + r * 0.28], [x - r * 0.34, y + r * 0.44]], BRONZE, r * 0.04);
    oval(c, x - r * 0.44, y + r * 0.36, r * 0.05, r * 0.05, BRONZE.mid, BRONZE.lo, 0.4);
    eagle(c, x, y - r * 0.02, r / 30, BRONZE, 'perched');
    // the eye and the line of the beak
    oval(c, x - r * 0.14, y - r * 0.4, r * 0.025, r * 0.025, BRONZE.lo);
    line(c, [[x - r * 0.35, y - r * 0.32], [x - r * 0.2, y - r * 0.33]], BRONZE.lo, r * 0.015);
  },
  // Army Commendation: a hexagon, point up, the eagle grasping three crossed arrows
  acm: (c, x, y, r) => {
    facetPoly(c, x, y, r, 6, BRONZE, -Math.PI / 2);
    if (fine(c, r)) for (const a of [-0.35, 0, 0.35]) {
      const dx = Math.cos(a) * r * 0.5, dy = Math.sin(a) * r * 0.5;
      ridge(c, [[x - dx, y + r * 0.32 - dy], [x + dx, y + r * 0.32 + dy]], BRONZE, r * 0.035);
      shape(c, [[x + dx * 1.12, y + r * 0.32 + dy * 1.12], [x + dx - r * 0.04, y + r * 0.32 + dy - r * 0.06], [x + dx - r * 0.04, y + r * 0.32 + dy + r * 0.06]], BRONZE.mid, BRONZE.lo, 0.4);
    }
    eagle(c, x, y - r * 0.02, r / 32, BRONZE);
  },
  // Bronze Star: a faceted star, a small star raised in a ring at its heart
  bsm: (c, x, y, r) => {
    facetStar(c, x, y, r * 1.2, r * 0.5, BRONZE);
    oval(c, x, y, r * 0.34, r * 0.34, BRONZE.mid, INK, 0.8);
    oval(c, x, y, r * 0.29, r * 0.29, undefined, BRONZE.hi, r * 0.03);
    facetStar(c, x, y, r * 0.24, r * 0.1, BRONZE, 5, -Math.PI / 2, INK, 0.5);
  },
  // Silver Star: a gilt star; at its heart a laurel wreath round a small silver star, rays between them
  ss: (c, x, y, r) => {
    facetStar(c, x, y, r * 1.2, r * 0.5, GOLDEN);
    oval(c, x, y, r * 0.42, r * 0.42, GOLDEN.mid, INK, 0.8);
    for (let i = 0; i < 20; i++) {
      const a = (i * Math.PI) / 10;
      line(c, [[x + Math.cos(a) * r * 0.14, y + Math.sin(a) * r * 0.14], [x + Math.cos(a) * r * 0.28, y + Math.sin(a) * r * 0.28]], GOLDEN.lo, r * 0.015);
    }
    wreath(c, x, y, r * 0.34, r * 0.08, GOLDEN, 12);
    facetStar(c, x, y, r * 0.18, r * 0.075, SILVERY, 5, -Math.PI / 2, INK, 0.5);
  },
  // Distinguished Service Cross: a bronze cross with flared, bordered arms, the eagle on it, the FOR VALOR scroll below
  dsc: (c, x, y, r) => {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 - Math.PI / 2;
      at(c, x, y, a + Math.PI / 2, 1, () => {
        const arm = path(`M ${-r * 0.16} 0 L ${-r * 0.36} ${-r * 1.08} Q 0 ${-r * 0.98} ${r * 0.36} ${-r * 1.08} L ${r * 0.16} 0 Z`);
        const d = Math.cos(a + (3 * Math.PI) / 4);
        shape(c, arm, BRONZE.mid);
        within(c, arm, () => {
          shape(c, [[0, 0], [-r, -r * 1.2], [0, -r * 1.2]], d > -0.2 ? BRONZE.hi : BRONZE.mid);
          shape(c, [[0, 0], [0, -r * 1.2], [r, -r * 1.2]], d > 0.2 ? BRONZE.mid : BRONZE.lo);
        });
        // the raised border just inside the edge
        shape(c, `M ${-r * 0.12} ${-r * 0.2} L ${-r * 0.28} ${-r * 0.98} Q 0 ${-r * 0.9} ${r * 0.28} ${-r * 0.98} L ${r * 0.12} ${-r * 0.2}`, undefined, BRONZE.lo, r * 0.025);
        shape(c, arm, undefined, INK, 0.8);
      });
    }
    eagle(c, x, y - r * 0.06, r / 26, BRONZE);
    // the scroll across the lower arm
    const sy = y + r * 0.5;
    shape(c, [[x - r * 0.4, sy - r * 0.08], [x + r * 0.4, sy - r * 0.08], [x + r * 0.46, sy + r * 0.02], [x + r * 0.4, sy + r * 0.1], [x - r * 0.4, sy + r * 0.1], [x - r * 0.46, sy + r * 0.02]], BRONZE.hi, INK, 0.6);
    line(c, [[x - r * 0.3, sy + r * 0.01], [x + r * 0.3, sy + r * 0.01]], BRONZE.lo, r * 0.035);
  },
  // Medal of Honor: a gold star tipped with trefoils, oak leaves in green on its rays, a laurel
  // wreath in green behind it, Minerva's head at its heart in a ring of lettering
  moh: (c, x, y, r) => {
    wreath(c, x, y, r * 0.78, r * 0.14, LAUREL, 16);
    facetStar(c, x, y, r * 1.2, r * 0.52, GOLDEN);
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      const tx = x + Math.cos(a) * r * 1.2, ty = y + Math.sin(a) * r * 1.2;
      // the trefoil at the tip
      for (const da of [-0.9, 0, 0.9]) oval(c, tx + Math.cos(a + da) * r * 0.08, ty + Math.sin(a + da) * r * 0.08, r * 0.07, r * 0.07, GOLDEN.mid, INK, 0.4);
      // an oak leaf on the ray
      const lx = x + Math.cos(a) * r * 0.72, ly = y + Math.sin(a) * r * 0.72;
      oval(c, lx, ly, r * 0.13, r * 0.06, LAUREL.mid, LAUREL.lo, 0.4, a);
    }
    medallion(c, x, y, r * 0.4, GOLDEN, INK, 0.8);
    if (shows(c, r * 0.0175)) arcText(c, 'UNITED STATES OF AMERICA', x, y, r * 0.3, -Math.PI / 2, `bold ${(r * 0.07).toFixed(2)}px Arial, sans-serif`, GOLDEN.lo);
    // Minerva in her crested helmet, in profile to the left
    at(c, x, y + r * 0.02, 0, r / 100, () => {
      relief(c, 'M -10 22 L -9 12 L -15 8 L -13.6 4 L -17 1 L -12.6 -3.6 C -15 -12 -9 -20 2 -20 C 12 -20 17 -12 16 -2 C 15 6 12 12 13 22 Z', GOLDEN, 1.4);
      relief(c, 'M -6 -18 C 2 -31 18 -30 24 -16 L 17 -14 C 13 -22 4 -23 -1 -16 Z', GOLDEN, 1.2);
      shape(c, 'M -12.6 -3.6 C -12 -9 -6 -12 4 -10 L 12 -4 L 15 -6', undefined, GOLDEN.lo, 1.4);
      oval(c, -6, -1, 1.4, 1, GOLDEN.lo);
    });
  },
  // Purple Heart: a purple heart in a gold border, Washington in profile, his arms above between sprays of leaves
  ph: (c, x, y, r) => {
    const heart = (k: number) => path(`M ${x} ${y + r * k} C ${x - r * 0.4 * k} ${y + r * 0.55 * k} ${x - r * 1.05 * k} ${y + r * 0.1 * k} ${x - r * 0.95 * k} ${y - r * 0.4 * k} C ${x - r * 0.85 * k} ${y - r * 0.9 * k} ${x - r * 0.2 * k} ${y - r * 0.9 * k} ${x} ${y - r * 0.45 * k} C ${x + r * 0.2 * k} ${y - r * 0.9 * k} ${x + r * 0.85 * k} ${y - r * 0.9 * k} ${x + r * 0.95 * k} ${y - r * 0.4 * k} C ${x + r * 1.05 * k} ${y + r * 0.1 * k} ${x + r * 0.4 * k} ${y + r * 0.55 * k} ${x} ${y + r * k} Z`);
    shape(c, heart(1), GOLDEN.mid);
    within(c, heart(1), () => shape(c, [[x, y - r * 2], [x + r * 2, y - r * 2], [x + r * 2, y + r * 2], [x, y + r * 2]], GOLDEN.lo));
    shape(c, heart(1), undefined, INK, 0.8);
    shape(c, heart(0.78), '#7a2a9a');
    within(c, heart(0.78), () => shape(c, [[x + r * 0.2, y - r * 2], [x + r * 2, y - r * 2], [x + r * 2, y + r * 2], [x - r * 0.4, y + r * 2]], '#5a1a76'));
    // Washington's bust, facing left: head, the queue of his wig behind, the coat
    c.save();
    c.translate(x, 0);
    c.scale(-1, 1);
    c.translate(-x, 0);
    const bust = path(`M ${x - r * 0.1} ${y - r * 0.38} C ${x + r * 0.1} ${y - r * 0.42} ${x + r * 0.24} ${y - r * 0.28} ${x + r * 0.2} ${y - r * 0.1} L ${x + r * 0.3} ${y} L ${x + r * 0.18} ${y + r * 0.04} L ${x + r * 0.14} ${y + r * 0.12} C ${x + r * 0.3} ${y + r * 0.16} ${x + r * 0.38} ${y + r * 0.3} ${x + r * 0.38} ${y + r * 0.44} L ${x - r * 0.34} ${y + r * 0.44} C ${x - r * 0.34} ${y + r * 0.28} ${x - r * 0.24} ${y + r * 0.16} ${x - r * 0.12} ${y + r * 0.12} L ${x - r * 0.16} ${y + r * 0.02} L ${x - r * 0.26} ${y - r * 0.02} L ${x - r * 0.2} ${y - r * 0.12} L ${x - r * 0.24} ${y - r * 0.18} C ${x - r * 0.24} ${y - r * 0.3} ${x - r * 0.18} ${y - r * 0.38} ${x - r * 0.1} ${y - r * 0.38} Z`);
    shape(c, bust, GOLDEN.lo);
    at(c, -r * 0.02, -r * 0.02, 0, 1, () => shape(c, bust, GOLDEN.mid));
    c.restore();
    // the arms: a white shield with two red bars and three red stars, green leaves either side
    for (const sx of [-1, 1]) {
      for (const [dx, dy, rot] of [[0.22, -0.86, 0.5], [0.34, -0.8, 0.9], [0.42, -0.7, 1.3]]) oval(c, x + sx * r * dx, y + r * dy, r * 0.09, r * 0.04, LAUREL.mid, LAUREL.lo, 0.3, sx * -rot);
    }
    const sh: Pt[] = [[x - r * 0.15, y - r * 1.04], [x + r * 0.15, y - r * 1.04], [x + r * 0.15, y - r * 0.84], [x, y - r * 0.72], [x - r * 0.15, y - r * 0.84]];
    shape(c, sh, '#f4f4f4');
    within(c, sh, () => {
      for (const dy of [-0.88, -0.8]) box(c, x - r * 0.15, y + r * dy, r * 0.3, r * 0.04, '#c81c24');
      for (const dx of [-0.08, 0, 0.08]) oval(c, x + r * dx, y - r * 0.97, r * 0.025, r * 0.025, '#c81c24');
    });
    shape(c, sh, undefined, INK, 0.5);
  },
  // Air Medal: a compass rose of sixteen points, the eagle diving with lightning in its talons
  am: (c, x, y, r) => {
    facetStar(c, x, y, r * 0.62, r * 0.22, BRONZE, 8, -Math.PI / 2 + Math.PI / 8, INK, 0.5);
    facetStar(c, x, y, r * 0.88, r * 0.22, BRONZE, 4, -Math.PI / 4, INK, 0.6);
    facetStar(c, x, y, r * 1.15, r * 0.24, BRONZE, 4, -Math.PI / 2, INK, 0.8);
    oval(c, x, y, r * 0.36, r * 0.36, BRONZE.lo, INK, 0.6);
    for (const sx of [-1, 1]) {
      const bolt: Pt[] = [[x + sx * r * 0.04, y + r * 0.08], [x + sx * r * 0.2, y + r * 0.2], [x + sx * r * 0.12, y + r * 0.22], [x + sx * r * 0.3, y + r * 0.4]];
      line(c, bolt, INK, r * 0.075);
      line(c, bolt, GOLDEN.hi, r * 0.045);
    }
    eagle(c, x, y - r * 0.04, r / 42, BRONZE, 'raised');
  },
  // Europe, ours, after the Army of Occupation medal: the bridge towers on the Rhine
  ecm: campaign('EUROPE CAMPAIGN', (c, x, y, r) => {
    // the river along the bottom
    for (const dy of [0.62, 0.72]) line(c, [[x - r, y + r * dy], [x - r * 0.5, y + r * (dy - 0.04)], [x, y + r * dy], [x + r * 0.5, y + r * (dy - 0.04)], [x + r, y + r * dy]], BRONZE.lo, r * 0.03);
    for (const sx of [-1, 1]) {
      const tx = x + sx * r * 0.3;
      const tower: Pt[] = [[tx - r * 0.16, y + r * 0.56], [tx - r * 0.16, y - r * 0.18], [tx - r * 0.2, y - r * 0.18], [tx - r * 0.2, y - r * 0.32], [tx - r * 0.12, y - r * 0.32], [tx - r * 0.12, y - r * 0.26], [tx - r * 0.04, y - r * 0.26], [tx - r * 0.04, y - r * 0.32], [tx + r * 0.04, y - r * 0.32], [tx + r * 0.04, y - r * 0.26], [tx + r * 0.12, y - r * 0.26], [tx + r * 0.12, y - r * 0.32], [tx + r * 0.2, y - r * 0.32], [tx + r * 0.2, y - r * 0.18], [tx + r * 0.16, y - r * 0.18], [tx + r * 0.16, y + r * 0.56]];
      relief(c, tower, BRONZE, r * 0.03);
      // the arch the road ran through, a slit window
      shape(c, `M ${tx - r * 0.08} ${y + r * 0.56} L ${tx - r * 0.08} ${y + r * 0.3} A ${r * 0.08} ${r * 0.08} 0 0 1 ${tx + r * 0.08} ${y + r * 0.3} L ${tx + r * 0.08} ${y + r * 0.56} Z`, BRONZE.lo);
      box(c, tx - r * 0.02, y - r * 0.1, r * 0.04, r * 0.14, BRONZE.lo);
    }
    // the broken span between them
    ridge(c, [[x - r * 0.14, y + r * 0.2], [x - r * 0.02, y + r * 0.26]], BRONZE, r * 0.05);
    ridge(c, [[x + r * 0.14, y + r * 0.2], [x + r * 0.04, y + r * 0.3]], BRONZE, r * 0.05);
  }),
  // Middle East, ours, after the Southwest Asia Service medal: armor in the desert, aircraft over it
  mecm: campaign('MIDDLE EAST CAMPAIGN', (c, x, y, r) => {
    if (!fine(c, r)) {
      // small: the tank alone, large, on a shaded dune
      const p = (pts: Pt[]) => pts.map(([u, v]) => [x + u * r, y + v * r] as Pt);
      shape(c, p([[-1, 0.42], [-0.3, 0.32], [0.4, 0.4], [1, 0.3], [1, 1], [-1, 1]]), BRONZE.lo);
      shape(c, p([[-0.6, 0.16], [-0.5, 0.04], [0.44, 0.04], [0.56, 0.16], [0.44, 0.36], [-0.5, 0.36]]), BRONZE.hi);
      box(c, x - r * 0.46, y + r * 0.2, r * 0.88, r * 0.1, BRONZE.lo);
      shape(c, p([[-0.32, 0.04], [-0.24, -0.2], [0.14, -0.2], [0.26, 0.04]]), BRONZE.hi);
      ridge(c, [[x + r * 0.2, y - r * 0.1], [x + r * 0.76, y - r * 0.1]], BRONZE, r * 0.05);
      return;
    }
    relief(c, [[x - r, y + r * 0.44], [x - r * 0.4, y + r * 0.3], [x + r * 0.2, y + r * 0.42], [x + r, y + r * 0.3], [x + r, y + r], [x - r, y + r]], BRONZE, r * 0.03);
    // the tank on the dune: hull, turret, gun
    relief(c, [[x - r * 0.42, y + r * 0.32], [x - r * 0.36, y + r * 0.2], [x + r * 0.06, y + r * 0.2], [x + r * 0.12, y + r * 0.32]], BRONZE, r * 0.02);
    relief(c, [[x - r * 0.28, y + r * 0.2], [x - r * 0.24, y + r * 0.1], [x - r * 0.06, y + r * 0.1], [x - r * 0.02, y + r * 0.2]], BRONZE, r * 0.02);
    ridge(c, [[x - r * 0.04, y + r * 0.14], [x + r * 0.3, y + r * 0.1]], BRONZE, r * 0.03);
    // a helicopter low on the left, two jets high on the right
    relief(c, [[x - r * 0.6, y - r * 0.04], [x - r * 0.46, y - r * 0.1], [x - r * 0.32, y - r * 0.06], [x - r * 0.34, y], [x - r * 0.6, y]], BRONZE, r * 0.015);
    line(c, [[x - r * 0.66, y - r * 0.14], [x - r * 0.26, y - r * 0.14]], BRONZE.lo, r * 0.02);
    for (const [jx, jy] of [[0.3, -0.12], [0.5, 0.02]]) {
      relief(c, [[x + r * (jx - 0.12), y + r * jy], [x + r * (jx + 0.12), y + r * (jy - 0.02)], [x + r * jx, y + r * (jy + 0.04)], [x + r * (jx - 0.04), y + r * (jy + 0.1)], [x + r * (jx - 0.06), y + r * (jy + 0.03)]], BRONZE, r * 0.015);
    }
  }),
  // Southeast Asia, ours, after the Vietnam Service medal: a dragon behind a grove of bamboo
  seacm: campaign('SOUTHEAST ASIA CAMPAIGN', (c, x, y, r) => {
    if (!fine(c, r)) {
      // small: the dragon's coils and head, bright, before dark stalks of bamboo
      for (const [dx, top] of [[-0.42, -0.5], [0, -0.66], [0.42, -0.5]]) box(c, x + r * (dx - 0.04), y + r * top, r * 0.09, r * 1.6, BRONZE.lo);
      const coil: Pt[] = [];
      for (let i = 0; i <= 20; i++) coil.push([x - r * 0.68 + r * 1.2 * (i / 20), y + r * 0.1 + Math.sin((i / 20) * Math.PI * 3) * r * 0.2]);
      line(c, coil.map(([u, v]) => [u, v + r * 0.06] as Pt), BRONZE.lo, r * 0.18);
      line(c, coil, BRONZE.hi, r * 0.15);
      // its head up on the right, jaws open
      shape(c, [[x + r * 0.4, y - r * 0.02], [x + r * 0.46, y - r * 0.24], [x + r * 0.78, y - r * 0.14], [x + r * 0.6, y - r * 0.02], [x + r * 0.74, y + r * 0.08], [x + r * 0.5, y + r * 0.14]], BRONZE.hi);
      return;
    }
    // the dragon's body winding across, spines along its back, its head on the right
    const upper: Pt[] = [], lower: Pt[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const px = x - r * 0.75 + r * 1.4 * t, py = y + r * 0.14 + Math.sin(t * Math.PI * 3) * r * 0.14;
      upper.push([px, py - r * 0.06]);
      lower.push([px, py + r * 0.06]);
    }
    relief(c, [...upper, [x + r * 0.78, y + r * 0.02], [x + r * 0.84, y + r * 0.1], ...lower.reverse()], BRONZE, r * 0.025);
    for (let i = 1; i < 16; i += 2) {
      const [px, py] = upper[i];
      shape(c, [[px - r * 0.03, py], [px, py - r * 0.07], [px + r * 0.03, py]], BRONZE.hi);
    }
    // three stalks of bamboo in front, ringed at their joints, a few leaves
    for (const [dx, top] of [[-0.3, -0.36], [0.02, -0.44], [0.3, -0.3]]) {
      const bx = x + r * dx;
      relief(c, [[bx - r * 0.035, y + r * 0.7], [bx - r * 0.035, y + r * top], [bx + r * 0.035, y + r * top], [bx + r * 0.035, y + r * 0.7]], BRONZE, r * 0.02);
      for (let j = top + 0.2; j < 0.7; j += 0.22) line(c, [[bx - r * 0.04, y + r * j], [bx + r * 0.04, y + r * j]], BRONZE.lo, r * 0.02);
      oval(c, bx + r * 0.1, y + r * (top + 0.08), r * 0.1, r * 0.03, BRONZE.hi, undefined, 1, -0.5);
      oval(c, bx - r * 0.1, y + r * (top + 0.2), r * 0.1, r * 0.03, BRONZE.hi, undefined, 1, 0.5);
    }
  }),
  // Central America, ours, after the Armed Forces Expeditionary medal: the eagle on a sword before a compass rose
  cacm: campaign('CENTRAL AMERICA CAMPAIGN', (c, x, y, r) => {
    facetStar(c, x, y + r * 0.1, r * 0.56, r * 0.1, BRONZE, 4, -Math.PI / 2, BRONZE.lo, 0.4);
    ridge(c, [[x - r * 0.46, y + r * 0.38], [x + r * 0.46, y + r * 0.38]], BRONZE, r * 0.05);
    ridge(c, [[x - r * 0.38, y + r * 0.31], [x - r * 0.38, y + r * 0.45]], BRONZE, r * 0.04);
    eagle(c, x, y + r * 0.1, r / 38, BRONZE, 'raised');
  }),
};

/** Rank insignia, about 18 x 12 logical pixels: metal pins lit from the upper left, cloth chevrons. */
export function drawInsignia(g: Gfx, b: Box, rank: number) {
  pixelArt(g, b, `rank:${rank}`, (g) => paintInsignia(g, b, rank), 1);
}

function paintInsignia(g: Gfx, b: Box, rank: number) {
  scene(g, b, (c, h) => {
    const cy = h / 2;
    const metal = rank === 2 || rank === 5 ? GOLDEN : SILVERY;
    /** A bar: lit along the top, shaded along the bottom, outlined. */
    const bar = (x: number, w: number) => {
      const y = cy - h * 0.2, bh = h * 0.4;
      box(c, x + 2, y + 3, w, bh, 'rgba(0,0,0,0.3)', 2);
      box(c, x, y, w, bh, metal.mid, 2);
      box(c, x + 1.5, y + 1.5, w - 3, bh * 0.3, metal.hi, 1.5);
      box(c, x + 1.5, y + bh * 0.68, w - 3, bh * 0.3 - 1.5, metal.lo, 1.5);
      box(c, x, y, w, bh, undefined, 2, INK, 1.2);
    };
    switch (rank) {
      case 0: // sergeant: three yellow chevrons on a dark backing
        for (let i = 0; i < 3; i++) {
          const y = h * 0.14 + i * h * 0.24;
          const chev: Pt[] = [[8, y + h * 0.3], [50, y], [92, y + h * 0.3], [92, y + h * 0.44], [50, y + h * 0.14], [8, y + h * 0.44]];
          shape(c, chev, '#2a2c20');
          at(c, 0, -2, 0, 1, () => shape(c, chev, '#f0c020', INK, 1));
        }
        break;
      case 1: // warrant officer: silver bar with a black enamel square
        bar(6, 88);
        box(c, 38, cy - h * 0.13, 24, h * 0.26, '#141414', 1, INK, 1);
        box(c, 40, cy - h * 0.11, 8, 2, '#5a5a5a');
        break;
      case 2:
      case 3: // lieutenants: one bar, gold then silver
        bar(30, 40);
        break;
      case 4: // captain: two silver bars
        bar(14, 30);
        bar(56, 30);
        break;
      case 5:
      case 6: { // majors and lieutenant colonels: an oak leaf, gold then silver
        const leaf = path(`M 50 ${h * 0.04} C 58 ${h * 0.14} 66 ${h * 0.14} 70 ${h * 0.24} C 78 ${h * 0.3} 72 ${h * 0.4} 74 ${h * 0.48} C 80 ${h * 0.56} 72 ${h * 0.66} 66 ${h * 0.7} C 64 ${h * 0.8} 56 ${h * 0.84} 52 ${h * 0.86} L 52 ${h * 0.98} L 48 ${h * 0.98} L 48 ${h * 0.86} C 44 ${h * 0.84} 36 ${h * 0.8} 34 ${h * 0.7} C 28 ${h * 0.66} 20 ${h * 0.56} 26 ${h * 0.48} C 28 ${h * 0.4} 22 ${h * 0.3} 30 ${h * 0.24} C 34 ${h * 0.14} 42 ${h * 0.14} 50 ${h * 0.04} Z`);
        at(c, 2, 3, 0, 1, () => shape(c, leaf, 'rgba(0,0,0,0.3)'));
        shape(c, leaf, metal.hi);
        within(c, leaf, () => box(c, 50, 0, 50, h, metal.mid));
        shape(c, leaf, undefined, INK, 1.2);
        // the veins
        line(c, [[50, h * 0.12], [50, h * 0.9]], metal.lo, 1.4);
        for (const [y, dx] of [[0.3, 14], [0.48, 18], [0.64, 14]] as const) {
          line(c, [[50, h * (y + 0.06)], [50 - dx, h * y]], metal.lo, 1);
          line(c, [[50, h * (y + 0.06)], [50 + dx, h * y]], metal.lo, 1);
        }
        break;
      }
      default: // colonel: the silver eagle
      {
        // its wings just inside the box
        const k = Math.min(h / 26, 2.3);
        at(c, 52, cy + 3, 0, k, () => shape(c, EAGLES.spread, 'rgba(0,0,0,0.3)'));
        at(c, 50, cy, 0, k, () => {
          shape(c, EAGLES.spread, SILVERY.hi);
          // the undersides of the wings and the tail in shade
          within(c, EAGLES.spread, () => shape(c, [[-20, -9], [-8, -1.6], [0, 1], [8, -1.6], [20, -9], [20, 12], [-20, 12]], SILVERY.mid));
          within(c, EAGLES.spread, () => shape(c, [[-20, -5.5], [-9, 0.6], [0, 4.4], [9, 0.6], [20, -5.5], [20, 12], [-20, 12]], SILVERY.lo));
          shape(c, EAGLES.spread, undefined, INK, 0.5);
        });
      }
    }
  }, false);
}
