// The company (PLAN.md 20.4): the pilot's war keeps four Apaches, the crews that fly them and a
// depot of missiles and rockets. What a flight fires, and what goes down with an aircraft, comes
// out of the depot; it refills a little each war turn. An Apache that comes back hit is down a
// turn for each damaging hit, one lost is gone until a replacement comes. You, wounded, miss a
// turn; a wingman's crew shot down is back after two. With nothing ready to fly, the war turns
// without you (a stand-down).
//
// Cannon rounds, fuel, chaff and flares stay free. Training and the war set off have no company.
//
// Pure: no three.js, no DOM.

import type { Stores } from './combat';
import { copyLoadout, storesFor, type Loadout } from './loadout';

/** What the depot holds: laser Hellfires, Longbows, 2.75 in rockets, Sidewinders (and the Stingers), Starstreaks. */
export interface Depot {
  hellfire: number;
  /** Radar Hellfires (AGM-114L): few, and slow to come (PLAN.md section 30). */
  longbow: number;
  rockets: number;
  sidewinder: number;
  /** Starstreaks (PLAN.md sections 26, 36): two launchers' worth, a launcher's worth less a few each turn. */
  starstreak: number;
}

export interface Company {
  depot: Depot;
  /** Each Apache: war turns until it can fly again (0: ready). */
  aircraft: number[];
  /** War turns until you are fit to fly (0: fit). */
  pilotOut: number;
  /** War turns until the wingman's crew is back (0: ready). */
  wingCrew: number;
}

export const AIRCRAFT = 4;
/** The depot at the start, and the most it holds: 24 Hellfires, 8 Longbows, 12 pods of 19 rockets, 8 Sidewinders, 12 Starstreaks. */
export const DEPOT_START: Depot = { hellfire: 24, longbow: 8, rockets: 12 * 19, sidewinder: 8, starstreak: 12 };
/** What reaches the depot each war turn: 8 Hellfires, 2 Longbows, 4 pods' worth of rockets, 2 Sidewinders, 4 Starstreaks. */
export const DEPOT_REFILL: Depot = { hellfire: 8, longbow: 2, rockets: 4 * 19, sidewinder: 2, starstreak: 4 };
const KEYS = ['hellfire', 'longbow', 'rockets', 'sidewinder', 'starstreak'] as const;
/** Easy flight: the depot refills this many times as fast. */
export const EASY_REFILL = 2;
/** A Hind raid put a forward base out of action: this share of the refill gets through. */
export const RAIDED_REFILL = 0.5;
/** War turns until a lost Apache's replacement arrives; a damaged one is down a turn a hit, at most DAMAGE_MAX. */
export const REPLACEMENT = 3;
export const DAMAGE_MAX = 3;
/** War turns a wounded pilot misses, and a downed wingman's crew is away. */
export const WOUNDED = 1;
export const WING_CREW = 2;

/** A company saved before the Longbow (PLAN.md section 30) or the depot's Starstreaks (section 36) gets its stock. */
export function fixCompany(c: Company): Company {
  c.depot.longbow ??= DEPOT_START.longbow;
  c.depot.starstreak ??= DEPOT_START.starstreak;
  return c;
}

export function newCompany(): Company {
  return { depot: { ...DEPOT_START }, aircraft: Array.from({ length: AIRCRAFT }, () => 0), pilotOut: 0, wingCrew: 0 };
}

/** Apaches ready to fly. */
export const ready = (c: Company) => c.aircraft.filter((t) => t === 0).length;

/** Why you can't fly this turn, or null: wounded, or no Apache ready. */
export function grounded(c: Company): 'wounded' | 'aircraft' | null {
  if (c.pilotOut > 0) return 'wounded';
  return ready(c) === 0 ? 'aircraft' : null;
}

/** An AI wingman needs a second Apache ready and its crew back. */
export const wingReady = (c: Company) => ready(c) >= 2 && c.wingCrew === 0;

/** What a set of stores takes from the depot. */
export function needOf(s: Pick<Stores, 'hellfire' | 'longbow' | 'rockets' | 'sidewinder' | 'starstreak'>): Depot {
  return { hellfire: s.hellfire - s.longbow, longbow: s.longbow, rockets: s.rockets, sidewinder: s.sidewinder, starstreak: s.starstreak };
}

/** The depot holds this much. */
export function inDepot(c: Company, need: Depot): boolean {
  return KEYS.every((k) => need[k] <= c.depot[k]);
}

/** What a flight did to the company. */
export interface Flight {
  /** Fired this flight, every rearm included. */
  spent: Depot;
  /** Still aboard at the end: lost with the aircraft if it went down. */
  aboard: Depot;
  /** Your Apache was shot down or crashed. */
  lost: boolean;
  /** Damaging hits it brought home. */
  hits: number;
  wounded: boolean;
  /** The AI wingman went down (its Apache lost, its crew away). */
  wingLost: boolean;
}

const take = (d: Depot, n: Depot) => {
  for (const k of KEYS) d[k] = Math.max(0, d[k] - (n[k] ?? 0));
};

/** A flight's cost to the company. Call after the war turn's nextTurn, so the counts mean "turns from now". */
export function afterFlight(c: Company, f: Flight) {
  take(c.depot, f.spent);
  if (f.lost) take(c.depot, f.aboard);
  // the Apache you flew: the first ready one
  const mine = c.aircraft.findIndex((t) => t === 0);
  if (mine >= 0) c.aircraft[mine] = f.lost ? REPLACEMENT : Math.min(DAMAGE_MAX, Math.max(0, Math.ceil(f.hits)));
  if (f.wingLost) {
    const wing = c.aircraft.findIndex((t, i) => t === 0 && i !== mine);
    if (wing >= 0) c.aircraft[wing] = REPLACEMENT;
    c.wingCrew = WING_CREW;
  }
  if (f.wounded) c.pilotOut = Math.max(c.pilotOut, WOUNDED);
}

/** A war turn passes: repairs and replacements come on, the wounded heal, the depot refills. */
export function nextTurn(c: Company, o: { easy?: boolean; raided?: boolean } = {}) {
  c.aircraft = c.aircraft.map((t) => Math.max(0, t - 1));
  c.pilotOut = Math.max(0, c.pilotOut - 1);
  c.wingCrew = Math.max(0, c.wingCrew - 1);
  const k = (o.easy ? EASY_REFILL : 1) * (o.raided ? RAIDED_REFILL : 1);
  for (const key of KEYS) c.depot[key] = Math.min(DEPOT_START[key], c.depot[key] + Math.floor(DEPOT_REFILL[key] * k));
}

/** The transit page's line: "3 OF 4 AIRCRAFT READY, 14 HELLFIRES". */
export function companyLine(c: Company): string {
  return `${ready(c)} OF ${c.aircraft.length} AIRCRAFT READY, ${c.depot.hellfire} HELLFIRES`;
}

/** What a loadout takes from the depot that isn't there: the first station short (0 to 3), the tips, or null. */
export function shortOf(c: Company, l: Loadout): number | 'tips' | null {
  if (inDepot(c, needOf(storesFor(l)))) return null;
  if (l.tips !== 'empty' && !inDepot(c, needOf(storesFor(copyLoadout(l, { pylons: ['empty', 'empty', 'empty', 'empty'] }))))) return 'tips';
  // outboard first, then inboard, left before right
  const i = TRIM_ORDER.find((k) => l.pylons[k] !== 'empty');
  return i ?? 'tips';
}

/** The order stations come off when the depot is short: outboard, then inboard. */
const TRIM_ORDER = [0, 3, 1, 2];

/** Take off what the depot can't fill, outboard first, until it can. */
export function trimToDepot(c: Company, l: Loadout) {
  for (let i = 0; i < 5; i++) {
    const s = shortOf(c, l);
    if (s === null) return;
    if (s === 'tips') l.tips = 'empty';
    else l.pylons[s] = 'empty';
  }
}

/**
 * The arming screen's depot line, small, in the 96 pixels under the station name. The 1989 cockpit
 * loads neither Longbows nor Starstreaks: "HF 14 RKT 190 AIM 6". The modern one has all five, packed:
 * "HF14 LB8 STK12 R190 AA6" (AA: the Sidewinders and Stingers share it).
 */
export function depotLine(c: Company, modern = true): string {
  const d = c.depot;
  return modern ? `HF${d.hellfire} LB${d.longbow} STK${d.starstreak} R${d.rockets} AA${d.sidewinder}` : `HF ${d.hellfire} RKT ${d.rockets} AIM ${d.sidewinder}`;
}
