// Traffic at the bridges (PLAN.md 24.6): whatever drives a road (the enemy's convoy and flash
// traffic columns, our own columns) stops short of a bridge that is down and bunches up there, a
// target. With a pontoon beside it, they cross on the pontoon instead.
//
// - Where a route crosses a bridge is worked out once per path (`crossings`): the stretches of the
//   path on the bridge's deck.
// - Held: the lead stops STOP_BACK short of the bridge's end (where it is, if already on it), the
//   rest close up BUNCH apart behind it. A vehicle already across goes on.
// - The enemy waits TURN_BACK and then turns back the way it came (`Jam.back`); detours would need
//   the roads as a graph. Our columns hold where they are (troops.ts).
// - Over a pontoon (a bridge down, the pontoon floating, 24.4): the road swings out to the
//   pontoon's line and back, on the floats over the water and its ramps up the banks.
// - A minefield on the road (mines.ts, PLAN.md 39.5) stops them too: the enemy's lead MINE_IN
//   inside it (the mines strike as they drive), ours short of it. They turn back or hold the same.
//
// Pure simulation: no three.js, no DOM.

import { bridgeClosed, bridgeDown } from './bridges';
import { pointAt, type Path } from './drive';
import type { Minefield } from './mines';
import { pontoonBounds, terrainHeight, type World } from './terrain';

/** The lead stops this far short of a bridge that is down, metres. */
export const STOP_BACK = 20;
/** Held, they close up to this gap, metres. */
export const BUNCH = 14;
/** The enemy's lead drives this far into a minefield before it knows, metres. */
export const MINE_IN = 20;
/** The enemy waits this long at a bridge that is down, then turns back, seconds. */
export const TURN_BACK = 120;
/** To and from a pontoon the road swings out over this far, and onto the bank this far (its ramp), metres. */
const SWING = 30;
const RAMP = 9;
/** Sampled this often along the path to find where it is on a deck, metres. */
const SAMPLE = 3;

/** A stretch of a path on a bridge's deck: from s0 to s1 metres along it. */
export interface Crossing {
  bridge: number;
  s0: number;
  s1: number;
}

const cache = new WeakMap<Path, { world: World; list: Crossing[] }>();

/** On the deck's road at (x, z). */
function onDeck(world: World, i: number, x: number, z: number): boolean {
  const b = world.bridges![i];
  const dx = x - b.x, dz = z - b.z;
  const u = dx * b.ux + dz * b.uz, v = -dx * b.uz + dz * b.ux;
  return Math.abs(u) <= b.half && Math.abs(v) <= b.side + 2;
}

/** Where `path` runs over a bridge, in order along it. Worked out once per path. */
export function crossings(world: World, path: Path): Crossing[] {
  const hit = cache.get(path);
  if (hit && hit.world === world) return hit.list;
  const list: Crossing[] = [];
  (world.bridges ?? []).forEach((b, i) => {
    let run: Crossing | null = null;
    for (let k = 1; k < path.pts.length; k++) {
      const [ax, az] = path.pts[k - 1], [bx, bz] = path.pts[k];
      const len = path.at[k] - path.at[k - 1];
      // nowhere near: skip the segment
      const reach = b.half + b.side + len;
      if (Math.hypot((ax + bx) / 2 - b.x, (az + bz) / 2 - b.z) > reach) {
        if (run) list.push(run);
        run = null;
        continue;
      }
      const n = Math.max(1, Math.ceil(len / SAMPLE));
      for (let j = k === 1 ? 0 : 1; j <= n; j++) {
        const f = j / n;
        const s = path.at[k - 1] + len * f;
        if (onDeck(world, i, ax + (bx - ax) * f, az + (bz - az) * f)) {
          if (run && s - run.s1 <= SAMPLE * 2) run.s1 = s;
          else {
            if (run) list.push(run);
            run = { bridge: i, s0: s, s1: s };
          }
        }
      }
    }
    if (run) list.push(run);
  });
  list.sort((a, b) => a.s0 - b.s0);
  cache.set(path, { world, list });
  return list;
}

/** Where `path` runs through a minefield: from s0 to s1 metres along it; null if it misses. Worked out once per path and field. */
function fieldCrossing(path: Path, f: Minefield): { s0: number; s1: number } | null {
  let per = fieldCache.get(path);
  if (!per) fieldCache.set(path, (per = new WeakMap()));
  if (per.has(f)) return per.get(f)!;
  let s0 = Infinity, s1 = -Infinity;
  for (let k = 1; k < path.pts.length; k++) {
    const [ax, az] = path.pts[k - 1], [bx, bz] = path.pts[k];
    const len = path.at[k] - path.at[k - 1];
    if (Math.hypot((ax + bx) / 2 - f.x, (az + bz) / 2 - f.z) > f.r + len) continue;
    const n = Math.max(1, Math.ceil(len / SAMPLE));
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      if (Math.hypot(ax + (bx - ax) * t - f.x, az + (bz - az) * t - f.z) > f.r) continue;
      const s = path.at[k - 1] + len * t;
      s0 = Math.min(s0, s);
      s1 = Math.max(s1, s);
    }
  }
  const hit = s0 <= s1 ? { s0, s1 } : null;
  per.set(f, hit);
  return hit;
}

const fieldCache = new WeakMap<Path, WeakMap<Minefield, { s0: number; s1: number } | null>>();

/**
 * The first thing ahead of `s` that stops a vehicle there: a bridge down with no pontoon, or a
 * minefield (mines.ts). On it or just short already: where it is. The enemy drives MINE_IN into a
 * field before it knows; ours know the grid and stop STOP_BACK short. `bridge` names it: a bridge's
 * index, or -1 - the field's. Null: the way is open.
 */
export function stopAhead(world: World, path: Path, s: number, enemy = true): { bridge: number; stop: number } | null {
  let best: { bridge: number; stop: number } | null = null;
  for (const k of crossings(world, path)) {
    if (k.s1 < s || !bridgeClosed(world.bridges![k.bridge])) continue;
    best = { bridge: k.bridge, stop: s >= k.s0 - STOP_BACK ? s : k.s0 - STOP_BACK };
    break;
  }
  (world.mines ?? []).forEach((f, i) => {
    const k = fieldCrossing(path, f);
    if (!k || k.s1 < s) return;
    const edge = enemy ? Math.min(k.s1, k.s0 + MINE_IN) : k.s0 - STOP_BACK;
    const stop = s >= edge ? s : edge;
    if (!best || stop < best.stop) best = { bridge: -1 - i, stop };
  });
  return best;
}

/** A bridge down with no pontoon, or a minefield, anywhere on `path` from `from` on: the route is cut. */
export function routeCut(world: World, path: Path, from = 0, enemy = true): boolean {
  return stopAhead(world, path, from, enemy) !== null;
}

/** A column held at a bridge: how far the ones behind have closed up, how long it has waited, and once turned back, where each was. */
export interface Jam {
  extra: number;
  held: number;
  /** Turned back: each vehicle's place when it turned, and how far they have driven back. */
  back: number[] | null;
  backed: number;
}

export const newJam = (): Jam => ({ extra: 0, held: 0, back: null, backed: 0 });

export interface Driven {
  /** The lead's new place along the path. */
  s: number;
  /** Each vehicle's place along the path, lead first. */
  pos: number[];
  /** The lead is held at a bridge down. */
  held: boolean;
  /** They turned back on this step. */
  turned: boolean;
}

/**
 * A column of `n` vehicles `gap` apart, its lead at `s`, drives `dist` metres on in `dt`
 * seconds: held short of a bridge down and bunched there. `turn`: after TURN_BACK held they turn
 * back the way they came (the enemy); else they hold (ours). Once turned, they drive back to the
 * path's start and stop.
 */
export function driveOn(world: World, path: Path, s: number, n: number, gap: number, dist: number, dt: number, jam: Jam, turn: boolean, enemy = turn): Driven {
  if (jam.back) {
    jam.backed += dist;
    return { s, pos: jam.back.map((p) => Math.max(0, p - jam.backed)), held: false, turned: false };
  }
  const lead = stopAhead(world, path, s, enemy);
  const next = Math.min(path.length, s + dist, lead?.stop ?? Infinity);
  const held = !!lead && next >= lead.stop;
  if (held) {
    jam.held += dt;
    jam.extra = Math.min(jam.extra + dist, n * gap);
  }
  // each in turn: held short of the first bridge down ahead of it, behind the ones held there
  const pos: number[] = [];
  const count = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const own = next - i * gap;
    const at = stopAhead(world, path, own, enemy);
    if (!at) {
      pos.push(own);
      continue;
    }
    const k = count.get(at.bridge) ?? 0;
    count.set(at.bridge, k + 1);
    pos.push(Math.min(own + (i > 0 ? jam.extra : 0), at.stop - k * BUNCH));
  }
  if (held && turn && jam.held >= TURN_BACK) {
    jam.back = pos;
    jam.backed = 0;
    return { s: next, pos, held, turned: true };
  }
  return { s: next, pos, held, turned: false };
}

/**
 * Where a vehicle `p` metres along `path` stands, and its height: on the road, or swung out onto
 * a pontoon beside a bridge that is down. `backward`: driving back the way it came.
 */
export function placeAt(world: World, path: Path, p: number, backward = false): { x: number; z: number; y: number; heading: number } {
  const q = pointAt(path, p);
  let { x, z } = q;
  let y: number | null = null;
  for (const k of crossings(world, path)) {
    const b = world.bridges![k.bridge];
    if (p < k.s0 - SWING * 2 || p > k.s1 + SWING * 2 || !bridgeDown(b) || !b.pontoon) continue;
    const pb = pontoonBounds(b);
    const off = (pb.v0 + pb.v1) / 2;
    const u = (q.x - b.x) * b.ux + (q.z - b.z) * b.uz;
    const lo = pb.u0 - RAMP, hi = pb.u1 + RAMP;
    const f = u < lo ? Math.max(0, 1 - (lo - u) / SWING) : u > hi ? Math.max(0, 1 - (u - hi) / SWING) : 1;
    if (f <= 0) continue;
    x = q.x - b.uz * off * f;
    z = q.z + b.ux * off * f;
    const ground = terrainHeight(world, x, z);
    y = u >= pb.u0 && u <= pb.u1 ? pb.top : u >= lo && u <= hi ? Math.max(pb.top, ground + 0.6) : ground;
    break;
  }
  return { x, z, y: y ?? terrainHeight(world, x, z), heading: backward ? q.heading + Math.PI : q.heading };
}
