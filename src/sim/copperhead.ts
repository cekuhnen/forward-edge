// Copperhead: the M109s' laser-guided shell (PLAN.md 36.4).
//
// The M712 Copperhead, fielded about 1982: a 155 mm shell with a laser seeker and fins. Semicolon
// calls one on a laser spot (your lock in sight, the ground team's or scout's spot, or the co-op
// mate's). One shell, no ranging round. SHOT, then the radio says SPLASH, LASE when the shell has
// COPPERHEAD_TERMINAL seconds to go: from then the seeker looks for a spot near the aim. A spot
// seen within GRACE of impact brings it down on the lased unit wherever it has driven to; one
// lost earlier, on the last spot it saw; none at all, it falls ballistic onto the aim.
//
// A hit destroys anything on the ground, a tank included, as a Hellfire does; the blast round it
// is an ordinary 155 mm shell's (redleg.ts shellHits, shelledAt). Two a flight, each costing as a
// fire mission (help) and taking the guns as a mission does. Europe and the Middle East only:
// not 1966, and the airborne in Central America has only its 81 mm mortars.
//
// Pure simulation: no three.js, no DOM.

import { shellBurst } from './artillery';
import type { Combat } from './combat';
import { killUnit, mateSpot } from './combat';
import { MATE_TIMEOUT, type Body } from './coop';
import { gauss } from './math';
import { shelledAt } from './react';
import { DANGER_CLOSE_OURS as MORTAR_DANGER_CLOSE } from './mortars';
import { DANGER_CLOSE_YOU, ground, guns, KILL_REACH, NEAR_REACH, nearOurs, REST, SHOT_AFTER, shellHits } from './redleg';
import { REGION, type RegionId } from './region';
import { teamSpot } from './team';
import { gridRef, type World } from './terrain';
import type { Unit } from './units';
import type { Vec3 } from './vec';

export interface CopperheadShell {
  /** The unit lased at the call. */
  target: number;
  /** Where it was called: it falls here with no spot. */
  aim: Vec3;
  shot: boolean;
  /** SHOT at this time, then it lands at `due`. */
  shotAt: number;
  due: number;
  /** SPLASH said (the terminal phase began). */
  splash: boolean;
  /** The last spot the seeker saw, and when; the unit it was on. */
  spot: Vec3 | null;
  spotAt: number;
  spotOn: number | null;
}

export interface Copperheads {
  left: number;
  shell: CopperheadShell | null;
}

/** Shells a flight. */
export const COPPERHEADS = 2;
/** Regions whose guns have them. */
export const COPPERHEAD_REGIONS: ReadonlySet<RegionId> = new Set(['europe', 'mideast']);
/** The M712 reaches less far than HE from the same tube, metres: about 16 km from the M109A2/A3. */
export const COPPERHEAD_REACH = 16000;
/** Seconds of flight after SHOT: COPPERHEAD_FLIGHT[0] near the guns to [1] at full reach. */
export const COPPERHEAD_FLIGHT = [20, 30];
/** The last seconds of flight, when the seeker looks for the spot. */
export const COPPERHEAD_TERMINAL = 10;
/** A spot seen within this many seconds of impact: it hits the lased unit. */
export const GRACE = 1.5;
/** The seeker looks for a spot this near the aim, metres. */
export const FOOTPRINT = 600;
/** It comes down this far off the spot (1 sigma), metres; within HIT_RADIUS of a unit it is a hit. */
export const HIT_ERROR = 1;
export const HIT_RADIUS = 3;
/** Fired with no spot, it is off by this much (1 sigma), metres: an unadjusted shell. */
export const BALLISTIC_ERROR = 30;

export function createCopperheads(): Copperheads {
  return { left: COPPERHEADS, shell: null };
}

/** Does this sector's battery have Copperheads? */
export function hasCopperhead(c: Combat): boolean {
  return COPPERHEAD_REGIONS.has(REGION.id) && (guns(c).length > 0 || !!c.redleg.copperhead.shell);
}

const say = (c: Combat, s: string) => c.troops.radio.push(`REDLEG: ${s}`);

/** The laser spots there are now: your lock in sight, the ground team's or scout's, the co-op mate's. */
export function laserSpots(c: Combat): Unit[] {
  const out: Unit[] = [];
  const lock = c.lock !== null ? c.units[c.lock] : null;
  if (lock?.alive && !lock.air && c.los[lock.id]) out.push(lock);
  const team = teamSpot(c);
  if (team && !out.includes(team)) out.push(team);
  const mate = mateSpot(c);
  if (mate && !mate.air && !out.includes(mate)) out.push(mate);
  return out;
}

/** Semicolon: a Copperhead on a laser spot. Says on the radio what happens; true if one is on its way. */
export function callCopperhead(c: Combat, h: Body, world: World, free: boolean): boolean {
  const r = c.redleg, cu = r.copperhead;
  if (c.coop?.role === 'guest') {
    c.note = 'THE LEAD CALLS THE GUNS';
    c.noteAt = c.time;
    return false;
  }
  if (!COPPERHEAD_REGIONS.has(REGION.id)) return unable(c, 'NO COPPERHEAD IN THEATER');
  const g = guns(c);
  if (!g.length) return unable(c, 'NO GUNS IN REACH');
  if (r.mission || cu.shell || r.mines.fascam) return unable(c, 'MISSION IN PROGRESS');
  if (cu.left <= 0) return unable(c, 'OUT OF COPPERHEAD');
  if (c.time < r.readyAt) return unable(c, `GUNS RELAYING, ${Math.ceil(r.readyAt - c.time)} SECONDS`);
  const t = laserSpots(c)[0];
  if (!t) return unable(c, 'COPPERHEAD NEEDS A LASER SPOT');
  const dist = Math.hypot(t.x - g[0].x, t.z - g[0].z);
  if (dist > COPPERHEAD_REACH) return unable(c, 'OUT OF RANGE');
  // a precise shell: it may fall as near our troops as the mortars do
  if (nearOurs(c, [t.x, t.y, t.z], MORTAR_DANGER_CLOSE)) return unable(c, 'DANGER CLOSE, UNABLE');
  cu.left--;
  if (!free) c.help.fire++;
  const flight = COPPERHEAD_FLIGHT[0] + (COPPERHEAD_FLIGHT[1] - COPPERHEAD_FLIGHT[0]) * Math.min(1, dist / COPPERHEAD_REACH);
  const shotAt = c.time + SHOT_AFTER;
  cu.shell = {
    target: t.id, aim: ground(world, t.x, t.z), shot: false, shotAt, due: shotAt + flight, splash: false,
    spot: null, spotAt: -99, spotOn: null,
  };
  const close = Math.hypot(t.x - h.x, t.z - h.z) < DANGER_CLOSE_YOU ? ', DANGER CLOSE' : '';
  say(c, `COPPERHEAD, GRID ${gridRef(t.x, t.z)}${close}, OUT`);
  return true;
}

/** The shell in flight: SHOT, SPLASH, the seeker, the hit. */
export function stepCopperhead(c: Combat, h: Body, world: World) {
  const cu = c.redleg.copperhead;
  const s = cu.shell;
  if (!s) return;
  if (!s.shot && c.time >= s.shotAt) {
    s.shot = true;
    for (const g of guns(c)) {
      const p: Vec3 = [g.x + Math.sin(g.heading) * 7, g.y + 2.8, g.z - Math.cos(g.heading) * 7];
      c.blasts.push({ kind: 'flash', p, age: 0, life: 0.25 }, { kind: 'dust', p: [...p] as Vec3, age: 0, life: 1.5 });
      c.events.push({ sound: 'enemyGun', p });
      break; // one gun fires it
    }
    say(c, 'SHOT, OVER');
  }
  if (!s.shot) return;
  const toGo = s.due - c.time;
  if (toGo <= COPPERHEAD_TERMINAL) {
    if (!s.splash) {
      s.splash = true;
      say(c, 'SPLASH, LASE TARGET');
      c.events.push({ sound: 'incoming', p: s.aim });
    }
    // the seeker: the spot on its own target first, else any near the aim
    const spots = laserSpots(c).filter((u) => Math.hypot(u.x - s.aim[0], u.z - s.aim[2]) < FOOTPRINT);
    const u = spots.find((k) => k.id === s.target) ?? spots[0];
    if (u) {
      s.spot = [u.x, u.y, u.z];
      s.spotAt = c.time;
      s.spotOn = u.id;
    }
  }
  if (toGo > 0) return;
  // impact: on the lased unit, on the last spot seen, or ballistic onto the aim
  let at: Vec3;
  const on = s.spotOn !== null ? c.units[s.spotOn] : null;
  if (on?.alive && c.time - s.spotAt <= GRACE) at = ground(world, on.x + gauss(c.rand) * HIT_ERROR, on.z + gauss(c.rand) * HIT_ERROR);
  else if (s.spot) at = ground(world, s.spot[0] + gauss(c.rand) * HIT_ERROR, s.spot[2] + gauss(c.rand) * HIT_ERROR);
  else at = ground(world, s.aim[0] + gauss(c.rand) * BALLISTIC_ERROR, s.aim[2] + gauss(c.rand) * BALLISTIC_ERROR);
  impact(c, h, at);
  cu.shell = null;
  c.redleg.readyAt = c.time + REST;
}

/** The shell strikes at `p`: whatever it lands on is destroyed, and the blast is a 155 mm shell's. */
function impact(c: Combat, h: Body, p: Vec3) {
  shellBurst(c, h, p, true);
  const co = c.coop;
  if (co?.role === 'host' && co.mates.some((m) => m.age < MATE_TIMEOUT)) co.fire.push({ k: 'arty', p }, { k: 'sound', sound: 'explosion', p });
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air) continue;
    const d = Math.hypot(u.x - p[0], u.z - p[2]);
    if (d < HIT_RADIUS) killUnit(c, u, 'arty');
    else shellHits(c, u, d, KILL_REACH, NEAR_REACH, 1);
  }
  shelledAt(c, p);
}

function unable(c: Combat, why: string): false {
  say(c, why);
  return false;
}
