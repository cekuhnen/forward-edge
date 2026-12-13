// Driving along a road: a path of points, where a vehicle is after so many metres, and the way
// in from the enemy's rear (the north edge of the sector) to a spot.
//
// Pure: no three.js, no DOM.

import { HALF, type World, type XZ } from './terrain';

export interface Path {
  pts: XZ[];
  /** Metres along the path at each point. */
  at: number[];
  length: number;
}

export function makePath(pts: XZ[]): Path {
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, at, length: at[at.length - 1] };
}

/** Where a vehicle is after `s` metres, and which way it faces (the units' heading: 0 north, clockwise). */
export function pointAt(p: Path, s: number): { x: number; z: number; heading: number } {
  const d = Math.max(0, Math.min(p.length, s));
  let i = 1;
  while (i < p.pts.length - 1 && p.at[i] < d) i++;
  const a = p.pts[i - 1], b = p.pts[i] ?? a;
  const seg = p.at[i] - p.at[i - 1];
  const f = seg > 0 ? (d - p.at[i - 1]) / seg : 0;
  return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, heading: Math.atan2(b[0] - a[0], -(b[1] - a[1])) };
}

/** A road counts as coming in from the north if one end is this close to the north edge, metres. */
const NORTH_ENTRY = 1500;
/** Points this close to the sector edge are left off: vehicles start inside the map. */
const EDGE = 300;

/**
 * The way in from the north edge to `to`: along the road that enters from the north and passes
 * nearest it, leaving the road at its nearest point. With no such road, straight down from the edge.
 */
export function routeFromNorth(world: World, to: XZ): { path: Path; road: boolean } {
  const inside = ([x, z]: XZ) => Math.abs(x) < HALF - EDGE && Math.abs(z) < HALF - EDGE;
  let best: XZ[] | null = null;
  let bestOff = Infinity;
  for (const r of world.roads) {
    let pts = r.pts.filter(inside);
    if (pts.length < 2) continue;
    if (pts[pts.length - 1][1] < pts[0][1]) pts = [...pts].reverse();
    if (pts[0][1] > -HALF + NORTH_ENTRY) continue;
    let k = 0;
    let off = Infinity;
    pts.forEach(([x, z], i) => {
      const d = Math.hypot(x - to[0], z - to[1]);
      if (d < off) {
        off = d;
        k = i;
      }
    });
    if (off < bestOff) {
      bestOff = off;
      best = [...pts.slice(0, k + 1), to];
    }
  }
  if (best) return { path: makePath(best), road: true };
  return { path: makePath([[to[0], -HALF + EDGE], to]), road: false };
}
