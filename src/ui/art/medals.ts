// Decorations and rank insignia, drawn by us. Ribbon stripes follow the public US designs,
// simplified; pendants are struck metal in flat tones, lit from the upper left.

import type { Medal } from '../../sim/career';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { at, box, ellipse, facetStar, INK, line, medallion, oval, path, relief, scene, shape, starPts, within, type Ctx, type Pt, type Tones } from './paint';

type Stripes = [string, number][];

const R = '#c81c24', WH = '#f4f4f4', B = '#1c2c8c', Y = '#f0c020', G = '#1c7a34', LB = '#58a0e0', P = '#6a2a8a';
const UB = '#2038b0', OR = '#f09020', SAND = '#d8b878', K = '#181818';

export const RIBBONS: Record<Medal, Stripes> = {
  nds: [[R, 4], [WH, 1], [B, 1], [WH, 1], [R, 1], [Y, 6], [R, 1], [WH, 1], [B, 1], [WH, 1], [R, 4]],
  acm: [[WH, 1], [G, 6], [WH, 1], [G, 1], [WH, 1], [G, 1], [WH, 1], [G, 6], [WH, 1]],
  bsm: [[WH, 1], [R, 7], [WH, 1], [B, 2], [WH, 1], [R, 7], [WH, 1]],
  ss: [[B, 3], [WH, 2], [B, 2], [WH, 2], [R, 3], [WH, 2], [B, 2], [WH, 2], [B, 3]],
  dsc: [[R, 2], [WH, 1], [B, 14], [WH, 1], [R, 2]],
  moh: [[LB, 20]],
  ph: [[WH, 2], [P, 16], [WH, 2]],
  // Air Medal: ultramarine with two golden-orange bands
  am: [[UB, 4], [OR, 2], [UB, 8], [OR, 2], [UB, 4]],
  // our own campaign ribbons: Europe in green, white and blue; the Middle East on sand
  ecm: [[G, 5], [WH, 1], [B, 4], [WH, 1], [G, 5]],
  // yellow with green edges and three red stripes, after the public Vietnam-era design
  // ours: sky blue and white for the isthmus between two oceans, a green band for the highlands
  cacm: [[UB, 3], [LB, 4], [WH, 2], [G, 4], [WH, 2], [LB, 4], [UB, 3]],
  seacm: [[G, 3], [Y, 5], [R, 1], [Y, 1], [R, 1], [Y, 1], [R, 1], [Y, 5], [G, 3]],
  mecm: [[SAND, 6], [G, 1], [WH, 1], [K, 1], [R, 1], [SAND, 2], [R, 1], [K, 1], [WH, 1], [G, 1], [SAND, 6]],
};


function stripes(g: Gfx, x: number, y: number, w: number, h: number, s: Stripes) {
  const total = s.reduce((a, [, n]) => a + n, 0);
  let cx = x;
  for (const [c, n] of s) {
    const sw = (n / total) * w;
    g.rect(cx, y, sw + 0.05, h, c);
    cx += sw;
  }
}

/** A ribbon bar as worn on the chest: the stripes, a lit top edge and a shaded bottom one. */
export function drawRibbon(g: Gfx, b: Box, m: Medal) {
  stripes(g, b.x, b.y, b.w, b.h, RIBBONS[m]);
  const t = Math.min(0.6, b.h * 0.14);
  g.rect(b.x, b.y, b.w, t, 'rgba(255,255,255,0.3)');
  g.rect(b.x, b.y + b.h - t, b.w, t, 'rgba(0,0,0,0.3)');
  g.frame(b.x, b.y, b.w, b.h, 'rgba(0,0,0,0.55)', 0.4);
}

const BRONZE: Tones = { hi: '#f2c878', mid: '#c48a3a', lo: '#7a4c1a' };
const GOLDEN: Tones = { hi: '#fff0a0', mid: '#f0c830', lo: '#a87a10' };
const SILVERY: Tones = { hi: '#ffffff', mid: '#c8c8d4', lo: '#70707e' };

/** An eagle with its wings spread, about 40 units across at k = 1. */
const EAGLE = 'M 0 -9 C 2.4 -9 3.4 -7 3.2 -4.6 L 6 -5.4 L 13 -11 L 20 -14 L 17 -8.6 L 19.6 -8.4 L 14 -3.4 L 16.4 -3 L 9 2 L 4 3 L 5.4 9 L 2 7 L 0 10.4 L -2 7 L -5.4 9 L -4 3 L -9 2 L -16.4 -3 L -14 -3.4 L -19.6 -8.4 L -17 -8.6 L -20 -14 L -13 -11 L -6 -5.4 L -3.2 -4.6 C -3.4 -7 -2.4 -9 0 -9 Z';

function eagle(c: Ctx, x: number, y: number, k: number, t: Tones) {
  at(c, x, y, 0, k, () => relief(c, EAGLE, t, 0.9 / k));
}

/** A polygon of struck metal: a bevelled rim of facets lit by the way they face, a flat face inside. */
function facetPoly(c: Ctx, x: number, y: number, r: number, n: number, t: Tones, rot = -Math.PI / 2) {
  const v = (i: number, rr: number): Pt => [x + Math.cos(rot + (i * 2 * Math.PI) / n) * rr, y + Math.sin(rot + (i * 2 * Math.PI) / n) * rr];
  for (let i = 0; i < n; i++) {
    const a = rot + ((i + 0.5) * 2 * Math.PI) / n;
    const d = Math.cos(a + (3 * Math.PI) / 4);
    shape(c, [[x, y], v(i, r), v(i + 1, r)], d > 0.35 ? t.hi : d < -0.35 ? t.lo : t.mid);
  }
  const face: Pt[] = Array.from({ length: n }, (_, i) => v(i, r * 0.78));
  shape(c, face, t.mid);
  shape(c, Array.from({ length: n }, (_, i) => v(i, r)), undefined, INK, 1);
}

/** The suspension ribbon: stripes, the sheen of silk down one side, the fold through the ring. */
function hangingRibbon(c: Ctx, m: Medal, rh: number) {
  const s = RIBBONS[m];
  const total = s.reduce((a, [, n]) => a + n, 0);
  const x0 = 10, w = 80;
  let x = x0;
  for (const [col, n] of s) {
    const sw = (n / total) * w;
    box(c, x, 0, sw + 0.3, rh, col);
    x += sw;
  }
  box(c, x0, 0, w * 0.18, rh, 'rgba(255,255,255,0.14)');
  box(c, x0 + w * 0.82, 0, w * 0.18, rh, 'rgba(0,0,0,0.16)');
  // the fold at the bottom where it loops through the ring
  box(c, x0, rh - 7, w, 7, 'rgba(0,0,0,0.3)');
  line(c, [[x0, rh - 7], [x0 + w, rh - 7]], 'rgba(255,255,255,0.35)', 0.8);
  box(c, x0, 0, w, rh, undefined, 0, INK, 1);
}

/** The Medal of Honor's neck ribbon: light blue, a pad of white stars, narrowing to the eagle bar. */
function neckRibbon(c: Ctx, rh: number) {
  const band: Pt[] = [[10, 0], [90, 0], [62, rh], [38, rh]];
  shape(c, band, '#58a0e0');
  within(c, band, () => {
    shape(c, [[64, 0], [90, 0], [62, rh], [56, rh]], '#3c80c4');
    for (const [u, v] of [[34, 0.2], [50, 0.32], [66, 0.2], [42, 0.48], [58, 0.48], [50, 0.64]]) {
      shape(c, starPts(u, rh * v, 4.6, 1.9), '#ffffff');
    }
  });
  shape(c, band, undefined, INK, 1);
  // the bar with VALOR on it, the eagle perched above
  box(c, 30, rh - 2, 40, 9, GOLDEN.mid, 1, INK, 0.8);
  box(c, 31, rh - 1, 38, 2.4, GOLDEN.hi);
  for (let i = 0; i < 5; i++) box(c, 34 + i * 7, rh + 3, 4, 1.4, GOLDEN.lo);
  eagle(c, 50, rh - 6, 0.7, GOLDEN);
}

/** Medal hanging from its ribbon, filling the box (about 1 wide : 2 tall). */
export function drawMedal(g: Gfx, b: Box, m: Medal) {
  scene(g, b, (c, h) => {
    const rh = h * 0.42;
    if (m === 'moh') neckRibbon(c, rh);
    else hangingRibbon(c, m, rh);
    const R = Math.min(40, (h - rh - 10) * 0.48);
    const cx = 50, cy = rh + 8 + R;
    // the ring the pendant hangs from
    if (m !== 'moh') {
      oval(c, cx, rh + 4, 4, 4.4, undefined, INK, 3.6);
      oval(c, cx, rh + 4, 4, 4.4, undefined, GOLDEN.mid, 2);
    }
    PENDANT[m](c, cx, cy, R);
  }, false);
}

/** The campaign medals' bronze disc with its scene in relief. */
function campaign(art: (c: Ctx, x: number, y: number, r: number) => void) {
  return (c: Ctx, x: number, y: number, r: number) => {
    medallion(c, x, y, r, BRONZE);
    within(c, ellipse(x, y, r * 0.84, r * 0.84), () => art(c, x, y, r));
    oval(c, x, y, r * 0.84, r * 0.84, undefined, BRONZE.lo, r * 0.03);
  };
}

const PENDANT: Record<Medal, (c: Ctx, x: number, y: number, r: number) => void> = {
  // National Defense Service: a disc with the eagle
  nds: (c, x, y, r) => {
    medallion(c, x, y, r, BRONZE);
    eagle(c, x, y, r / 26, BRONZE);
  },
  // Army Commendation: a hexagon with the eagle
  acm: (c, x, y, r) => {
    facetPoly(c, x, y, r, 6, BRONZE, -Math.PI / 2);
    eagle(c, x, y, r / 30, BRONZE);
  },
  // Bronze Star: a faceted star with a small star at its heart
  bsm: (c, x, y, r) => {
    facetStar(c, x, y, r * 1.2, r * 0.5, BRONZE);
    oval(c, x, y, r * 0.34, r * 0.34, BRONZE.lo, INK, 0.8);
    facetStar(c, x, y, r * 0.3, r * 0.13, BRONZE, 5, -Math.PI / 2, INK, 0.5);
  },
  // Silver Star: a gold star, a wreath round its heart and a silver star in it
  ss: (c, x, y, r) => {
    facetStar(c, x, y, r * 1.2, r * 0.5, GOLDEN);
    oval(c, x, y, r * 0.38, r * 0.38, GOLDEN.lo, INK, 0.8);
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      oval(c, x + Math.cos(a) * r * 0.32, y + Math.sin(a) * r * 0.32, r * 0.08, r * 0.04, GOLDEN.hi, undefined, 1, a + Math.PI / 2);
    }
    facetStar(c, x, y, r * 0.26, r * 0.11, SILVERY, 5, -Math.PI / 2, INK, 0.5);
  },
  // Distinguished Service Cross: a cross with flared arms, the eagle on a disc where they meet
  dsc: (c, x, y, r) => {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 - Math.PI / 2;
      at(c, x, y, a + Math.PI / 2, 1, () => {
        const arm: Pt[] = [[-r * 0.16, 0], [-r * 0.34, -r * 1.1], [r * 0.34, -r * 1.1], [r * 0.16, 0]];
        const d = Math.cos(a + (3 * Math.PI) / 4);
        shape(c, [[0, 0], [-r * 0.34, -r * 1.1], [0, -r * 1.1]], d > -0.2 ? BRONZE.hi : BRONZE.mid);
        shape(c, [[0, 0], [0, -r * 1.1], [r * 0.34, -r * 1.1]], d > 0.2 ? BRONZE.mid : BRONZE.lo);
        shape(c, arm, undefined, INK, 0.8);
      });
    }
    medallion(c, x, y, r * 0.5, BRONZE, INK, 0.8);
    eagle(c, x, y, r / 64, BRONZE);
  },
  // Medal of Honor: the gold star over a green laurel wreath, a disc at its heart
  moh: (c, x, y, r) => {
    const wreath = starPts(x, y, r * 1.0, r * 0.62, 5, -Math.PI / 2 + Math.PI / 5);
    shape(c, wreath, '#2a7a3a', INK, 0.8);
    within(c, wreath, () => shape(c, [[x, y], [x + r * 2, y - r * 2], [x + r * 2, y + r * 2], [x - r * 2, y + r * 2]], '#1c5a28'));
    facetStar(c, x, y, r * 1.25, r * 0.55, GOLDEN);
    medallion(c, x, y, r * 0.36, GOLDEN, INK, 0.8);
    // Minerva's head in profile on the disc
    oval(c, x + r * 0.02, y, r * 0.12, r * 0.15, GOLDEN.lo);
  },
  // Purple Heart: a purple heart in a gold border, the profile in gold, the arms over it
  ph: (c, x, y, r) => {
    const heart = (k: number) => path(`M ${x} ${y + r * k} C ${x - r * 0.4 * k} ${y + r * 0.55 * k} ${x - r * 1.05 * k} ${y + r * 0.1 * k} ${x - r * 0.95 * k} ${y - r * 0.4 * k} C ${x - r * 0.85 * k} ${y - r * 0.9 * k} ${x - r * 0.2 * k} ${y - r * 0.9 * k} ${x} ${y - r * 0.45 * k} C ${x + r * 0.2 * k} ${y - r * 0.9 * k} ${x + r * 0.85 * k} ${y - r * 0.9 * k} ${x + r * 0.95 * k} ${y - r * 0.4 * k} C ${x + r * 1.05 * k} ${y + r * 0.1 * k} ${x + r * 0.4 * k} ${y + r * 0.55 * k} ${x} ${y + r * k} Z`);
    shape(c, heart(1), GOLDEN.mid);
    within(c, heart(1), () => shape(c, [[x, y - r * 2], [x + r * 2, y - r * 2], [x + r * 2, y + r * 2], [x, y + r * 2]], GOLDEN.lo));
    shape(c, heart(1), undefined, INK, 0.8);
    shape(c, heart(0.78), '#7a2a9a');
    within(c, heart(0.78), () => shape(c, [[x + r * 0.2, y - r * 2], [x + r * 2, y - r * 2], [x + r * 2, y + r * 2], [x - r * 0.4, y + r * 2]], '#5a1a76'));
    // Washington's bust in profile: head, the queue of his wig, the coat
    const bust = path(`M ${x - r * 0.1} ${y - r * 0.38} C ${x + r * 0.1} ${y - r * 0.42} ${x + r * 0.24} ${y - r * 0.28} ${x + r * 0.2} ${y - r * 0.1} L ${x + r * 0.3} ${y} L ${x + r * 0.18} ${y + r * 0.04} L ${x + r * 0.14} ${y + r * 0.12} C ${x + r * 0.3} ${y + r * 0.16} ${x + r * 0.38} ${y + r * 0.3} ${x + r * 0.38} ${y + r * 0.44} L ${x - r * 0.34} ${y + r * 0.44} C ${x - r * 0.34} ${y + r * 0.28} ${x - r * 0.24} ${y + r * 0.16} ${x - r * 0.12} ${y + r * 0.12} L ${x - r * 0.16} ${y + r * 0.02} L ${x - r * 0.26} ${y - r * 0.02} L ${x - r * 0.2} ${y - r * 0.12} L ${x - r * 0.24} ${y - r * 0.18} C ${x - r * 0.24} ${y - r * 0.3} ${x - r * 0.18} ${y - r * 0.38} ${x - r * 0.1} ${y - r * 0.38} Z`);
    relief(c, bust, GOLDEN, r * 0.03);
    oval(c, x + r * 0.12, y - r * 0.18, r * 0.08, r * 0.1, GOLDEN.hi);
    // the coat of arms on top, green leaves either side
    for (const sx of [-1, 1]) oval(c, x + sx * r * 0.3, y - r * 0.86, r * 0.18, r * 0.08, '#2a7a3a', INK, 0.5, sx * -0.5);
    shape(c, [[x - r * 0.16, y - r * 1.02], [x + r * 0.16, y - r * 1.02], [x + r * 0.16, y - r * 0.82], [x, y - r * 0.7], [x - r * 0.16, y - r * 0.82]], '#f4f4f4', INK, 0.5);
    for (const dx of [-0.08, 0.08]) line(c, [[x + r * dx, y - r * 0.96], [x + r * dx, y - r * 0.8]], '#c81c24', r * 0.05);
  },
  // Air Medal: a compass rose, the eagle on it carrying lightning
  am: (c, x, y, r) => {
    facetStar(c, x, y, r * 0.72, r * 0.2, BRONZE, 4, -Math.PI / 4, INK, 0.6);
    facetStar(c, x, y, r * 1.15, r * 0.24, BRONZE, 4, -Math.PI / 2, INK, 0.8);
    oval(c, x, y, r * 0.3, r * 0.3, BRONZE.mid, INK, 0.6);
    eagle(c, x, y - r * 0.04, r / 70, BRONZE);
    line(c, [[x - r * 0.1, y + r * 0.08], [x + r * 0.04, y + r * 0.14], [x - r * 0.04, y + r * 0.2], [x + r * 0.1, y + r * 0.26]], GOLDEN.hi, r * 0.04);
  },
  // Europe, ours: a castle tower with its gate
  ecm: campaign((c, x, y, r) => {
    const tower: Pt[] = [[x - r * 0.3, y + r * 0.9], [x - r * 0.3, y - r * 0.32], [x - r * 0.42, y - r * 0.32], [x - r * 0.42, y - r * 0.56], [x - r * 0.26, y - r * 0.56], [x - r * 0.26, y - r * 0.44], [x - r * 0.08, y - r * 0.44], [x - r * 0.08, y - r * 0.56], [x + r * 0.08, y - r * 0.56], [x + r * 0.08, y - r * 0.44], [x + r * 0.26, y - r * 0.44], [x + r * 0.26, y - r * 0.56], [x + r * 0.42, y - r * 0.56], [x + r * 0.42, y - r * 0.32], [x + r * 0.3, y - r * 0.32], [x + r * 0.3, y + r * 0.9]];
    relief(c, tower, BRONZE, r * 0.04);
    shape(c, `M ${x - r * 0.12} ${y + r * 0.9} L ${x - r * 0.12} ${y + r * 0.3} A ${r * 0.12} ${r * 0.12} 0 0 1 ${x + r * 0.12} ${y + r * 0.3} L ${x + r * 0.12} ${y + r * 0.9} Z`, BRONZE.lo);
    box(c, x - r * 0.05, y - r * 0.15, r * 0.1, r * 0.2, BRONZE.lo);
  }),
  // Middle East, ours: a palm over the dunes
  mecm: campaign((c, x, y, r) => {
    relief(c, [[x - r, y + r * 0.5], [x - r * 0.3, y + r * 0.3], [x + r * 0.2, y + r * 0.45], [x + r, y + r * 0.25], [x + r, y + r], [x - r, y + r]], BRONZE, r * 0.04);
    relief(c, [[x - r * 0.06, y + r * 0.4], [x - r * 0.02, y - r * 0.3], [x + r * 0.06, y - r * 0.3], [x + r * 0.06, y + r * 0.4]], BRONZE, r * 0.03);
    for (const a of [-2.7, -2.1, -1.2, -0.6, 0.1]) {
      const ex = x + Math.cos(a) * r * 0.45, ey = y - r * 0.32 + Math.sin(a) * r * 0.3 + r * 0.12;
      relief(c, [[x, y - r * 0.34], [ex, ey], [x + (ex - x) * 0.5, y - r * 0.38 + (ey - y + r * 0.34) * 0.3]], BRONZE, r * 0.025);
    }
  }),
  // Southeast Asia: jungle ridges, the sun over them
  seacm: campaign((c, x, y, r) => {
    oval(c, x + r * 0.35, y - r * 0.35, r * 0.16, r * 0.16, BRONZE.hi);
    relief(c, [[x - r, y + r * 0.2], [x - r * 0.5, y - r * 0.3], [x - r * 0.15, y + r * 0.05], [x + r * 0.2, y - r * 0.15], [x + r, y + r * 0.3], [x + r, y + r], [x - r, y + r]], BRONZE, r * 0.04);
    relief(c, [[x - r, y + r * 0.55], [x - r * 0.3, y + r * 0.25], [x + r * 0.3, y + r * 0.5], [x + r, y + r * 0.35], [x + r, y + r], [x - r, y + r]], BRONZE, r * 0.04);
  }),
  // Central America, ours: a volcano and its smoke
  cacm: campaign((c, x, y, r) => {
    for (const [dx, dy, s] of [[0.02, -0.5, 0.1], [0.14, -0.66, 0.13], [0.3, -0.8, 0.15]]) oval(c, x + r * dx, y + r * dy, r * s, r * s * 0.8, BRONZE.hi);
    relief(c, [[x - r, y + r * 0.6], [x - r * 0.2, y - r * 0.3], [x + r * 0.15, y - r * 0.3], [x + r, y + r * 0.6], [x + r, y + r], [x - r, y + r]], BRONZE, r * 0.04);
    shape(c, [[x - r * 0.2, y - r * 0.3], [x + r * 0.15, y - r * 0.3], [x + r * 0.05, y - r * 0.2], [x - r * 0.1, y - r * 0.2]], BRONZE.lo);
  }),
};

/** Rank insignia, about 18 x 12 logical pixels: metal pins lit from the upper left, cloth chevrons. */
export function drawInsignia(g: Gfx, b: Box, rank: number) {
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
        at(c, 52, cy + 3, 0, h / 26, () => shape(c, EAGLE, 'rgba(0,0,0,0.3)'));
        eagle(c, 50, cy, h / 26, SILVERY);
        at(c, 50, cy, 0, h / 26, () => shape(c, EAGLE, undefined, INK, 0.5));
    }
  }, false);
}
