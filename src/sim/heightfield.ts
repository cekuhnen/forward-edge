// RUGGED terrain: a height grid of rolling lowland with connected mountain ranges on top.
// Each grid cell is split into two triangles along the same diagonal the renderer uses, and
// heights are interpolated on those triangles, so what you see is exactly what blocks a shot
// or catches a rotor.
//
// Mountains are pushed back from rivers and bases. Rivers sit in a smoothed bed below their
// banks, roads are routed along valleys and over passes and cut an even bed of their own,
// and the bases sit on a levelled pad.

import { NORMAL_RELIEF, type Relief } from './region';
import { clamp, rng, smoothstep } from './math';

export interface Heightfield {
  /** World x and z of grid vertex (0, 0). */
  x0: number;
  z0: number;
  /** Cell size in metres. */
  cell: number;
  /** Cells per side; there are n + 1 vertices per side. */
  n: number;
  /** Vertex heights, row by row along x: index = j * (n + 1) + i. */
  h: Float32Array;
  /** Height of the gentle lowland under each vertex, before mountains, rivers and roads. */
  low: Float32Array;
  /** How far each vertex stands above the lowland: 0 on open country, large on mountains. */
  rise: Float32Array;
}

/**
 * Cell size of the grid. Fine enough that slopes read as smooth ground drawn with smooth
 * shading; every second vertex falls where the old 100 m grid had one.
 */
export const RUGGED_CELL = 50;
/** Cell size of the woods (WoodGrid), on either terrain. */
export const WOOD_CELL = 100;
/** Cell size roads are routed on: coarse enough that a route keeps to the broad lie of the land. */
const ROUTE_CELL = 100;
/** The lowland's swell, in metres: long low hills and dips between the ranges. */
const SWELL = 75;

export interface Clearance {
  /** Polylines that keep mountains back (rivers), with the flat half-width each side. */
  strips: { pts: [number, number][]; flat: number; ramp: number }[];
  /** Round flat areas (bases), with the radius kept flat and the ramp beyond it. */
  spots: { x: number; z: number; flat: number; ramp: number }[];
}

// ------------------------------------------------------------------------- noise

export function valueNoise(seed: number) {
  const r = rng(seed);
  const perm = new Uint16Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = r();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const at = (ix: number, iz: number) => vals[perm[(ix & 255) + perm[iz & 255]]];
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  /** Smooth noise in 0..1 with features about one unit across. */
  return (x: number, z: number) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = fade(x - ix), fz = fade(z - iz);
    const a = at(ix, iz), b = at(ix + 1, iz), c = at(ix, iz + 1), d = at(ix + 1, iz + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
}

export function fbm(n: (x: number, z: number) => number, x: number, z: number, oct: number): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let o = 0; o < oct; o++) {
    // turn each octave a little so the grid of the noise does not show
    const c = Math.cos(o * 0.9), s = Math.sin(o * 0.9);
    sum += amp * n((x * c - z * s) * f + o * 17.3, (x * s + z * c) * f - o * 9.1);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

/** Sharp crests: 1 on a ridge line, falling away on both sides. */
function ridged(n: (x: number, z: number) => number, x: number, z: number, oct: number): number {
  let sum = 0, amp = 1, norm = 0, f = 1, weight = 1;
  for (let o = 0; o < oct; o++) {
    const c = Math.cos(o * 1.3), s = Math.sin(o * 1.3);
    let v = 1 - Math.abs(2 * n((x * c - z * s) * f + o * 5.7, (x * s + z * c) * f + o * 3.1) - 1);
    v *= v;
    // finer ridges grow mostly on the crests of coarser ones
    v *= weight;
    weight = clamp(v * 1.6, 0, 1);
    sum += amp * v;
    norm += amp;
    amp *= 0.5;
    f *= 2.1;
  }
  return sum / norm;
}

// ------------------------------------------------------------------------- distance

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/**
 * 0 where the ground must stay flat, rising to 1 where mountains may stand, at the points
 * (x0 + i * step, z0 + j * step) for i and j from 0 to count - 1, row by row along x. Each spot
 * and each strip's segment marks only the points within its reach.
 */
function clearanceField(c: Clearance, x0: number, z0: number, step: number, count: number): Float32Array {
  const m = new Float32Array(count * count).fill(1);
  const span = (lo: number, hi: number, o: number): [number, number] => [Math.max(0, Math.ceil((lo - o) / step)), Math.min(count - 1, Math.floor((hi - o) / step))];
  for (const s of c.spots) {
    const r = s.flat + s.ramp;
    const [i1, i2] = span(s.x - r, s.x + r, x0), [j1, j2] = span(s.z - r, s.z + r, z0);
    for (let j = j1; j <= j2; j++) {
      for (let i = i1; i <= i2; i++) {
        const d = Math.hypot(x0 + i * step - s.x, z0 + j * step - s.z);
        const k = j * count + i;
        if (d < r) m[k] = Math.min(m[k], smoothstep(s.flat, r, d));
      }
    }
  }
  for (const s of c.strips) {
    const reach = s.flat + s.ramp;
    const p = s.pts;
    for (let q = 0; q < p.length - 1; q++) {
      const [ax, az] = p[q], [bx, bz] = p[q + 1];
      const [i1, i2] = span(Math.min(ax, bx) - reach, Math.max(ax, bx) + reach, x0);
      const [j1, j2] = span(Math.min(az, bz) - reach, Math.max(az, bz) + reach, z0);
      for (let j = j1; j <= j2; j++) {
        for (let i = i1; i <= i2; i++) {
          const k = j * count + i;
          if (m[k] === 0) continue;
          const d = segDist(x0 + i * step, z0 + j * step, ax, az, bx, bz);
          if (d < reach) m[k] = Math.min(m[k], smoothstep(s.flat, reach, d));
        }
      }
    }
  }
  return m;
}

// ------------------------------------------------------------------------- build

/**
 * Mountain ranges for a square of `size` metres centred on the origin, plus `margin` beyond
 * each edge where the ground tapers back to level so it meets the flat plain outside.
 */
export function buildRugged(seed: number, size: number, margin: number, clear: Clearance, relief: Relief = NORMAL_RELIEF): Heightfield {
  const cell = RUGGED_CELL;
  const n = Math.ceil((size + 2 * margin) / cell);
  const x0 = -(n * cell) / 2;
  const z0 = x0;
  const count = (n + 1) * (n + 1);
  const h = new Float32Array(count);
  const low = new Float32Array(count);
  const rise = new Float32Array(count);
  const big = valueNoise(seed * 7 + 1);
  const crest = valueNoise(seed * 13 + 5);
  const fine = valueNoise(seed * 19 + 11);
  const swell = valueNoise(seed * 23 + 2);
  const mesa = valueNoise(seed * 29 + 8);
  const grain = valueNoise(seed * 31 + 3);
  const edge = n * cell / 2;
  const clearance = clearanceField(clear, x0, z0, cell, n + 1);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = x0 + i * cell, z = z0 + j * cell;
      // level out toward the edge of the grid, to meet the flat plain beyond
      const out = Math.max(Math.abs(x), Math.abs(z));
      const keep = 1 - smoothstep(edge - margin * 0.6, edge - cell, out);
      // near rivers and bases the ground falls away into broad troughs
      const clearM = clearance[j * (n + 1) + i];
      // rolling lowland: long swells with a little ripple on them
      const l = keep * (0.15 + 0.85 * clearM) * (Math.max(0, SWELL * (fbm(swell, x / 2600, z / 2600, 3) - 0.3)) + 6 * fbm(swell, x / 700 + 40, z / 700, 2) + 2.2 * fbm(grain, x / 230, z / 230, 2));
      low[j * (n + 1) + i] = l;
      // where the ranges are: broad blobs a few kilometres across
      const c = fbm(big, x / 4200, z / 4200, 3);
      const range = smoothstep(relief.ranges, relief.ranges + 0.17, c);
      let v = 0;
      if (range > 0) {
        // crests and side spurs inside a range
        const r = ridged(crest, x / 2300, z / 2300, 4);
        const d = fbm(fine, x / 450, z / 450, 2);
        v = relief.peak * range * (0.12 + 0.88 * Math.pow(r, 1.35)) * (0.82 + 0.36 * d);
        // here and there the slopes break into terraces and flat-topped mesas
        const m = smoothstep(0.56, 0.68, fbm(mesa, x / 3000, z / 3000, 2));
        if (m > 0) {
          const step = 85;
          const t = v / step, f = Math.floor(t);
          v += m * (step * (f + smoothstep(0.3, 0.7, t - f)) - v);
        }
        // broken, rocky ground on the slopes: gullies and knolls a couple of hundred metres
        // across, deeper the higher up
        v += Math.min(v, relief.peak * 0.35) * (0.3 * (ridged(grain, x / 900 + 70, z / 900 - 30, 3) - 0.35) + 0.1 * (fbm(grain, x / 160, z / 160, 2) - 0.5));
        // keep rivers and bases on the valley floor
        v *= clearM * keep;
        // the lowest slivers would only be a few metres high: drop them so valley floors stay clean
        if (v < 6) v = 0;
      }
      rise[j * (n + 1) + i] = v;
      h[j * (n + 1) + i] = l + v;
    }
  }
  return { x0, z0, cell, n, h, low, rise };
}

// ------------------------------------------------------------------------- shaping

/**
 * Lay a level bed along a polyline: within `flat` of it the ground is set to the bed level
 * (interpolated along the line from `levels`, one per point), easing back to the ground as it
 * was over `ramp` beyond that.
 */
export function carveStrip(f: Heightfield, pts: [number, number][], levels: number[], flat: number, ramp: number) {
  const row = f.n + 1;
  const reach = flat + ramp;
  const best = new Float32Array(row * row).fill(Infinity);
  const target = new Float32Array(row * row);
  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    const i1 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - f.x0) / f.cell));
    const i2 = Math.min(f.n, Math.ceil((Math.max(ax, bx) + reach - f.x0) / f.cell));
    const j1 = Math.max(0, Math.floor((Math.min(az, bz) - reach - f.z0) / f.cell));
    const j2 = Math.min(f.n, Math.ceil((Math.max(az, bz) + reach - f.z0) / f.cell));
    for (let j = j1; j <= j2; j++) {
      for (let i = i1; i <= i2; i++) {
        const x = f.x0 + i * f.cell, z = f.z0 + j * f.cell;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
        const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
        const k = j * row + i;
        if (d < reach && d < best[k]) {
          best[k] = d;
          target[k] = levels[s] + (levels[s + 1] - levels[s]) * t;
        }
      }
    }
  }
  for (let k = 0; k < best.length; k++) {
    if (best[k] === Infinity) continue;
    const w = smoothstep(flat, flat + ramp, best[k]);
    f.h[k] = target[k] + (f.h[k] - target[k]) * w;
  }
}

/** Level a round pad at `level`, easing back to the ground over `ramp`. */
export function levelSpot(f: Heightfield, x: number, z: number, radius: number, ramp: number, level: number) {
  const row = f.n + 1;
  for (let j = 0; j <= f.n; j++) {
    const vz = f.z0 + j * f.cell;
    if (Math.abs(vz - z) > radius + ramp) continue;
    for (let i = 0; i <= f.n; i++) {
      const vx = f.x0 + i * f.cell;
      const d = Math.hypot(vx - x, vz - z);
      if (d >= radius + ramp) continue;
      const k = j * row + i;
      f.h[k] = level + (f.h[k] - level) * smoothstep(radius, radius + ramp, d);
    }
  }
}

/** After shaping: how far each vertex stands above the lowland. */
export function updateRise(f: Heightfield) {
  for (let k = 0; k < f.h.length; k++) f.rise[k] = Math.max(0, f.h[k] - f.low[k]);
}

/** Heights sampled along a polyline, every point. */
export function levelsAlong(f: Heightfield, pts: [number, number][]): number[] {
  return pts.map(([x, z]) => fieldHeight(f, x, z));
}

/** Smooth a list of heights with a running average over `half` points each side. */
export function smoothLevels(v: number[], half: number): number[] {
  return v.map((_, i) => {
    let sum = 0, n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(v.length - 1, i + half); k++) {
      sum += v[k];
      n++;
    }
    return sum / n;
  });
}

/**
 * Levels along a polyline with no stretch steeper than `grade`: where the ground is steeper,
 * the bed is cut in at the top and built up at the bottom. Meets in the middle of each climb.
 */
export function limitGrade(pts: [number, number][], v: number[], grade: number): number[] {
  const out = v.slice();
  const len = (i: number) => Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < out.length; i++) {
      const d = grade * len(i - 1);
      out[i] = Math.min(Math.max(out[i], out[i - 1] - d), out[i - 1] + d);
    }
    for (let i = out.length - 2; i >= 0; i--) {
      const d = grade * len(i);
      out[i] = Math.min(Math.max(out[i], out[i + 1] - d), out[i + 1] + d);
    }
  }
  return out;
}

// ------------------------------------------------------------------------- forest

/**
 * Woods on the lowland and the lower slopes, in patches a few hundred metres to a couple of
 * kilometres across, kept off steep ground and clear of rivers, roads and bases.
 */
/** How thick the woods grow: noise cut-off (lower is denser), steepest slope, highest rise (m). */
export interface ForestCover {
  cover: number;
  slope: number;
  rise: number;
}
export const TEMPERATE_WOODS: ForestCover = { cover: 0.64, slope: 0.5, rise: 220 };

/** An empty wood grid over the same ground as the height grid, in WOOD_CELL cells. */
export function woodGridOver(f: Heightfield): Required<WoodGrid> {
  const n = Math.round((f.n * f.cell) / WOOD_CELL);
  return { x0: f.x0, z0: f.z0, cell: WOOD_CELL, n, forest: new Uint8Array(n * n) };
}

export function buildForest(f: Heightfield, seed: number, clear: Clearance, woods: ForestCover = TEMPERATE_WOODS): WoodGrid {
  const g = woodGridOver(f);
  const out = g.forest;
  const wood = valueNoise(seed * 37 + 4);
  const clearance = clearanceField(clear, g.x0 + g.cell / 2, g.z0 + g.cell / 2, g.cell, g.n);
  for (let j = 0; j < g.n; j++) {
    for (let i = 0; i < g.n; i++) {
      const x = g.x0 + (i + 0.5) * g.cell, z = g.z0 + (j + 0.5) * g.cell;
      const r = fieldValue(f, f.rise, x, z);
      if (r > woods.rise) continue;
      const s = sampleField(f, x, z);
      if (Math.hypot(s.gx, s.gz) > woods.slope) continue;
      // thinner up the slopes
      if (fbm(wood, x / 1300, z / 1300, 3) < woods.cover + r / 1500) continue;
      if (clearance[j * g.n + i] < 1) continue;
      out[j * g.n + i] = 1;
    }
  }
  return g;
}

/** Woodland as square cells of WOOD_CELL, on either terrain. */
export interface WoodGrid {
  /** World x and z of the grid's corner. */
  x0: number;
  z0: number;
  cell: number;
  /** Cells per side. */
  n: number;
  /** One byte per cell (n x n, row by row along x): 1 where trees stand. */
  forest?: Uint8Array;
}

/**
 * CLASSIC woods (jungle and highland regions only): the same kind of noise as on RUGGED, laid on
 * a plain grid over the sector. `open` says where trees may stand (off the hills, clear of
 * rivers, roads and bases).
 */
export function buildClassicWoods(seed: number, size: number, cover: number, open: (x: number, z: number) => boolean): WoodGrid {
  const cell = WOOD_CELL;
  const n = Math.ceil(size / cell);
  const x0 = -(n * cell) / 2, z0 = x0;
  const forest = new Uint8Array(n * n);
  const wood = valueNoise(seed * 37 + 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
      if (fbm(wood, x / 1300, z / 1300, 3) < cover || !open(x, z)) continue;
      forest[j * n + i] = 1;
    }
  }
  return { x0, z0, cell, n, forest };
}

/** Is (x, z) in a wooded cell? */
export function inForest(f: WoodGrid, x: number, z: number): boolean {
  if (!f.forest) return false;
  const i = Math.floor((x - f.x0) / f.cell), j = Math.floor((z - f.z0) / f.cell);
  if (i < 0 || j < 0 || i >= f.n || j >= f.n) return false;
  return f.forest[j * f.n + i] === 1;
}

// ------------------------------------------------------------------------- roads

/** Metres of road over a river cost this many of road on land: a bridge is dear. */
const BRIDGE_COST = 10;
/** And each step onto the water this many metres more, so one crossing beats several. */
const BRIDGE_START = 600;
/** The raster the router checks the water on, metres. */
const WATER_CELL = 25;

/** Which 25 m cells of the grid's square lie on a river (its water and 25 m of bank). */
function waterRaster(f: Heightfield, rivers: { pts: [number, number][]; width: number }[]): { n: number; on: Uint8Array } {
  const n = Math.ceil((f.n * f.cell) / WATER_CELL);
  const on = new Uint8Array(n * n);
  for (const r of rivers) {
    const reach = r.width / 2 + 25;
    for (let s = 0; s < r.pts.length - 1; s++) {
      const [ax, az] = r.pts[s], [bx, bz] = r.pts[s + 1];
      const i1 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - f.x0) / WATER_CELL)), i2 = Math.min(n - 1, Math.floor((Math.max(ax, bx) + reach - f.x0) / WATER_CELL));
      const j1 = Math.max(0, Math.floor((Math.min(az, bz) - reach - f.z0) / WATER_CELL)), j2 = Math.min(n - 1, Math.floor((Math.max(az, bz) + reach - f.z0) / WATER_CELL));
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      for (let j = j1; j <= j2; j++) {
        for (let i = i1; i <= i2; i++) {
          const x = f.x0 + (i + 0.5) * WATER_CELL, z = f.z0 + (j + 0.5) * WATER_CELL;
          const t = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
          if (Math.hypot(x - ax - dx * t, z - az - dz * t) < reach) on[j * n + i] = 1;
        }
      }
    }
  }
  return { n, on };
}

/**
 * The cheapest way over the grid from `from` to `to`, as a road builder sees it: climbing is
 * dear, mountains dearer, so the route runs along valleys and crosses ranges at their passes.
 * Given `rivers`, bridging them is dear too: the road keeps to one bank and crosses once,
 * about square on, rather than weaving over a river that shares its valley.
 * Returns a smoothed polyline with the exact end points.
 */
export function routeRoad(fine: Heightfield, from: [number, number], to: [number, number], rivers: { pts: [number, number][]; width: number }[] = []): [number, number][] {
  const f = coarsen(fine, Math.max(1, Math.round(ROUTE_CELL / fine.cell)));
  const water = rivers.length ? waterRaster(f, rivers) : null;
  // metres of a step from node k to node nk that lie on a river
  const wetAlong = (i: number, j: number, ni: number, nj: number, len: number) => {
    if (!water) return 0;
    const steps = Math.ceil(len / (WATER_CELL / 2));
    let wet = 0;
    for (let q = 1; q < steps; q++) {
      const t = q / steps;
      const ci = Math.floor(((i + (ni - i) * t) * f.cell) / WATER_CELL), cj = Math.floor(((j + (nj - j) * t) * f.cell) / WATER_CELL);
      if (ci >= 0 && cj >= 0 && ci < water.n && cj < water.n && water.on[cj * water.n + ci]) wet++;
    }
    return (wet / Math.max(1, steps - 1)) * len;
  };
  const row = f.n + 1;
  const idx = ([x, z]: [number, number]) => {
    const i = clamp(Math.round((x - f.x0) / f.cell), 0, f.n), j = clamp(Math.round((z - f.z0) / f.cell), 0, f.n);
    return j * row + i;
  };
  const start = idx(from), goal = idx(to);
  const gi = goal % row, gj = Math.floor(goal / row);
  const cost = new Float32Array(row * row).fill(Infinity);
  const prev = new Int32Array(row * row).fill(-1);
  const done = new Uint8Array(row * row);
  // binary min-heap on priority
  const hp: number[] = [];
  const hk: number[] = [];
  const swap = (x: number, y: number) => {
    [hp[x], hp[y]] = [hp[y], hp[x]];
    [hk[x], hk[y]] = [hk[y], hk[x]];
  };
  const push = (p: number, k: number) => {
    hp.push(p);
    hk.push(k);
    let c = hp.length - 1;
    while (c > 0) {
      const par = (c - 1) >> 1;
      if (hp[par] <= hp[c]) break;
      swap(par, c);
      c = par;
    }
  };
  const pop = (): number => {
    const top = hk[0];
    const lp = hp.pop()!, lk = hk.pop()!;
    if (hp.length) {
      hp[0] = lp;
      hk[0] = lk;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1, r = l + 1;
        let m = c;
        if (l < hp.length && hp[l] < hp[m]) m = l;
        if (r < hp.length && hp[r] < hp[m]) m = r;
        if (m === c) break;
        swap(m, c);
        c = m;
      }
    }
    return top;
  };
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [1, 2], [-2, 1], [-1, 2], [2, -1], [1, -2], [-2, -1], [-1, -2]];
  cost[start] = 0;
  push(0, start);
  while (hp.length) {
    const k = pop();
    if (done[k]) continue;
    done[k] = 1;
    if (k === goal) break;
    const i = k % row, j = Math.floor(k / row);
    for (const [di, dj] of steps) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni > f.n || nj > f.n) continue;
      const nk = nj * row + ni;
      if (done[nk]) continue;
      const len = Math.hypot(di, dj) * f.cell;
      const grade = Math.abs(f.h[nk] - f.h[k]) / len;
      const up = (f.rise[nk] + f.rise[k]) / 2;
      const wet = wetAlong(i, j, ni, nj, len);
      const c = cost[k] + len * (1 + 60 * grade * grade + up / 60) + (wet > 0 ? wet * BRIDGE_COST + BRIDGE_START : 0);
      if (c < cost[nk]) {
        cost[nk] = c;
        prev[nk] = k;
        push(c + Math.hypot(ni - gi, nj - gj) * f.cell, nk);
      }
    }
  }
  const path: [number, number][] = [];
  for (let k = goal; k !== -1; k = prev[k]) path.push([f.x0 + (k % row) * f.cell, f.z0 + Math.floor(k / row) * f.cell]);
  path.reverse();
  if (path.length < 2) return [from, to];
  path[0] = from;
  path[path.length - 1] = to;
  // round off the grid's corners
  let pts = path;
  for (let it = 0; it < 3; it++) {
    const out: [number, number][] = [pts[0]];
    for (let q = 0; q < pts.length - 1; q++) {
      const [ax, az] = pts[q], [bx, bz] = pts[q + 1];
      out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  // thin out to about one point every 40 m
  const thin: [number, number][] = [pts[0]];
  for (let q = 1; q < pts.length - 1; q++) {
    const [lx, lz] = thin[thin.length - 1];
    if (Math.hypot(pts[q][0] - lx, pts[q][1] - lz) >= 40) thin.push(pts[q]);
  }
  thin.push(pts[pts.length - 1]);
  return thin;
}

/** Every `step`th vertex of the grid, as a grid of its own (the same one when step is 1). */
function coarsen(f: Heightfield, step: number): Heightfield {
  if (step === 1) return f;
  const n = Math.floor(f.n / step), row = n + 1, fine = f.n + 1;
  const h = new Float32Array(row * row), low = new Float32Array(row * row), rise = new Float32Array(row * row);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const k = j * step * fine + i * step;
      h[j * row + i] = f.h[k];
      low[j * row + i] = f.low[k];
      rise[j * row + i] = f.rise[k];
    }
  }
  return { x0: f.x0, z0: f.z0, cell: f.cell * step, n, h, low, rise };
}

// ------------------------------------------------------------------------- lookup

/** The triangle under (x, z): its height and the ground gradient. Zero outside the grid. */
export function sampleField(f: Heightfield, x: number, z: number): { h: number; gx: number; gz: number } {
  const u = (x - f.x0) / f.cell, w = (z - f.z0) / f.cell;
  const i = Math.floor(u), j = Math.floor(w);
  if (i < 0 || j < 0 || i >= f.n || j >= f.n) return { h: 0, gx: 0, gz: 0 };
  const fx = u - i, fz = w - j;
  const row = f.n + 1;
  const a = f.h[j * row + i], b = f.h[j * row + i + 1], c = f.h[(j + 1) * row + i], d = f.h[(j + 1) * row + i + 1];
  // split along the a-d diagonal, as the mesh is
  if (fx >= fz) return { h: a + (b - a) * fx + (d - b) * fz, gx: (b - a) / f.cell, gz: (d - b) / f.cell };
  return { h: a + (c - a) * fz + (d - c) * fx, gx: (d - c) / f.cell, gz: (c - a) / f.cell };
}

/** Any per-vertex value of the grid, interpolated on the same triangles. */
export function fieldValue(f: Heightfield, arr: Float32Array, x: number, z: number): number {
  const u = (x - f.x0) / f.cell, w = (z - f.z0) / f.cell;
  const i = Math.floor(u), j = Math.floor(w);
  if (i < 0 || j < 0 || i >= f.n || j >= f.n) return 0;
  const fx = u - i, fz = w - j;
  const row = f.n + 1;
  const k = j * row + i;
  const a = arr[k], d = arr[k + row + 1];
  if (fx >= fz) return a + (arr[k + 1] - a) * fx + (d - arr[k + 1]) * fz;
  return a + (arr[k + row] - a) * fz + (d - arr[k + row]) * fx;
}

/** Height only; the hot path for line of sight. */
export function fieldHeight(f: Heightfield, x: number, z: number): number {
  const u = (x - f.x0) / f.cell, w = (z - f.z0) / f.cell;
  const i = Math.floor(u), j = Math.floor(w);
  if (i < 0 || j < 0 || i >= f.n || j >= f.n) return 0;
  const fx = u - i, fz = w - j;
  const row = f.n + 1;
  const k = j * row + i;
  const a = f.h[k], d = f.h[k + row + 1];
  if (fx >= fz) {
    const b = f.h[k + 1];
    return a + (b - a) * fx + (d - b) * fz;
  }
  const c = f.h[k + row];
  return a + (c - a) * fz + (d - c) * fx;
}
