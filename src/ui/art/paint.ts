// Small painting kit for the menu pictures (icons, portraits, patches, medals), in a flat
// style: solid colours, shading as hard-edged shapes in a darker or lighter tone, thin dark
// outlines and hard offset shadows, like the boxes on the screens. No gradients, no blur.
// Shapes live in a space where a unit is as wide as it is tall on screen, so circles come
// out round without correction.

import { PIXEL_ASPECT, type Gfx } from '../gfx';
import type { Box } from '../widgets';
import { grid, pixelsPerUnit } from './pixel';

export type Ctx = CanvasRenderingContext2D;
export type Pt = [number, number];
export type Shape = Pt[] | string | Path2D;
/** Three tones of one colour: lit, base and shaded. */
export type Tones = { hi: string; mid: string; lo: string };

const TAU = Math.PI * 2;

/** The outline colour of every picture. */
export const INK = '#141414';

/**
 * Paint inside a box, clipped to it. The box is 100 units across and `h` units down, where `h`
 * is whatever its shape on screen makes it (a 28 x 19 tile is about 81 units tall).
 */
export function scene(g: Gfx, b: Box, draw: (c: Ctx, h: number) => void, clip = true) {
  const c = g.ctx;
  const s = b.w / 100;
  c.save();
  if (clip) {
    c.beginPath();
    c.rect(b.x, b.y, b.w, b.h);
    c.clip();
  }
  c.translate(b.x, b.y);
  c.scale(s, s / PIXEL_ASPECT);
  draw(c, (b.h * PIXEL_ASPECT) / s);
  c.restore();
}

export function path(s: Shape): Path2D {
  if (s instanceof Path2D) return s;
  if (typeof s === 'string') return new Path2D(s);
  const p = new Path2D();
  s.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}

/**
 * A line's width once baked to pixels (pixel.ts): one meant to be seen, from half a pixel up, is
 * drawn a whole pixel wide, as a thinner one only comes out as a grey smudge.
 */
function weight(c: Ctx, width: number): number {
  const px = width * pixelsPerUnit(c);
  return px >= 0.45 && px < 1 ? width / px : width;
}

/** Fill and/or outline a polygon, an SVG path string or a Path2D. */
export function shape(c: Ctx, s: Shape, fill?: string, edge?: string, width = 1) {
  const p = path(s);
  if (fill) {
    c.fillStyle = fill;
    c.fill(p);
  }
  if (edge) {
    c.strokeStyle = edge;
    c.lineWidth = weight(c, width);
    c.lineJoin = 'round';
    c.stroke(p);
  }
}

export function ellipse(x: number, y: number, rx: number, ry: number, rot = 0): Path2D {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, rot, 0, TAU);
  return p;
}

export function oval(c: Ctx, x: number, y: number, rx: number, ry: number, fill?: string, edge?: string, width = 1, rot = 0) {
  shape(c, ellipse(x, y, rx, ry, rot), fill, edge, width);
}

/** An open line through the points, round ends. A level or upright one is baked onto whole pixels. */
export function line(c: Ctx, pts: Pt[], color: string, width = 1) {
  const m = pts.length === 2 ? grid(c) : null;
  if (m) {
    const [[x0, y0], [x1, y1]] = pts;
    const across = y0 === y1, k = across ? m.sy : m.sx;
    const px = Math.abs(width * k);
    if ((across || x0 === x1) && px >= 0.45) {
      const n = Math.max(1, Math.round(px)), o = across ? m.oy : m.ox;
      const a = (Math.round((across ? y0 : x0) * k + o - n / 2) - o) / k, t = n / k;
      c.fillStyle = color;
      if (across) c.fillRect(Math.min(x0, x1), a, Math.abs(x1 - x0), t);
      else c.fillRect(a, Math.min(y0, y1), t, Math.abs(y1 - y0));
      return;
    }
  }
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.strokeStyle = color;
  c.lineWidth = weight(c, width);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke();
}

/** A box, its corners rounded by `r`. Baked, its sides and its outline fall on whole pixels. */
export function box(c: Ctx, x: number, y: number, w: number, h: number, fill: string | undefined, r = 0, edge?: string, width = 1) {
  const m = grid(c);
  if (m && Math.abs(w * m.sx) >= 0.5 && Math.abs(h * m.sy) >= 0.5) {
    const side = (v: number, n: number, k: number, o: number): [number, number] => {
      const a = Math.round(v * k + o), len = Math.round((v + n) * k + o) - a;
      return [(a - o) / k, (len || Math.sign(n * k)) / k];
    };
    [x, w] = side(x, w, m.sx, m.ox);
    [y, h] = side(y, h, m.sy, m.oy);
    const px = Math.abs(width * m.sx);
    if (edge && px >= 0.45) {
      // the outline as a box of its own under the fill, or a frame when there is none
      const n = Math.max(1, Math.round(px)), ex = n / Math.abs(m.sx), ey = n / Math.abs(m.sy);
      const p = new Path2D();
      if (r) p.roundRect(x, y, w, h, r);
      else p.rect(x, y, w, h);
      const inner = new Path2D();
      if (r > ex) inner.roundRect(x + ex, y + ey, w - ex * 2, h - ey * 2, r - ex);
      else inner.rect(x + ex, y + ey, w - ex * 2, h - ey * 2);
      if (fill) {
        shape(c, p, edge);
        shape(c, inner, fill);
      } else {
        p.addPath(inner);
        c.fillStyle = edge;
        c.fill(p, 'evenodd');
      }
      return;
    }
  }
  const p = new Path2D();
  if (r) p.roundRect(x, y, w, h, r);
  else p.rect(x, y, w, h);
  shape(c, p, fill, edge, width);
}

/** Run `fn` with drawing clipped to the shape: how a shade or a light falls on one part only. */
export function within(c: Ctx, s: Shape, fn: () => void) {
  c.save();
  c.clip(path(s));
  fn();
  c.restore();
}

/** Run `fn` moved to (x, y), turned by `rot` radians and scaled by `k`. */
export function at(c: Ctx, x: number, y: number, rot: number, k: number, fn: () => void) {
  c.save();
  c.translate(x, y);
  if (rot) c.rotate(rot);
  if (k !== 1) c.scale(k, k);
  fn();
  c.restore();
}

/** A hard shadow: the shape filled in one flat colour, moved by (dx, dy). */
export function drop(c: Ctx, s: Shape, dx: number, dy: number, color = 'rgba(0,0,0,0.3)') {
  c.save();
  c.translate(dx, dy);
  shape(c, s, color);
  c.restore();
}

/** Horizontal bands of flat colour from the top: [fraction of h where the band starts, colour]. */
export function bands(c: Ctx, w: number, h: number, stops: [number, string][]) {
  const m = grid(c);
  const snap = (y: number) => (m ? (Math.round(y * m.sy + m.oy) - m.oy) / m.sy : y);
  stops.forEach(([t, col], i) => {
    const y0 = snap(t * h), y1 = snap((stops[i + 1]?.[0] ?? 1) * h);
    // overlap a hair so no seam shows between bands
    c.fillStyle = col;
    c.fillRect(0, y0, w, y1 - y0 + 0.3);
  });
}

/** Points of a star round (x, y): `n` tips at radius `r`, valleys at `ri`, the first tip at `rot`. */
export function starPts(x: number, y: number, r: number, ri: number, n = 5, rot = -Math.PI / 2): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i * Math.PI) / n, rr = i % 2 ? ri : r;
    pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
  }
  return pts;
}

/** The tone a facet facing `ang` takes under light from the upper left. */
function lit(t: Tones, ang: number): string {
  const d = Math.cos(ang - (-3 * Math.PI) / 4);
  return d > 0.35 ? t.hi : d < -0.35 ? t.lo : t.mid;
}

/**
 * A star struck in metal: every point split down its ridge into two flat facets, each lit or
 * shaded by which way it faces. Light comes from the upper left.
 */
export function facetStar(c: Ctx, x: number, y: number, r: number, ri: number, t: Tones, n = 5, rot = -Math.PI / 2, edge = INK, width = 1) {
  const pts = starPts(x, y, r, ri, n, rot);
  for (let i = 0; i < n * 2; i += 2) {
    const tip = pts[i], left = pts[(i + n * 2 - 1) % (n * 2)], right = pts[i + 1];
    const a = rot + (i * Math.PI) / n;
    shape(c, [[x, y], left, tip], lit(t, a - Math.PI / 2 / n * 1.6));
    shape(c, [[x, y], tip, right], lit(t, a + Math.PI / 2 / n * 1.6));
  }
  shape(c, pts, undefined, edge, width);
}

/** A disc of struck metal: a rim, a face with a lit crescent at the upper left and a shaded one at the lower right. */
export function medallion(c: Ctx, x: number, y: number, r: number, t: Tones, edge = INK, width = 1) {
  oval(c, x, y, r, r, t.lo);
  oval(c, x, y, r * 0.84, r * 0.84, t.mid);
  within(c, ellipse(x, y, r * 0.84, r * 0.84), () => {
    oval(c, x - r * 0.16, y - r * 0.16, r * 0.84, r * 0.84, t.hi);
    oval(c, x - r * 0.06, y - r * 0.06, r * 0.84, r * 0.84, t.mid);
  });
  // the rim catches the light on the far side
  within(c, ellipse(x, y, r, r), () => oval(c, x + r * 0.12, y + r * 0.12, r, r, undefined, t.hi, r * 0.05));
  oval(c, x, y, r, r, undefined, edge, width);
}

/** Something raised on a struck face: its shadow down-right, its lit edge up-left, then itself. */
export function relief(c: Ctx, s: Shape, t: Tones, d = 1) {
  const k = pixelsPerUnit(c);
  if (k > 0 && d * k < 1) {
    // no room for a lit edge: a bright figure with a shadow one pixel off it
    drop(c, s, 1 / k, 1 / k, t.lo);
    shape(c, s, t.hi);
    return;
  }
  drop(c, s, d, d, t.lo);
  drop(c, s, -d * 0.6, -d * 0.6, t.hi);
  shape(c, s, t.mid);
}

/** Letters set round a circle centred at (cx, cy), upright to it, centred on the angle `mid`. */
export function arcText(c: Ctx, text: string, cx: number, cy: number, r: number, mid: number, font: string, color: string, below = false) {
  // too small to read as pixels: a broken line where the words are, as lettering is hinted at
  const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  const k = pixelsPerUnit(c);
  if (k > 0 && size * k < 4.5) {
    c.save();
    c.font = font;
    const half = c.measureText(text).width / 2 / r;
    c.beginPath();
    c.arc(cx, cy, r, mid - half, mid + half);
    c.setLineDash([2 / k, 1 / k]);
    c.strokeStyle = color;
    c.lineWidth = 1.4 / k;
    c.stroke();
    c.restore();
    return;
  }
  c.save();
  c.font = font;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const widths = [...text].map((ch) => c.measureText(ch).width);
  const total = widths.reduce((a, w) => a + w, 0);
  // along the top of a circle the letters run clockwise; along the bottom, anticlockwise
  const dir = below ? -1 : 1;
  let a = mid - (dir * total) / 2 / r;
  [...text].forEach((ch, i) => {
    const step = widths[i] / r;
    const m = a + (dir * step) / 2;
    c.save();
    c.translate(cx + Math.cos(m) * r, cy + Math.sin(m) * r);
    c.rotate(m + (below ? -Math.PI / 2 : Math.PI / 2));
    c.fillText(ch, 0, 0);
    c.restore();
    a += dir * step;
  });
  c.restore();
}
