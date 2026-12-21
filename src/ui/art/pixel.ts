// The menu pictures in hard pixels, so they sit with the 1989 screens round them. A picture is
// drawn as usual, in vector, onto a small canvas at ART_PX pixels per logical pixel (2: the
// Amiga's hi-res, finer than the 320 x 200 screen but still plainly pixels), sampled SS x SS
// times per pixel. Each pixel then takes one colour from its samples, never a blend: the one
// covering most of it, with dark colours counted heavier so a thin outline or an eye stays in.
// The result is scaled up with hard edges. Pictures are cached by a key their caller names.

import { Gfx } from '../gfx';
import type { Box } from '../widgets';

/** Pixels per logical pixel across and down (1.2 times taller than wide on screen, as the Amiga's). */
let ART_PX = 2;
/** Samples per pixel along each side. */
const SS = 4;

/** 0 draws the pictures smooth, as vector; 1 is the 320 x 200 grid itself; 2 the default. */
export function setArtPixels(n: number) {
  if (n === ART_PX) return;
  ART_PX = n;
  cache.clear();
}

export function artPixels(): number {
  return ART_PX;
}

interface Baked<T> {
  canvas: HTMLCanvasElement;
  result: T;
}

const cache = new Map<string, Baked<unknown>>();
const CACHE_MAX = 400;
let work: CanvasRenderingContext2D | null = null;
/** Inside a bake, pictures within the picture draw straight onto it. */
let baking = false;

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Draw `draw` into box `b` in hard pixels. `draw` gets a Gfx in the same logical coordinates as
 * `g`. `key` names what is drawn (with every argument that changes it); null bakes it afresh each
 * time. `pad` widens the area for pictures that spill over their box (shadows, unclipped art).
 * `ss` lowers the samples per pixel side for pictures baked every frame (the intro): 2 is four
 * times cheaper than the 4 of the menu pictures, a little less sure of thin lines.
 * Where the screen is no finer than the art grid (retro mode) the picture is drawn straight.
 */
export function pixelArt<T>(g: Gfx, b: Box, key: string | null, draw: (g: Gfx) => T, pad = 0, ss = SS): T {
  const scale = g.ctx.getTransform().a;
  if (baking || ART_PX <= 0 || typeof document === 'undefined' || scale < ART_PX * 1.5) return draw(g);
  const x0 = b.x - pad, y0 = b.y - pad;
  const pw = Math.max(1, Math.ceil((b.w + pad * 2) * ART_PX));
  const ph = Math.max(1, Math.ceil((b.h + pad * 2) * ART_PX));
  const id = key === null ? null : `${key}|${pw}x${ph}|${ss}|${(x0 % 1).toFixed(2)},${(y0 % 1).toFixed(2)}`;
  let baked = id === null ? undefined : (cache.get(id) as Baked<T> | undefined);
  if (!baked) {
    baked = bake(pw, ph, x0, y0, draw, Math.max(1, Math.min(SS, Math.round(ss))), id === null);
    if (id !== null) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(id, baked);
    }
  }
  const c = g.ctx;
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(baked.canvas, x0, y0, pw / ART_PX, ph / ART_PX);
  c.restore();
  return baked.result;
}

/** Where a picture baked afresh each time lands; it is drawn out at once, so one serves them all. */
let scratch: HTMLCanvasElement | null = null;

function bake<T>(pw: number, ph: number, x0: number, y0: number, draw: (g: Gfx) => T, ss: number, once: boolean): Baked<T> {
  const sw = pw * ss, sh = ph * ss;
  if (!work) work = canvas(sw, sh).getContext('2d', { willReadFrequently: true });
  const w = work!;
  if (w.canvas.width < sw || w.canvas.height < sh) {
    w.canvas.width = Math.max(w.canvas.width, sw);
    w.canvas.height = Math.max(w.canvas.height, sh);
  }
  w.setTransform(1, 0, 0, 1, 0, 0);
  w.clearRect(0, 0, sw, sh);
  const k = ART_PX * ss;
  w.save();
  w.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  baking = true;
  let result: T;
  try {
    result = draw(new Gfx(w));
  } finally {
    baking = false;
    w.restore();
  }
  const src = w.getImageData(0, 0, sw, sh).data;
  let out: HTMLCanvasElement;
  if (once) {
    if (!scratch || scratch.width !== pw || scratch.height !== ph) scratch = canvas(pw, ph);
    out = scratch;
  } else out = canvas(pw, ph);
  const o = out.getContext('2d')!;
  const img = o.createImageData(pw, ph);
  if (ss === 2) quantize2(src, sw, img.data, pw, ph);
  else quantize(src, sw, img.data, pw, ph, ss);
  o.putImageData(img, 0, 0);
  return { canvas: out, result };
}

/** Samples per pixel, and the colours found among them. */
const N = SS * SS;
const keys = new Int32Array(N);
const count = new Float32Array(N);
const sums = new Float32Array(N * 4);

/**
 * One colour a pixel from its ss x ss samples. Samples are grouped by colour (12 bits, as the
 * Amiga's, and four steps of opacity); the group with the most weight wins and the pixel takes
 * its average. Darker groups weigh more, up to 3x for the outline ink.
 */
function quantize(src: Uint8ClampedArray, sw: number, dst: Uint8ClampedArray, pw: number, ph: number, ss: number) {
  for (let py = 0; py < ph; py++) {
    for (let px = 0; px < pw; px++) {
      let n = 0;
      for (let sy = 0; sy < ss; sy++) {
        let i = ((py * ss + sy) * sw + px * ss) * 4;
        for (let sx = 0; sx < ss; sx++, i += 4) {
          const a = src[i + 3];
          const key = a < 24 ? -1 : ((a >> 6) << 12) | ((src[i] >> 4) << 8) | ((src[i + 1] >> 4) << 4) | (src[i + 2] >> 4);
          let j = 0;
          while (j < n && keys[j] !== key) j++;
          if (j === n) {
            keys[n] = key;
            count[n] = 0;
            sums[n * 4] = sums[n * 4 + 1] = sums[n * 4 + 2] = sums[n * 4 + 3] = 0;
            n++;
          }
          count[j]++;
          sums[j * 4] += src[i];
          sums[j * 4 + 1] += src[i + 1];
          sums[j * 4 + 2] += src[i + 2];
          sums[j * 4 + 3] += a;
        }
      }
      let best = 0, bestW = -1;
      for (let j = 0; j < n; j++) {
        let wgt = count[j];
        if (keys[j] !== -1) {
          const lum = (0.3 * sums[j * 4] + 0.59 * sums[j * 4 + 1] + 0.11 * sums[j * 4 + 2]) / count[j] / 255;
          const dark = 1 - lum;
          wgt *= 1 + 2 * dark * dark;
        }
        if (wgt > bestW) {
          bestW = wgt;
          best = j;
        }
      }
      const d = (py * pw + px) * 4;
      if (keys[best] === -1) {
        dst[d + 3] = 0;
        continue;
      }
      const c = count[best];
      dst[d] = sums[best * 4] / c;
      dst[d + 1] = sums[best * 4 + 1] / c;
      dst[d + 2] = sums[best * 4 + 2] / c;
      dst[d + 3] = sums[best * 4 + 3] / c;
    }
  }
}

const key4 = new Int32Array(4);
const wgt4 = new Float32Array(4);
const at4 = new Int32Array(4);

/**
 * The same choice for 2 x 2 samples, quick enough to run on every frame of the intro: the colour
 * group with the most weight wins and the pixel takes its first sample's colour exactly.
 */
function quantize2(src: Uint8ClampedArray, sw: number, dst: Uint8ClampedArray, pw: number, ph: number) {
  const row = sw * 4;
  // whole samples, to spot the common pixels at once: all four empty, or all four the same
  const u32 = new Uint32Array(src.buffer, src.byteOffset, src.length >> 2);
  const out32 = new Uint32Array(dst.buffer, dst.byteOffset, dst.length >> 2);
  for (let py = 0; py < ph; py++) {
    const top = py * 2 * row;
    for (let px = 0; px < pw; px++) {
      const i0 = top + px * 8;
      const q = i0 >> 2, qr = q + sw;
      const s0 = u32[q];
      if (s0 === u32[q + 1] && s0 === u32[qr] && s0 === u32[qr + 1]) {
        out32[py * pw + px] = s0;
        continue;
      }
      at4[0] = i0;
      at4[1] = i0 + 4;
      at4[2] = i0 + row;
      at4[3] = i0 + row + 4;
      for (let s = 0; s < 4; s++) {
        const i = at4[s];
        const a = src[i + 3];
        if (a < 24) {
          key4[s] = -1;
          wgt4[s] = 1;
        } else {
          const r = src[i], g = src[i + 1], b = src[i + 2];
          key4[s] = ((a >> 6) << 12) | ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          const dark = 1 - (0.3 * r + 0.59 * g + 0.11 * b) / 255;
          wgt4[s] = 1 + 2 * dark * dark;
        }
      }
      let best = 0, bestW = -1;
      for (let s = 0; s < 4; s++) {
        const k = key4[s];
        let n = 0;
        for (let t = 0; t < 4; t++) if (key4[t] === k) n++;
        const w = n * wgt4[s];
        if (w > bestW) {
          bestW = w;
          best = s;
        }
      }
      const d = (py * pw + px) * 4;
      if (key4[best] === -1) {
        dst[d + 3] = 0;
        continue;
      }
      const i = at4[best];
      dst[d] = src[i];
      dst[d + 1] = src[i + 1];
      dst[d + 2] = src[i + 2];
      dst[d + 3] = src[i + 3];
    }
  }
}
