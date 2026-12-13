// Small painting kit for the menu pictures (icons, portraits): gradients and shapes in a space
// where a unit is as wide as it is tall on screen, so circles come out round without correction.

import { PIXEL_ASPECT, type Gfx } from '../gfx';
import type { Box } from '../widgets';

export type Ctx = CanvasRenderingContext2D;
export type Fill = string | CanvasGradient;
export type Pt = [number, number];

const TAU = Math.PI * 2;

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

export function lin(c: Ctx, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]): CanvasGradient {
  const gr = c.createLinearGradient(x0, y0, x1, y1);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  return gr;
}

/** Radial gradient round (x, y) out to `r`, lit from (fx, fy). */
export function rad(c: Ctx, x: number, y: number, r: number, stops: [number, string][], fx = x, fy = y): CanvasGradient {
  const gr = c.createRadialGradient(fx, fy, 0, x, y, r);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  return gr;
}

function polyPath(pts: Pt[]): Path2D {
  const p = new Path2D();
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}

/** Fill and/or outline a polygon, an SVG path string or a Path2D. */
export function shape(c: Ctx, s: Pt[] | string | Path2D, fill?: Fill, edge?: string, width = 1) {
  const p = typeof s === 'string' ? new Path2D(s) : s instanceof Path2D ? s : polyPath(s);
  if (fill) {
    c.fillStyle = fill;
    c.fill(p);
  }
  if (edge) {
    c.strokeStyle = edge;
    c.lineWidth = width;
    c.lineJoin = 'round';
    c.stroke(p);
  }
}

export function oval(c: Ctx, x: number, y: number, rx: number, ry: number, fill?: Fill, edge?: string, width = 1, rot = 0) {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, rot, 0, TAU);
  shape(c, p, fill, edge, width);
}

/** An open line through the points, round ends. */
export function line(c: Ctx, pts: Pt[], color: Fill, width = 1) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke();
}

export function box(c: Ctx, x: number, y: number, w: number, h: number, fill: Fill, r = 0) {
  c.beginPath();
  if (r) c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
  c.fillStyle = fill;
  c.fill();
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

/** A soft drop shadow for what is drawn in `fn`, offset by (dx, dy) units. */
export function shadowed(c: Ctx, dx: number, dy: number, blur: number, color: string, fn: () => void) {
  // shadows are measured in canvas pixels, whatever the transform: scale them by hand
  const m = c.getTransform();
  const k = Math.hypot(m.a, m.b);
  c.save();
  c.shadowColor = color;
  c.shadowBlur = blur * k;
  c.shadowOffsetX = dx * k;
  c.shadowOffsetY = dy * k;
  fn();
  c.restore();
}
