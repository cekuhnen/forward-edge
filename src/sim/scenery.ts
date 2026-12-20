// Countryside detail that makes speed and direction readable from the cockpit:
// ground patches, farmland, villages and towns.
// It has its own random stream, so hills, roads and bases stay where they were.
//
// Houses are real buildings (solid, on the map). Patches are for the eye only:
// nothing collides with them.

import { REGION } from './region';
import { rng } from './math';
import { HALF, IRRIGATED, SECTOR, nearChannel, onLowland, type Building, type Strip, type World, type XZ } from './terrain';

/** A flat four-cornered patch on the ground. */
export interface Patch {
  corners: [XZ, XZ, XZ, XZ];
  colour: number;
}

export interface Scenery {
  /** Slightly lighter or darker grass, all over: 0..1. */
  tufts: Patch[];
  /** Farm parcels: 0..4. */
  parcels: Patch[];
  /** Crop rows drawn on some parcels: 0..1. */
  rows: Patch[];
}

const VILLAGES = 12;
const TOWNS = 3;
const FARMS = 55;

function segDist(px: number, pz: number, a: XZ, b: XZ): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2));
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t);
}

export function nearStrip(strips: Strip[], x: number, z: number, gap: number): boolean {
  return strips.some((s) => {
    const reach = s.width / 2 + gap;
    for (let i = 0; i < s.pts.length - 1; i++) if (segDist(x, z, s.pts[i], s.pts[i + 1]) < reach) return true;
    return false;
  });
}

const nearBase = (world: World, x: number, z: number, gap: number) =>
  world.bases.some((b) => Math.hypot(x - b.x, z - b.z) < Math.max(b.w, b.l) / 2 + gap);

/** A w x l rectangle centred on (cx, cz), turned by rot. */
function rect(cx: number, cz: number, w: number, l: number, rot: number, colour: number): Patch {
  const c = Math.cos(rot), s = Math.sin(rot);
  const p = (a: number, b: number): XZ => [cx + a * c - b * s, cz + a * s + b * c];
  return { corners: [p(-w / 2, -l / 2), p(w / 2, -l / 2), p(w / 2, l / 2), p(-w / 2, l / 2)], colour };
}

export function addScenery(world: World): Scenery {
  const rand = rng(world.seed * 53 + 11);
  const anywhere = () => (rand() - 0.5) * (SECTOR - 600);
  const strips = [...world.roads, ...world.rivers];
  const scenery: Scenery = { tufts: [], parcels: [], rows: [] };

  // ---- villages and towns, mostly along the roads
  const roadPoints = world.roads
    .flatMap((r) => r.pts)
    .filter(([x, z]) => Math.abs(x) < HALF - 700 && Math.abs(z) < HALF - 700);
  const centres: { x: number; z: number; r: number }[] = [];

  const free = (x: number, z: number, w: number, l: number) => {
    const reach = Math.hypot(w, l) / 2;
    if (nearBase(world, x, z, 350) || nearStrip(strips, x, z, reach + 2)) return false;
    // RUGGED rivers sit in channels: keep off their banks and fords too
    if (world.channels && nearChannel(world, x, z, reach + 2)) return false;
    if ([-1, 0, 1].some((i) => [-1, 0, 1].some((j) => !onLowland(world, x + i * reach, z + j * reach)))) return false;
    return !world.buildings.some((b) => Math.hypot(b.x - x, b.z - z) < reach + Math.hypot(b.w, b.l) / 2 + 3);
  };

  const settle = (town: boolean) => {
    for (let tries = 0; tries < 200; tries++) {
      const onRoad = roadPoints.length > 0 && tries < 120;
      const at = onRoad ? roadPoints[Math.floor(rand() * roadPoints.length)] : ([anywhere(), anywhere()] as XZ);
      const [cx, cz] = at;
      const r = town ? 260 : 120;
      if (nearBase(world, cx, cz, r + 400) || !onLowland(world, cx, cz)) continue;
      if (centres.some((c) => Math.hypot(c.x - cx, c.z - cz) < c.r + r + 900)) continue;
      // streets on a turned grid, with gaps and a little disorder
      const rot = rand() * Math.PI;
      const c = Math.cos(rot), s = Math.sin(rot);
      const want = town ? 70 + Math.floor(rand() * 30) : 14 + Math.floor(rand() * 14);
      const placed: Building[] = [];
      for (let k = 0; k < want * 5 && placed.length < want; k++) {
        const u = Math.round(((rand() - 0.5) * 2 * r) / 28) * 28 + (rand() - 0.5) * 6;
        const v = Math.round(((rand() - 0.5) * 2 * r) / 34) * 34 + (rand() - 0.5) * 6;
        const x = cx + u * c - v * s, z = cz + u * s + v * c;
        const block = town && Math.hypot(u, v) < r * 0.45 && rand() < 0.5;
        const w = block ? 18 + rand() * 8 : 10 + rand() * 6;
        const l = block ? 12 + rand() * 5 : 8 + rand() * 4;
        const h = block ? 11 + rand() * 9 : 5 + rand() * 3;
        if (!free(x, z, w, l)) continue;
        const b: Building = { x, z, w, l, h, rot: rot + (rand() < 0.5 ? 0 : Math.PI / 2), kind: block ? 'block' : 'house', friendly: true };
        world.buildings.push(b);
        placed.push(b);
      }
      if (placed.length < 6) continue; // too cramped here; the few houses stay as a hamlet
      // a church tower as the landmark, and its nave off one side where there is room
      for (let k = 0; k < 40; k++) {
        const x = cx + (rand() - 0.5) * 90, z = cz + (rand() - 0.5) * 90;
        if (!free(x, z, 9, 9)) continue;
        let nave: Building | undefined;
        for (const [du, dv] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
          // along the street grid; the nave's -z end against the tower
          const dx = du * c - dv * s, dz = du * s + dv * c;
          const nx = x + dx * 14, nz = z + dz * 14;
          if (![-6.5, 0, 6.5].every((t) => free(nx + dx * t, nz + dz * t, 9, 9))) continue;
          nave = { x: nx, z: nz, w: 10, l: 20, h: town ? 15 : 12, rot: Math.atan2(-dx, dz), kind: 'nave', friendly: true };
          break;
        }
        world.buildings.push({ x, z, w: 8, l: 8, h: town ? 34 : 24, rot, kind: 'church', friendly: true });
        if (nave) world.buildings.push(nave);
        break;
      }
      centres.push({ x: cx, z: cz, r });
      return;
    }
  };
  for (let i = 0; i < TOWNS; i++) settle(true);
  for (let i = 0; i < VILLAGES; i++) settle(false);

  // ---- grass patches on a jittered grid, so there is always something sliding past
  const STEP = 150;
  for (let gx = -HALF - 600; gx < HALF + 600; gx += STEP) {
    for (let gz = -HALF - 600; gz < HALF + 600; gz += STEP) {
      const cx = gx + rand() * STEP, cz = gz + rand() * STEP;
      const p = rect(cx, cz, 20 + rand() * 55, 15 + rand() * 40, rand() * Math.PI, rand() < 0.5 ? 0 : 1);
      // pull the corners about so they do not read as squares
      for (const q of p.corners) {
        q[0] += (rand() - 0.5) * 18;
        q[1] += (rand() - 0.5) * 18;
      }
      scenery.tufts.push(p);
    }
  }

  // ---- farmland: blocks of parcels, some with crop rows
  const farmAt = (cx: number, cz: number) => {
    const rot = rand() * Math.PI;
    const c = Math.cos(rot), s = Math.sin(rot);
    const nu = 2 + Math.floor(rand() * 3), nv = 2 + Math.floor(rand() * 3);
    const pw = 90 + rand() * 90, pl = 90 + rand() * 90;
    const at = (u: number, v: number): XZ => [cx + u * c - v * s, cz + u * s + v * c];
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const u = (i - (nu - 1) / 2) * pw, v = (j - (nv - 1) / 2) * pl;
        const [x, z] = at(u, v);
        if (nearBase(world, x, z, 100)) continue;
        const colour = Math.floor(rand() * 5);
        scenery.parcels.push(rect(x, z, pw - 8, pl - 8, rot, colour));
        if (rand() < 0.4) {
          for (let r = -pw / 2 + 14; r < pw / 2 - 10; r += 22) {
            const [rx, rz] = at(u + r, v);
            scenery.rows.push(rect(rx, rz, 7, pl - 18, rot, colour === 3 || colour === 4 ? 0 : 1));
          }
        }
      }
    }
  };
  // fields around every settlement, the rest scattered
  for (const t of centres) {
    for (let i = 0; i < 2; i++) {
      const a = rand() * Math.PI * 2;
      farmAt(t.x + Math.cos(a) * (t.r + 220), t.z + Math.sin(a) * (t.r + 220));
    }
  }
  for (let i = 0; i < FARMS; i++) farmAt(anywhere(), anywhere());

  // RUGGED: grass and crops only on open country, not up the mountainsides (on CLASSIC the
  // hills simply cover them)
  if (world.heights) {
    const open = (p: Patch) => onLowland(world, (p.corners[0][0] + p.corners[2][0]) / 2, (p.corners[0][1] + p.corners[2][1]) / 2);
    // and no part of a patch over a river's channel: sampled across the whole patch, as a
    // channel is narrower than most patches
    const dry = (p: Patch) => {
      if (!world.channels) return true;
      const [a, b, c, d] = p.corners;
      for (let i = 0; i <= 6; i++) {
        for (let j = 0; j <= 6; j++) {
          const u = i / 6, v = j / 6;
          const x = (a[0] * (1 - u) + b[0] * u) * (1 - v) + (d[0] * (1 - u) + c[0] * u) * v;
          const z = (a[1] * (1 - u) + b[1] * u) * (1 - v) + (d[1] * (1 - u) + c[1] * u) * v;
          if (nearChannel(world, x, z, 3)) return false;
        }
      }
      return true;
    };
    scenery.tufts = scenery.tufts.filter((p) => open(p) && dry(p));
    scenery.parcels = scenery.parcels.filter((p) => open(p) && dry(p));
    scenery.rows = scenery.rows.filter((p) => open(p) && dry(p));
  }
  // desert and jungle: crops only on the watered land along the rivers
  if (REGION.land === 'desert' || REGION.land === 'jungle') {
    const wet = world.rivers.filter((r) => !r.dry);
    const watered = (p: Patch) => nearStrip(wet, (p.corners[0][0] + p.corners[2][0]) / 2, (p.corners[0][1] + p.corners[2][1]) / 2, IRRIGATED);
    scenery.parcels = scenery.parcels.filter(watered);
    scenery.rows = scenery.rows.filter(watered);
  }
  return scenery;
}
