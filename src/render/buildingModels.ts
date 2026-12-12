// Buildings: the bases (arched hangars, the control tower, barracks, the fuel store, tents and
// fuel bladders, and the clutter round them) and the villages and towns, built the way each
// region builds: steep tiled gables in Europe, flat roofs behind parapets in the desert, houses
// on stilts under thatch in the jungle, white walls, painted plinths and verandas in the
// highlands; town blocks with shopfronts and rows of windows; a church (or minaret, or pagoda)
// with its nave.
//
// There are hundreds of them, so each is written straight into one vertex-coloured mesh per map
// tile (tiles.ts): a whole tile's buildings cost a single draw, and tiles out of view are skipped.

import * as THREE from 'three';
import { REGION } from '../sim/region';
import { terrainHeight, type Building, type World } from '../sim/terrain';
import { PAL } from './palette';
import { ball, cyl, dome, lathe, rod, slab, type G, type P2, type P3 } from './shapes';
import { flirAware, tileOf } from './tiles';

type Col = string | THREE.Color;

const known = new Map<string, THREE.Color>();
function colour(c: Col): THREE.Color {
  if (typeof c !== 'string') return c;
  let k = known.get(c);
  if (!k) known.set(c, (k = new THREE.Color(c)));
  return k;
}

/** A colour a little lighter or darker, so a row of houses is not all one paint. */
function shade(c: Col, f: number): THREE.Color {
  return colour(c).clone().multiplyScalar(f);
}

/** 0..1 from an integer, the same every time. */
function hash(i: number, salt = 0): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Writes triangles with colours into one big list, in a building's own frame: x across its
 * width, z along its length, y up from its ground.
 */
class Baker {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  private c = 1;
  private s = 0;
  private ox = 0;
  private oy = 0;
  private oz = 0;

  /** Set the frame: origin and turn, as the buildings are turned (-rot about y). */
  frame(x: number, y: number, z: number, rot: number) {
    this.c = Math.cos(rot);
    this.s = Math.sin(rot);
    this.ox = x;
    this.oy = y;
    this.oz = z;
  }

  private v(x: number, y: number, z: number, k: THREE.Color) {
    this.pos.push(this.ox + x * this.c - z * this.s, this.oy + y, this.oz + x * this.s + z * this.c);
    this.col.push(k.r, k.g, k.b);
  }

  tri(a: P3, b: P3, c: P3, col: Col) {
    const k = colour(col);
    this.v(a[0], a[1], a[2], k);
    this.v(b[0], b[1], b[2], k);
    this.v(c[0], c[1], c[2], k);
  }

  quad(a: P3, b: P3, c: P3, d: P3, col: Col) {
    this.tri(a, b, c, col);
    this.tri(a, c, d, col);
  }

  /** The four sides of a box, no top or bottom. */
  walls(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col: Col) {
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], col);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], col);
  }

  /** A box with its top (no bottom: it stands on something). */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col: Col) {
    this.walls(x0, y0, z0, x1, y1, z1, col);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], col);
  }

  /** A shape from shapes.ts, in the building's frame. */
  geo(g: G, col: Col) {
    const k = colour(col);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) this.v(p.getX(i), p.getY(i), p.getZ(i), k);
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return new THREE.Mesh(g, material);
  }
}

// ---------------------------------------------------------------- walls, windows, roofs

/** A footprint in the building's frame. */
interface Fp {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const fp = (W: number, L: number, cx = 0, cz = 0): Fp => ({ x0: cx - W / 2, x1: cx + W / 2, z0: cz - L / 2, z1: cz + L / 2 });

/** Walls: 0 front (-z), 1 back (+z), 2 left (-x), 3 right (+x). */
type Side = 0 | 1 | 2 | 3;
const lengthOf = (f: Fp, side: Side) => (side < 2 ? f.x1 - f.x0 : f.z1 - f.z0);

/** A rectangle on a wall, `d` out from it; u from the wall's middle along it. */
function onWall(k: Baker, f: Fp, side: Side, u0: number, y0: number, u1: number, y1: number, d: number, col: Col) {
  const mx = (f.x0 + f.x1) / 2, mz = (f.z0 + f.z1) / 2;
  const p = (u: number, y: number): P3 =>
    side === 0 ? [mx + u, y, f.z0 - d] : side === 1 ? [mx + u, y, f.z1 + d] : side === 2 ? [f.x0 - d, y, mz + u] : [f.x1 + d, y, mz + u];
  k.quad(p(u0, y0), p(u1, y0), p(u1, y1), p(u0, y1), col);
}

/** A band right round the walls (a plinth, a painted base, a string course). */
function band(k: Baker, f: Fp, y0: number, y1: number, d: number, col: Col) {
  for (const s of [0, 1, 2, 3] as Side[]) {
    const h = lengthOf(f, s) / 2 + d;
    onWall(k, f, s, -h, y0, h, y1, d, col);
  }
}

interface Row {
  n: number;
  y0: number;
  y1: number;
  /** Window width. */
  w: number;
  glass: Col;
  frame?: Col;
  shutter?: Col;
  /** Leave this one out (the door goes there). */
  skip?: number;
}

/** Windows evenly along a wall. */
function windows(k: Baker, f: Fp, side: Side, r: Row) {
  const len = lengthOf(f, side);
  for (let j = 0; j < r.n; j++) {
    if (j === r.skip) continue;
    const u = -len / 2 + ((j + 0.5) * len) / r.n;
    if (r.frame) onWall(k, f, side, u - r.w / 2 - 0.12, r.y0 - 0.12, u + r.w / 2 + 0.12, r.y1 + 0.12, 0.02, r.frame);
    onWall(k, f, side, u - r.w / 2, r.y0, u + r.w / 2, r.y1, 0.04, r.glass);
    if (r.shutter) for (const s of [-1, 1]) onWall(k, f, side, u + s * (r.w / 2 + 0.14), r.y0, u + s * (r.w / 2 + 0.14 + r.w * 0.48), r.y1, 0.03, r.shutter);
  }
}

/** The u of window slot j on a wall of n slots. */
const slot = (f: Fp, side: Side, n: number, j: number) => -lengthOf(f, side) / 2 + ((j + 0.5) * lengthOf(f, side)) / n;

/**
 * A gabled roof over a footprint, ridge along x: eaves at `eave`, ridge at `ridge`, overhanging
 * by `o` at the eaves and `og` at the gables, `t` thick. Gable ends filled in `gableCol` if given.
 */
function gable(k: Baker, f: Fp, eave: number, ridge: number, o: number, og: number, t: number, roof: Col, gableCol?: Col, under: Col = '#3a3430') {
  const cz = (f.z0 + f.z1) / 2, half = (f.z1 - f.z0) / 2;
  const slope = (ridge - eave) / half;
  const ey = eave - o * slope;
  const x0 = f.x0 - og, x1 = f.x1 + og, za = cz - half - o, zb = cz + half + o;
  if (gableCol) for (const x of [f.x0, f.x1]) k.tri([x, eave, f.z0], [x, eave, f.z1], [x, ridge, cz], gableCol);
  for (const z of [za, zb]) {
    k.quad([x0, ey + t, z], [x1, ey + t, z], [x1, ridge + t, cz], [x0, ridge + t, cz], roof);
    k.quad([x0, ey, z], [x1, ey, z], [x1, ridge, cz], [x0, ridge, cz], under);
    k.quad([x0, ey, z], [x1, ey, z], [x1, ey + t, z], [x0, ey + t, z], shade(roof, 0.8));
    for (const x of [x0, x1]) k.quad([x, ey, z], [x, ridge, cz], [x, ridge + t, cz], [x, ey + t, z], shade(roof, 0.8));
  }
  k.box(x0, ridge + t - 0.06, cz - 0.16, x1, ridge + t + 0.1, cz + 0.16, shade(roof, 0.75));
}

/** A hipped roof (a pyramid when the footprint is square), overhanging by `o`. */
function hip(k: Baker, f: Fp, eave: number, ridge: number, o: number, roof: Col, under: Col = '#3a3430', fascia = 0.18) {
  const cx = (f.x0 + f.x1) / 2, cz = (f.z0 + f.z1) / 2;
  const hw = (f.x1 - f.x0) / 2 + o, hl = (f.z1 - f.z0) / 2 + o;
  const along = hw >= hl;
  const slope = (ridge - eave) / ((along ? hl : hw) - o);
  const ey = eave - o * slope;
  const r = Math.abs(hw - hl);
  const A: P3 = [cx - hw, ey, cz - hl], B: P3 = [cx + hw, ey, cz - hl], C: P3 = [cx + hw, ey, cz + hl], D: P3 = [cx - hw, ey, cz + hl];
  const R1: P3 = along ? [cx - r, ridge, cz] : [cx, ridge, cz - r];
  const R2: P3 = along ? [cx + r, ridge, cz] : [cx, ridge, cz + r];
  if (along) {
    k.quad(A, B, R2, R1, roof);
    k.quad(C, D, R1, R2, roof);
    k.tri(B, C, R2, shade(roof, 0.95));
    k.tri(D, A, R1, shade(roof, 0.95));
  } else {
    k.quad(B, C, R2, R1, roof);
    k.quad(D, A, R1, R2, roof);
    k.tri(A, B, R1, shade(roof, 0.95));
    k.tri(C, D, R2, shade(roof, 0.95));
  }
  k.quad(A, B, C, D, under);
  // fascia board round the eaves
  const lo = (p: P3): P3 => [p[0], p[1] - fascia, p[2]];
  for (const [p, q] of [[A, B], [B, C], [C, D], [D, A]]) k.quad(lo(p), lo(q), q, p, shade(roof, 0.7));
}

/** A flat roof inside parapet walls: the roof surface at `y`, the parapet up to `top`. */
function flatRoof(k: Baker, f: Fp, y: number, top: number, t: number, roof: Col, coping: Col) {
  k.quad([f.x0, y, f.z0], [f.x1, y, f.z0], [f.x1, y, f.z1], [f.x0, y, f.z1], roof);
  // parapet: inner faces and the coping on top
  k.walls(f.x0 + t, y, f.z0 + t, f.x1 - t, top, f.z1 - t, shade(coping, 0.85));
  for (const [a, b, c, d] of [
    [[f.x0, f.z0], [f.x1, f.z0], [f.x1 - t, f.z0 + t], [f.x0 + t, f.z0 + t]],
    [[f.x1, f.z0], [f.x1, f.z1], [f.x1 - t, f.z1 - t], [f.x1 - t, f.z0 + t]],
    [[f.x1, f.z1], [f.x0, f.z1], [f.x0 + t, f.z1 - t], [f.x1 - t, f.z1 - t]],
    [[f.x0, f.z1], [f.x0, f.z0], [f.x0 + t, f.z0 + t], [f.x0 + t, f.z1 - t]],
  ] as P2[][]) {
    k.quad([a[0], top, a[1]], [b[0], top, b[1]], [c[0], top, c[1]], [d[0], top, d[1]], coping);
  }
}

/** A door on a wall: frame, leaf and step. */
function door(k: Baker, f: Fp, side: Side, u: number, w: number, h: number, leaf: Col, frame: Col = '#d8d4c8', y = 0) {
  onWall(k, f, side, u - w / 2 - 0.12, y, u + w / 2 + 0.12, y + h + 0.12, 0.02, frame);
  onWall(k, f, side, u - w / 2, y, u + w / 2, y + h, 0.04, leaf);
}

// ---------------------------------------------------------------- colours

const GLASS = '#2a3442';
const DARK_GLASS = '#1c242e';
const OPENING = '#201c18';
const WOOD = '#5a4028';
const DOOR = '#4a3020';
const TRIM = '#e4e0d4';
const BRICK = '#8a4a36';
const THATCH = '#8a7444';
const BAMBOO = '#a08a5a';
const SLATE = '#4c5058';
const COPPER = '#5f8a78';
const GOLD = '#c8a040';
const METAL = '#8a8e84';
const BASE_BANDS = ['#4a78a0', '#5a8a50', '#b07a40', '#9a4a40', '#7a6aa0'];
const SHOP_FASCIA = ['#8a3a30', '#2a4a6a', '#4a6a3a', '#6a5a40', '#7a7a74'];
const SHUTTERS = ['#3e5a3a', '#5a3e2a', '#3e4a5a'];

/** Wall colour for building i in the current region. */
function wallOf(i: number): THREE.Color {
  const base = hash(i, 1) < 0.5 ? PAL.building : PAL.wallWhite;
  return shade(base, 0.9 + 0.16 * hash(i, 2));
}

function roofOf(i: number): THREE.Color {
  return shade(hash(i, 3) < 0.55 ? PAL.roofRed : PAL.roof, 0.88 + 0.18 * hash(i, 4));
}

// ---------------------------------------------------------------- houses

/** Europe: plastered walls on a plinth, a steep tiled gable or hip, chimney, framed windows, shutters on some. */
function euroHouse(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const hw = Math.min(h * 0.6, 5.8);
  const wall = wallOf(i);
  const roof = roofOf(i);
  k.box(f.x0 - 0.06, 0, f.z0 - 0.06, f.x1 + 0.06, 0.5, f.z1 + 0.06, shade('#8a8478', 0.9 + 0.1 * hash(i, 5)));
  k.walls(f.x0, 0.5, f.z0, f.x1, hw, f.z1, wall);
  const hipped = hash(i, 6) < 0.3;
  if (hipped) hip(k, f, hw, h, 0.55, roof);
  else gable(k, f, hw, h, 0.5, 0.35, 0.16, roof, wall);
  const shutter = hash(i, 7) < 0.45 ? SHUTTERS[Math.floor(hash(i, 8) * SHUTTERS.length)] : undefined;
  const n = Math.max(2, Math.round(W / 3.2));
  const dj = 1 + Math.floor(hash(i, 9) * Math.max(1, n - 2));
  const row = { n, w: 1.0, glass: GLASS, frame: TRIM, shutter };
  windows(k, f, 0, { ...row, y0: 1.1, y1: 2.3, skip: dj });
  windows(k, f, 1, { ...row, y0: 1.1, y1: 2.3 });
  if (hw > 4.6) for (const s of [0, 1] as Side[]) windows(k, f, s, { ...row, y0: hw - 1.75, y1: hw - 0.65 });
  const n2 = Math.max(1, Math.round(L / 4));
  for (const s of [2, 3] as Side[]) {
    windows(k, f, s, { ...row, n: n2, y0: 1.1, y1: 2.3 });
    if (!hipped && h - hw > 2.4) windows(k, f, s, { n: 1, w: 0.7, y0: hw + 0.5, y1: hw + 1.3, glass: GLASS, frame: TRIM });
  }
  door(k, f, 0, slot(f, 0, n, dj), 1.1, 2.2, DOOR, TRIM, 0.5);
  k.box(slot(f, 0, n, dj) - 0.8, 0, f.z0 - 0.7, slot(f, 0, n, dj) + 0.8, 0.5, f.z0, '#8a8478');
  // the chimney, through the roof
  const cx = (hash(i, 10) < 0.5 ? -1 : 1) * W * 0.24, cz = L * 0.16;
  k.box(cx - 0.32, hw, cz - 0.32, cx + 0.32, h + 0.75, cz + 0.32, BRICK);
  k.box(cx - 0.4, h + 0.75, cz - 0.4, cx + 0.4, h + 0.88, cz + 0.4, '#5a3a2e');
}

/** Desert: thick walls, a flat roof behind a parapet, small dark windows, a stair hut or a second storey, water tanks. */
function desertHouse(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const wall = wallOf(i);
  const two = h > 6.2;
  const roofY = two ? Math.max(3.4, h * 0.52) : h - 0.6;
  k.walls(f.x0, 0, f.z0, f.x1, roofY + 0.6, f.z1, wall);
  flatRoof(k, f, roofY, roofY + 0.6, 0.25, shade(wall, 0.85), shade(wall, 1.05));
  band(k, f, 0, 0.35, 0.03, shade(wall, 0.8));
  const n = Math.max(1, Math.round(W / 3.6));
  const dj = Math.floor(hash(i, 12) * n);
  const row = { n, w: 0.8, y0: 1.5, y1: 2.5, glass: OPENING, frame: shade(wall, 1.1) };
  windows(k, f, 0, { ...row, skip: dj });
  windows(k, f, 1, row);
  for (const s of [2, 3] as Side[]) windows(k, f, s, { ...row, n: Math.max(1, Math.round(L / 4)) });
  door(k, f, 0, slot(f, 0, n, dj), 1.1, 2.1, hash(i, 13) < 0.5 ? '#3a5a6a' : DOOR, shade(wall, 1.1));
  if (two) {
    const side = hash(i, 14) < 0.5 ? -1 : 1;
    const u = side < 0 ? fp(W / 2, L, -W / 4) : fp(W / 2, L, W / 4);
    k.walls(u.x0, roofY, u.z0, u.x1, h, u.z1, wall);
    flatRoof(k, u, h - 0.5, h, 0.22, shade(wall, 0.85), shade(wall, 1.05));
    for (const s of [0, 1] as Side[]) windows(k, u, s, { n: Math.max(1, Math.round(W / 6)), w: 0.8, y0: roofY + 1.0, y1: roofY + 2.0, glass: OPENING });
    k.geo(cyl(0.55, 0.55, 1.1, 8, 'y', -side * W * 0.25, roofY + 0.55, L * 0.25), '#2a2a28');
  } else {
    // a stair hut at one corner of the roof, a water tank on legs
    const sx = (hash(i, 15) < 0.5 ? -1 : 1) * (W / 2 - 1.4), sz = L / 2 - 1.4;
    k.box(sx - 1.1, roofY, sz - 1.1, sx + 1.1, roofY + 2.3, sz + 1.1, wall);
    onWall(k, fp(2.2, 2.2, sx, sz), 0, -0.45, roofY, 0.45, roofY + 1.9, 0.03, DOOR);
    k.geo(cyl(0.5, 0.5, 1.0, 8, 'y', -sx * 0.6, roofY + 1.1, -L * 0.2), hash(i, 16) < 0.5 ? '#2a2a28' : '#c8c8c0');
    for (const [dx, dz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) k.box(-sx * 0.6 + dx - 0.04, roofY, -L * 0.2 + dz - 0.04, -sx * 0.6 + dx + 0.04, roofY + 0.6, -L * 0.2 + dz + 0.04, METAL);
  }
}

/** Jungle: a house on stilts, plank floor and veranda edge, woven walls, a steep thatched hip roof, a ladder up. */
function stiltHouse(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const fy = 1.6, wy = fy + 2.3;
  const ridge = Math.max(h, wy + L * 0.36);
  const xs = W > 9 ? [f.x0 + 0.2, f.x0 + W / 3, f.x1 - W / 3, f.x1 - 0.2] : [f.x0 + 0.2, 0, f.x1 - 0.2];
  for (const x of xs) for (const z of [f.z0 + 0.2, (f.z0 + f.z1) / 2, f.z1 - 0.2]) k.box(x - 0.11, 0, z - 0.11, x + 0.11, fy, z + 0.11, WOOD);
  k.box(f.x0 - 0.5, fy - 0.2, f.z0 - 0.6, f.x1 + 0.5, fy, f.z1 + 0.5, shade(WOOD, 1.2));
  const wall = shade(BAMBOO, 0.9 + 0.2 * hash(i, 17));
  k.walls(f.x0, fy, f.z0, f.x1, wy, f.z1, wall);
  band(k, f, wy - 0.25, wy, 0.02, shade(WOOD, 1.1));
  const thatch = shade(THATCH, 0.9 + 0.2 * hash(i, 18));
  if (hash(i, 44) < 0.5) gable(k, f, wy, ridge, 0.7, 0.6, 0.3, thatch, wall, '#4a3e28');
  else hip(k, f, wy, ridge, 0.7, thatch, '#4a3e28', 0.3);
  const n = Math.max(2, Math.round(W / 3.4));
  const dj = Math.floor(n / 2);
  windows(k, f, 0, { n, w: 1.0, y0: fy + 0.9, y1: fy + 1.7, glass: OPENING, skip: dj });
  windows(k, f, 1, { n, w: 1.0, y0: fy + 0.9, y1: fy + 1.7, glass: OPENING });
  const du = slot(f, 0, n, dj);
  door(k, f, 0, du, 0.9, 1.8, OPENING, shade(WOOD, 1.1), fy);
  // the ladder from the yard up to the veranda
  for (const s of [-1, 1]) k.geo(rod([du + s * 0.3, 0, f.z0 - 1.6], [du + s * 0.3, fy, f.z0 - 0.6], 0.05, 4), WOOD);
  for (let r = 1; r < 5; r++) {
    const t = r / 5;
    k.box(du - 0.3, fy * t - 0.03, f.z0 - 1.6 + t - 0.04, du + 0.3, fy * t + 0.03, f.z0 - 1.6 + t + 0.04, WOOD);
  }
}

/** Highlands: white walls on a painted plinth, a low red-tiled roof, a veranda on posts across the front. */
function highlandHouse(k: Baker, W: number, L: number, h: number, i: number) {
  const ver = Math.min(2.2, L * 0.25);
  const f = fp(W, L - ver, 0, ver / 2);
  const hw = Math.min(3.3, h * 0.6);
  const wall = shade(hash(i, 19) < 0.7 ? PAL.wallWhite : PAL.building, 0.95 + 0.08 * hash(i, 20));
  const roof = roofOf(i);
  k.walls(f.x0, 0, f.z0, f.x1, hw, f.z1, wall);
  band(k, f, 0, 0.9, 0.025, BASE_BANDS[Math.floor(hash(i, 21) * BASE_BANDS.length)]);
  const ridge = Math.min(h, hw + (L - ver) * 0.3);
  if (hash(i, 22) < 0.5) hip(k, f, hw, ridge, 0.6, roof);
  else gable(k, f, hw, ridge, 0.6, 0.4, 0.14, roof, wall);
  // the veranda: a lean-to roof down from the front wall, on wooden posts
  const vy = hw - 0.55, zf = f.z0 - ver - 0.25;
  k.quad([f.x0 - 0.3, hw - 0.05, f.z0], [f.x1 + 0.3, hw - 0.05, f.z0], [f.x1 + 0.3, vy, zf], [f.x0 - 0.3, vy, zf], roof);
  k.quad([f.x0 - 0.3, hw - 0.2, f.z0], [f.x1 + 0.3, hw - 0.2, f.z0], [f.x1 + 0.3, vy - 0.15, zf], [f.x0 - 0.3, vy - 0.15, zf], '#4a3a2e');
  const posts = Math.max(3, Math.round(W / 3) + 1);
  for (let j = 0; j < posts; j++) {
    const x = f.x0 + 0.2 + ((W - 0.4) * j) / (posts - 1);
    k.box(x - 0.1, 0, zf + 0.15, x + 0.1, vy, zf + 0.35, WOOD);
  }
  k.box(f.x0 - 0.2, 0, zf + 0.1, f.x1 + 0.2, 0.25, f.z0, '#9a8a78');
  const n = Math.max(2, Math.round(W / 3.4));
  const dj = Math.floor(n / 2);
  const shutter = hash(i, 23) < 0.5 ? '#5a3e2a' : '#3e5a6a';
  windows(k, f, 0, { n, w: 1.0, y0: 1.1, y1: 2.3, glass: OPENING, shutter, skip: dj });
  windows(k, f, 1, { n, w: 0.9, y0: 1.2, y1: 2.2, glass: OPENING, shutter });
  for (const s of [2, 3] as Side[]) windows(k, f, s, { n: 1, w: 0.9, y0: 1.2, y1: 2.2, glass: OPENING, shutter });
  door(k, f, 0, slot(f, 0, n, dj), 1.3, 2.3, DOOR, '#e8e0d0');
}

/** A guerrilla camp's hut: a thatched roof on posts, open at the sides, a woven back wall, a sleeping platform. */
function campHut(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const eave = 1.7, ridge = h + 0.3;
  for (const x of [f.x0 + 0.2, f.x1 - 0.2]) for (const z of [f.z0 + 0.2, f.z1 - 0.2]) k.box(x - 0.09, 0, z - 0.09, x + 0.09, eave, z + 0.09, WOOD);
  for (const x of [f.x0 + 0.2, f.x1 - 0.2]) k.box(x - 0.1, 0, -0.1, x + 0.1, ridge, 0.1, WOOD);
  gable(k, f, eave, ridge, 0.7, 0.5, 0.28, shade(THATCH, 0.85 + 0.2 * hash(i, 24)), undefined, '#4a3e28');
  k.quad([f.x0, 0, f.z1], [f.x1, 0, f.z1], [f.x1, 1.1, f.z1], [f.x0, 1.1, f.z1], '#7a6a48');
  k.box(f.x0 + 0.6, 0, -0.3, f.x1 - 0.6, 0.5, f.z1 - 0.5, BAMBOO);
  // stores: crates and sacks by the front
  k.box(f.x0 + 0.3, 0, f.z0 - 1.2, f.x0 + 1.1, 0.5, f.z0 - 0.5, '#4a5236');
  k.box(f.x0 + 1.3, 0, f.z0 - 1.1, f.x0 + 1.9, 0.35, f.z0 - 0.6, '#a89870');
}

// ---------------------------------------------------------------- town blocks

/** A town block: shopfronts and a fascia at street level, rows of windows above, a flat roof with its clutter or a hipped one. */
function townBlock(k: Baker, W: number, L: number, h: number, i: number) {
  const land = REGION.land;
  const f = fp(W, L);
  const pitched = land === 'desert' ? false : land === 'jungle' ? hash(i, 25) < 0.6 : hash(i, 25) < 0.45;
  const roofH = pitched ? Math.min(3.2, L * 0.22) : 0;
  const top = h - roofH;
  const wall = shade(hash(i, 26) < 0.5 ? PAL.grey : hash(i, 26) < 0.8 ? PAL.building : PAL.wallWhite, 0.88 + 0.16 * hash(i, 27));
  const trim = shade(wall, 1.12);
  k.walls(f.x0, 0, f.z0, f.x1, top, f.z1, wall);
  // street level: big dark windows under a coloured fascia (shutters in the desert)
  const g = 3.6;
  const fascia = land === 'desert' ? '#7a7a74' : SHOP_FASCIA[Math.floor(hash(i, 28) * SHOP_FASCIA.length)];
  for (const s of [0, 1, 2, 3] as Side[]) {
    const len = lengthOf(f, s);
    const n = Math.max(1, Math.round(len / 4.6));
    windows(k, f, s, { n, w: len / n - 1.0, y0: 0.35, y1: 2.8, glass: land === 'desert' ? '#5a5a56' : DARK_GLASS });
    onWall(k, f, s, -len / 2 - 0.08, 2.95, len / 2 + 0.08, 3.45, 0.08, fascia);
  }
  band(k, f, g - 0.1, g + 0.1, 0.1, trim);
  // upper floors
  const flatTop = pitched ? 0.3 : 1.0;
  const upper = Math.max(1, Math.round((top - g - flatTop) / 3.0));
  const fh = (top - g - flatTop) / upper;
  const balconies = land !== 'temperate' || hash(i, 29) < 0.3;
  for (let fl = 0; fl < upper; fl++) {
    const y0 = g + fl * fh + 0.8, y1 = y0 + Math.min(1.5, fh - 1.1);
    for (const s of [0, 1, 2, 3] as Side[]) {
      const len = lengthOf(f, s);
      const n = Math.max(2, Math.round(len / 2.9));
      windows(k, f, s, { n, w: Math.min(1.3, len / n - 0.9), y0, y1, glass: GLASS, frame: land === 'temperate' ? trim : undefined });
      if (balconies && s === 0) {
        for (let j = fl % 2; j < n; j += 2) {
          const u = slot(f, s, n, j), bw = Math.min(1.8, len / n - 0.3);
          const by = y0 - 0.8;
          k.box(u - bw / 2, by - 0.15, f.z0 - 1.0, u + bw / 2, by, f.z0, shade(wall, 0.9));
          k.quad([u - bw / 2, by, f.z0 - 1.0], [u + bw / 2, by, f.z0 - 1.0], [u + bw / 2, by + 1.0, f.z0 - 1.0], [u - bw / 2, by + 1.0, f.z0 - 1.0], '#3a3a38');
          for (const e of [-1, 1]) k.quad([u + (e * bw) / 2, by, f.z0 - 1.0], [u + (e * bw) / 2, by, f.z0], [u + (e * bw) / 2, by + 1.0, f.z0], [u + (e * bw) / 2, by + 1.0, f.z0 - 1.0], '#3a3a38');
        }
      }
    }
  }
  if (pitched) {
    k.box(f.x0 - 0.25, top - 0.45, f.z0 - 0.25, f.x1 + 0.25, top - 0.2, f.z1 + 0.25, trim);
    hip(k, f, top, h, 0.5, roofOf(i));
    return;
  }
  // cornice, parapet, and what stands on a flat roof
  k.box(f.x0 - 0.3, top - 1.3, f.z0 - 0.3, f.x1 + 0.3, top - 1.0, f.z1 + 0.3, trim);
  flatRoof(k, f, top - 0.9, top, 0.3, shade(PAL.darkGrey, 1.3), trim);
  const ry = top - 0.9;
  const sx = (hash(i, 30) < 0.5 ? -1 : 1) * (W / 2 - 2.5), sz = (hash(i, 31) < 0.5 ? -1 : 1) * (L / 2 - 2.2);
  k.box(sx - 1.5, ry, sz - 1.3, sx + 1.5, ry + 2.8, sz + 1.3, shade(wall, 0.95));
  k.box(sx - 1.7, ry + 2.8, sz - 1.5, sx + 1.7, ry + 3.0, sz + 1.5, trim);
  for (let a = 0; a < 3; a++) {
    const ax = -sx * 0.6 + (a - 1) * 2.2, az = -sz * 0.4;
    k.box(ax - 0.5, ry, az - 0.4, ax + 0.5, ry + 0.8, az + 0.4, METAL);
  }
  if (land !== 'temperate') {
    for (const dx of [-1.2, 1.2]) k.geo(cyl(0.55, 0.55, 1.2, 8, 'y', -sx * 0.2 + dx, ry + 1.4, sz * 0.5), '#2a2a28');
    k.box(-sx * 0.2 - 2.0, ry + 0.75, sz * 0.5 - 0.6, -sx * 0.2 + 2.0, ry + 0.8, sz * 0.5 + 0.6, METAL);
  }
  k.geo(rod([sx, ry + 3.0, sz], [sx, ry + 6.5, sz], 0.04, 4), '#3a3a38');
}

// ---------------------------------------------------------------- landmarks: tower and nave

/** Europe: a stone tower with buttresses, clocks, belfry openings and a slate or copper spire with ball and cross. */
function euroTower(k: Baker, W: number, h: number, i: number) {
  const s = W / 2;
  const shaft = h * 0.58, belfry = h * 0.7;
  const stone = shade(hash(i, 32) < 0.5 ? '#b8b2a4' : PAL.wallWhite, 0.95 + 0.08 * hash(i, 33));
  const dark = shade(stone, 0.78);
  const f = fp(W, W);
  k.box(-s - 0.25, 0, -s - 0.25, s + 0.25, 1.0, s + 0.25, dark);
  k.walls(-s, 1.0, -s, s, belfry, s, stone);
  // corner buttresses with sloped tops
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    k.box(x * s - 0.5, 0, z * s - 0.5, x * s + 0.5, shaft * 0.55, z * s + 0.5, stone);
    k.box(x * s - 0.4, shaft * 0.55, z * s - 0.4, x * s + 0.4, shaft * 0.8, z * s + 0.4, stone);
  }
  for (const y of [shaft, belfry]) k.box(-s - 0.3, y, -s - 0.3, s + 0.3, y + 0.35, s + 0.3, dark);
  // the door, slit windows, a clock on every face, pairs of belfry openings
  door(k, f, 0, 0, 1.6, 3.2, DOOR, dark, 1.0);
  onWall(k, f, 0, -0.8, 4.2, 0.8, 4.2, 0.04, DOOR);
  for (const side of [0, 1, 2, 3] as Side[]) {
    onWall(k, f, side, -0.25, shaft * 0.45, 0.25, shaft * 0.45 + 1.6, 0.04, OPENING);
    for (const u of [-1.0, 1.0]) onWall(k, f, side, u - 0.45, shaft + 1.0, u + 0.45, belfry - 0.8, 0.04, OPENING);
  }
  const cy = shaft - 1.6;
  for (const [ax, x, z] of [['z', 0, -s - 0.05], ['z', 0, s + 0.05], ['x', -s - 0.05, 0], ['x', s + 0.05, 0]] as const) {
    k.geo(cyl(1.05, 1.05, 0.08, 16, ax, x, cy, z), dark);
    k.geo(cyl(0.9, 0.9, 0.12, 16, ax, x, cy, z), '#f0ece0');
    const out = ax === 'z' ? Math.sign(z) * 0.08 : Math.sign(x) * 0.08;
    const hand = (len: number, a: number) => {
      const dx = Math.sin(a) * len, dy = Math.cos(a) * len;
      k.geo(ax === 'z' ? rod([x, cy, z + out], [x + dx, cy + dy, z + out], 0.04, 4) : rod([x + out, cy, z], [x + out, cy + dy, z + dx], 0.04, 4), '#1a1a1a');
    };
    hand(0.75, 0.3);
    hand(0.5, 2.2);
  }
  // the spire
  const top = h - 1.4;
  const tone = hash(i, 34) < 0.5 ? SLATE : hash(i, 34) < 0.75 ? COPPER : PAL.roofRed;
  if (hash(i, 35) < 0.5) k.geo(lathe([[s * 1.12, 0], [0.12, top - belfry - 0.35]], 8, 0, belfry + 0.35, 0, Math.PI / 8), tone);
  else k.geo(lathe([[s * Math.SQRT2 * 1.04, 0], [0.12, top - belfry - 0.35]], 4, 0, belfry + 0.35, 0, Math.PI / 4), tone);
  k.geo(ball(0.32, 0, top + 0.2, 0, 1, 1, 1, 6, 4), GOLD);
  k.box(-0.06, top + 0.45, -0.06, 0.06, h, 0.06, GOLD);
  k.box(-0.35, h - 0.6, -0.06, 0.35, h - 0.48, 0.06, GOLD);
}

/** Europe: the nave, tall windows between buttresses, a steep roof, a round apse at the far end. */
function euroNave(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const hw = h * 0.52;
  const stone = shade(hash(i, 32) < 0.5 ? '#b8b2a4' : PAL.wallWhite, 0.95 + 0.08 * hash(i, 33));
  const dark = shade(stone, 0.78);
  k.box(f.x0 - 0.2, 0, f.z0 - 0.2, f.x1 + 0.2, 0.8, f.z1 + 0.2, dark);
  k.walls(f.x0, 0.8, f.z0, f.x1, hw, f.z1, stone);
  const roof = hash(i, 34) < 0.5 ? SLATE : PAL.roofRed;
  gable(k, f, hw, h, 0.5, 0.3, 0.2, roof, stone);
  const bays = Math.max(3, Math.round(W / 3.4));
  for (let j = 0; j <= bays; j++) {
    const x = f.x0 + (W * j) / bays;
    for (const z of [f.z0, f.z1]) {
      const d = z < 0 ? -1 : 1;
      k.box(x - 0.35, 0, z - (d < 0 ? 0.7 : 0), x + 0.35, hw * 0.75, z + (d > 0 ? 0.7 : 0), stone);
    }
  }
  for (let j = 0; j < bays; j++) {
    const u = slot(f, 0, bays, j);
    for (const side of [0, 1] as Side[]) {
      onWall(k, f, side, u - 0.6, hw * 0.28, u + 0.6, hw * 0.78, 0.04, '#2a3040');
      const zz = side === 0 ? f.z0 - 0.04 : f.z1 + 0.04;
      k.tri([u - 0.6, hw * 0.78, zz], [u + 0.6, hw * 0.78, zz], [u, hw * 0.88, zz], '#2a3040');
    }
  }
  // the apse: half an octagon on the far end under a half cone
  const r = L / 2 - 0.6, n = 4;
  const pts: P2[] = [];
  for (let j = 0; j <= n; j++) {
    const a = -Math.PI / 2 + (Math.PI * j) / n;
    pts.push([f.x1 + Math.cos(a) * r, Math.sin(a) * r]);
  }
  for (let j = 0; j < n; j++) {
    const [ax, az] = pts[j], [bx, bz] = pts[j + 1];
    k.quad([ax, 0, az], [bx, 0, bz], [bx, hw * 0.85, bz], [ax, hw * 0.85, az], stone);
    k.tri([ax, hw * 0.85, az], [bx, hw * 0.85, bz], [f.x1, h * 0.82, 0], roof);
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (j > 0 && j < n - 1) k.geo(slab([[-0.4, hw * 0.3], [0.4, hw * 0.3], [0.4, hw * 0.65], [-0.4, hw * 0.65]], 0.05, 'front', mx * 1.0 + (mx - f.x1) * 0.02, 0, mz * 1.02), '#2a3040');
  }
}

/** Middle East: the minaret, square base, round shaft, a balcony on corbels, a pointed cap and its finial. */
function minaret(k: Baker, W: number, h: number, i: number) {
  const stone = shade(PAL.wallWhite, 0.95 + 0.08 * hash(i, 36));
  const dark = shade(stone, 0.8);
  const s = W * 0.38;
  const b = h * 0.22, bal = h * 0.7, up = h * 0.84;
  k.box(-s, 0, -s, s, b, s, stone);
  k.box(-s - 0.2, b, -s - 0.2, s + 0.2, b + 0.35, s + 0.2, dark);
  k.geo(lathe([[s * 0.95, 0], [s * 0.6, 0.8]], 8, 0, b + 0.35, 0, Math.PI / 8), stone);
  k.geo(cyl(1.7, 1.8, bal - b - 1.15, 12, 'y', 0, (b + 1.15 + bal) / 2, 0), stone);
  k.geo(lathe([[1.75, 0], [2.6, 0.9], [2.6, 1.15], [0, 1.15]], 12, 0, bal - 0.9, 0), dark);
  k.geo(cyl(2.55, 2.55, 0.9, 12, 'y', 0, bal + 0.7, 0, true), stone);
  k.geo(cyl(1.35, 1.4, up - bal - 0.25, 12, 'y', 0, (bal + 0.25 + up) / 2, 0), stone);
  k.geo(lathe([[1.6, 0], [1.6, 0.3], [0, 0.3]], 12, 0, up, 0), dark);
  const cap = hash(i, 37) < 0.5 ? '#4a8a7a' : shade(PAL.roof, 0.9);
  k.geo(lathe([[1.4, 0], [1.45, 0.4], [1.1, 1.2], [0.55, 1.9], [0.12, 2.4], [0, 2.6]], 12, 0, up + 0.3, 0), cap);
  k.geo(rod([0, up + 2.8, 0], [0, h, 0], 0.05, 4), GOLD);
  k.geo(ball(0.18, 0, h - 0.6, 0, 1, 1, 1, 6, 4), GOLD);
  for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    k.geo(place2(slab([[-0.2, 0], [0.2, 0], [0.2, 1.2], [-0.2, 1.2]], 0.05, 'front'), Math.sin(a) * 1.76, (b + bal) / 2, -Math.cos(a) * 1.76, a), OPENING);
  }
  const f = fp(2 * s, 2 * s);
  door(k, f, 0, 0, 1.2, 2.4, '#3a5a6a', dark);
}

/** Turn a shape about y and move it (for small parts round a tower). */
function place2(g: G, x: number, y: number, z: number, ry: number): G {
  g.rotateY(-ry);
  g.translate(x, y, z);
  return g;
}

/** Middle East: the prayer hall, flat-roofed with a parapet, arched windows, the dome on its drum. */
function mosque(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const wall = shade(PAL.wallWhite, 0.95 + 0.08 * hash(i, 36));
  const hw = h * 0.5;
  k.walls(f.x0, 0, f.z0, f.x1, hw + 0.7, f.z1, wall);
  flatRoof(k, f, hw, hw + 0.7, 0.3, shade(wall, 0.85), shade(wall, 1.05));
  const bays = Math.max(3, Math.round(W / 3.6));
  for (const side of [0, 1] as Side[]) {
    for (let j = 0; j < bays; j++) {
      const u = slot(f, side, bays, j);
      onWall(k, f, side, u - 0.55, 1.2, u + 0.55, hw - 1.4, 0.04, OPENING);
      const zz = side === 0 ? f.z0 - 0.04 : f.z1 + 0.04;
      k.tri([u - 0.55, hw - 1.4, zz], [u + 0.55, hw - 1.4, zz], [u, hw - 0.8, zz], OPENING);
    }
  }
  const cx = f.x0 + W * 0.55;
  const cap = hash(i, 37) < 0.5 ? '#4a8a7a' : shade(PAL.roof, 0.95);
  k.geo(cyl(L * 0.36, L * 0.36, 1.4, 16, 'y', cx, hw + 0.7, 0), wall);
  k.geo(dome(L * 0.37, cx, hw + 1.4, 0, 1, Math.min(1.1, (h - hw - 1.4) / (L * 0.37)), 1, 0, 16, 6), cap);
  k.geo(rod([cx, h - 0.2, 0], [cx, h + 1.2, 0], 0.05, 4), GOLD);
}

/** Southeast Asia: a pagoda, a stepped plinth and five shrinking storeys, each with its flared tiled skirt. */
function pagoda(k: Baker, W: number, h: number, i: number) {
  const wall = shade(hash(i, 38) < 0.5 ? '#d8c8a0' : PAL.wallWhite, 0.95 + 0.08 * hash(i, 39));
  const tile = hash(i, 40) < 0.5 ? '#8a3a24' : '#5a5048';
  k.box(-W / 2 - 1.0, 0, -W / 2 - 1.0, W / 2 + 1.0, 0.6, W / 2 + 1.0, '#9a9080');
  k.box(-W / 2 - 0.4, 0.6, -W / 2 - 0.4, W / 2 + 0.4, 1.1, W / 2 + 0.4, '#a89e8c');
  const tiers = 5, body = h - 4.5;
  let y = 1.1, half = W / 2 - 0.3;
  for (let t = 0; t < tiers; t++) {
    const th = (body - 1.1) / tiers;
    const f = fp(2 * half, 2 * half);
    k.walls(-half, y, -half, half, y + th - 0.8, half, wall);
    for (const side of [0, 1, 2, 3] as Side[]) onWall(k, f, side, -0.5, y + 0.6, 0.5, y + th - 1.6, 0.04, t === 0 && side === 0 ? '#6a2a1a' : OPENING);
    const next = half * 0.82;
    // the skirt: from wide eaves up to the wall above, a pyramid frustum turned square
    k.geo(lathe([[(half + 1.4) * Math.SQRT2, 0], [(half + 1.25) * Math.SQRT2, 0.25], [next * Math.SQRT2, 1.0]], 4, 0, y + th - 1.0, 0, Math.PI / 4), tile);
    k.geo(lathe([[(half + 1.4) * Math.SQRT2, 0], [half * Math.SQRT2, 0.01]], 4, 0, y + th - 1.0, 0, Math.PI / 4), '#3a2a20');
    y += th;
    half = next;
  }
  k.geo(lathe([[half * Math.SQRT2 + 0.6, 0], [0.2, 2.6]], 4, 0, y - 0.1, 0, Math.PI / 4), tile);
  for (let r = 0; r < 4; r++) k.geo(cyl(0.3 - r * 0.05, 0.3 - r * 0.05, 0.15, 8, 'y', 0, y + 2.6 + r * 0.4, 0), GOLD);
  k.geo(cyl(0.02, 0.08, h - y - 2.6, 6, 'y', 0, (h + y + 2.6) / 2, 0), GOLD);
}

/** Southeast Asia: the temple hall on a high plinth, red columns round a veranda, a two-tier tiled roof. */
function templeHall(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const inner = fp(W - 3, L - 3);
  const wall = shade('#d8c8a0', 0.95 + 0.08 * hash(i, 39));
  const tile = hash(i, 40) < 0.5 ? '#8a3a24' : '#5a5048';
  k.box(f.x0, 0, f.z0, f.x1, 1.0, f.z1, '#9a9080');
  for (let s = 0; s < 3; s++) k.box(-1.5, 0, f.z0 - 0.4 * (s + 1), 1.5, 1.0 - s * 0.33, f.z0 - 0.4 * s, '#a89e8c');
  const hw = 1.0 + h * 0.3;
  k.walls(inner.x0, 1.0, inner.z0, inner.x1, hw, inner.z1, wall);
  door(k, inner, 0, 0, 1.8, 2.6, '#7a2a1a', GOLD, 1.0);
  for (const side of [2, 3] as Side[]) windows(k, inner, side, { n: 2, w: 0.9, y0: 2.0, y1: 3.2, glass: OPENING });
  const cols = Math.max(4, Math.round(W / 2.6));
  for (let j = 0; j <= cols; j++) {
    const x = f.x0 + 0.5 + ((W - 1) * j) / cols;
    for (const z of [f.z0 + 0.5, f.z1 - 0.5]) k.geo(cyl(0.2, 0.22, hw - 1.0, 6, 'y', x, (hw + 1.0) / 2, z), '#9a2a1a');
  }
  hip(k, f, hw, hw + (h - hw) * 0.45, 0.8, tile, '#3a2a20', 0.2);
  const up = fp(W * 0.62, L * 0.5);
  k.walls(up.x0, hw + (h - hw) * 0.3, up.z0, up.x1, hw + (h - hw) * 0.55, up.z1, shade(wall, 0.9));
  hip(k, up, hw + (h - hw) * 0.55, h, 0.6, tile, '#3a2a20', 0.2);
  for (const x of [up.x0 + (L * 0.25) - 0.3, up.x1 - (L * 0.25) + 0.3]) k.geo(cyl(0.02, 0.2, 1.2, 5, 'y', x, h + 0.4, 0), tile);
}

/** Highlands: a white colonial bell tower, pilasters and cornices, arched openings, a little dome and lantern. */
function colonialTower(k: Baker, W: number, h: number, i: number) {
  const s = W / 2;
  const white = shade(PAL.wallWhite, 0.97 + 0.05 * hash(i, 41));
  const trim = shade(white, 0.82);
  const accent = hash(i, 42) < 0.5 ? '#d8b860' : white;
  const shaft = h * 0.55, bel = h * 0.75;
  const f = fp(W, W);
  k.walls(-s, 0, -s, s, shaft, s, white);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(x * s - 0.45, 0, z * s - 0.45, x * s + 0.45, shaft, z * s + 0.45, accent);
  k.box(-s - 0.35, shaft, -s - 0.35, s + 0.35, shaft + 0.5, s + 0.35, trim);
  door(k, f, 0, 0, 1.8, 3.4, DOOR, trim);
  for (const side of [0, 1, 2, 3] as Side[]) onWall(k, f, side, -0.4, shaft * 0.6, 0.4, shaft * 0.6 + 1.2, 0.04, OPENING);
  const b = s * 0.8;
  const fb = fp(2 * b, 2 * b);
  k.walls(-b, shaft + 0.5, -b, b, bel, b, white);
  for (const side of [0, 1, 2, 3] as Side[]) {
    onWall(k, fb, side, -0.9, shaft + 1.2, 0.9, bel - 1.4, 0.04, OPENING);
    const p = (u: number, y: number): P3 => (side === 0 ? [u, y, -b - 0.04] : side === 1 ? [u, y, b + 0.04] : side === 2 ? [-b - 0.04, y, u] : [b + 0.04, y, u]);
    k.tri(p(-0.9, bel - 1.4), p(0.9, bel - 1.4), p(0, bel - 0.6), OPENING);
  }
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(x * b - 0.3, shaft + 0.5, z * b - 0.3, x * b + 0.3, bel, z * b + 0.3, accent);
  k.box(-b - 0.3, bel, -b - 0.3, b + 0.3, bel + 0.45, b + 0.3, trim);
  const dy = bel + 0.45;
  k.geo(cyl(b * 0.9, b * 0.9, 0.8, 8, 'y', 0, dy + 0.4, 0), white);
  k.geo(dome(b * 0.92, 0, dy + 0.8, 0, 1, 1, 1, 0, 10, 4), hash(i, 43) < 0.5 ? PAL.roofRed : '#c8b070');
  const lan = dy + 0.8 + b * 0.9;
  k.geo(cyl(0.45, 0.45, 1.0, 8, 'y', 0, lan + 0.5, 0), white);
  k.geo(lathe([[0.55, 0], [0, 0.6]], 8, 0, lan + 1.0, 0), trim);
  k.box(-0.05, lan + 1.6, -0.05, 0.05, h, 0.05, '#2a2a2a');
  k.box(-0.3, h - 0.55, -0.05, 0.3, h - 0.45, 0.05, '#2a2a2a');
}

/** Highlands: the nave, thick white walls with stepped buttresses, small high windows, a red-tiled gable. */
function colonialNave(k: Baker, W: number, L: number, h: number, i: number) {
  const f = fp(W, L);
  const white = shade(PAL.wallWhite, 0.97 + 0.05 * hash(i, 41));
  const hw = h * 0.58;
  k.walls(f.x0, 0, f.z0, f.x1, hw, f.z1, white);
  band(k, f, 0, 0.8, 0.03, shade(white, 0.8));
  gable(k, f, hw, h, 0.4, 0.3, 0.16, roofOf(i), white);
  const bays = Math.max(3, Math.round(W / 4));
  for (let j = 0; j <= bays; j++) {
    const x = f.x0 + 0.4 + ((W - 0.8) * j) / bays;
    for (const z of [f.z0, f.z1]) {
      const d = z < 0 ? -1 : 1;
      k.box(x - 0.45, 0, Math.min(z, z + d * 1.1), x + 0.45, hw * 0.55, Math.max(z, z + d * 1.1), white);
      k.box(x - 0.4, hw * 0.55, Math.min(z, z + d * 0.6), x + 0.4, hw * 0.85, Math.max(z, z + d * 0.6), white);
    }
  }
  for (let j = 0; j < bays; j++) for (const side of [0, 1] as Side[]) onWall(k, f, side, slot(f, side, bays, j) - 0.45, hw * 0.6, slot(f, side, bays, j) + 0.45, hw * 0.85, 0.04, OPENING);
}

// ---------------------------------------------------------------- the bases

const HANGAR = '#8a9084';
const HANGAR_DARK = '#6a7066';
const BASE_WALL = '#b8b0a0';
const OD = '#4c5434';

/** A wide arched hangar, its sliding doors (two open) facing the pad on +x, ribs over the roof. */
function hangar(k: Baker, W: number, L: number, h: number) {
  const half = L / 2, wallH = 5.5;
  const rise = h - wallH;
  const R = (half * half + rise * rise) / (2 * rise), cy = h - R, a0 = Math.asin(half / R);
  const arch = (out: number, n = 14): P2[] => {
    const pts: P2[] = [];
    for (let j = 0; j <= n; j++) {
      const a = -a0 + (2 * a0 * j) / n;
      pts.push([(R + out) * Math.sin(a), cy + (R + out) * Math.cos(a)]);
    }
    return pts;
  };
  const prof: P2[] = [[-half, 0], ...arch(0), [half, 0]];
  k.geo(slab(prof, W, 'side'), HANGAR);
  // ribs over the arch
  for (let j = 0; j <= 6; j++) {
    const x = -W / 2 + 0.1 + ((W - 0.2) * j) / 6;
    k.geo(slab([...arch(0.14), ...arch(0).reverse()], 0.3, 'side', x), HANGAR_DARK);
  }
  // the door end: six leaves under the arch, the middle two slid open over their neighbours, the
  // dark inside showing between
  const ex = W / 2, dw = Math.min(half - 4, 17.5), leaf = dw / 3;
  const archAt = (z: number) => cy + Math.sqrt(R * R - z * z);
  const dh = Math.min(7.5, archAt(dw) - 0.8);
  k.quad([ex + 0.01, 0, -leaf], [ex + 0.01, 0, leaf], [ex + 0.01, dh, leaf], [ex + 0.01, dh, -leaf], '#141614');
  for (let j = 0; j < 6; j++) {
    const z0 = -dw + j * leaf, z1 = z0 + leaf;
    const open = j === 2 || j === 3;
    const dz = open ? (j === 2 ? -leaf : leaf) : 0;
    const x = ex + (open ? 0.45 : 0.2);
    k.box(ex, 0, z0 + dz + 0.03, x, dh, z1 + dz - 0.03, j % 2 ? '#7a8274' : '#727a6c');
    for (let r = 1; r < 4; r++) k.quad([x + 0.01, (dh * r) / 4 - 0.06, z0 + dz + 0.2], [x + 0.01, (dh * r) / 4 - 0.06, z1 + dz - 0.2], [x + 0.01, (dh * r) / 4 + 0.06, z1 + dz - 0.2], [x + 0.01, (dh * r) / 4 + 0.06, z0 + dz + 0.2], HANGAR_DARK);
  }
  k.box(ex, dh, -dw - 0.3, ex + 0.5, dh + 0.5, dw + 0.3, HANGAR_DARK);
  const gw = Math.sqrt(R * R - (dh + 2.2 - cy) ** 2) - 1;
  if (gw > 2) k.quad([ex + 0.02, dh + 0.9, -gw], [ex + 0.02, dh + 0.9, gw], [ex + 0.02, dh + 1.8, gw], [ex + 0.02, dh + 1.8, -gw], GLASS);
  // the back: a personnel door and a vent; the sides: windows and doors
  k.quad([-ex - 0.02, 0, -1], [-ex - 0.02, 0, 1], [-ex - 0.02, 2.2, 1], [-ex - 0.02, 2.2, -1], '#3a3e38');
  for (const z of [-half - 0.03, half + 0.03]) {
    for (let j = 0; j < 6; j++) {
      const x = -W / 2 + 2.5 + j * ((W - 5) / 5);
      k.quad([x - 0.8, 3.0, z], [x + 0.8, 3.0, z], [x + 0.8, 4.0, z], [x - 0.8, 4.0, z], GLASS);
    }
    k.quad([-W / 4 - 0.6, 0, z], [-W / 4 + 0.6, 0, z], [-W / 4 + 0.6, 2.2, z], [-W / 4 - 0.6, 2.2, z], '#3a3e38');
  }
  k.box(-W / 2 - 0.3, 0, -half - 0.3, W / 2 + 0.3, 0.3, half + 0.3, '#8a8a84');
}

/** The control tower: a concrete shaft, windows floor by floor, a balcony, the slanted glass cab, aerials and a beacon. */
function tower(k: Baker, W: number, L: number, h: number) {
  const s = W / 2;
  const f = fp(W, L);
  k.walls(-s, 0, -s, s, h, s, BASE_WALL);
  for (let fl = 0; fl < Math.floor(h / 3.2); fl++) {
    for (const side of [0, 1, 2, 3] as Side[]) windows(k, f, side, { n: 2, w: 1.4, y0: 1.2 + fl * 3.2, y1: 2.3 + fl * 3.2, glass: GLASS });
  }
  door(k, f, 2, 0, 1.6, 2.3, '#3a3e38', '#8a8a84');
  // the balcony with its railing
  k.box(-s - 2.4, h - 0.3, -s - 2.4, s + 2.4, h, s + 2.4, '#8a8a84');
  k.walls(-s - 2.35, h, -s - 2.35, s + 2.35, h + 1.0, s + 2.35, '#3a3a38');
  // the cab: glass leaning outwards all round, mullions, its roof
  const cb = s + 1.2, ct = s + 1.9, cy0 = h, cy1 = h + 3.0;
  k.geo(lathe([[cb * Math.SQRT2, 0], [ct * Math.SQRT2, cy1 - cy0]], 4, 0, cy0, 0, Math.PI / 4), '#304858');
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    k.geo(rod([x * cb, cy0, z * cb], [x * ct, cy1, z * ct], 0.1, 4), '#2a2a28');
    for (const t of [-0.33, 0.33]) {
      const ax = x === z ? 1 : 0;
      k.geo(rod(ax ? [t * cb * 2 * 0.75, cy0, z * cb] : [x * cb, cy0, t * cb * 2 * 0.75], ax ? [t * ct * 2 * 0.75, cy1, z * ct] : [x * ct, cy1, t * ct * 2 * 0.75], 0.06, 4), '#2a2a28');
    }
  }
  k.box(-ct - 0.4, cy1, -ct - 0.4, ct + 0.4, cy1 + 0.5, ct + 0.4, '#8a8a84');
  k.geo(rod([1.5, cy1 + 0.5, 1.5], [1.5, cy1 + 4.5, 1.5], 0.06, 4), '#3a3a38');
  k.geo(ball(0.2, 1.5, cy1 + 4.6, 1.5, 1, 1, 1, 6, 4), '#d02020');
  k.geo(rod([-1.8, cy1 + 0.5, -1.0], [-1.8, cy1 + 2.5, -1.0], 0.04, 4), '#3a3a38');
  k.geo(dome(0.8, -1.0, cy1 + 0.5, 1.5, 1, 1, 1, 0, 8, 3), '#e0e0d8');
}

/** Barracks: a long low block on a plinth, a shallow gable, windows down both sides, porches at the ends, air conditioners. */
function barracks(k: Baker, W: number, L: number, h: number) {
  // built with the ridge along x: the long side
  const f = fp(W, L);
  const hw = h * 0.66;
  k.box(f.x0 - 0.2, 0, f.z0 - 0.2, f.x1 + 0.2, 0.45, f.z1 + 0.2, '#8a8a84');
  k.walls(f.x0, 0.45, f.z0, f.x1, hw, f.z1, BASE_WALL);
  gable(k, f, hw, h, 0.5, 0.4, 0.14, '#4a5240', BASE_WALL);
  const n = Math.max(3, Math.round(W / 3));
  for (const s of [0, 1] as Side[]) windows(k, f, s, { n, w: 1.2, y0: 1.3, y1: 2.5, glass: GLASS, frame: '#e0dcd0' });
  for (const s of [2, 3] as Side[]) {
    door(k, f, s, 0, 1.2, 2.2, '#5a3e2a', '#e0dcd0', 0.45);
    const x = s === 2 ? f.x0 : f.x1, d = s === 2 ? -1 : 1;
    k.box(Math.min(x, x + d * 1.6), 0, -1.4, Math.max(x, x + d * 1.6), 0.45, 1.4, '#8a8a84');
    k.box(Math.min(x, x + d * 1.8), 2.9, -1.6, Math.max(x, x + d * 1.8), 3.05, 1.6, '#4a5240');
  }
  for (let j = 0; j < 3; j++) k.box(f.x0 + W * (0.2 + j * 0.3) - 0.5, 0.45, f.z1, f.x0 + W * (0.2 + j * 0.3) + 0.5, 1.3, f.z1 + 0.7, '#c8c8c0');
}

/** The fuel store: a squat tank with a shallow cone roof, ladder and handrail, in its bund wall. */
function fuelTank(k: Baker, W: number, h: number) {
  const r = W / 2;
  k.geo(cyl(r, r, h, 18, 'y', 0, h / 2, 0), '#a8aaa0');
  for (const y of [h * 0.33, h * 0.66]) k.geo(cyl(r + 0.03, r + 0.03, 0.12, 18, 'y', 0, y, 0, true), '#8a8c84');
  k.geo(lathe([[r + 0.1, 0], [0.6, 0.9], [0, 0.95]], 18, 0, h, 0), '#9a9c94');
  // the handrail round the roof edge, on posts
  k.geo(cyl(r - 0.05, r - 0.05, 0.07, 18, 'y', 0, h + 1.0, 0, true), '#5a5a58');
  for (let j = 0; j < 9; j++) {
    const a = (j / 9) * Math.PI * 2;
    k.box(Math.cos(a) * (r - 0.05) - 0.03, h, Math.sin(a) * (r - 0.05) - 0.03, Math.cos(a) * (r - 0.05) + 0.03, h + 1.0, Math.sin(a) * (r - 0.05) + 0.03, '#5a5a58');
  }
  // the ladder up the side, with its cage
  for (const z of [-0.25, 0.25]) k.box(r + 0.1, 0, z - 0.04, r + 0.18, h + 1.0, z + 0.04, '#5a5a58');
  for (let y = 0.5; y < h; y += 0.6) k.box(r + 0.1, y, -0.25, r + 0.18, y + 0.05, 0.25, '#5a5a58');
  for (let y = 2.4; y < h; y += 1.2) k.geo(cyl(0.42, 0.42, 0.05, 8, 'y', r + 0.5, y, 0, true), '#5a5a58');
  const b = r + 2.5;
  for (const [x0, z0, x1, z1] of [[-b, -b, b, -b + 0.4], [-b, b - 0.4, b, b], [-b, -b, -b + 0.4, b], [b - 0.4, -b, b, b]]) k.box(x0, 0, z0, x1, 0.9, z1, '#9a9a90');
  k.geo(cyl(0.2, 0.2, b - r, 8, 'x', -(r + b) / 2, 0.6, 1.0), '#7a7a72');
}

/** A forward base's tent: a GP medium, low walls under a pitched canvas roof, door flaps, guy ropes. */
function tent(k: Baker, W: number, L: number, h: number) {
  const f = fp(W, L);
  const wh = 1.7;
  const canvas = '#5a6040';
  k.walls(f.x0, 0, f.z0, f.x1, wh, f.z1, canvas);
  gable(k, f, wh, h, 0.15, 0.1, 0.03, shade(canvas, 1.08), canvas, shade(canvas, 0.6));
  for (const s of [2, 3] as Side[]) onWall(k, f, s, -0.8, 0, 0.8, 2.2, 0.03, '#2a2c22');
  for (let j = 0; j < 4; j++) {
    const x = f.x0 + 1 + ((W - 2) * j) / 3;
    for (const [z, d] of [[f.z0, -1], [f.z1, 1]]) k.geo(rod([x, wh, z], [x, 0, z + d * 2.2], 0.02, 3), '#c8c0a0');
  }
  for (const x of [f.x0 + W * 0.3, f.x1 - W * 0.3]) k.box(x - 0.4, h - 0.05, -0.4, x + 0.4, h + 0.35, 0.4, shade(canvas, 0.8));
}

/** A fuel bladder: a black rubber pillow on the ground, its hose to a pump. */
function bladder(k: Baker, W: number, L: number, h: number) {
  k.geo(dome(1, 0, 0, 0, W / 2, h / 1.2, L / 2, -0.2, 14, 4), '#24261f');
  k.geo(rod([W / 2 - 0.3, 0.25, 0], [W / 2 + 2.5, 0.25, 0.5], 0.12, 6), '#1a1a18');
  k.box(W / 2 + 2.4, 0, 0, W / 2 + 3.6, 0.9, 1.1, OD);
}

/** Things round a base: windsock, containers, Humvees, generators, HESCO walls, ammunition. */
function windsock(k: Baker) {
  k.geo(rod([0, 0, 0], [0, 7, 0], 0.07, 5), '#c8c8c0');
  for (let j = 0; j < 4; j++) k.geo(cyl(0.38 - j * 0.06, 0.42 - j * 0.06, 0.75, 8, 'x', 0.45 + j * 0.75, 6.7 - j * 0.12, 0), j % 2 ? '#f0f0e8' : '#e06020');
}

function container(k: Baker, x: number, z: number, rot: number, col: string) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const p = (u: number, v: number): [number, number] => [x + u * c - v * s, z + u * s + v * c];
  const corners = [p(-3.05, -1.22), p(3.05, -1.22), p(3.05, 1.22), p(-3.05, 1.22)];
  const top = 2.6;
  for (let j = 0; j < 4; j++) {
    const [ax, az] = corners[j], [bx, bz] = corners[(j + 1) % 4];
    k.quad([ax, 0, az], [bx, 0, bz], [bx, top, bz], [ax, top, az], j % 2 ? shade(col, 0.9) : col);
    // corrugation ribs down the long sides, standing a little proud of the wall
    if (j % 2) continue;
    const len = Math.hypot(bx - ax, bz - az), nx = ((bz - az) / len) * 0.04, nz = (-(bx - ax) / len) * 0.04;
    for (let r = 1; r < 10; r++) {
      const t = r / 10, mx = ax + (bx - ax) * t + nx, mz = az + (bz - az) * t + nz;
      const ex = (bx - ax) * 0.012, ez = (bz - az) * 0.012;
      k.quad([mx, 0.1, mz], [mx + ex, 0.1, mz + ez], [mx + ex, top - 0.1, mz + ez], [mx, top - 0.1, mz], shade(col, 0.78));
    }
  }
  k.quad([corners[0][0], top, corners[0][1]], [corners[1][0], top, corners[1][1]], [corners[2][0], top, corners[2][1]], [corners[3][0], top, corners[3][1]], shade(col, 1.05));
}

function humvee(k: Baker, x: number, z: number, rot: number) {
  const g: [G, string][] = [];
  g.push([slab([[-2.4, 0.55], [-2.45, 1.05], [-1.0, 1.2], [-0.6, 1.85], [1.0, 1.85], [1.0, 1.25], [2.4, 1.25], [2.4, 0.55]], 2.15, 'side'), '#4c5434']);
  g.push([slab([[-0.95, 1.25], [-0.62, 1.8], [-0.1, 1.8], [-0.1, 1.25]], 2.18, 'side'), '#1e2630']);
  for (const wz of [-1.6, 1.6]) for (const wx of [-0.97, 0.97]) g.push([cyl(0.47, 0.47, 0.34, 10, 'x', wx, 0.47, wz), '#1f1f1d']);
  const c = Math.cos(rot), s = Math.sin(rot);
  for (const [geo, col] of g) {
    const p = geo.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), w = p.getZ(i);
      p.setXYZ(i, x + u * c - w * s, p.getY(i), z + u * s + w * c);
    }
    k.geo(geo, col);
  }
}

function hesco(k: Baker, x0: number, z0: number, x1: number, z1: number) {
  const L = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.round(L / 1.1));
  const nx = -(z1 - z0) / L * 0.55, nz = (x1 - x0) / L * 0.55;
  for (let j = 0; j < n; j++) {
    const a = j / n, b = (j + 1) / n - 0.01;
    const ax = x0 + (x1 - x0) * a, az = z0 + (z1 - z0) * a, bx = x0 + (x1 - x0) * b, bz = z0 + (z1 - z0) * b;
    const col = j % 2 ? '#a0927a' : '#968870';
    for (const d of [-1, 1]) k.quad([ax + nx * d, 0, az + nz * d], [bx + nx * d, 0, bz + nz * d], [bx + nx * d, 1.4, bz + nz * d], [ax + nx * d, 1.4, az + nz * d], col);
    k.quad([ax - nx, 1.4, az - nz], [bx - nx, 1.4, bz - nz], [bx + nx, 1.4, bz + nz], [ax + nx, 1.4, az + nz], '#7a6a50');
  }
}

// ---------------------------------------------------------------- building it

/** A house, block or landmark in the current region, into `k` at the building's own frame. */
function settlement(k: Baker, b: Building, i: number) {
  // the long side along x
  const swap = b.l > b.w;
  const W = swap ? b.l : b.w, L = swap ? b.w : b.l;
  k.frame(b.x, b.y ?? 0, b.z, b.rot + (swap ? Math.PI / 2 : 0));
  const land = REGION.land;
  switch (b.kind) {
    case 'house':
      if (!b.friendly) campHut(k, W, L, b.h, i);
      else if (land === 'desert') desertHouse(k, W, L, b.h, i);
      else if (land === 'jungle') stiltHouse(k, W, L, b.h, i);
      else if (land === 'highland') highlandHouse(k, W, L, b.h, i);
      else euroHouse(k, W, L, b.h, i);
      return;
    case 'block':
      townBlock(k, W, L, b.h, i);
      return;
    case 'church':
      if (land === 'desert') minaret(k, W, b.h, i);
      else if (land === 'jungle') pagoda(k, W, b.h, i);
      else if (land === 'highland') colonialTower(k, W, b.h, i);
      else euroTower(k, W, b.h, i);
      return;
    case 'nave':
      // the nave lies along its length with the tower at its -z end: turn so that end is -x
      k.frame(b.x, b.y ?? 0, b.z, b.rot + Math.PI / 2);
      if (land === 'desert') mosque(k, b.l, b.w, b.h, i);
      else if (land === 'jungle') templeHall(k, b.l, b.w, b.h, i);
      else if (land === 'highland') colonialNave(k, b.l, b.w, b.h, i);
      else euroNave(k, b.l, b.w, b.h, i);
      return;
  }
}

function baseBuilding(k: Baker, b: Building) {
  // barracks and tents are built with their long side along x
  const swap = (b.kind === 'barracks' || b.kind === 'tent') && b.l > b.w;
  k.frame(b.x, b.y ?? 0, b.z, b.rot + (swap ? Math.PI / 2 : 0));
  const W = swap ? b.l : b.w, L = swap ? b.w : b.l;
  switch (b.kind) {
    case 'hangar': hangar(k, b.w, b.l, b.h); break;
    case 'tower': tower(k, b.w, b.l, b.h); break;
    case 'barracks': barracks(k, W, L, b.h); break;
    case 'tank': fuelTank(k, b.w, b.h); break;
    case 'tent': tent(k, W, L, b.h); break;
    case 'bladder': bladder(k, b.w, b.l, b.h); break;
  }
}

/** The clutter round our bases, placed from each base's centre. */
function addProps(bake: (x: number, z: number) => Baker, world: World) {
  for (const base of world.bases) {
    if (!base.friendly) continue;
    const at = (dx: number, dz: number) => {
      const x = base.x + dx, z = base.z + dz;
      const k = bake(x, z);
      k.frame(0, terrainHeight(world, x, z), 0, 0);
      return { k, x, z };
    };
    if (!base.forward) {
      const w = at(base.w / 2 + 6, 0);
      w.k.frame(w.x, terrainHeight(world, w.x, w.z), w.z, 0);
      windsock(w.k);
      const c = at(60, 88);
      container(c.k, c.x, c.z, 0, '#5a6a4a');
      container(c.k, c.x + 7, c.z, 0, '#8a5a3a');
      container(c.k, c.x + 14, c.z, 0, '#5a6a4a');
      const h = at(68, 40);
      humvee(h.k, h.x, h.z, 0);
      humvee(h.k, h.x + 3.5, h.z, 0);
      humvee(h.k, h.x + 7, h.z + 0.5, 0.05);
      const g = at(-95, 92);
      g.k.box(g.x - 1.2, 0, g.z - 0.8, g.x + 1.2, 1.5, g.z + 0.8, OD);
    } else {
      const w = at(base.w / 2 + 5, -base.l / 2 + 8);
      w.k.frame(w.x, terrainHeight(world, w.x, w.z), w.z, 0);
      windsock(w.k);
      // HESCO round the fuel bladders, ammunition and a container by the tent
      const hb = at(0, 0);
      hesco(hb.k, base.x - 68, base.z + 10, base.x - 68, base.z + 46);
      hesco(hb.k, base.x - 68, base.z + 10, base.x - 48, base.z + 10);
      hesco(hb.k, base.x - 68, base.z + 46, base.x - 48, base.z + 46);
      const c = at(-40, -50);
      container(c.k, c.x, c.z, 0.1, '#5a6a4a');
      const a = at(-32, -38);
      for (let j = 0; j < 4; j++) a.k.box(a.x - 1.2 + (j % 2) * 1.3, Math.floor(j / 2) * 0.6, a.z - 0.5, a.x - 0.1 + (j % 2) * 1.3, 0.55 + Math.floor(j / 2) * 0.6, a.z + 0.5, '#4a5236');
      const h = at(-35, 10);
      humvee(h.k, h.x, h.z, 0.3);
    }
  }
}

/** Vertex colours, flat shaded, both sides; cold in the infrared (they are not running engines). */
const buildingMaterial = () => flirAware(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }));

/** All buildings, baked into one mesh per map tile. */
export function addBuildings(scene: THREE.Scene, world: World) {
  const material = buildingMaterial();
  const tiles = new Map<string, Baker>();
  const bake = (x: number, z: number) => {
    const key = tileOf(x, z);
    let k = tiles.get(key);
    if (!k) tiles.set(key, (k = new Baker()));
    return k;
  };
  world.buildings.forEach((b, i) => {
    const k = bake(b.x, b.z);
    if (b.kind === 'house' || b.kind === 'block' || b.kind === 'church' || b.kind === 'nave') settlement(k, b, i);
    else baseBuilding(k, b);
  });
  addProps(bake, world);
  for (const k of tiles.values()) if (!k.empty) scene.add(k.mesh(material));
}

/** One building on its own, at its place in the world (the model gallery uses it). */
export function buildingMesh(b: Building, i = 0): THREE.Mesh {
  const k = new Baker();
  if (b.kind === 'house' || b.kind === 'block' || b.kind === 'church' || b.kind === 'nave') settlement(k, b, i);
  else baseBuilding(k, b);
  return k.mesh(buildingMaterial());
}
