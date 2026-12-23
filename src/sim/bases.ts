// Our bases in flight: the countersign challenge on approach, and what the ground crew can
// do once you have landed and shut down (rearm and refuel, repair).
//
// Each friendly base challenges a helicopter that comes within 1.8 km in the air. The right
// countersign clears you; a wrong or missing one makes its Vulcan and its Stinger team fire on
// you. A base forgets you once you are 3 km away, and challenges again next time (the Stinger
// team has fresh rounds by then). The home base knows you at
// start-up.
//
// Repairs take long enough for the enemy to bring up reinforcements (PLAN.md section 8).

import { needOf, type Depot } from './company';
import { createDamage } from './damage';
import { createThreatStates, STINGERS } from './enemy';
import type { Combat } from './combat';
import type { Heli } from './flight';
import { fuelTanks, storesFor, type AnyLoadout } from './loadout';
import type { World } from './terrain';
import { THREATS, UNIT_TYPES } from './units';

export const CHALLENGE_RANGE = 1800;
export const FORGET_RANGE = 3000;
/** Minutes on the mission clock. */
export const REARM_MINUTES = 6;
export const REPAIR_MINUTES = 20;
/** Chance each destroyed enemy unit is replaced while you repair. */
export const REINFORCE = 0.5;

export type Clearance = 'cleared' | 'hostile' | null;

/** Clearance per base, index as in world.bases. */
export function createClearance(world: World): Clearance[] {
  return world.bases.map((b) => (b === world.home ? 'cleared' : null));
}

function dist(world: World, i: number, h: Heli) {
  const b = world.bases[i];
  return Math.hypot(h.x - b.x, h.z - b.z);
}

/** The base that challenges you now, or -1. */
export function challengeDue(world: World, clearance: Clearance[], h: Heli): number {
  if (h.onGround) return -1;
  return world.bases.findIndex((b, i) => b.friendly && clearance[i] === null && dist(world, i, h) < CHALLENGE_RANGE);
}

/** Bases you have left far behind forget you, and forgive a wrong answer. */
export function forgetDistant(world: World, clearance: Clearance[], c: Combat, h: Heli) {
  clearance.forEach((s, i) => {
    if (s === null || dist(world, i, h) < FORGET_RANGE) return;
    clearance[i] = null;
    c.hostileBases = c.hostileBases.filter((b) => b !== i);
    for (const u of c.units) if (u.base === i && c.threats[u.id]) c.threats[u.id].sam = STINGERS;
  });
}

/** Your reply to a challenge. Returns whether it was right. */
export function answerChallenge(c: Combat, clearance: Clearance[], base: number, reply: string, countersign: string): boolean {
  const ok = reply.trim().toUpperCase() === countersign.toUpperCase();
  clearance[base] = ok ? 'cleared' : 'hostile';
  if (!ok && !c.hostileBases.includes(base)) c.hostileBases.push(base);
  return ok;
}

/**
 * Back to the stores and fuel chosen at arming. A wrecked wing takes no stores on its side.
 * Hot (a quick turn-round, onpad.ts): the missiles and rockets only up to half the load, never
 * fewer than you have; gun, decoys and fuel full. `depot`, the company's stock at take-off
 * (company.ts; the flight is charged to it only at the end): what you have fired came out of it, and
 * only what is left goes on (PLAN.md section 37). Returns whether it ran short.
 */
export function rearm(c: Combat, h: Heli, loadout: AnyLoadout, hot = false, depot: Depot | null = null): boolean {
  const s = storesFor(loadout);
  const had = needOf(c.stores);
  const sides = 2 - c.damage.wingLost.filter(Boolean).length;
  const load = (full: number, now: number) => (hot ? Math.max(now, Math.floor((full / 2) * sides * 0.5)) : (full / 2) * sides);
  const longbow = load(s.longbow, c.stores.longbow);
  s.hellfire = load(s.hellfire, c.stores.hellfire);
  // the Longbows come back in the same share as the laser Hellfires, as the flechettes do
  s.longbow = Math.min(s.hellfire, longbow);
  s.starstreak = load(s.starstreak, c.stores.starstreak);
  const flechette = load(s.flechette, c.stores.flechette);
  s.rockets = load(s.rockets, c.stores.rockets);
  // the flechettes come back in the same share of the pods (never more than the rockets aboard)
  s.flechette = Math.min(s.rockets, flechette);
  s.sidewinder = load(s.sidewinder, c.stores.sidewinder);
  let short = false;
  if (depot) {
    const want = needOf(s);
    const got = (k: keyof Depot) => {
      const n = Math.min(want[k], Math.max(had[k], depot[k] - c.spent[k]));
      if (n < want[k]) short = true;
      return n;
    };
    s.longbow = got('longbow');
    s.hellfire = got('hellfire') + s.longbow;
    s.starstreak = got('starstreak');
    s.sidewinder = got('sidewinder');
    s.rockets = got('rockets');
    s.flechette = Math.min(s.rockets, s.flechette);
  }
  c.stores = s;
  h.fuel = fuelTanks(loadout);
  return short;
}

/** Everything fixed, wings included. */
export function repair(c: Combat) {
  c.damage = createDamage();
}

/**
 * The enemy uses the time: destroyed ground units of groups not yet beaten come back, and
 * missile launchers are reloaded. Returns how many units came back.
 */
export function reinforce(c: Combat, beaten: (group: number) => boolean): number {
  let n = 0;
  for (const u of c.units) {
    if (u.alive || u.air || !u.enemy || beaten(u.group)) continue;
    if (c.rand() >= REINFORCE) continue;
    u.alive = true;
    u.hp = UNIT_TYPES[u.kind].hp;
    n++;
  }
  const fresh = createThreatStates(c.units);
  c.threats.forEach((t, i) => {
    if (THREATS[c.units[i].kind]) t.ammo = fresh[i].ammo;
  });
  return n;
}
