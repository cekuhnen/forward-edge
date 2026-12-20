// Flash traffic (PLAN.md section 18): which sudden goal a flight gets, if any, and the timer and
// rules they share: due 5 to 15 minutes of flying in, tried again every 30 s for 10 minutes, and
// only called when you are airborne, nobody has seen you for half a minute and you have a third
// of your fuel. Each event adds its own rules (raid.ts, digin.ts, search.ts, contact.ts, airmobile.ts, supply.ts).
//
// Pure simulation: no three.js, no DOM.

import type { Combat, CombatEvent } from './combat';
import type { Heli } from './flight';
import type { MarkKind } from './flightlog';
import { rng } from './math';
import { REGION } from './region';

/**
 * Share of flights that get flash traffic; with zones, a sixth each the raid, the dig-in race, search and destroy,
 * troops in contact, the airmobile drop and the supply run (a fifth each of the others where the enemy has no helicopters).
 */
export const FLASH_CHANCE = 0.4;
/** Due after this much flying (seconds airborne), plus up to FLASH_DUE_SPREAD more. */
export const FLASH_DUE = 300;
export const FLASH_DUE_SPREAD = 600;
/** HQ tries again this often, and gives up this long after it was due (seconds airborne). */
export const FLASH_RETRY = 30;
export const FLASH_GIVE_UP = 600;
/** Nobody has seen you for this long, seconds. */
export const FLASH_QUIET = 30;
/** At least this share of a full fuel load. */
export const FLASH_FUEL = 1 / 3;

export type FlashKind = 'raid' | 'digin' | 'search' | 'contact' | 'airmobile' | 'supply' | 'sappers';
const WITH_ZONES: FlashKind[] = ['raid', 'digin', 'search', 'contact', 'airmobile', 'supply'];

/** What one step of flash traffic brings: radio lines, sounds, replay marks, and the INS to set or put back. */
export interface FlashNews {
  radio: string[];
  events: CombatEvent[];
  marks: { x: number; z: number; kind: MarkKind; label: string }[];
  /** Steer the INS here, or 'restore' to the open objective. */
  ins?: [number, number] | 'restore';
}

export const noNews = (): FlashNews => ({ radio: [], events: [], marks: [] });

/**
 * The flash traffic a flight gets, from the mission seed. Without zones (`war` false) it is always
 * the raid. `sappers`: our attack next turn crosses by a bridge the enemy could drop (sappers.ts),
 * and the sappers join the draw.
 */
export function flashKind(seed: number, war: boolean, sappers = false): FlashKind | null {
  const r = rng(seed * 31 + 11);
  if (r() >= FLASH_CHANCE) return null;
  // no airmobile drop where the enemy has no helicopters (South-East Asia, 1966)
  const kinds = [...(REGION.hinds > 0 ? WITH_ZONES : WITH_ZONES.filter((k) => k !== 'airmobile')), ...(sappers ? ['sappers' as const] : [])];
  const k = kinds[Math.min(kinds.length - 1, Math.floor(r() * kinds.length))];
  return war ? k : 'raid';
}

/** When HQ calls it: seconds airborne so far, when it is due, the next try, and seconds unseen. */
export interface FlashTimer {
  air: number;
  dueAir: number;
  retryAir: number;
  quiet: number;
}

/** A timer due 5 to 15 minutes of flying in, from the mission seed. */
export function flashTimer(seed: number): FlashTimer {
  const r = rng(seed * 37 + 5);
  const dueAir = FLASH_DUE + r() * FLASH_DUE_SPREAD;
  return { air: 0, dueAir, retryAir: dueAir, quiet: 0 };
}

/**
 * Step the timer: 'try' when HQ should call it now if the event's own rules hold (it is due,
 * you are airborne and unseen, with fuel), 'drop' when it is too late, else 'wait'.
 */
export function flashStep(t: FlashTimer, c: Combat, h: Heli, fuel: number, dt: number): 'wait' | 'try' | 'drop' {
  const airborne = !h.onGround && !h.crashed && h.agl > 10;
  if (airborne) t.air += dt;
  const seen = c.units.some((u) => u.alive && u.enemy && c.threats[u.id]?.seen && !c.threats[u.id].mark);
  t.quiet = seen ? 0 : t.quiet + dt;
  if (t.air < t.retryAir) return 'wait';
  if (t.air > t.dueAir + FLASH_GIVE_UP) return 'drop';
  t.retryAir = t.air + FLASH_RETRY;
  return airborne && t.quiet >= FLASH_QUIET && fuel >= FLASH_FUEL ? 'try' : 'wait';
}

/** "2 O'CLOCK": where a point lies around the helicopter, nose at twelve. */
export function clockFrom(h: Heli, x: number, z: number): number {
  const b = Math.atan2(x - h.x, -(z - h.z)) - h.heading;
  const hour = ((Math.round((b / (2 * Math.PI)) * 12) % 12) + 12) % 12;
  return hour === 0 ? 12 : hour;
}
