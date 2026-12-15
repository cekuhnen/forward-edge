// The theater (PLAN.md 21.2): our sector is one of five side by side, ours in the middle, with two
// other brigades on each side. A neighbour is not a map, only numbers: how far its front is from
// its start line (km, as our Front.km: FRONT_MIN to FRONT_WIN), and its enemy's strength (0 to
// 100, as ours). Each war turn its front moves by a roll:
//
//   - its odds are its own fixed strength against its enemy's, the enemy line making that enemy
//     fight harder (1st) or softer (3rd);
//   - better odds: it gains ground (more at good odds) and wears its enemy down; worse: it gives
//     ground; the enemy regrows a little each turn either way;
//   - how our war went nudges it: ground we took helps both brigades next door, a zone of ours
//     lost on one side costs the brigade on that side.
//
// A neighbour that reaches FRONT_WIN has won its sector: it starts again on the next one north,
// as ours does (17.7). One pushed back to FRONT_MIN holds there.
//
// Pure: no three.js, no DOM.

import { FRONT_MIN, FRONT_WIN, MAX_STRENGTH, START_STRENGTH, type Front } from './front';
import type { World } from './terrain';
import { zoneLayout } from './war';

export interface Neighbour {
  /** As on the theater map: 1ST BDE. */
  name: string;
  /** Its front, km from its start line (north positive). */
  km: number;
  /** Which of its maps it is on: one more for each won. */
  sector: number;
  /** Its enemy's strength, 0 to 100. */
  strength: number;
}

/** Which side of ours, and how far: -2, -1 (west, left) and 1, 2 (east, right), in the theater's order. */
export const SIDES = [-2, -1, 1, 2] as const;
export const NEIGHBOUR_NAMES = ['4TH BDE', '1ST BDE', '2ND BDE', '5TH BDE'];

/** A neighbour brigade's own strength: what its enemy's is measured against. */
export const BRIGADE = 64;
/** The enemy line's weight in a neighbour's fight: its strength counts this many times. */
export const LINE_WEIGHT: Record<1 | 2 | 3, number> = { 1: 1.1, 2: 1, 3: 0.85 };
/** Chance of gaining ground at even odds, and how much each point of odds moves it, and its bounds. */
const P_EVEN = 0.5;
const P_SLOPE = 1.1;
const P_MIN = 0.15;
const P_MAX = 0.85;
/** Ground gained, km: GAIN, or GAIN_BIG at odds of ODDS_GOOD or better. Given: LOSE, or LOSE_BIG below ODDS_BAD. */
export const GAIN = 1;
export const GAIN_BIG = 1.5;
export const LOSE = 0.5;
export const LOSE_BIG = 1;
const ODDS_GOOD = 1.3;
const ODDS_BAD = 0.8;
/** The enemy's strength: worn this much when the brigade gains, this much when it holds them off, and regrown each turn by line. */
export const WEAR_GAIN = 6;
export const WEAR_LOSE = 2;
export const REGROW_LINE: Record<1 | 2 | 3, number> = { 1: 2.5, 2: 2, 3: 1.5 };
/** Its enemy is never weaker than this: a sector always has someone to fight. */
const STRENGTH_MIN = 20;
/** How our war nudges a neighbour's next roll, km. */
export const HELP_TAKEN = 0.5;
export const COST_LOST = 0.5;

/** A new theater, the neighbours level with our front at `km`. */
export function newTheater(km = 0): Neighbour[] {
  return NEIGHBOUR_NAMES.map((name) => ({ name, km, sector: 0, strength: START_STRENGTH }));
}

/** The theater on a front: made on first use, level with our line (older saves have none). */
export function ensureTheater(f: { km: number; theater?: Neighbour[] }): Neighbour[] {
  if (!f.theater || f.theater.length !== SIDES.length) f.theater = newTheater(Math.max(FRONT_MIN, Math.min(FRONT_WIN - 1, f.km)));
  return f.theater;
}

/** What our war turn did that the brigades next door feel: zones we took, and zones of ours lost, by side (x < 0 west). */
export interface OurTurn {
  taken: { x: number }[];
  lost: { x: number }[];
  /** A flank mission (21.4): flown and its target hit (FLANK_HIT), or offered and not flown (−FLANK_MISS), on that side. */
  flank?: { side: -1 | 1; km: number }[];
}

export interface NeighbourChange {
  name: string;
  side: (typeof SIDES)[number];
  /** How far its front moved, km (north positive). */
  km: number;
  /** It won its sector and moved on to the next. */
  won: boolean;
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** The odds a neighbour fights at: its strength against its enemy's, weighted by line. */
export function neighbourOdds(n: Neighbour, line: 1 | 2 | 3): number {
  return BRIGADE / Math.max(1, n.strength * LINE_WEIGHT[line]);
}

/** A neighbour's chance of gaining ground next turn, before our war nudges it. */
export function neighbourChance(n: Neighbour, line: 1 | 2 | 3): number {
  return Math.max(P_MIN, Math.min(P_MAX, P_EVEN + (neighbourOdds(n, line) - 1) * P_SLOPE));
}

/** One war turn for the neighbours. Changes `theater`. */
export function rollTheater(theater: Neighbour[], line: 1 | 2 | 3, ours: OurTurn, rand: () => number): NeighbourChange[] {
  const tookGround = ours.taken.length > 0;
  return theater.map((n, i) => {
    const side = SIDES[i];
    const odds = neighbourOdds(n, line);
    const gained = rand() < neighbourChance(n, line);
    let move = gained ? (odds >= ODDS_GOOD ? GAIN_BIG : GAIN) : -(odds < ODDS_BAD ? LOSE_BIG : LOSE);
    // the brigades next door feel our war
    if (Math.abs(side) === 1) {
      if (tookGround) move += HELP_TAKEN;
      if (ours.lost.some((z) => Math.sign(z.x) === Math.sign(side))) move -= COST_LOST;
      for (const f of ours.flank ?? []) if (f.side === side) move += f.km;
    }
    n.strength = tenth(Math.max(STRENGTH_MIN, Math.min(MAX_STRENGTH, n.strength - (gained ? WEAR_GAIN : WEAR_LOSE) + REGROW_LINE[line])));
    const before = n.km;
    n.km = tenth(Math.max(FRONT_MIN, n.km + move));
    if (n.km >= FRONT_WIN) {
      n.sector++;
      n.km = 0;
      n.strength = START_STRENGTH;
      return { name: n.name, side, km: tenth(FRONT_WIN - before), won: true };
    }
    return { name: n.name, side, km: tenth(n.km - before), won: false };
  });
}

/** The war turn's lines for the brigades next door (the outer ones only when they win). */
export function theaterNews(changes: NeighbourChange[]): string[] {
  const out: string[] = [];
  for (const c of changes) {
    const where = c.side < 0 ? 'ON YOUR LEFT' : 'ON YOUR RIGHT';
    if (c.won) out.push(`${where}, ${c.name} HAS BROKEN THROUGH`);
    else if (Math.abs(c.side) !== 1) continue;
    else if (c.km > 0) out.push(`${where}, ${c.name} GAINED ${c.km} KM`);
    else if (c.km < 0) out.push(`${where}, ${c.name} WAS PUSHED BACK ${-c.km} KM`);
    else out.push(`${where}, ${c.name} HELD`);
  }
  return out;
}

// ------------------------------------------------------------------------------ flanks (PLAN.md 21.4)

export type FlankState = 'open' | 'covered' | 'even';
export type Side = 'west' | 'east';

export interface Flank {
  state: FlankState;
  /** The brigade on that side. */
  name: string;
  /** How far it is ahead of us (behind: negative), km. */
  gap: number;
}

export type Flanks = Record<Side, Flank>;

/** A brigade this far behind us leaves that flank open; this far ahead, covers it, km. */
export const FLANK_GAP = 3;
/** A flank mission flown with its target hit: the brigade there gains this much more on its next roll; offered and not flown, loses this much more, km. */
export const FLANK_HIT = 2;
export const FLANK_MISS = 1;

/** Where a front stands in the theater: whole sectors won and km into the current one. */
const depth = (sector: number, km: number) => sector * FRONT_WIN + km;

/** Our flanks: the brigades next door against our front. */
export function flanksOf(theater: Neighbour[], sector: number, km: number): Flanks {
  const ours = depth(sector, km);
  const flank = (n: Neighbour): Flank => {
    const gap = Math.round((depth(n.sector, n.km) - ours) * 10) / 10;
    return { state: gap <= -FLANK_GAP ? 'open' : gap >= FLANK_GAP ? 'covered' : 'even', name: n.name, gap };
  };
  return { west: flank(theater[1]), east: flank(theater[2]) };
}

/** Put the flanks on the world's war, for the offers and the war map. Nothing without a war. */
export function markFlanks(world: World, front: Front) {
  if (world.war) world.war.flanks = flanksOf(ensureTheater(front), front.sector ?? 0, front.km);
}

/** The side a point is on: west of the middle, or east. */
export const sideOf = (x: number): Side => (x < 0 ? 'west' : 'east');

/** What a war turn did, for the brigades either side: from the settlement, and the flank mission. */
export interface TheaterTurn {
  taken: string[];
  lost: string[];
  basesLost: string[];
  /** The side of a flank mission flown, and whether its target was hit. */
  flown?: { side: Side; hit: boolean } | null;
  /** Flank missions offered and not flown, by the zone they were about. */
  unflown?: number[];
}

/** The brigades either side fight their war turn after ours. Changes the front's theater. */
export function theaterTurn(world: World, front: Front, t: TheaterTurn, line: 1 | 2 | 3, rand: () => number): NeighbourChange[] {
  const layout = zoneLayout(world);
  const at = (name: string) => layout.zones.find((z) => z.name === name) ?? { x: 0 };
  const sign = (side: Side): -1 | 1 => (side === 'west' ? -1 : 1);
  const flank: { side: -1 | 1; km: number }[] = [];
  if (t.flown?.hit) flank.push({ side: sign(t.flown.side), km: FLANK_HIT });
  for (const zone of t.unflown ?? []) if (layout.zones[zone]) flank.push({ side: sign(sideOf(layout.zones[zone].x)), km: -FLANK_MISS });
  return rollTheater(ensureTheater(front), line, { taken: t.taken.map(at), lost: [...t.lost, ...t.basesLost].map(at), flank }, rand);
}
