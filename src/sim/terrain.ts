// The battle sector: flat ground with pyramid hills (CLASSIC) or connected mountain
// ranges on a height grid (RUGGED), roads, rivers, fields, a friendly helibase and
// scattered buildings. Everything is generated from a seed so the same seed always
// gives the same map.
//
// Coordinates: x = east, z = south (three.js convention), y = up, metres.
// North is -z. The sector is 28.8 km square centred on the origin and divided into
// 12 x 12 grid cells of 2.4 km (setSectorScale(1) gives the old 14.4 km, 1.2 km cells).

import type { Minefield } from './mines';
import type { SmokeCloud } from './smoke';
import type { WarMap } from './war';
import { REGION } from './region';
import { DEG, clamp, rng, smoothstep } from './math';
import { addScenery, nearStrip, type Scenery } from './scenery';
import { buildClassicWoods, buildForest, buildRugged, woodGridOver, type WoodGrid, type ForestCover, carveStrip, fieldHeight, fieldValue, inForest, levelSpot, levelsAlong, limitGrade, routeRoad, sampleField, smoothLevels, updateRise, type Heightfield } from './heightfield';

/** Height of the forest canopy above the ground, metres. */
export const TREE_H = 14;

export type TerrainKind = 'classic' | 'rugged';

/** Sector size against the 14.4 km base: 2 by default (28.8 km, 2.4 km cells, close to the
 * original as measured), 1 for the small sector (`?sector=1`). */
export let SCALE = 2;
export let SECTOR = 14400 * SCALE;
export let HALF = SECTOR / 2;
export let CELL = SECTOR / 12;
/** Content multiplier: the sector's area against the base. */
export let AREA = SCALE * SCALE;

/** Resize the sector before the world is generated. Distances and counts follow. */
export function setSectorScale(k: number) {
  SCALE = k;
  SECTOR = 14400 * k;
  HALF = SECTOR / 2;
  CELL = SECTOR / 12;
  AREA = k * k;
}
/** Ridge chains on top of the scattered hills. */
const RIDGES = 6;

export type XZ = [number, number];

export interface Hill {
  cx: number;
  cz: number;
  h: number;
  /** Base polygon corners, counter-clockwise seen from above. */
  verts: XZ[];
  /** One entry per side: outward unit normal and distance from the centre. */
  sides: { nx: number; nz: number; d: number }[];
  radius: number;
}

export interface Strip {
  pts: XZ[];
  width: number;
  /** A desert wadi: a dry, sandy bed instead of water. */
  dry?: boolean;
}

export interface Field {
  cx: number;
  cz: number;
  w: number;
  l: number;
  rot: number;
  shade: number; // 0..2, which field colour
}

/**
 * What a building is, for its looks (the sim treats them all as boxes): 'church' is the tower
 * (or minaret, or pagoda), 'nave' the hall beside it; 'tent' and 'bladder' are a forward base's
 * tent and fuel bladders.
 */
export type BuildingKind = 'hangar' | 'tower' | 'barracks' | 'house' | 'tank' | 'block' | 'church' | 'nave' | 'tent' | 'bladder';

export interface Building {
  x: number;
  z: number;
  w: number; // along local x
  l: number; // along local z
  h: number;
  rot: number;
  kind: BuildingKind;
  friendly: boolean;
  /** Ground level under it (RUGGED); 0 when left out. */
  y?: number;
}

export interface Base {
  name: string;
  /** Forward bases are small pads nearer the front: fuel, ammunition and a repair crew. */
  forward: boolean;
  x: number;
  z: number;
  w: number;
  l: number;
  friendly: boolean;
}

export interface World {
  seed: number;
  /** Which of its region's maps this is (App.sector): 0 the first, one more for each region won. Its towns get other names. */
  sector?: number;
  /** The front line as a z (front.ts): enemy groups keep north of it. Left out in training. */
  front?: number;
  /** The enemy's strength on this front, 0 to 100 (front.ts): how many groups it fields. Left out in training. */
  enemyStrength?: number;
  /** The enemy's line for the flight (App): how its groups lay out their air defence (units.ts layered). */
  enemyLine?: 1 | 2 | 3;
  /** Hokums in the sector for the flight (App, PLAN.md section 33): 1997 cockpit in Western Europe, a pair on hazardous duty, none once the war's is down. Left out: none. */
  hokums?: number;
  /** The war's zones and who holds them (war.ts); replaces `front`. Left out in training and without a war. */
  war?: WarMap;
  /** Smoke clouds on the battlefield now (smoke.ts); lineOfSight looks through them. Reset each flight. */
  smoke?: SmokeCloud[];
  /** Our FASCAM minefields down this flight (mines.ts); columns stop at them (traffic.ts). Reset each flight. */
  mines?: Minefield[];
  hills: Hill[];
  roads: Strip[];
  rivers: Strip[];
  fields: Field[];
  buildings: Building[];
  bases: Base[];
  home: Base;
  grid: Map<number, Hill[]>;
  scenery: Scenery;
  /** RUGGED: the mountain height grid. Null for CLASSIC, where the hills are the relief. */
  heights?: Heightfield | null;
  /** RUGGED: the rivers' sunken channels, which the height grid is too coarse to hold. */
  channels?: Channels | null;
  /** RUGGED: the bridges where roads cross rivers (also on each channel). */
  bridges?: Bridge[];
  /** The woods, on either terrain (CLASSIC has them only in the jungle and highland regions). */
  woods?: WoodGrid | null;
  /** Jungle and highland: enemy camps in small clearings deep in the woods. */
  camps?: Camp[];
  /** Footpaths from each camp out to a road, under the trees. */
  trails?: Strip[];
}

/** A camp site: the middle of its clearing. */
export interface Camp {
  x: number;
  z: number;
}

/** The world's woodland, on either terrain, or null where there is none. */
export function woodsOf(world: World): WoodGrid | null {
  return world.woods?.forest ? world.woods : null;
}

export interface Ground {
  /** Terrain (or roof) height in metres. */
  h: number;
  /** Surface slope in radians. */
  slope: number;
  /** The top of a forest canopy: solid, but nowhere to land. */
  trees?: boolean;
}

const BUCKET = 600;
const bucketKey = (ix: number, iz: number) => ix * 10007 + iz;

/** Grid label for a world position, e.g. "07-04" (right, then up). */
export function gridRef(x: number, z: number): string {
  const col = clamp(Math.floor((x + HALF) / CELL) + 1, 1, 12);
  const row = clamp(Math.floor((-z + HALF) / CELL) + 1, 1, 12);
  return `${String(col).padStart(2, '0')}-${String(row).padStart(2, '0')}`;
}

export function makeHill(cx: number, cz: number, h: number, radius: number, sides: number, rot: number, stretch: number, stretchDir: number): Hill {
  const verts: XZ[] = [];
  const cs = Math.cos(stretchDir);
  const sn = Math.sin(stretchDir);
  for (let k = 0; k < sides; k++) {
    const a = rot + (2 * Math.PI * k) / sides;
    let px = Math.cos(a) * radius;
    let pz = Math.sin(a) * radius;
    // stretch along stretchDir
    const along = px * cs + pz * sn;
    const across = -px * sn + pz * cs;
    const a2 = along * stretch;
    px = a2 * cs - across * sn;
    pz = a2 * sn + across * cs;
    verts.push([cx + px, cz + pz]);
  }
  // make counter-clockwise in the x/z plane (positive signed area)
  let area = 0;
  for (let i = 0; i < sides; i++) {
    const [x1, z1] = verts[i];
    const [x2, z2] = verts[(i + 1) % sides];
    area += x1 * z2 - x2 * z1;
  }
  if (area < 0) verts.reverse();
  const out: Hill['sides'] = [];
  let maxR = 0;
  for (let i = 0; i < sides; i++) {
    const [x1, z1] = verts[i];
    const [x2, z2] = verts[(i + 1) % sides];
    let nx = z2 - z1;
    let nz = -(x2 - x1);
    const len = Math.hypot(nx, nz);
    nx /= len;
    nz /= len;
    let d = (x1 - cx) * nx + (z1 - cz) * nz;
    if (d < 0) {
      nx = -nx;
      nz = -nz;
      d = -d;
    }
    out.push({ nx, nz, d });
    maxR = Math.max(maxR, Math.hypot(x1 - cx, z1 - cz));
  }
  return { cx, cz, h, verts, sides: out, radius: maxR };
}

/** Height of one pyramid at (x, z); 0 outside it. */
export function hillHeight(hill: Hill, x: number, z: number): { h: number; side: number } {
  const dx = x - hill.cx;
  const dz = z - hill.cz;
  let best = Infinity;
  let side = -1;
  for (let i = 0; i < hill.sides.length; i++) {
    const s = hill.sides[i];
    const v = hill.h * (1 - (dx * s.nx + dz * s.nz) / s.d);
    if (v < best) {
      best = v;
      side = i;
    }
  }
  return best > 0 ? { h: best, side } : { h: 0, side: -1 };
}

function inBuilding(b: Building, x: number, z: number): boolean {
  const dx = x - b.x;
  const dz = z - b.z;
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  return Math.abs(lx) <= b.w / 2 && Math.abs(lz) <= b.l / 2;
}

// ------------------------------------------------------------------------- river channels

/**
 * A river's channel on RUGGED: the water surface sunk below the bank tops, banks sloping up
 * from the water's edge to the ground. Per point of the centreline: the water level, how deep
 * it lies below the banks and how wide each bank is (gentle at a ford, where a road crosses).
 */
export interface Channel {
  pts: XZ[];
  /** Half the water's width, metres. */
  half: number;
  level: Float32Array;
  depth: Float32Array;
  bank: Float32Array;
  /** A desert's dry wadi: a sandy bed, no water. */
  dry: boolean;
  /** Where roads cross on a bridge (wet rivers; a wadi keeps its ford). */
  bridges: Bridge[];
}

/**
 * A road bridge over a river's channel: a straight deck along the road from bank top to bank
 * top. Its top is the ground there, for vehicles, landing and line of sight alike.
 */
export interface Bridge {
  /** The middle of the deck, on the river's centreline. */
  x: number;
  z: number;
  /** Unit vector along the road. */
  ux: number;
  uz: number;
  /** Half the deck's length along the road, and half its width, metres. */
  half: number;
  side: number;
  /** The deck's top at its -u and +u ends (the ground there). */
  ya: number;
  yb: number;
  /** The water level under it. */
  water: number;
  /** How far along the road from the middle the water's edges lie, metres. */
  wet: number;
  /** Spans down (PLAN.md 24.2): no deck over them. Set from the war (bridges.ts) and in flight. */
  fallen?: number[];
  /** Each span's wear in this flight, 1 drops it (bridges.ts). */
  wear?: number[];
  /** A pontoon lies beside it (PLAN.md 24.4), and its wear in this flight, 1 sinks it. */
  pontoon?: boolean;
  /** Where along the road a pontoon beside it floats: the water on its line, which a bend can shift off the bridge's. */
  float?: [number, number];
  pontoonWear?: number;
}

/** About this many metres of water per span between piers (the 3D bridge and its spans alike). */
export const BRIDGE_SPAN = 12;

/** How many spans a bridge has over its water, between the abutments: one, or more with piers. */
export function spanCount(b: Bridge): number {
  return Math.max(1, Math.round((2 * Math.min(b.wet, b.half)) / BRIDGE_SPAN));
}

/**
 * A pontoon beside a fallen bridge (PLAN.md 24.4): along the road from bank to bank, downstream
 * of it on the road's left, floating; in the bridge's own frame, and its top's height.
 */
export function pontoonBounds(b: Bridge): { u0: number; u1: number; v0: number; v1: number; top: number } {
  const w = Math.min(b.wet, b.half), v = b.side + PONTOON_OFF;
  const [u0, u1] = b.float ?? [-w, w];
  // a metre onto each bank
  return { u0: u0 - 1, u1: u1 + 1, v0: v - PONTOON_HALF_W, v1: v + PONTOON_HALF_W, top: b.water + 0.45 };
}

/** The open water along a pontoon's line beside a bridge: the stretch nearest the bridge's middle. */
function floatReach(world: World, b: Bridge): [number, number] | undefined {
  const v = b.side + PONTOON_OFF;
  const wet = (u: number) => nearChannel(world, b.x + b.ux * u - b.uz * v, b.z + b.uz * u + b.ux * v, 0, true);
  const step = 0.5, reach = 80;
  let start: number | null = null;
  // the nearest wet point to the middle, then out each way to the water's edges
  for (let d = 0; d <= reach && start === null; d += step) for (const u of [d, -d]) if (start === null && wet(u)) start = u;
  if (start === null) return undefined;
  let u0 = start, u1 = start;
  while (u0 - step > -reach && wet(u0 - step)) u0 -= step;
  while (u1 + step < reach && wet(u1 + step)) u1 += step;
  return [u0, u1];
}
/** A pontoon lies this far off the bridge's side, and is this wide either side of its middle, metres. */
const PONTOON_OFF = 14;
const PONTOON_HALF_W = 2.2;

/** Where span `k` runs along the road from the middle, metres: pier to pier, or to an abutment. */
export function spanBounds(b: Bridge, k: number): [number, number] {
  const w = Math.min(b.wet, b.half), n = spanCount(b);
  return [-w + (2 * w * k) / n, -w + (2 * w * (k + 1)) / n];
}

/** A bridge's deck is the road's width and a metre a side for the parapets. */
const BRIDGE_SIDE = 5;
/** The deck reaches this far past the bank tops onto the ground, metres. */
const BRIDGE_SEAT = 4;
/** Crossings of one river closer than this are one crossing (roads sharing a stretch), metres. */
const CROSSING_APART = 30;
/** No longer than this, however slanting the crossing, metres. */
const BRIDGE_MAX_HALF = 70;

/** The deck's top at (x, z), or null off the deck. */
export function deckAt(b: Bridge, x: number, z: number): number | null {
  const dx = x - b.x, dz = z - b.z;
  const u = dx * b.ux + dz * b.uz, v = -dx * b.uz + dz * b.ux;
  if (Math.abs(u) > b.half || Math.abs(v) > b.side) return null;
  // a span down: the river's channel there
  if (b.fallen?.some((k) => {
    const [u0, u1] = spanBounds(b, k);
    return u > u0 && u < u1;
  })) return null;
  return b.ya + ((b.yb - b.ya) * (u / b.half + 1)) / 2;
}

/** The bridge whose deck is over (x, z), if any. */
export function bridgeAt(world: World, x: number, z: number): Bridge | null {
  const chs = world.channels;
  if (!chs) return null;
  const h = channelHit(chs, x, z);
  if (!h) return null;
  return h.c.bridges.find((b) => deckAt(b, x, z) !== null) ?? null;
}

/** The channels and a bucket grid of their segments, for quick lookups by position. */
export interface Channels {
  list: Channel[];
  x0: number;
  z0: number;
  cell: number;
  n: number;
  /** Per bucket, where its entries start in `items` (n * n + 1 entries). */
  start: Int32Array;
  /** Channel index * 65536 + segment index. */
  items: Int32Array;
}

/** Water below the bank tops, metres; a dry wadi is shallower. */
const CHANNEL_DEPTH = 3.2;
const WADI_DEPTH = 2.2;
/** Bank width from the water's edge to the top, metres: steep for a river, wider for a wadi. */
const CHANNEL_BANK = 5;
const WADI_BANK = 8;
/** At a ford the water is shallow and the banks are long ramps a vehicle can drive. */
const FORD_DEPTH = 0.5;
const FORD_BANK = 16;
/** Bucket reach beyond the water's edge: the widest bank plus room for clearance queries. */
const CHANNEL_REACH = 40;

/** Where on a channel (x, z) is nearest: the channel, segment, along it (0..1) and how far off. */
interface ChannelHit {
  c: Channel;
  s: number;
  t: number;
  d: number;
}

function channelHit(chs: Channels, x: number, z: number, wetOnly = false): ChannelHit | null {
  const i = Math.floor((x - chs.x0) / chs.cell), j = Math.floor((z - chs.z0) / chs.cell);
  if (i < 0 || j < 0 || i >= chs.n || j >= chs.n) return null;
  const k = j * chs.n + i;
  let best: ChannelHit | null = null;
  for (let q = chs.start[k]; q < chs.start[k + 1]; q++) {
    const c = chs.list[chs.items[q] >> 16], s = chs.items[q] & 0xffff;
    if (wetOnly && c.dry) continue;
    const [ax, az] = c.pts[s], [bx, bz] = c.pts[s + 1];
    const dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (!best || d < best.d) best = { c, s, t, d };
  }
  return best;
}

const along = (a: Float32Array, h: ChannelHit) => a[h.s] + (a[h.s + 1] - a[h.s]) * h.t;

/** The ground in a channel, given the grid's height `g` there: the water, the bank, or `g`. */
function channelHeight(chs: Channels, x: number, z: number, g: number): number {
  const h = channelHit(chs, x, z);
  if (!h) return g;
  const bank = along(h.c.bank, h);
  if (h.d >= h.c.half + bank) return g;
  const level = along(h.c.level, h);
  const u = Math.max(0, (h.d - h.c.half) / bank);
  let out = Math.min(g, level + (g - level) * u);
  for (const b of h.c.bridges) {
    const deck = deckAt(b, x, z);
    if (deck !== null) out = Math.max(out, deck);
  }
  return out;
}

/** Within `gap` metres of a channel's bank tops (or, with `wet`, of open water's edge only). */
export function nearChannel(world: World, x: number, z: number, gap: number, wet = false): boolean {
  const chs = world.channels;
  if (!chs) return false;
  const h = channelHit(chs, x, z, wet);
  if (!h) return false;
  return h.d < h.c.half + (wet ? 0 : along(h.c.bank, h)) + gap;
}

/** Smooth a polyline by cutting its corners `times` over; the ends stay put. */
function chaikin(pts: XZ[], times: number): XZ[] {
  let out = pts;
  for (let k = 0; k < times; k++) {
    const next: XZ[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const [ax, az] = out[i], [bx, bz] = out[i + 1];
      next.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** Where two polylines cross: the point, and each line's unit direction there. */
interface Crossing {
  p: XZ;
  a: XZ;
  b: XZ;
}

function crossingsOf(a: XZ[], b: XZ[]): Crossing[] {
  const out: Crossing[] = [];
  for (let i = 0; i < a.length - 1; i++) {
    const [ax, az] = a[i], [bx, bz] = a[i + 1];
    for (let j = 0; j < b.length - 1; j++) {
      const [cx, cz] = b[j], [dx, dz] = b[j + 1];
      if (Math.max(cx, dx) < Math.min(ax, bx) || Math.min(cx, dx) > Math.max(ax, bx) || Math.max(cz, dz) < Math.min(az, bz) || Math.min(cz, dz) > Math.max(az, bz)) continue;
      const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        const la = Math.hypot(bx - ax, bz - az) || 1, lb = Math.hypot(dx - cx, dz - cz) || 1;
        out.push({ p: [ax + (bx - ax) * t, az + (bz - az) * t], a: [(bx - ax) / la, (bz - az) / la], b: [(dx - cx) / lb, (dz - cz) / lb] });
      }
    }
  }
  return out;
}

/**
 * The channels for the rivers, with the water `depth` below `floor` (the bank-top level the
 * grid was carved to, one per point), a bridge where a road crosses a river and a shallow ford
 * where one crosses a wadi, and their buckets.
 */
function buildChannels(f: Heightfield, rivers: Strip[], floors: number[][], roads: Strip[]): Channels {
  const list: Channel[] = rivers.map((r, ri) => {
    // one crossing per place: roads that share a stretch would otherwise lay bridge on bridge
    const crossings: Crossing[] = [];
    for (const c of roads.flatMap((rd) => crossingsOf(r.pts, rd.pts))) {
      if (!crossings.some((o) => Math.hypot(o.p[0] - c.p[0], o.p[1] - c.p[1]) < CROSSING_APART)) crossings.push(c);
    }
    const fords = r.dry ? crossings.map((c) => c.p) : [];
    const n = r.pts.length;
    const level = new Float32Array(n), depth = new Float32Array(n), bank = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const [x, z] = r.pts[i];
      const near = fords.reduce((m, [fx, fz]) => Math.min(m, Math.hypot(fx - x, fz - z)), Infinity);
      // full depth from 70 m out, shallowing to the ford over the last 45 m
      const k = smoothstep(25, 70, near);
      depth[i] = FORD_DEPTH + ((r.dry ? WADI_DEPTH : CHANNEL_DEPTH) - FORD_DEPTH) * k;
      bank[i] = FORD_BANK + ((r.dry ? WADI_BANK : CHANNEL_BANK) - FORD_BANK) * k;
      level[i] = floors[ri][i] - depth[i];
    }
    const half = r.width / 2;
    const bridges = r.dry
      ? []
      : crossings.map(({ p: [x, z], a, b }): Bridge => {
          // the slant of the crossing lengthens the deck: the channel is wider along the road
          const sin = Math.max(0.4, Math.abs(a[0] * b[1] - a[1] * b[0]));
          const span = Math.min(BRIDGE_MAX_HALF, (half + CHANNEL_BANK + BRIDGE_SEAT) / sin);
          const [ux, uz] = b;
          // the water level at the point of the river nearest the crossing
          let k = 0;
          for (let i = 1; i < n; i++) if (Math.hypot(r.pts[i][0] - x, r.pts[i][1] - z) < Math.hypot(r.pts[k][0] - x, r.pts[k][1] - z)) k = i;
          return {
            x, z, ux, uz, half: span, side: BRIDGE_SIDE,
            ya: fieldHeight(f, x - ux * span, z - uz * span),
            yb: fieldHeight(f, x + ux * span, z + uz * span),
            water: level[k],
            wet: half / sin,
          };
        });
    return { pts: r.pts, half, level, depth, bank, dry: !!r.dry, bridges };
  });
  // buckets over the height grid's square, each listing the segments that reach into it
  const cell = 64;
  const x0 = f.x0, z0 = f.z0, n = Math.ceil((f.n * f.cell) / cell);
  const lists: number[][] = Array.from({ length: n * n }, () => []);
  list.forEach((c, ci) => {
    const reach = c.half + CHANNEL_REACH;
    for (let s = 0; s < c.pts.length - 1; s++) {
      const [ax, az] = c.pts[s], [bx, bz] = c.pts[s + 1];
      const i1 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - x0) / cell)), i2 = Math.min(n - 1, Math.floor((Math.max(ax, bx) + reach - x0) / cell));
      const j1 = Math.max(0, Math.floor((Math.min(az, bz) - reach - z0) / cell)), j2 = Math.min(n - 1, Math.floor((Math.max(az, bz) + reach - z0) / cell));
      for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) lists[j * n + i].push(ci * 65536 + s);
    }
  });
  const start = new Int32Array(n * n + 1);
  for (let k = 0; k < n * n; k++) start[k + 1] = start[k] + lists[k].length;
  const items = new Int32Array(start[n * n]);
  for (let k = 0; k < n * n; k++) items.set(lists[k], start[k]);
  return { list, x0, z0, cell, n, start, items };
}

/** Height of the hills alone at (x, z), ignoring buildings. Cheap; used for line of sight. */
/** Open water at (x, z): in a river, not a desert's dry wadi. */
export function onWater(world: World, x: number, z: number): boolean {
  if (world.channels) return nearChannel(world, x, z, 0, true) && !bridgeAt(world, x, z);
  for (const r of world.rivers) {
    if (r.dry) continue;
    const h = r.width / 2;
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      if (x < Math.min(ax, bx) - h || x > Math.max(ax, bx) + h || z < Math.min(az, bz) - h || z > Math.max(az, bz) + h) continue;
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / Math.max(1e-9, dx * dx + dz * dz)));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < h) return true;
    }
  }
  return false;
}

export function terrainHeight(world: World, x: number, z: number): number {
  if (world.heights) {
    const g = fieldHeight(world.heights, x, z);
    return world.channels ? channelHeight(world.channels, x, z, g) : g;
  }
  let h = 0;
  const list = world.grid.get(bucketKey(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
  if (list) for (const hill of list) h = Math.max(h, hillHeight(hill, x, z).h);
  return h;
}

export function groundAt(world: World, x: number, z: number): Ground {
  let h = 0;
  let slope = 0;
  if (world.heights) {
    const s = sampleField(world.heights, x, z);
    h = s.h;
    slope = Math.atan(Math.hypot(s.gx, s.gz));
    // in a river's channel: its water or bank, the slope read across a metre either way
    if (world.channels && nearChannel(world, x, z, 0)) {
      h = terrainHeight(world, x, z);
      const gx = (terrainHeight(world, x + 1, z) - terrainHeight(world, x - 1, z)) / 2;
      const gz = (terrainHeight(world, x, z + 1) - terrainHeight(world, x, z - 1)) / 2;
      slope = Math.atan(Math.hypot(gx, gz));
    }
    if (world.woods && inForest(world.woods, x, z)) return { h: h + TREE_H, slope: 0, trees: true };
  } else if (world.woods && inForest(world.woods, x, z)) {
    // CLASSIC woods stand only on the flat, off the hills
    return { h: TREE_H, slope: 0, trees: true };
  }
  const list = world.grid.get(bucketKey(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
  if (list) {
    for (const hill of list) {
      const r = hillHeight(hill, x, z);
      if (r.h > h) {
        h = r.h;
        slope = Math.atan(hill.h / hill.sides[r.side].d);
      }
    }
  }
  for (const b of world.buildings) {
    if (Math.abs(x - b.x) > 40 || Math.abs(z - b.z) > 40) continue;
    const top = (b.y ?? 0) + b.h;
    if (top > h && inBuilding(b, x, z)) {
      h = top;
      slope = 0;
    }
  }
  return { h, slope };
}

/** How far from a channel's bank tops open country starts, metres: room for a house's walls. */
const LOWLAND_CLEAR = 15;

/**
 * Open, gently sloping country: somewhere to park a vehicle, build a house or plough a field.
 * CLASSIC: anywhere off the hills. RUGGED: off the mountains and not too steep.
 */
export function onLowland(world: World, x: number, z: number): boolean {
  const f = world.heights;
  if (!f) return terrainHeight(world, x, z) <= 0 && !(world.woods && inForest(world.woods, x, z));
  const s = sampleField(f, x, z);
  return fieldValue(f, f.rise, x, z) < 4 && Math.hypot(s.gx, s.gz) < 0.14 && !(world.woods && inForest(world.woods, x, z)) && !nearChannel(world, x, z, LOWLAND_CLEAR);
}

/**
 * The top of whatever is solid at (x, z): the ground, or the canopy where there are woods.
 * Sight and shot stop here: nobody sees or hits anything through the trees.
 */
export function solidHeight(world: World, x: number, z: number): number {
  const h = terrainHeight(world, x, z);
  const w = woodsOf(world);
  return w && inForest(w, x, z) ? h + TREE_H : h;
}

/** Is (x, z) in woodland? On CLASSIC only in the jungle and highland regions. */
export function forestAt(world: World, x: number, z: number): boolean {
  const w = woodsOf(world);
  return !!w && inForest(w, x, z);
}

/**
 * Low among the trees: in or beside a wood, no higher than a little over the canopy.
 * Enemy eyes find you at half the range there.
 */
export function inTreeCover(world: World, x: number, y: number, z: number): boolean {
  const f = woodsOf(world);
  if (!f) return false;
  if (y - terrainHeight(world, x, z) > TREE_H + 15) return false;
  return [[0, 0], [70, 0], [-70, 0], [0, 70], [0, -70]].some(([dx, dz]) => inForest(f, x + dx, z + dz));
}

export function baseAt(world: World, x: number, z: number): Base | undefined {
  return world.bases.find((b) => Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.l / 2);
}

function addToGrid(grid: Map<number, Hill[]>, hill: Hill) {
  const r = hill.radius;
  for (let ix = Math.floor((hill.cx - r) / BUCKET); ix <= Math.floor((hill.cx + r) / BUCKET); ix++) {
    for (let iz = Math.floor((hill.cz - r) / BUCKET); iz <= Math.floor((hill.cz + r) / BUCKET); iz++) {
      const k = bucketKey(ix, iz);
      const list = grid.get(k);
      if (list) list.push(hill);
      else grid.set(k, [hill]);
    }
  }
}

function wander(rand: () => number, start: XZ, heading: number, step: number, turn: number, width: number): Strip {
  const pts: XZ[] = [start];
  let [x, z] = start;
  let a = heading;
  for (let i = 0; i < 200 * SCALE; i++) {
    a += (rand() - 0.5) * turn;
    x += Math.sin(a) * step;
    z -= Math.cos(a) * step;
    pts.push([x, z]);
    if (Math.abs(x) > HALF + 600 || Math.abs(z) > HALF + 600) break;
  }
  return { pts, width };
}

export function generateWorld(seed: number, terrain: TerrainKind = 'classic'): World {
  const rand = rng(seed);
  const k = SCALE;
  const home: Base = { name: 'HOME BASE', x: -600 * k, z: 4200 * k, w: 260, l: 200, friendly: true, forward: false };
  // two forward bases nearer the front, west and east; their own random stream so the
  // rest of the map stays as it was
  const fr = rng(seed * 31 + 7);
  const forward: Base[] = [
    { name: 'FORWARD BASE ALPHA', x: (-3800 + (fr() - 0.5) * 1200) * k, z: (600 + (fr() - 0.5) * 1200) * k, w: 150, l: 120, friendly: true, forward: true },
    { name: 'FORWARD BASE BRAVO', x: (2700 + (fr() - 0.5) * 1200) * k, z: (1300 + (fr() - 0.5) * 1200) * k, w: 150, l: 120, friendly: true, forward: true },
  ];
  const bases: Base[] = [home, ...forward];

  // Buildings at the home base: hangars along the north edge, a tower, barracks.
  const buildings: Building[] = [
    { x: home.x - 112, z: home.z - 55, w: 26, l: 46, h: 12, rot: 0, kind: 'hangar', friendly: true },
    { x: home.x - 112, z: home.z + 2, w: 26, l: 46, h: 12, rot: 0, kind: 'hangar', friendly: true },
    { x: home.x + 110, z: home.z - 85, w: 8, l: 8, h: 18, rot: 0, kind: 'tower', friendly: true },
    { x: home.x + 105, z: home.z + 60, w: 12, l: 30, h: 5, rot: 0, kind: 'barracks', friendly: true },
    { x: home.x + 85, z: home.z + 60, w: 12, l: 30, h: 5, rot: 0, kind: 'barracks', friendly: true },
    { x: home.x - 110, z: home.z + 62, w: 10, l: 10, h: 7, rot: 0, kind: 'tank', friendly: true },
    { x: home.x - 110, z: home.z + 80, w: 10, l: 10, h: 7, rot: 0, kind: 'tank', friendly: true },
  ];
  // each forward base: a tent and two fuel bladders along the west edge
  for (const b of forward) {
    buildings.push(
      { x: b.x - 55, z: b.z - 35, w: 10, l: 22, h: 4, rot: 0, kind: 'tent', friendly: true },
      { x: b.x - 58, z: b.z + 19, w: 7, l: 11, h: 1.2, rot: 0, kind: 'bladder', friendly: true },
      { x: b.x - 58, z: b.z + 37, w: 7, l: 11, h: 1.2, rot: 0, kind: 'bladder', friendly: true },
    );
  }


  // Hills
  const hills: Hill[] = [];
  const grid = new Map<number, Hill[]>();
  let tries = 0;
  while (hills.length < 75 * AREA && tries < 2000 * AREA) {
    tries++;
    const cx = (rand() - 0.5) * (SECTOR - 800);
    const cz = (rand() - 0.5) * (SECTOR - 800);
    const radius = 160 + rand() * 300;
    const stretch = 1 + rand() * 1.3;
    if (Math.hypot(cx - home.x, cz - home.z) < radius * stretch + 700) continue;
    if (forward.some((b) => Math.hypot(cx - b.x, cz - b.z) < radius * stretch + 450)) continue;
    const h = 45 + rand() * rand() * 200;
    const sides = rand() < 0.45 ? 3 : 4;
    const hill = makeHill(cx, cz, h, radius, sides, rand() * Math.PI * 2, stretch, rand() * Math.PI);
    hills.push(hill);
    addToGrid(grid, hill);
  }

  // Ridges: chains of long, overlapping pyramids with passes between them, so there are
  // valleys to fly up and crests to pop up over. Their own random stream, so the rest of the
  // map stays where it was.
  const rr = rng(seed * 17 + 3);
  const clear = (x: number, z: number, reach: number) =>
    Math.hypot(x - home.x, z - home.z) > reach + 900 && forward.every((b) => Math.hypot(x - b.x, z - b.z) > reach + 500);
  for (let chain = 0; chain < RIDGES * AREA; chain++) {
    let x = (rr() - 0.5) * (SECTOR - 2000);
    let z = (rr() - 0.5) * (SECTOR - 2000);
    let a = rr() * Math.PI * 2;
    const top = 110 + rr() * 150;
    const links = 4 + Math.floor(rr() * 4);
    for (let i = 0; i < links; i++) {
      const radius = 200 + rr() * 180;
      const stretch = 1.7 + rr() * 0.8;
      // a pass now and then: a low saddle, or a gap
      const saddle = rr();
      const h = saddle < 0.15 ? 0 : top * (saddle < 0.35 ? 0.35 + rr() * 0.2 : 0.7 + rr() * 0.3);
      if (h > 0 && Math.abs(x) < HALF - 300 && Math.abs(z) < HALF - 300 && clear(x, z, radius * stretch)) {
        const hill = makeHill(x, z, h, radius, rr() < 0.3 ? 3 : 4, rr() * Math.PI * 2, stretch, Math.atan2(-Math.cos(a), Math.sin(a)));
        hills.push(hill);
        addToGrid(grid, hill);
      }
      const step = radius * stretch * (1.1 + rr() * 0.4);
      x += Math.sin(a) * step;
      z -= Math.cos(a) * step;
      a += (rr() - 0.5) * 0.9;
    }
  }

  // Rivers: long meandering strips entering from the west or north.
  const rivers: Strip[] = [];
  rivers.push(wander(rand, [-HALF - 500, (-2000 + rand() * 3000) * k], 90 * DEG, 220, 0.7, 18));
  rivers.push(wander(rand, [(-1500 + rand() * 4000) * k, -HALF - 500], 170 * DEG, 220, 0.7, 14));

  // Roads: one from the base heading north, two crossing the sector.
  const roads: Strip[] = [];
  roads.push(wander(rand, [home.x + 140, home.z], 0, 500, 0.35, 8));
  roads.push(wander(rand, [-HALF - 400, (2500 - rand() * 6000) * k], 90 * DEG, 600, 0.3, 8));
  roads.push(wander(rand, [HALF + 400, (-3000 + rand() * 3000) * k], 260 * DEG, 600, 0.3, 8));
  // a bigger sector gets more of both, from their own stream so the first ones stay put
  if (k > 1) {
    const xr = rng(seed * 41 + 5);
    rivers.push(wander(xr, [HALF + 500, (1000 + xr() * 4000) * k], 265 * DEG, 220, 0.7, 14));
    roads.push(wander(xr, [(-2000 + xr() * 4000) * k, HALF + 400], 0, 600, 0.3, 8));
    roads.push(wander(xr, [(1000 + xr() * 3000) * k, -HALF - 400], 185 * DEG, 600, 0.3, 8));
    roads.push(wander(xr, [forward[0].x + 80, forward[0].z], 0, 500, 0.35, 8));
  }

  // desert: only the first river carries water; the rest are dry wadis
  if ((REGION.land === 'desert')) rivers.forEach((r, i) => (r.dry = i > 0));
  const wet = rivers.filter((r) => !r.dry);

  // RUGGED: the same rivers, roads and bases, but mountain ranges on a height grid instead of
  // the pyramids. The hills are still generated above so the random stream, and with it the
  // rest of the map, stays the same as CLASSIC.
  let heights: Heightfield | null = null;
  let ruggedWoods: WoodGrid | null = null;
  let channels: Channels | null = null;
  if (terrain === 'rugged') {
    // smooth meanders: the 220 m legs cut into curves (CLASSIC keeps its straight legs)
    for (const r of rivers) r.pts = chaikin(r.pts, 2);
    hills.length = 0;
    grid.clear();
    const f = buildRugged(seed, SECTOR, 1200, {
      strips: rivers.map((r) => ({ pts: r.pts, flat: r.width / 2 + 110, ramp: 650 })),
      spots: bases.map((b) => ({ x: b.x, z: b.z, flat: b.forward ? 450 : 800, ramp: 700 })),
    }, REGION.relief);
    heights = f;
    // roads join the same places as on CLASSIC, but the way a road builder would: along the
    // valleys and over the passes, on an even bed cut into the slopes
    const wet = rivers.filter((r) => !r.dry);
    for (const r of roads) r.pts = routeRoad(f, r.pts[0], r.pts[r.pts.length - 1], wet);
    // rivers first, in a smoothed bed a little below their banks, so a road beside a river is
    // levelled on the bank as it ends up
    // (the bed is the bank-top level the grid is carved to; the channel is sunk below it)
    const beds = rivers.map((r) => {
      // the lowest ground nearby along its course (about 700 m each way), smoothed, so it never
      // rides over a swell
      const raw = levelsAlong(f, r.pts);
      const low = raw.map((_, i) => Math.min(...raw.slice(Math.max(0, i - 12), i + 13)));
      return smoothLevels(low, 12).map((v) => Math.max(0, v - 1));
    });
    rivers.forEach((r, i) => carveStrip(f, r.pts, beds[i], r.width / 2 + 25, 170));
    for (const r of roads) carveStrip(f, r.pts, limitGrade(r.pts, smoothLevels(levelsAlong(f, r.pts), 6), 0.12), r.width / 2 + 30, 90);
    // the channel again where a road crossed it: a ford, kept narrow so the roads nearby stay put
    rivers.forEach((r, i) => carveStrip(f, r.pts, beds[i], r.width / 2 + 10, 40));
    // each base on a level pad
    for (const b of bases) levelSpot(f, b.x, b.z, Math.hypot(b.w, b.l) / 2 + 40, 260, fieldHeight(f, b.x, b.z));
    updateRise(f);
    channels = buildChannels(f, rivers, beds, roads);
    // woods, clear of the rivers, roads and bases
    // jungle: thick, and up the mountainsides too
    ruggedWoods = buildForest(f, seed, {
      strips: [...rivers, ...roads].map((r) => ({ pts: r.pts, flat: r.width / 2 + 75, ramp: 1 })),
      spots: bases.map((b) => ({ x: b.x, z: b.z, flat: b.forward ? 400 : 650, ramp: 1 })),
    }, REGION.land === 'jungle' ? JUNGLE : REGION.land === 'highland' ? HIGHLAND : undefined);
    // desert: no woods, only palm groves along the river
    if ((REGION.land === 'desert')) ruggedWoods = palmGroves(f, seed, wet, roads, bases);
  }

  // enough of a world for onLowland before the rest exists
  const relief = { heights, hills, grid, woods: ruggedWoods, channels, rivers } as World;
  // Fields (on RUGGED, only on open country)
  const fields: Field[] = [];
  for (let i = 0; i < 60 * AREA; i++) {
    const cx = (rand() - 0.5) * SECTOR;
    const cz = (rand() - 0.5) * SECTOR;
    if (bases.some((b) => Math.abs(cx - b.x) < b.w && Math.abs(cz - b.z) < b.l)) continue;
    const f: Field = { cx, cz, w: 150 + rand() * 450, l: 150 + rand() * 450, rot: rand() * Math.PI, shade: Math.floor(rand() * 3) };
    if (heights && fieldCorners(f).some(([x, z]) => !onLowland(relief, x, z))) continue;
    // never across a river: no point of it inside the field, with room for its banks
    if (heights && rivers.some((r) => r.pts.some(([x, z]) => inField(f, x, z, 30)))) continue;
    // desert and jungle: fields (paddies in the jungle) only where a river waters them
    if ((REGION.land === 'desert' || REGION.land === 'jungle') && !nearStrip(wet, cx, cz, IRRIGATED)) continue;
    fields.push(f);
  }

  // Scattered farm buildings in small clusters, kept off the hills.
  const bridges = channels ? channels.list.flatMap((c) => c.bridges) : [];
  const world: World = { seed, hills, roads, rivers, fields, buildings, bases, home, grid, heights, channels, bridges, woods: ruggedWoods, scenery: { tufts: [], parcels: [], rows: [] } };
  // where a pontoon beside each bridge would float (PLAN.md 24.4): the water on its own line
  for (const b of bridges) b.float = floatReach(world, b);
  for (let c = 0; c < 14 * AREA; c++) {
    const cx = (rand() - 0.5) * (SECTOR - 1200);
    const cz = (rand() - 0.5) * (SECTOR - 1200);
    if (bases.some((b) => Math.hypot(cx - b.x, cz - b.z) < (b.forward ? 350 : 600))) continue;
    const n = 2 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      const x = cx + (rand() - 0.5) * 90;
      const z = cz + (rand() - 0.5) * 90;
      if (heights ? !onLowland(world, x, z) || groundAt(world, x, z).h > terrainHeight(world, x, z) : groundAt(world, x, z).h > 0) continue;
      // never into a neighbour: two of the largest houses, turned any way, clear at this distance
      if (buildings.some((o) => Math.hypot(o.x - x, o.z - z) < 23)) continue;
      buildings.push({ x, z, w: 10 + rand() * 8, l: 8 + rand() * 6, h: 5 + rand() * 3, rot: rand() * Math.PI, kind: 'house', friendly: true });
    }
  }
  // CLASSIC jungle and highland forest: on the flat between the hills, clear of the rivers,
  // roads and bases (own noise stream, so nothing else in the world moves)
  const wooded = REGION.land === 'jungle' || REGION.land === 'highland';
  if (wooded && !heights) {
    const strips = [...rivers, ...roads];
    world.woods = buildClassicWoods(seed, SECTOR, REGION.land === 'jungle' ? JUNGLE.cover : HIGHLAND.cover, (x, z) =>
      [[0, 0], [60, 60], [-60, 60], [60, -60], [-60, -60]].every(([dx, dz]) => terrainHeight(world, x + dx, z + dz) <= 0) &&
      !nearStrip(strips, x, z, 75) &&
      !bases.some((b) => Math.hypot(x - b.x, z - b.z) < (b.forward ? 400 : 650)));
  }
  world.scenery = addScenery(world);
  // jungle: clearings for the paddies, crops and villages
  const woods = woodsOf(world);
  if (wooded && woods) {
    for (const fl of fields) clearForest(woods, fl.cx, fl.cz, Math.max(fl.w, fl.l) / 2 + 30);
    for (const p of world.scenery.parcels) clearForest(woods, (p.corners[0][0] + p.corners[2][0]) / 2, (p.corners[0][1] + p.corners[2][1]) / 2, 90);
    for (const b of buildings) clearForest(woods, b.x, b.z, 40);
    addCamps(world, woods, seed);
  }
  // RUGGED: every building stands at the lowest ground under its walls
  if (heights) {
    for (const b of buildings) {
      const c = Math.cos(b.rot), s = Math.sin(b.rot);
      let y = terrainHeight(world, b.x, b.z);
      for (const [a, d] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const px = (a * b.w) / 2, pz = (d * b.l) / 2;
        y = Math.min(y, terrainHeight(world, b.x + px * c - pz * s, b.z + px * s + pz * c));
      }
      b.y = y;
    }
  }
  return world;
}

/** How far either side of a desert river the land is watered: fields, farms and palms. */
export const IRRIGATED = 1400;

/** Palm groves in a belt along the desert river, on the grid cells the woods would use. */
function palmGroves(f: Heightfield, seed: number, wet: Strip[], roads: Strip[], bases: Base[]): WoodGrid {
  const g = woodGridOver(f);
  const out = g.forest;
  const r = rng(seed * 59 + 13);
  for (let j = 0; j < g.n; j++) {
    for (let i = 0; i < g.n; i++) {
      const pick = r();
      const x = g.x0 + (i + 0.5) * g.cell, z = g.z0 + (j + 0.5) * g.cell;
      if (pick > 0.45 || !nearStrip(wet, x, z, 500) || nearStrip(wet, x, z, 70)) continue;
      if (nearStrip(roads, x, z, 60) || bases.some((b) => Math.hypot(x - b.x, z - b.z) < (b.forward ? 400 : 650))) continue;
      out[j * g.n + i] = 1;
    }
  }
  return g;
}

/** Jungle cover: thick on the lowland, still dense up the slopes. */
const JUNGLE: ForestCover = { cover: 0.4, slope: 0.95, rise: 520 };
/** Highland forest: thick on the slopes, broken by farms in the valleys, thinning near the tops. */
const HIGHLAND: ForestCover = { cover: 0.5, slope: 0.85, rise: 480 };

/** Cut a round clearing into the woods. */
function clearForest(f: WoodGrid, x: number, z: number, r: number) {
  const i0 = Math.max(0, Math.floor((x - r - f.x0) / f.cell)), i1 = Math.min(f.n - 1, Math.floor((x + r - f.x0) / f.cell));
  const j0 = Math.max(0, Math.floor((z - r - f.z0) / f.cell)), j1 = Math.min(f.n - 1, Math.floor((z + r - f.z0) / f.cell));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (Math.hypot(f.x0 + (i + 0.5) * f.cell - x, f.z0 + (j + 0.5) * f.cell - z) < r + f.cell / 2) f.forest![j * f.n + i] = 0;
    }
  }
}

/**
 * Radius of a camp's clearing: room for a group's vehicles and huts, and no more. The woods
 * come in 100 m cells, so every cell reaching within this is cut: about 300 m across.
 */
export const CAMP_CLEARING = 85;
/** How far from the middle of a camp its vehicles and huts stand. */
export const CAMP_SPREAD = 60;

/**
 * Jungle and highland: camps deep in the woods, each a small clearing with a few huts at the
 * tree line and a footpath winding out under the trees to the nearest road. Own random stream,
 * so nothing else in the world moves. The enemy's infantry, bunker and supply groups set up here.
 */
function addCamps(world: World, woods: WoodGrid, seed: number) {
  const r = rng(seed * 71 + 11);
  const k = SCALE;
  const home = world.home;
  // the camps need level ground under the trees
  const level = (x: number, z: number) => {
    const f = world.heights;
    if (!f) return terrainHeight(world, x, z) <= 0;
    const s = sampleField(f, x, z);
    return fieldValue(f, f.rise, x, z) < 4 && Math.hypot(s.gx, s.gz) < 0.14;
  };
  // deep in a wood: most of the ground for 300 m round is trees
  const deep = (x: number, z: number) => {
    let n = 0, t = 0;
    for (let dx = -300; dx <= 300; dx += 100) for (let dz = -300; dz <= 300; dz += 100) { t++; if (inForest(woods, x + dx, z + dz)) n++; }
    return n / t >= 0.85;
  };
  const camps: Camp[] = [];
  for (let t = 0; camps.length < 5 * AREA && t < 4000 * AREA; t++) {
    const x = (r() - 0.5) * (SECTOR - 1600), z = (r() - 0.5) * (SECTOR - 1600);
    if (Math.hypot(x - home.x, z - home.z) < 2500 * k) continue;
    if (world.bases.some((b) => Math.hypot(x - b.x, z - b.z) < 2000)) continue;
    if (camps.some((c) => Math.hypot(c.x - x, c.z - z) < 1500 * k)) continue;
    if (!inForest(woods, x, z) || !deep(x, z)) continue;
    if (![[0, 0], [90, 0], [-90, 0], [0, 90], [0, -90]].every(([dx, dz]) => level(x + dx, z + dz))) continue;
    camps.push({ x, z });
  }
  const trails: Strip[] = [];
  const roadPts = world.roads.flatMap((rd) => rd.pts).filter(([x, z]) => Math.abs(x) < HALF && Math.abs(z) < HALF);
  for (const c of camps) {
    clearForest(woods, c.x, c.z, CAMP_CLEARING);
    // three or four huts round the edge of the clearing
    const n = 3 + Math.floor(r() * 2);
    const a0 = r() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.6, d = CAMP_SPREAD + r() * 12;
      const hx = c.x + Math.sin(a) * d, hz = c.z - Math.cos(a) * d;
      world.buildings.push({ x: hx, z: hz, w: 6 + r() * 3, l: 5 + r() * 2, h: 3.5 + r(), rot: a, kind: 'house', friendly: false });
      clearForest(woods, hx, hz, 25);
    }
    // the trail: from the edge of the clearing to the nearest road
    if (roadPts.length === 0) continue;
    let to = roadPts[0];
    for (const p of roadPts) if (Math.hypot(p[0] - c.x, p[1] - c.z) < Math.hypot(to[0] - c.x, to[1] - c.z)) to = p;
    let a = Math.atan2(to[0] - c.x, -(to[1] - c.z));
    const from: XZ = [c.x + Math.sin(a) * CAMP_CLEARING * 0.6, c.z - Math.cos(a) * CAMP_CLEARING * 0.6];
    let pts: XZ[];
    if (world.heights) {
      // RUGGED: along the valleys, the easy way, as feet would find it
      pts = routeRoad(world.heights, from, to);
    } else {
      pts = [from];
      let [x, z] = from;
      while (Math.hypot(to[0] - x, to[1] - z) > 140 && pts.length < 400) {
        const want = Math.atan2(to[0] - x, -(to[1] - z));
        a += clamp(Math.atan2(Math.sin(want - a), Math.cos(want - a)), -0.6, 0.6) * 0.5 + (r() - 0.5) * 0.9;
        x += Math.sin(a) * 90;
        z -= Math.cos(a) * 90;
        pts.push([x, z]);
      }
      pts.push(to);
    }
    trails.push({ pts, width: 3 });
  }
  world.camps = camps;
  world.trails = trails;
}

/** A field's corners and centre, for checking it lies on level ground. */
/** Is (x, z) inside the field, grown by `grow` metres each side? */
function inField(f: Field, x: number, z: number, grow: number): boolean {
  const c = Math.cos(f.rot), s = Math.sin(f.rot);
  const dx = x - f.cx, dz = z - f.cz;
  // the field's own axes (fieldCorners turns them by rot the same way)
  const a = dx * c + dz * s, b = -dx * s + dz * c;
  return Math.abs(a) <= f.w / 2 + grow && Math.abs(b) <= f.l / 2 + grow;
}

function fieldCorners(f: Field): XZ[] {
  const c = Math.cos(f.rot), s = Math.sin(f.rot);
  const pts: XZ[] = [[f.cx, f.cz]];
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]]) {
    const px = (a * f.w) / 2, pz = (b * f.l) / 2;
    pts.push([f.cx + px * c - pz * s, f.cz + px * s + pz * c]);
  }
  return pts;
}
