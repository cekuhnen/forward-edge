// Spotting (PLAN.md 22.1): an enemy gets a box, Tab, B and the TARGET prompt only once it has
// been found. Anything that is after you is found at once, so nothing shoots you unannounced;
// what stays hidden is what has not yet seen you, and that you hunt:
//   - after you: it has seen you and is aiming (its ThreatState.seen); a co-op guest, whose
//     enemy runs on the host, counts any enemy in sight whose weapon reaches you
//   - it fires: in the ground fight (troops.ts): spotted where it is, in sight or not
//   - near: within NEAR (Easy: NEAR_EASY) in sight
//   - pointed at: near the crosshair in sight for LOOK_NEAR / LOOK_FAR seconds (Easy LOOK_EASY):
//     the gunner searching with the TADS camera, so the player needs no zoom view
//   - air: a helicopter in the sky within AIR_SEEN
//   - told: stored targets (the scout's report too), the ground team's and the wingman's target
//   - clicked: a click or tap on its model locks it and spots it (combat.ts)
// A spotted unit stays known while in sight; out of sight it is a "last seen" mark where it
// was for FORGET seconds, then forgotten. Our own troops are not spotted here: they always show.

import { HOKUM_SEEN } from './hokum';
import type { Combat } from './combat';
import { eyePos, unitCentre, viewAxes } from './combat';
import type { Heli } from './flight';
import { DEG } from './math';
import { threatOf, UNIT_TYPES } from './units';
import { dot, len, sub, type Vec3 } from './vec';

/** Seen by eye this close, metres (realistic / easy). */
export const NEAR = 1500;
export const NEAR_EASY = 2500;
/** A helicopter in the sky is seen this far. */
export const AIR_SEEN = 4000;
/** Pointed at: within this of the crosshair... */
export const LOOK_CONE = 6 * DEG;
/** ...for this long inside LOOK_SPLIT metres, LOOK_FAR beyond; Easy LOOK_EASY at any range. */
export const LOOK_NEAR = 1;
export const LOOK_FAR = 2;
export const LOOK_EASY = 0.5;
const LOOK_SPLIT = 3000;
/** The TADS camera reaches this far. */
const LOOK_RANGE = 6000;
/** Out of sight this long, a spotted unit is forgotten. */
export const FORGET = 20;

export interface Spotted {
  /** When it was last in sight (or reported). */
  at: number;
  /** Where it was then. */
  p: Vec3;
}

export interface Spotting {
  known: Map<number, Spotted>;
  /** Seconds each unit has been held near the crosshair. */
  look: Map<number, number>;
}

export function createSpotting(): Spotting {
  return { known: new Map(), look: new Map() };
}

/** Spotted now: by any of the ways above, this moment (its position is taken as seen). */
export function spot(c: Combat, id: number) {
  const u = c.units[id];
  if (!u || !u.alive) return;
  c.spot.known.set(id, { at: c.time, p: unitCentre(u) });
}

/** In sight and known: it gets a box and can be picked. Our own troops always are. */
export function isSpotted(c: Combat, id: number): boolean {
  const u = c.units[id];
  if (!u) return false;
  if (u.troop) return true;
  return c.spot.known.has(id) && !!c.los[id];
}

/** Known but out of sight: a faint mark where it was last seen. */
export function lastSeen(c: Combat): { id: number; p: Vec3 }[] {
  const out: { id: number; p: Vec3 }[] = [];
  for (const [id, s] of c.spot.known) if (!c.los[id] && c.units[id]?.alive) out.push({ id, p: s.p });
  return out;
}

export function stepSpotting(c: Combat, h: Heli, look: -1 | 0 | 1, realistic: boolean, dt: number) {
  const s = c.spot;
  const eye = eyePos(h);
  const fwd = viewAxes(h, look).fwd;
  const near = realistic ? NEAR : NEAR_EASY;
  const guest = c.coop?.role === 'guest';
  // what the others tell you
  for (const e of c.stored) if (!s.known.has(e.id)) spot(c, e.id);
  if (c.team?.target != null) spot(c, c.team.target);
  if (c.wing?.target != null) spot(c, c.wing.target);
  for (const u of c.units) {
    if (!u.enemy) continue;
    if (!u.alive) {
      s.known.delete(u.id);
      s.look.delete(u.id);
      continue;
    }
    const sight = !!c.los[u.id];
    const known = s.known.get(u.id);
    if (!sight) {
      s.look.delete(u.id);
      if (known && c.time - known.at > FORGET) s.known.delete(u.id);
      continue;
    }
    if (known) {
      known.at = c.time;
      known.p = unitCentre(u);
      continue;
    }
    const d = sub(unitCentre(u), eye);
    const dist = len(d);
    const st = c.threats[u.id];
    const after = guest ? dist <= (threatOf(u.kind, c.line)?.range ?? 0) : !!st?.seen;
    // the Hokum is slimmer than a Hind: found later (hokum.ts)
    const air = !!UNIT_TYPES[u.kind].air && dist < AIR_SEEN * (u.kind === 'hokum' ? HOKUM_SEEN : 1);
    if (after || air || dist < near) {
      spot(c, u.id);
      continue;
    }
    // held near the crosshair: the gunner finds it with the camera
    const off = Math.acos(Math.max(-1, Math.min(1, dot(d, fwd) / Math.max(1, dist))));
    if (off < LOOK_CONE && dist < LOOK_RANGE) {
      const t = (s.look.get(u.id) ?? 0) + dt;
      const need = realistic ? (dist < LOOK_SPLIT ? LOOK_NEAR : LOOK_FAR) : LOOK_EASY;
      if (t >= need) {
        s.look.delete(u.id);
        spot(c, u.id);
      } else s.look.set(u.id, t);
    } else s.look.delete(u.id);
  }
}

