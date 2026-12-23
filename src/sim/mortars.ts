// Our mortars: the close, quick fire (PLAN.md 19.2, after the battery in redleg.ts).
//
// Each of our positions (troops.ts) has its mortars dug in behind it: 120 mm in Europe and the
// Middle East, the 4.2 inch in 1966, the airborne's 81 mm (the only fire they have). K calls
// them when the target is in their reach and they can fire, and the M109s otherwise; Shift+K
// always calls the M109s. They fire from the position nearest the target.
//
// Against the battery: a fraction of the reach, the first round down in about a third of the
// time, a quick rest, more missions a flight, and they may fire half as close to our own troops.
// The bombs are small: soft targets and crews, seldom armour (a near miss can still stop a tank, 36.3). The same SHOT, ranging round,
// adjustment onto your lock, and fire for effect; kills are 'arty', half points; each call costs
// a little as help, nothing on a standoff strike.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { MATE_TIMEOUT, type Body } from './coop';
import { heliCentre, hurt } from './enemy';
import { gauss } from './math';
import { liveFixes } from './postfix';
import { shelledAt } from './react';
import { ADJUST_ERROR, AIM_ERROR, AT_ONCE_COST, adjust, atOnceOn, ground, nearOurs, scatterAt, shellHits, shotCall, type FireSource } from './redleg';
import { REGION, type RegionId } from './region';
import { gridRef, type World } from './terrain';
import type { Armor, Unit } from './units';
import { len, sub, type Vec3 } from './vec';

export interface MortarMission {
  source: FireSource;
  target: number | null;
  aim: Vec3;
  phase: 'flight' | 'effect';
  shot: boolean;
  next: number;
  rangingAt: Vec3;
  rangingDue: number;
  left: number;
  whistled: boolean;
  /** Where the next bomb lands. */
  p: Vec3;
  /** The pit it fires from. */
  from: Vec3;
  /** Fire for effect at once (redleg.ts atOnceOn, 36.2): no ranging round. */
  atOnce?: boolean;
}

export interface Mortars {
  /** Missions left this flight. */
  missions: number;
  mission: MortarMission | null;
  readyAt: number;
}

export function createMortars(): Mortars {
  return { missions: MISSIONS, mission: null, readyAt: 0 };
}

/** The tubes of each region: calibre, reach (metres), tubes, and how hard a bomb hits against the 120 mm. */
export const TUBES: Record<RegionId, { name: string; reach: number; tubes: number; punch: number }> = {
  europe: { name: '120 MM', reach: 7200, tubes: 4, punch: 1 },
  mideast: { name: '120 MM', reach: 7200, tubes: 4, punch: 1 },
  seasia: { name: '4.2 INCH', reach: 5600, tubes: 4, punch: 0.85 },
  camerica: { name: '81 MM', reach: 5600, tubes: 4, punch: 0.65 },
};
/** Missions a flight, and seconds they rest after one. */
export const MISSIONS = 6;
export const REST = 20;
/** Seconds: SHOT after the call, the ranging round down (Easy, Realistic), the effect after it. */
export const SHOT_AFTER = 3;
export const RANGING_AFTER = { easy: 12, realistic: 16 };
export const EFFECT_AFTER = 5;
/** No fire within this of our own troops, metres (the battery's is twice it). */
export const DANGER_CLOSE_OURS = 300;
/** The pits sit this far behind their position, metres. */
const PIT_BACK = 150;
/** Bombs a tube, the sheaf (1 sigma, metres), and seconds between bombs. */
const PER_TUBE = 2;
export const SHEAF = 25;
const GAP = [0.3, 0.8];
/** A 120 mm bomb destroys within this, by armour, metres (smaller calibres by their punch); the chance falls from KILL_CHANCE. */
export const KILL_REACH: Record<Armor, number> = { soft: 22, light: 10, field: 8, bunker: 5, heavy: 2 };
/** Past KILL_REACH and within this a bomb damages instead (redleg.ts shellHits, section 36.3), metres. */
export const NEAR_REACH: Partial<Record<Armor, number>> = { light: 15, heavy: 5 };
/** Crews within this of a bomb see and track at half for this long. */
export const SUPPRESS_RANGE = 100;
const SUPPRESS_TIME = 12;
/** A bomb hurts you within these, metres: surely, then by chance. */
const LETHAL = 12;
const REACH_YOU = 45;
const SPLINTERS = 0.8;
/** A bomb is heard coming this long before it lands. */
const WHISTLE = 1.5;
/** The burst's column of earth: clods and metres between them, lower than a 155 mm shell's. */
const CLODS = 3;
const CLOD_STEP = 3;
const CLOD_JITTER = 1.5;
const CALLSIGN = 'MORTARS';

const say = (c: Combat, s: string) => c.troops.radio.push(`${CALLSIGN}: ${s}`);

/** Our positions' units: the mortars are with them. */
const positions = (c: Combat) => c.units.filter((u) => u.alive && u.troop?.role === 'hold');

/** Is there a mortar section this flight (for the map's panel)? */
export function hasMortars(c: Combat): boolean {
  return positions(c).length > 0 || !!c.redleg.mortars.mission;
}

/** The pit nearest a point: behind the position unit nearest it; null with no positions. */
export function pitFor(c: Combat, x: number, z: number): Vec3 | null {
  let best: Unit | null = null, bd = Infinity;
  for (const u of positions(c)) {
    const d = Math.hypot(u.x - x, u.z - z);
    if (d < bd) [best, bd] = [u, d];
  }
  if (!best) return null;
  return [best.x - Math.sin(best.heading) * PIT_BACK, best.y, best.z + Math.cos(best.heading) * PIT_BACK];
}

/** Why the mortars cannot take a call on this point now, or null if they can. */
export function mortarsUnable(c: Combat, aim: Vec3): string | null {
  const m = c.redleg.mortars;
  const pit = pitFor(c, aim[0], aim[2]);
  if (!pit) return 'NO MORTARS';
  if (Math.hypot(aim[0] - pit[0], aim[2] - pit[2]) > TUBES[REGION.id].reach) return 'OUT OF RANGE';
  if (m.mission) return 'MISSION IN PROGRESS';
  if (m.missions <= 0) return 'OUT OF MISSIONS';
  if (c.time < m.readyAt) return `TUBES RELAYING, ${Math.ceil(m.readyAt - c.time)} SECONDS`;
  if (nearOurs(c, aim, DANGER_CLOSE_OURS)) return 'DANGER CLOSE, UNABLE';
  return null;
}

/** Say why the mortars cannot fire (when the battery cannot step in either). */
export function mortarsRefuse(c: Combat, why: string): false {
  say(c, why);
  return false;
}

/** Call the mortars on a target `mortarsUnable` passed. */
export function callMortars(c: Combat, h: Body, world: World, t: { aim: Vec3; source: FireSource; target: number | null }, realistic: boolean, free: boolean): true {
  const m = c.redleg.mortars;
  const once = m.missions >= AT_ONCE_COST && atOnceOn(c, t);
  m.missions = Math.max(0, m.missions - (once ? AT_ONCE_COST : 1));
  if (!free) c.help.mortar++;
  const err = once ? ADJUST_ERROR : t.source === 'fix' ? Math.max(AIM_ERROR.fix / 2, (liveFixes(c)[0]?.r ?? AIM_ERROR.fix) / 2) : AIM_ERROR[t.source];
  const aim = ground(world, t.aim[0] + gauss(c.rand) * err, t.aim[2] + gauss(c.rand) * err);
  const first = scatterAt(c, world, aim, SHEAF * 0.5);
  m.mission = {
    source: t.source, target: t.source === 'fix' ? null : t.target, aim, phase: 'flight', shot: false,
    next: c.time + SHOT_AFTER, rangingAt: first, rangingDue: c.time + (realistic ? RANGING_AFTER.realistic : RANGING_AFTER.easy),
    left: PER_TUBE * TUBES[REGION.id].tubes, whistled: false, p: first, from: pitFor(c, aim[0], aim[2])!, atOnce: once,
  };
  const close = Math.hypot(aim[0] - h.x, aim[2] - h.z) < 300 ? ', DANGER CLOSE' : '';
  say(c, `${TUBES[REGION.id].name}${once ? ', FIRE FOR EFFECT' : ''}, GRID ${gridRef(aim[0], aim[2])}${close}, OUT`);
  return true;
}

/** The mortars' bombs: SHOT, the ranging round and the adjustment, the fire for effect. */
export function stepMortars(c: Combat, h: Body, world: World) {
  const r = c.redleg.mortars;
  const m = r.mission;
  if (!m) return;
  if (m.phase === 'flight') {
    if (!m.shot && c.time >= m.next) {
      m.shot = true;
      tubes(c, m);
      say(c, shotCall(c, m.target));
    }
    if (m.shot && !m.whistled && c.time >= m.rangingDue - WHISTLE) whistle(c, m, m.rangingAt);
    if (c.time < m.rangingDue) return;
    if (m.atOnce) {
      // no ranging round: the effect comes down now
      m.phase = 'effect';
      m.next = c.time;
      m.whistled = true;
      return;
    }
    burst(c, h, m.rangingAt);
    say(c, adjust(c, world, m));
    if (nearOurs(c, m.aim, DANGER_CLOSE_OURS)) {
      say(c, 'DANGER CLOSE, CHECK FIRE');
      return done(c);
    }
    m.phase = 'effect';
    m.next = c.time + EFFECT_AFTER;
    m.p = scatterAt(c, world, m.aim, SHEAF);
    m.whistled = false;
    tubes(c, m);
    return;
  }
  if (!m.whistled && c.time >= m.next - WHISTLE) whistle(c, m, m.p);
  if (c.time < m.next) return;
  burst(c, h, m.p);
  m.left--;
  if (m.left <= 0) {
    say(c, 'ROUNDS COMPLETE');
    return done(c);
  }
  m.next = c.time + GAP[0] + c.rand() * (GAP[1] - GAP[0]);
  m.p = scatterAt(c, world, m.aim, SHEAF);
  m.whistled = false;
}

/** A bomb bursts: a smaller fireball and column of earth than a shell's, units by armour, crews thrown off, you if near. */
export function mortarBurst(c: Combat, h: Body, p: Vec3) {
  for (let k = 0; k < CLODS; k++) {
    const off = () => (c.rand() - 0.5) * 2 * CLOD_JITTER;
    c.blasts.push({ kind: 'earth', p: [p[0] + off(), p[1] + k * CLOD_STEP, p[2] + off()], age: 0, life: 2.4 - k * 0.3 });
  }
  c.blasts.push({ kind: 'hellfire', p: [p[0], p[1] + 1, p[2]], age: 0, life: 0.6 });
  c.blasts.push({ kind: 'dust', p: [p[0], p[1] + 2, p[2]], age: 0, life: 4 });
  c.events.push({ sound: 'explosion', p });
  if (h.crashed) return;
  const d = len(sub(heliCentre(h), p));
  if (d < LETHAL) hurt(c, 'missile');
  else if (d < REACH_YOU && c.rand() < SPLINTERS * (1 - (d - LETHAL) / (REACH_YOU - LETHAL))) hurt(c, 'gun');
}

function burst(c: Combat, h: Body, p: Vec3) {
  mortarBurst(c, h, p);
  const co = c.coop;
  if (co?.role === 'host' && co.mates.some((m) => m.age < MATE_TIMEOUT)) co.fire.push({ k: 'mortar', p });
  const punch = TUBES[REGION.id].punch;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air) continue;
    const d = Math.hypot(u.x - p[0], u.z - p[2]);
    if (d < SUPPRESS_RANGE) c.redleg.suppressed.set(u.id, Math.max(c.redleg.suppressed.get(u.id) ?? 0, c.time + SUPPRESS_TIME));
    shellHits(c, u, d, KILL_REACH, NEAR_REACH, punch);
  }
  shelledAt(c, p);
}

function whistle(c: Combat, m: MortarMission, p: Vec3) {
  m.whistled = true;
  c.events.push({ sound: 'incoming', p });
}

/** The tubes cough at the pit: a small flash and a puff of dust. */
function tubes(c: Combat, m: MortarMission) {
  const p: Vec3 = [m.from[0], m.from[1] + 1.5, m.from[2]];
  c.blasts.push({ kind: 'flash', p, age: 0, life: 0.15 }, { kind: 'dust', p: [...p] as Vec3, age: 0, life: 1.2 });
  c.events.push({ sound: 'enemyGun', p });
}

function done(c: Combat) {
  c.redleg.mortars.mission = null;
  c.redleg.mortars.readyAt = c.time + REST;
}
