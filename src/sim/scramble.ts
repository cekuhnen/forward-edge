// The Hind scramble: when the battery can't answer a post's grid, a Hind goes to look.
//
// A grid from an observation post (or a located radar jammer, enemy.ts) goes to `answerGrid`:
// - A Hind already out searching is talked on to the new grid, and no shells fall where it flies.
// - Else the battery takes it if it is free (artillery.ts): shells are cheap, so they come first.
// - The battery mid-mission: nothing new, the post is already correcting its fire.
// - The battery resting after a mission, or the grid too near their own troops to shell: a Hind
//   that is parked and waiting, within SCRAMBLE_REACH of the grid, lifts off after LAUNCH seconds
//   and flies there. So a pilot who sits out the shells and is reported again, or who hides next
//   to enemy troops, gets a Hind.
//
// The enemy cannot do this without end: only the Hinds already in the sector go (none in the
// jungle), each flies one search a flight, one at a time, with SCRAMBLE_GAP seconds between them,
// and none to a grid under our bases' air defence. A raider, a Hip escort on its way and a Hind
// already fighting are left alone.
//
// The search: it flies to the grid, then circles it ORBIT metres out for LOOK seconds, its eyes
// SEARCH_RANGE times sharper within AREA_RADIUS of the grid (it knows where to look). If it sees
// you it attacks as any Hind; if not it flies home, its search spent. A fresh grid while it is out
// moves it on and starts the look again, but no sortie lasts beyond SORTIE_MAX.
//
// Part of the enemy reactions (reality page): with them off, no grid is sent.
//
// Pure simulation: no three.js, no DOM.

import { callFire } from './artillery';
import type { Combat } from './combat';
import { BASE_COVER } from './enemy';
import { AREA_RADIUS, searchAround } from './react';
import type { World } from './terrain';
import type { Unit } from './units';
import type { Vec3 } from './vec';

/** A Hind waiting this near the grid may be sent, metres. */
export const SCRAMBLE_REACH = 9000;
/** Seconds between two scrambles in the sector. */
export const SCRAMBLE_GAP = 120;
/** Seconds from the order to lifting off. */
export const LAUNCH = 15;
/** Within this of the grid it has arrived and starts circling, metres. */
export const ARRIVE = 600;
/** It circles this far out from the grid, metres. */
export const ORBIT = 600;
/** Seconds it looks round the grid before giving up. */
export const LOOK = 60;
/** No sortie lasts longer than this, seconds from the order. */
export const SORTIE_MAX = 200;

/** What answered a grid: the battery, a Hind (sent or talked on), or nobody. */
export type GridAnswer = { by: 'battery' } | { by: 'hind'; hind: Unit; sent: boolean } | { by: 'none' };

/**
 * A grid sent by `caller` (a post, or the unit that located a jammer): its group and the groups
 * near it search there, and the battery or a Hind comes. `agl`: the height a post saw you at,
 * for the fuzes (none for a jammer's grid).
 */
export function answerGrid(c: Combat, world: World, caller: Unit, grid: Vec3, agl?: number): GridAnswer {
  searchAround(c, caller.group, grid);
  const out = searchingHind(c);
  if (out) {
    retask(out, grid);
    return { by: 'hind', hind: out, sent: false };
  }
  if (callFire(c, world, caller.id, grid, agl)) return { by: 'battery' };
  // firing already: the post corrects it; react off: nothing at all
  if (c.arty.mission || !c.react.on) return { by: 'none' };
  const hind = scramble(c, world, grid);
  return hind ? { by: 'hind', hind, sent: true } : { by: 'none' };
}

/** The Hind out searching a grid now, if any. */
export function searchingHind(c: Combat): Unit | null {
  return c.units.find((u) => u.alive && u.air && !u.air.falling && u.air.mode === 'search') ?? null;
}

/** Send the nearest free Hind to `grid`; null if none may go. */
export function scramble(c: Combat, world: World, grid: Vec3): Unit | null {
  const r = c.react;
  if (c.time - r.scrambledAt < SCRAMBLE_GAP) return null;
  // under our bases' air defence they don't come looking
  if (world.bases.some((b, i) => b.friendly && !c.hostileBases.includes(i) && Math.hypot(grid[0] - b.x, grid[2] - b.z) < BASE_COVER)) return null;
  // a free Hokum goes before any Hind (PLAN.md section 33): out on patrol counts as free; the
  // second of a pair stays with its lead
  let best: Unit | null = null;
  let bestD = SCRAMBLE_REACH;
  let hokum = false;
  for (const u of c.units) {
    const a = u.air;
    if (!u.alive || !u.enemy || !a || a.falling || u.crippled || a.searched || a.raidX !== undefined) continue;
    const isHokum = u.kind === 'hokum' && a.lead === undefined;
    if (isHokum ? a.mode !== 'wait' && a.mode !== 'patrol' : u.kind !== 'hind' || a.mode !== 'wait') continue;
    const d = Math.hypot(u.x - grid[0], u.z - grid[2]);
    if ((isHokum && !hokum && d < SCRAMBLE_REACH) || (isHokum === hokum && d < bestD)) {
      best = u;
      bestD = d;
      hokum = isHokum;
    }
  }
  if (!best) return null;
  const a = best.air!;
  a.homeX ??= best.x;
  a.homeZ ??= best.z;
  a.mode = 'search';
  a.modeTime = 0;
  a.searched = true;
  retask(best, grid);
  r.scrambledAt = c.time;
  return best;
}

/** A new grid for a searching Hind: it flies there and looks again. */
function retask(u: Unit, grid: Vec3) {
  const a = u.air!;
  a.searchX = grid[0];
  a.searchZ = grid[2];
  a.lookUntil = undefined;
}

/**
 * Where a searching Hind steers, and whether its search is over (back home then). Holds still
 * while it lifts off; flies to the grid; circles it.
 */
export function searchHeading(c: Combat, u: Unit): { heading: number; fly: boolean; done: boolean } {
  const a = u.air!;
  if (a.modeTime >= SORTIE_MAX || (a.lookUntil !== undefined && c.time >= a.lookUntil)) return { heading: u.heading, fly: true, done: true };
  if (a.modeTime < LAUNCH) return { heading: u.heading, fly: false, done: false };
  const gx = a.searchX ?? u.x, gz = a.searchZ ?? u.z;
  const dx = u.x - gx, dz = u.z - gz;
  const d = Math.hypot(dx, dz);
  if (d > ARRIVE && a.lookUntil === undefined) return { heading: Math.atan2(gx - u.x, -(gz - u.z)), fly: true, done: false };
  a.lookUntil ??= c.time + LOOK;
  // circling: aim at a point a little round the circle from where it is
  const ang = Math.atan2(dx, dz) + 0.5;
  const tx = gx + Math.sin(ang) * ORBIT, tz = gz + Math.cos(ang) * ORBIT;
  return { heading: Math.atan2(tx - u.x, -(tz - u.z)), fly: true, done: false };
}

/** A searching Hind's eyes for a helicopter at (x, z): sharper near the grid it was sent to. */
export function searchEyes(u: Unit, x: number, z: number, sharper: number): number {
  const a = u.air;
  if (!a || a.mode !== 'search' || a.searchX === undefined || a.searchZ === undefined) return 1;
  return Math.hypot(x - a.searchX, z - a.searchZ) < AREA_RADIUS ? sharper : 1;
}
