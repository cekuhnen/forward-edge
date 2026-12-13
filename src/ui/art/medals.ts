// Decorations and rank insignia, drawn by us. Ribbon stripes follow the public US designs,
// simplified; pendants are small shapes.

import type { Medal } from '../../sim/career';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';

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

const BRONZE = '#c08838', BRONZE_HI = '#f0c060', GOLD = '#f0c830', SILVER = '#d8d8e0';

function stripes(g: Gfx, x: number, y: number, w: number, h: number, s: Stripes) {
  const total = s.reduce((a, [, n]) => a + n, 0);
  let cx = x;
  for (const [c, n] of s) {
    const sw = (n / total) * w;
    g.rect(cx, y, sw + 0.05, h, c);
    cx += sw;
  }
}

/** A ribbon bar as worn on the chest. */
export function drawRibbon(g: Gfx, b: Box, m: Medal) {
  stripes(g, b.x, b.y, b.w, b.h, RIBBONS[m]);
  g.frame(b.x, b.y, b.w, b.h, 'rgba(0,0,0,0.5)', 0.5);
}

function star(g: Gfx, cx: number, cy: number, r: number, fill: string) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push([cx + Math.cos(a) * rr, cy + (Math.sin(a) * rr) / 1.2]);
  }
  g.poly(pts, fill);
}

/** Medal hanging from its ribbon, filling the box (about 1 wide : 2 tall). */
export function drawMedal(g: Gfx, b: Box, m: Medal) {
  const rw = b.w * 0.8, rh = b.h * 0.42;
  const rx = b.x + (b.w - rw) / 2;
  if (m === 'moh') {
    // neck ribbon with white stars
    g.poly([[rx, b.y], [rx + rw, b.y], [rx + rw * 0.62, b.y + rh], [rx + rw * 0.38, b.y + rh]], LB);
    for (const [u, v] of [[0.3, 0.2], [0.5, 0.3], [0.7, 0.2]]) star(g, rx + rw * u, b.y + rh * v, 1.4, WH);
  } else {
    stripes(g, rx, b.y, rw, rh, RIBBONS[m]);
    g.poly([[rx, b.y + rh], [rx + rw / 2, b.y + rh + 3], [rx + rw, b.y + rh]], RIBBONS[m][0][0]);
  }
  const r = Math.min(b.w * 0.42, (b.h - rh) * 0.5);
  // the pendant hangs from the ring, however tall the box
  const cx = b.x + b.w / 2, cy = b.y + rh + Math.min((b.h - rh) * 0.52, 3 + r);
  g.rect(cx - 1, b.y + rh, 2, 4, GOLD); // ring
  switch (m) {
    case 'nds':
    case 'acm':
      g.circle(cx, cy, r, BRONZE, '#805020', 0.8);
      g.circle(cx, cy, r * 0.7, BRONZE_HI);
      g.poly([[cx - r * 0.5, cy], [cx, cy - r * 0.4], [cx + r * 0.5, cy], [cx, cy + r * 0.3]], BRONZE);
      break;
    case 'bsm':
      star(g, cx, cy, r * 1.2, BRONZE);
      star(g, cx, cy, r * 0.45, BRONZE_HI);
      break;
    case 'ss':
      star(g, cx, cy, r * 1.2, GOLD);
      star(g, cx, cy, r * 0.5, SILVER);
      break;
    case 'dsc':
      g.rect(cx - r * 0.3, cy - r, r * 0.6, r * 2 / 1.2, BRONZE);
      g.rect(cx - r, cy - r * 0.25, r * 2, r * 0.5, BRONZE);
      g.circle(cx, cy, r * 0.45, BRONZE_HI);
      break;
    case 'moh':
      star(g, cx, cy, r * 1.25, GOLD);
      g.circle(cx, cy, r * 0.35, '#2a7a3a');
      break;
    case 'am':
      // compass rose: two crossed diamonds
      g.poly([[cx, cy - r * 1.1], [cx + r * 0.3, cy], [cx, cy + r * 1.1 / 1.2], [cx - r * 0.3, cy]], BRONZE);
      g.poly([[cx - r * 1.1, cy], [cx, cy - r * 0.25], [cx + r * 1.1, cy], [cx, cy + r * 0.25]], BRONZE);
      g.circle(cx, cy, r * 0.35, BRONZE_HI);
      break;
    case 'ecm':
      g.circle(cx, cy, r, BRONZE, '#805020', 0.8);
      g.rect(cx - r * 0.25, cy - r * 0.6, r * 0.5, r * 1.0, BRONZE_HI); // a tower
      g.rect(cx - r * 0.45, cy - r * 0.7, r * 0.9, r * 0.2, BRONZE_HI);
      break;
    case 'mecm':
      g.circle(cx, cy, r, BRONZE, '#805020', 0.8);
      g.rect(cx - r * 0.06, cy - r * 0.3, r * 0.12, r * 0.9, BRONZE_HI); // a palm
      g.poly([[cx - r * 0.6, cy - r * 0.1], [cx, cy - r * 0.6], [cx + r * 0.6, cy - r * 0.1], [cx, cy - r * 0.35]], BRONZE_HI);
      break;
    case 'cacm':
      g.circle(cx, cy, r, BRONZE, '#805020', 0.8);
      g.poly([[cx - r * 0.65, cy + r * 0.4], [cx - r * 0.15, cy - r * 0.35], [cx + r * 0.15, cy - r * 0.35], [cx + r * 0.65, cy + r * 0.4]], BRONZE_HI); // volcano
      g.circle(cx, cy - r * 0.6, r * 0.12, BRONZE_HI); // its smoke
      break;
    case 'seacm':
      g.circle(cx, cy, r, BRONZE, '#805020', 0.8);
      g.poly([[cx - r * 0.6, cy + r * 0.35], [cx - r * 0.1, cy - r * 0.5], [cx + r * 0.15, cy - r * 0.1], [cx + r * 0.35, cy - r * 0.35], [cx + r * 0.6, cy + r * 0.35]], BRONZE_HI); // ridges
      break;
    case 'ph':
      g.poly([[cx, cy + r * 0.8], [cx - r, cy - r * 0.1], [cx - r * 0.6, cy - r * 0.7], [cx, cy - r * 0.3], [cx + r * 0.6, cy - r * 0.7], [cx + r, cy - r * 0.1]], P);
      g.circle(cx, cy - r * 0.05, r * 0.3, GOLD);
      break;
  }
}

/** Rank insignia, about 18 x 12 logical pixels. */
export function drawInsignia(g: Gfx, b: Box, rank: number) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const bar = (x: number, w: number, c: string) => {
    g.rect(x, cy - b.h * 0.18, w, b.h * 0.36, c);
    g.frame(x, cy - b.h * 0.18, w, b.h * 0.36, 'rgba(0,0,0,0.4)', 0.5);
  };
  const leaf = (c: string) => {
    g.poly([[cx, b.y], [cx + b.w * 0.3, cy - 1], [cx + b.w * 0.18, b.y + b.h * 0.85], [cx, b.y + b.h], [cx - b.w * 0.18, b.y + b.h * 0.85], [cx - b.w * 0.3, cy - 1]], c);
    g.line(cx, b.y + 2, cx, b.y + b.h, 'rgba(0,0,0,0.4)', 0.6);
  };
  switch (rank) {
    case 0: // sergeant: three chevrons
      for (let i = 0; i < 3; i++) {
        const y = b.y + 1 + i * b.h * 0.28;
        g.polyline([[b.x + 2, y + b.h * 0.3], [cx, y], [b.x + b.w - 2, y + b.h * 0.3]], Y, 1.6);
      }
      break;
    case 1: // warrant officer: silver bar with a black square
      bar(b.x + 1, b.w - 2, SILVER);
      g.rect(cx - b.w * 0.12, cy - b.h * 0.12, b.w * 0.24, b.h * 0.24, '#101010');
      break;
    case 2:
      bar(b.x + b.w * 0.3, b.w * 0.4, GOLD);
      break;
    case 3:
      bar(b.x + b.w * 0.3, b.w * 0.4, SILVER);
      break;
    case 4:
      bar(b.x + b.w * 0.18, b.w * 0.24, SILVER);
      bar(b.x + b.w * 0.58, b.w * 0.24, SILVER);
      break;
    case 5:
      leaf(GOLD);
      break;
    case 6:
      leaf(SILVER);
      break;
    default: // colonel: eagle
      g.poly([[b.x, b.y + 2], [cx - 2, cy], [cx, b.y + 1], [cx + 2, cy], [b.x + b.w, b.y + 2], [cx + 3, b.y + b.h], [cx - 3, b.y + b.h]], SILVER);
      g.circle(cx, b.y + 2, 1.6, SILVER);
  }
}
