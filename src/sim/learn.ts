// An enemy that learns (PLAN.md 17.6): how the pilot fights, read from each flight, tilts what
// the enemy does about it. Per pilot and region (it lives on the war, and outlasts a region won).
//
//   kills from beyond 3 km (Hellfires from cover)  air defence onto the high ground, one more Hind
//   kills with the gun and rockets                 ZSUs and S-60s in place of some BTRs
//   into their ground at the same place, 3 times   an ambush waits there
//   a run of successes / of failures               more air defence against you (capped) / less
//   Hinds downed with Starstreaks                  Hinds fly low from the start (PLAN.md section 37)
//
// Pure: no three.js, no DOM.

import type { XZ } from './terrain';

/** What one flight showed. */
export interface FlightStyle {
  /** Your kills from this far or more (FAR). */
  far: number;
  /** Your kills with the gun and rockets. */
  close: number;
  /** All your kills. */
  all: number;
  /** Where you first crossed into their ground, if you did. */
  cross: XZ | null;
  /** The primary achieved. */
  won: boolean;
  /** Hinds you downed with a Starstreak (absent in flights remembered from before it counted). */
  streak?: number;
}

export interface Habits {
  /** The last flights, oldest first (KEEP). */
  flights: FlightStyle[];
  /** How much air defence the enemy sends against your sector: ATTENTION_MIN to ATTENTION_MAX. */
  attention: number;
}

/** What the enemy has learnt, for the order of battle (orbat.ts) and the intel page. */
export interface Lessons {
  /** You kill from cover: its air defence takes the high ground, and one more Hind. */
  ridges: boolean;
  /** You come in close with the gun and rockets: more AA guns. */
  guns: boolean;
  /** Where you keep crossing into its ground: an ambush waits there. */
  ambush: XZ | null;
  /** You keep downing Hinds with Starstreaks: they fly low from the start (enemy.ts WARY_AGL). */
  streak: boolean;
  attention: number;
}

/** A kill from at least this far, metres, is one from cover. */
export const FAR = 3000;
/** Flights remembered. */
export const KEEP = 6;
/** Flights a style is read over. */
export const STYLE_OVER = 4;
/** Kills it takes before a style shows, and the share of all kills it must be. */
export const STYLE_KILLS = 4;
export const STYLE_SHARE = 0.6;
/** Hinds lost to Starstreaks over the last STYLE_OVER flights before every crew flies low. */
export const STREAK_KILLS = 2;
/** Crossings within this of each other are the same way in, metres; this many of the last AMBUSH_OVER make a habit. */
export const SAME_WAY = 1500;
export const SAME_TIMES = 3;
export const AMBUSH_OVER = 5;
/** Successes (or failures) in a row that turn the enemy's attention up (or down). */
export const STREAK = 3;
export const ATTENTION_MAX = 2;
export const ATTENTION_MIN = -1;

export function newHabits(): Habits {
  return { flights: [], attention: 0 };
}

/** Add a flight. A run of STREAK successes turns attention up, of failures down. */
export function learn(h: Habits | undefined, f: FlightStyle): Habits {
  const out: Habits = { flights: [...(h?.flights ?? []), f].slice(-KEEP), attention: h?.attention ?? 0 };
  const last = out.flights.slice(-STREAK);
  if (last.length === STREAK && last.every((x) => x.won)) out.attention = Math.min(ATTENTION_MAX, out.attention + 1);
  else if (last.length === STREAK && last.every((x) => !x.won)) out.attention = Math.max(ATTENTION_MIN, out.attention - 1);
  return out;
}

/** The way in you keep using: SAME_TIMES crossings of the last AMBUSH_OVER within SAME_WAY of one of them; their middle. */
export function sameWayIn(flights: FlightStyle[]): XZ | null {
  const pts = flights.slice(-AMBUSH_OVER).map((f) => f.cross).filter((p): p is XZ => !!p);
  let best: XZ[] = [];
  for (const p of pts) {
    const near = pts.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= SAME_WAY);
    if (near.length > best.length) best = near;
  }
  if (best.length < SAME_TIMES) return null;
  return [best.reduce((a, p) => a + p[0], 0) / best.length, best.reduce((a, p) => a + p[1], 0) / best.length];
}

export function lessons(h: Habits | undefined): Lessons {
  const recent = (h?.flights ?? []).slice(-STYLE_OVER);
  const sum = (k: 'far' | 'close' | 'all') => recent.reduce((a, f) => a + f[k], 0);
  const all = sum('all');
  const far = sum('far'), close = sum('close');
  return {
    ridges: far >= STYLE_KILLS && far >= STYLE_SHARE * all,
    guns: close >= STYLE_KILLS && close >= STYLE_SHARE * all,
    streak: recent.reduce((a, f) => a + (f.streak ?? 0), 0) >= STREAK_KILLS,
    ambush: sameWayIn(h?.flights ?? []),
    attention: h?.attention ?? 0,
  };
}

/** Once an ambush is laid, the crossings that taught it are spent: it takes three more. */
export function spendWayIn(h: Habits, at: XZ): Habits {
  return { ...h, flights: h.flights.map((f) => (f.cross && Math.hypot(f.cross[0] - at[0], f.cross[1] - at[1]) <= SAME_WAY * 1.5 ? { ...f, cross: null } : f)) };
}

/** G-2's hints on the intel page: what the enemy has changed (not where an ambush is). */
export function intelHints(l: Lessons): string[] {
  const out: string[] = [];
  if (l.ridges) out.push('Enemy has moved {red:air defence onto the ridges} and brought up {red:another Hind}.');
  if (l.guns) out.push('Enemy has brought in {red:more AA guns} against close attacks.');
  if (l.ambush) out.push('Enemy has been {red:watching your way in}.');
  if (l.streak) out.push('Hinds {red:fly low}: they have learned to fear the Starstreak.');
  if (l.attention > 0) out.push(`Enemy is sending {red:more air defence} against this sector.`);
  else if (l.attention < 0) out.push('Enemy has {blue:pulled air defence back} from this sector.');
  return out;
}

/** What a flight showed, from its units (combat.ts marks your kills' weapon and range) and track. */
export function flightStyle(
  units: { kind?: string; enemy: boolean; alive: boolean; killer?: string; downBy?: string; downFrom?: number }[],
  track: { x: number; z: number }[],
  enemyAt: (x: number, z: number) => boolean,
  won: boolean,
): FlightStyle {
  const mine = units.filter((u) => u.enemy && !u.alive && !u.killer && u.downBy);
  const into = track.find((p) => enemyAt(p.x, p.z));
  return {
    far: mine.filter((u) => (u.downFrom ?? 0) >= FAR).length,
    close: mine.filter((u) => u.downBy === 'round' || u.downBy === 'rocket' || u.downBy === 'flechette').length,
    all: mine.length,
    cross: into ? [into.x, into.z] : null,
    won,
    streak: mine.filter((u) => u.kind === 'hind' && u.downBy === 'starstreak').length,
  };
}
