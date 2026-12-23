// The menu pictures and the intro in pixels, so they sit with the 1989 screens round them. A
// picture is drawn as usual, in vector, and brought down to ART_PX pixels per logical pixel (2:
// the Amiga's hi-res, finer than the 320 x 200 screen but still plainly pixels). Each pixel takes
// the average of what it covers, so edges are softened with in-between tones the way the artists
// of the time did it by hand; picking one colour per pixel instead breaks thin lines into dots.
//
// Pictures are baked once and kept by a key their caller names. What moves (the intro) is built
// from such sprites, placed on whole pixels only: an outline worked out again at every fraction
// of a pixel crawls.
//
// The pixels are shown all the same size. The screen is seldom a whole number of times the art
// grid, so they are scaled up with hard edges past it first, then smoothly down to fit.

import { Gfx, H, W } from '../gfx';
import type { Box } from '../widgets';

/** Pixels per logical pixel across and down (1.2 times taller than wide on screen, as the Amiga's). */
let ART_PX = 2;

/** 0 draws the pictures smooth, as vector; 1 is the 320 x 200 grid itself; 2 the default. */
export function setArtPixels(n: number) {
  if (n === ART_PX) return;
  ART_PX = n;
  cache.clear();
}

interface Baked<T> {
  canvas: HTMLCanvasElement;
  result: T;
}

const cache = new Map<string, Baked<unknown>>();
const CACHE_MAX = 200;
/** Inside a bake, pictures within the picture draw straight onto it. */
let baking = false;

type Ctx = CanvasRenderingContext2D;

function context(w: number, h: number): Ctx {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d')!;
}

/** Working canvases, grown as needed: the large drawing, its half size, and the blown-up pixels. */
const scratch: (Ctx | undefined)[] = [];

function work(i: number, w: number, h: number): Ctx {
  // clear all round as well: scaling down reaches a little past the picture's edge
  const fw = w + 8, fh = h + 8;
  let c = scratch[i];
  if (!c) c = scratch[i] = context(fw, fh);
  if (c.canvas.width < fw || c.canvas.height < fh) {
    const nw = Math.max(c.canvas.width, fw), nh = Math.max(c.canvas.height, fh);
    c.canvas.width = nw;
    c.canvas.height = nh;
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, fw, fh);
  return c;
}

/** Whether pictures for this canvas are drawn in pixels: not in retro mode, where the screen is no finer than the art. */
function pixelated(g: Gfx): boolean {
  return !baking && ART_PX > 0 && typeof document !== 'undefined' && g.ctx.getTransform().a >= ART_PX * 1.5;
}

/** How many times the size pictures are baked at. */
const OVER = 4;

/**
 * The pixel grid under a canvas while a picture is baked, for drawing that lines up with it:
 * the transform, in pixels. Null when drawing smooth, or turned so nothing can line up.
 */
export interface Grid {
  /** Pixels per unit across and down, and where the origin is. */
  sx: number;
  sy: number;
  ox: number;
  oy: number;
}

export function grid(c: Ctx): Grid | null {
  if (!baking) return null;
  const t = c.getTransform();
  if (Math.abs(t.b) > 1e-6 || Math.abs(t.c) > 1e-6) return null;
  return { sx: t.a / OVER, sy: t.d / OVER, ox: t.e / OVER, oy: t.f / OVER };
}

/** Pixels a length of one unit covers while a picture is baked, turned or not; 0 when drawing smooth. */
export function pixelsPerUnit(c: Ctx): number {
  if (!baking) return 0;
  const t = c.getTransform();
  return Math.hypot(t.a, t.b) / OVER;
}

/** Whether a detail `size` units across still shows: always when smooth, from one pixel when baked. */
export function shows(c: Ctx, size: number): boolean {
  const k = pixelsPerUnit(c);
  return k === 0 || size * k >= 1;
}

/** Draw at four times the size, then halve twice: each halving averages every 2 x 2 exactly. */
function bake<T>(pw: number, ph: number, x0: number, y0: number, draw: (g: Gfx) => T): Baked<T> {
  const big = work(0, pw * OVER, ph * OVER);
  const k = ART_PX * OVER;
  big.save();
  big.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  baking = true;
  let result: T;
  try {
    result = draw(new Gfx(big));
  } finally {
    baking = false;
    big.restore();
  }
  const half = work(1, pw * 2, ph * 2);
  half.imageSmoothingEnabled = true;
  half.drawImage(big.canvas, 0, 0, pw * OVER, ph * OVER, 0, 0, pw * 2, ph * 2);
  const out = context(pw, ph);
  out.imageSmoothingEnabled = true;
  out.drawImage(half.canvas, 0, 0, pw * 2, ph * 2, 0, 0, pw, ph);
  return { canvas: out.canvas, result };
}

/** The baked picture for `key`, made on first use; `x0`, `y0` is its corner in logical pixels. */
function baked<T>(key: string, x0: number, y0: number, w: number, h: number, draw: (g: Gfx) => T): Baked<T> {
  const pw = Math.max(1, Math.ceil(w * ART_PX)), ph = Math.max(1, Math.ceil(h * ART_PX));
  const id = `${key}|${pw}x${ph}`;
  let b = cache.get(id) as Baked<T> | undefined;
  if (b) {
    // the one used last goes last, so the oldest is dropped first
    cache.delete(id);
  } else {
    b = bake(pw, ph, x0, y0, draw);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  }
  cache.set(id, b);
  return b;
}

/** Show an art canvas with its corner at (x0, y0) logical, every pixel the same size. */
function show(g: Gfx, art: HTMLCanvasElement, x0: number, y0: number) {
  const c = g.ctx;
  const t = c.getTransform();
  const pw = art.width, ph = art.height;
  const kx = Math.ceil(t.a / ART_PX - 0.01), ky = Math.ceil(t.d / ART_PX - 0.01);
  const up = work(2, pw * kx, ph * ky);
  up.imageSmoothingEnabled = false;
  up.drawImage(art, 0, 0, pw * kx, ph * ky);
  c.save();
  c.imageSmoothingEnabled = true;
  c.drawImage(up.canvas, 0, 0, pw * kx, ph * ky, x0, y0, pw / ART_PX, ph / ART_PX);
  c.restore();
}

/**
 * Draw `draw` into box `b` in pixels. `draw` gets a Gfx in the same logical coordinates as `g`.
 * `key` names what is drawn, with every argument that changes it. `pad` widens the area for
 * pictures that spill over their box (shadows, unclipped art).
 */
export function pixelArt<T>(g: Gfx, b: Box, key: string, draw: (g: Gfx) => T, pad = 0): T {
  if (!pixelated(g)) return draw(g);
  const x0 = b.x - pad, y0 = b.y - pad;
  // what a picture returns (click boxes) is in screen coordinates, so its place is part of the key
  const p = baked(`${key}@${x0},${y0}`, x0, y0, b.w + pad * 2, b.h + pad * 2, draw);
  show(g, p.canvas, x0, y0);
  return p.result;
}

/** A moving picture under construction: sprites on whole pixels, and live drawing between them. */
export interface Stage {
  /** Draws straight onto the picture, in logical coordinates. */
  readonly g: Gfx;
  /** A coordinate moved to the nearest whole pixel. */
  snap(v: number): number;
  /** A part that keeps its shape: `draw` paints it inside `b` once, then it is moved by (dx, dy). */
  sprite(key: string, b: Box, draw: (g: Gfx) => void, dx?: number, dy?: number): void;
}

/** Room round the screen, logical pixels, for a picture that is shaken. */
const MARGIN = 8;
let stage: Ctx | null = null;

/** Build a full-screen picture on the art grid and show it. */
export function pixelStage(g: Gfx, build: (s: Stage) => void) {
  if (!pixelated(g)) {
    build({
      g,
      snap: (v) => v,
      sprite(_key, _b, draw, dx = 0, dy = 0) {
        g.ctx.save();
        g.ctx.translate(dx, dy);
        draw(g);
        g.ctx.restore();
      },
    });
    return;
  }
  const w = (W + MARGIN * 2) * ART_PX, h = (H + MARGIN * 2) * ART_PX;
  if (!stage || stage.canvas.width !== w || stage.canvas.height !== h) stage = context(w, h);
  const c = stage;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  c.setTransform(ART_PX, 0, 0, ART_PX, MARGIN * ART_PX, MARGIN * ART_PX);
  const snap = (v: number) => Math.round(v * ART_PX) / ART_PX;
  build({
    g: new Gfx(c),
    snap,
    sprite(key, b, draw, dx = 0, dy = 0) {
      const p = baked(key, b.x, b.y, b.w, b.h, draw);
      c.imageSmoothingEnabled = false;
      c.drawImage(p.canvas, snap(b.x + dx), snap(b.y + dy), p.canvas.width / ART_PX, p.canvas.height / ART_PX);
    },
  });
  show(g, c.canvas, -MARGIN, -MARGIN);
}
