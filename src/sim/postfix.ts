// Our side hears the observation posts (PLAN.md 19.1). Every grid a post radios to its
// group is a transmission, and our direction finders take a fix on it: a circle on the
// sector map, OP?, that the post is somewhere inside. The first fix is wide; each
// further transmission halves it, down to a floor. A post that never reports is never
// fixed, and the fix is a place to search with the sight, not a lock.
//
// The host takes the fixes; a co-op guest gets them as `fix` enemy fire (coop.ts).
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import type { Unit } from './units';

/** Our fix on a post that has transmitted. */
export interface PostFix {
  /** Centre of the circle, metres: off the post by up to two thirds of the radius. */
  x: number;
  z: number;
  /** Radius, metres. */
  r: number;
  /** Combat time of the latest fix. */
  at: number;
  /** When the first fix is called on the radio, and whether it has been. */
  callAt: number;
  called: boolean;
  /** The helicopter the post saw (0 you, 1 the other player): the call goes to it. */
  mark: number;
}

/** First fix and the smallest it gets, radius in metres: Easy, Realistic. */
export const FIX_FIRST = { easy: 200, realistic: 300 };
export const FIX_FLOOR = { easy: 50, realistic: 100 };
/** The radio call comes this long after the first fix: clear of SPOTTED BY OBSERVATION POST. */
export const FIX_CALL_DELAY = 4;

/** A post has radioed a grid: take a fix on it, or tighten the one we have. */
export function fixPost(c: Combat, u: Unit, mark: number, realistic: boolean): PostFix {
  const old = c.react.fixes.get(u.id);
  const r = old ? Math.max(old.r / 2, realistic ? FIX_FLOOR.realistic : FIX_FLOOR.easy) : realistic ? FIX_FIRST.realistic : FIX_FIRST.easy;
  // inside the circle for sure: off by at most two thirds of it
  const off = Math.sqrt(c.rand()) * (2 / 3) * r, a = c.rand() * Math.PI * 2;
  const fix: PostFix = {
    x: u.x + Math.sin(a) * off,
    z: u.z + Math.cos(a) * off,
    r,
    at: c.time,
    callAt: old?.callAt ?? c.time + FIX_CALL_DELAY,
    called: old?.called ?? false,
    mark: old?.mark ?? mark,
  };
  c.react.fixes.set(u.id, fix);
  return fix;
}

/** The fixes to draw: posts still alive (a dead one has stopped transmitting), newest first. */
export function liveFixes(c: Combat): (PostFix & { id: number })[] {
  return [...c.react.fixes].filter(([id]) => c.units[id]?.alive).map(([id, f]) => ({ ...f, id })).sort((a, b) => b.at - a.at);
}
