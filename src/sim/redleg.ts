// Call for fire: our own battery answers the player (PLAN.md 19.2).
//
// The M109s of our troops (troops.ts, 17.4) stand behind the front. With K you call a fire
// mission onto, in order: your lock (laser or sight), the first stored target, the INS cross
// while the sector map is up, or the newest fix on an observation post (postfix.ts). Shift+K
// calls a heavy barrage, which costs two missions. A battery fires a few missions a flight
// (one per gun at the start), rests between them, and is gone if its guns are.
//
// After the call, SHOT, then a ranging shell. If your lock is on the target when it lands, the
// battery adjusts onto it; if not, the fire for effect comes where it was called, error and all.
// So a map grid alone thins a position out, while a lased target is hit hard. The fire for
// effect is ground bursts (point fuzes for vehicles), and they hurt units by their armour
// (KILL_REACH), throw the crews within SUPPRESS_RANGE off for SUPPRESS_TIME, and hurt you too.
// A near miss on armour (NEAR_REACH, section 36.3) immobilizes or blinds a tank, hurts light armour
// and knocks a SAM's or AA gun's radar or launcher out. A target on the move (movingNow, 36.1) is
// not chased by the adjustment: shellfire is for what stands still.
//
// Kills are 'arty': half points, like the wingman's. Each call is help and costs points
// (scoring.ts), except a fire mission on a standoff strike. Not on a co-op guest: the lead calls.
//
// K goes to the mortars first when the target is in their reach and they can fire (mortars.ts);
// Shift+K always to the guns, and Shift+K again within a second makes that a heavy barrage.
//
// Pure simulation: no three.js, no DOM.

import { shellBurst } from './artillery';
import type { Combat } from './combat';
import { BLIND_WEAR, IMMOBILE_HP, killUnit, note } from './combat';
import { MATE_TIMEOUT, type Body } from './coop';
import { gauss } from './math';
import { callMortars, createMortars, hasMortars, mortarsRefuse, mortarsUnable, stepMortars, type Mortars } from './mortars';
import { ICM_MISSIONS, ICM_SHEAF, icmBurst, shellSet, stepShell, type Shell } from './icm';
import { callCopperhead, createCopperheads, stepCopperhead, type Copperheads } from './copperhead';
import { callFascam, createMines, stepMines, type Mines } from './mines';
import { noteDuds } from './duds';
import { liveFixes } from './postfix';
import { PRONE_REACH, proneNow, shelledAt } from './react';
import { REGION, type RegionId } from './region';
import { gridRef, terrainHeight, type World, type XZ } from './terrain';
import { armorOf, type Armor, type Unit } from './units';
import type { Vec3 } from './vec';

export type FireKind = 'fire' | 'barrage';
/** What the player asked for: K (the mortars if they can, else the guns), Shift+K (the guns), a barrage. */
export type FireCall = 'fire' | 'guns' | 'barrage' | 'copperhead' | 'shell';
/** Where the call came from: how well the battery knows the target. */
export type FireSource = 'lock' | 'stored' | 'map' | 'fix';

export interface OurMission {
  kind: FireKind;
  source: FireSource;
  /** The unit called on (lock or stored), to adjust onto; null for a point. */
  target: number | null;
  /** Where the battery aims now. */
  aim: Vec3;
  phase: 'flight' | 'effect';
  /** SHOT said yet. */
  shot: boolean;
  /** Combat time of the next event: SHOT, the ranging shell, or the next shell of the effect. */
  next: number;
  /** Where and when the ranging shell lands. */
  rangingAt: Vec3;
  rangingDue: number;
  /** Shells of the effect still to come, and shells in a volley (the guns flash and reload between volleys). */
  left: number;
  volleyEvery: number;
  sheaf: number;
  whistled: boolean;
  p: Vec3;
  /** When it was called: Shift+K again soon after makes it a barrage. */
  calledAt: number;
  /** Fire for effect at once (36.2): no ranging round, the first shell of the effect lands in its place. */
  atOnce?: boolean;
  /** The fire for effect is ICM (39.2); the ranging shell is HE all the same. */
  icm?: boolean;
}

export interface Redleg {
  /** Missions left this flight (null: not counted yet, the guns are counted at the first call). */
  missions: number | null;
  mission: OurMission | null;
  /** No call before this (combat time). */
  readyAt: number;
  /** A standoff strike: fire missions are free (the orders sent them). */
  free: boolean;
  /** Units thrown off by the shells: their eyes and tracking are halved until this time, by unit id. */
  suppressed: Map<number, number>;
  /** The mortars with our positions (mortars.ts). */
  mortars: Mortars;
  /** Where each enemy ground unit was last seen to have moved to, and when (movingNow), by unit id. */
  moved: Map<number, { x: number; z: number; at: number; since: number }>;
  /** SAMs and AA guns whose radar or launcher a near miss wrecked: no tracking or firing until this time, by unit id. */
  knocked: Map<number, number>;
  /** The guns' laser-guided shells (copperhead.ts, 36.4). */
  copperhead: Copperheads;
  /** The shell set for the next call, and the ICM missions left this flight (icm.ts, 39.1). */
  shell: Shell;
  icmLeft: number;
  /** The FASCAM missions and the minefields' strikes (mines.ts, 39.4). */
  mines: Mines;
  /** Dud fields this flight's ICM missions left (duds.ts, 39.3): the debrief gives them to the war. */
  duds: XZ[];
}

export function createRedleg(): Redleg {
  return { missions: null, mission: null, readyAt: 0, free: false, suppressed: new Map(), mortars: createMortars(), moved: new Map(), knocked: new Map(), copperhead: createCopperheads(), shell: 'he', icmLeft: ICM_MISSIONS, mines: createMines(), duds: [] };
}

/**
 * The battery reaches this far from its guns with HE, metres, by region: the M109A2/A3's
 * 39-calibre tube (M185) throws the M107 18.1 km; the short-tube M109 of 1966 (M126) 14.6 km.
 * The airborne has no battery.
 */
export const GUN_REACH: Record<RegionId, number> = { europe: 18100, mideast: 18100, seasia: 14600, camerica: 0 };
export const gunReach = () => GUN_REACH[REGION.id];
/** No fire within this of our own troops, metres. */
export const DANGER_CLOSE_OURS = 600;
/** It fires within this of you, but warns you, metres. */
export const DANGER_CLOSE_YOU = 400;
/** Seconds: SHOT after the call, the ranging shell after the call (Easy, Realistic), the effect after it. */
export const SHOT_AFTER = 12;
export const RANGING_AFTER = { easy: 30, realistic: 40 };
export const EFFECT_AFTER = 10;
/** Seconds the battery rests after a mission. */
export const REST = 60;
/** How far off the battery's aim is, by where the call came from (1 sigma), metres. */
export const AIM_ERROR: Record<FireSource, number> = { lock: 30, stored: 50, map: 80, fix: 80 };
/** Adjusted onto a lock: this far off (1 sigma), metres; a target this near the aim is the one called. */
export const ADJUST_ERROR = 15;
export const ADJUST_NEAR = 300;
/** Shells per gun, volleys, sheaf (1 sigma, metres), seconds between shells, and missions used. */
export const FIRE = { perGun: 2, volleys: 1, sheaf: 30, gap: [0.5, 1.2], cost: 1 };
export const BARRAGE = { perGun: 6, volleys: 3, sheaf: 70, gap: [0.9, 1.9], cost: 2 };
/** A unit within this of a burst may be destroyed, by armour, metres; the chance falls from KILL_CHANCE at the burst to none. */
export const KILL_REACH: Record<Armor, number> = { soft: 30, light: 20, field: 15, bunker: 10, heavy: 6 };
const KILL_CHANCE = 0.9;
/**
 * Past KILL_REACH and within this, a shell damages instead (section 36.3), metres: a tank is
 * immobilized or blinded, light armour loses NEAR_HARM hp. Other armour: nothing more.
 */
export const NEAR_REACH: Partial<Record<Armor, number>> = { light: 30, heavy: 15 };
/** The chance of near-miss damage at the inner edge of the ring; it falls to none at the outer. */
export const NEAR_CHANCE = 0.8;
/** Hp light armour loses to a near miss (from, to). */
export const NEAR_HARM = [2, 3];
/** Seconds a near miss puts a SAM's or AA gun's radar or launcher out. */
export const KNOCKED_TIME = 60;
/** The enemy's SAMs and AA guns: a near miss knocks their radar or launcher out. */
const AIR_DEFENCE: ReadonlySet<string> = new Set(['zsu', 'sa9', 's60']);
/** Fire for effect at once (36.2): on your lock in sight that has stood still this long, seconds; it costs this many missions. */
export const STILL_FOR = 10;
export const AT_ONCE_COST = 1.5;
/** A unit that has gone this far from where it last moved to has moved again, metres; within MOVING_FOR seconds of that, it is moving. */
const MOVE_STEP = 2;
export const MOVING_FOR = 3;
/** Shift+K again within this many seconds of a call makes it a barrage. */
export const BARRAGE_DOUBLE = 1.5;
/** Crews within this of a burst see and track at half for this long. */
export const SUPPRESS_RANGE = 150;
export const SUPPRESS_TIME = 15;
/** A shell whistles in this long before it lands, heard near it. */
const WHISTLE = 2.2;
const CALLSIGN = 'REDLEG';

export const guns = (c: Combat) => c.units.filter((u) => u.alive && u.troop?.role === 'guns' && u.kind === 'm109');

const say = (c: Combat, s: string) => c.troops.radio.push(`${CALLSIGN}: ${s}`);

/** Missions left, counting the guns at the first ask (one mission a gun). */
export function missionsLeft(c: Combat): number {
  const r = c.redleg;
  if (r.missions === null) r.missions = guns(c).length;
  return r.missions;
}

/** Is there a battery for the player this flight (for the map's panel)? */
export function hasBattery(c: Combat): boolean {
  return guns(c).length > 0 || (c.redleg.missions ?? 0) > 0 || !!c.redleg.mission;
}

/** What the call is aimed at, in the order the plan gives; null if nothing. */
export function fireTarget(c: Combat, mapIns: [number, number] | null, world: World): { aim: Vec3; source: FireSource; target: number | null } | null {
  if (c.lock !== null && c.units[c.lock]?.alive) {
    const u = c.units[c.lock];
    return { aim: [u.x, u.y, u.z], source: 'lock', target: u.id };
  }
  const st = c.stored.find((s) => c.units[s.id]?.alive);
  if (st) return { aim: [...st.p] as Vec3, source: 'stored', target: st.id };
  if (mapIns) return { aim: [mapIns[0], terrainHeight(world, mapIns[0], mapIns[1]), mapIns[1]], source: 'map', target: null };
  const fix = liveFixes(c)[0];
  if (fix) return { aim: [fix.x, terrainHeight(world, fix.x, fix.z), fix.z], source: 'fix', target: fix.id };
  return null;
}

/**
 * K ('fire'): the mortars if they can take it, else the battery. Shift+K ('guns'): the battery.
 * A barrage: the battery's heavy one, or the fire mission just called made one. `mapIns`: the INS
 * cross, when the sector map is up. Says on the radio what happens; true if a mission is on its way.
 */
export function callForFire(c: Combat, h: Body, world: World, call: FireCall, mapIns: [number, number] | null, realistic: boolean): boolean {
  const r = c.redleg;
  if (c.coop?.role === 'guest') {
    c.note = 'THE LEAD CALLS THE GUNS';
    c.noteAt = c.time;
    return false;
  }
  if (call === 'copperhead') return callCopperhead(c, h, world, r.free);
  if (call === 'shell') {
    say(c, stepShell(c));
    return false;
  }
  // MINES set: K, Shift+K or a barrage call lays a field (mines.ts)
  if (shellSet(c) === 'mines') return callFascam(c, world, mapIns);
  // the mortars have no ICM: K with it set goes to the guns
  if (call === 'fire' && shellSet(c) === 'he') {
    const t = fireTarget(c, mapIns, world);
    const why = t ? mortarsUnable(c, t.aim) : hasMortars(c) ? 'NO TARGET. LOCK, STORE OR MARK ONE' : 'NO MORTARS';
    if (t && !why) return callMortars(c, h, world, t, realistic, r.free);
    // the guns step in; with none, the mortars say why they cannot
    if (why && why !== 'NO MORTARS' && !guns(c).length) return mortarsRefuse(c, why);
  }
  if (call === 'barrage' && r.mission?.kind === 'fire' && !r.mission.shot && c.time - r.mission.calledAt < BARRAGE_DOUBLE) return makeBarrage(c);
  const kind: FireKind = call === 'barrage' ? 'barrage' : 'fire';
  const g = guns(c);
  const left = missionsLeft(c);
  const spec = kind === 'barrage' ? BARRAGE : FIRE;
  if (!g.length) return unable(c, 'NO GUNS IN REACH');
  if (r.mission || r.copperhead.shell || r.mines.fascam) return unable(c, 'MISSION IN PROGRESS');
  // the last half mission still fires a fire mission
  if (kind === 'fire' ? left <= 0 : left < spec.cost) return unable(c, left > 0 ? 'ONE MISSION LEFT, NO BARRAGE' : 'OUT OF MISSIONS');
  if (c.time < r.readyAt) return unable(c, `GUNS RELAYING, ${Math.ceil(r.readyAt - c.time)} SECONDS`);
  const t = fireTarget(c, mapIns, world);
  if (!t) return unable(c, 'NO TARGET. LOCK, STORE OR MARK ONE');
  if (Math.hypot(t.aim[0] - g[0].x, t.aim[2] - g[0].z) > gunReach()) return unable(c, 'OUT OF RANGE');
  if (nearOurs(c, t.aim)) return unable(c, 'DANGER CLOSE, UNABLE');
  const once = kind === 'fire' && left >= AT_ONCE_COST && atOnceOn(c, t);
  // ICM on a fire mission only; the setting goes back to HE once it is fired
  const icm = kind === 'fire' && shellSet(c) === 'icm';
  if (icm) r.icmLeft--;
  r.shell = 'he';
  r.missions = Math.max(0, left - (once ? AT_ONCE_COST : spec.cost));
  // asking for the guns is asking for help: it costs points, unless the orders sent them
  if (kind === 'barrage') c.help.barrage++;
  else if (!r.free) c.help.fire++;
  const err = once ? ADJUST_ERROR : t.source === 'fix' ? Math.max(AIM_ERROR.fix / 2, (liveFixes(c)[0]?.r ?? AIM_ERROR.fix) / 2) : AIM_ERROR[t.source];
  const aim = ground(world, t.aim[0] + gauss(c.rand) * err, t.aim[2] + gauss(c.rand) * err);
  r.mission = {
    atOnce: once,
    icm,
    kind, source: t.source, target: t.source === 'fix' ? null : t.target, aim, phase: 'flight', shot: false,
    next: c.time + SHOT_AFTER, rangingAt: aim, rangingDue: c.time + (realistic ? RANGING_AFTER.realistic : RANGING_AFTER.easy), left: spec.perGun * g.length, volleyEvery: spec.perGun * g.length / spec.volleys,
    sheaf: icm ? ICM_SHEAF : spec.sheaf, whistled: false, p: aim, calledAt: c.time,
  };
  r.mission.rangingAt = r.mission.p = ground(world, aim[0] + gauss(c.rand) * spec.sheaf * 0.5, aim[2] + gauss(c.rand) * spec.sheaf * 0.5);
  const what = (kind === 'barrage' ? 'BARRAGE' : once ? 'FIRE FOR EFFECT' : 'FIRE MISSION') + (icm ? ', ICM' : '');
  const close = Math.hypot(aim[0] - h.x, aim[2] - h.z) < DANGER_CLOSE_YOU ? ', DANGER CLOSE' : '';
  say(c, `${what}, GRID ${gridRef(aim[0], aim[2])}${close}, OUT`);
  holdBarrage(c);
  return true;
}

/** The fire mission just called becomes a heavy barrage: one more mission, and help as a barrage. */
function makeBarrage(c: Combat): boolean {
  const r = c.redleg, m = r.mission!;
  const left = missionsLeft(c);
  const more = BARRAGE.cost - (m.atOnce ? AT_ONCE_COST : FIRE.cost);
  if (left < more) return unable(c, 'ONE MISSION LEFT, NO BARRAGE');
  r.missions = left - more;
  if (!r.free) c.help.fire--;
  c.help.barrage++;
  const n = guns(c).length;
  m.kind = 'barrage';
  // a barrage is adjusted: it fires its ranging shell; and it is HE, the ICM goes back
  m.atOnce = false;
  if (m.icm) r.icmLeft++;
  m.icm = false;
  m.left = BARRAGE.perGun * n;
  m.volleyEvery = (BARRAGE.perGun * n) / BARRAGE.volleys;
  m.sheaf = BARRAGE.sheaf;
  say(c, 'MAKE IT A BARRAGE, OUT');
  return true;
}

/** Our battery's shells, and the mortars' bombs: SHOT, the ranging round and the adjustment, the fire for effect. */
export function stepRedleg(c: Combat, h: Body, world: World) {
  trackMoves(c);
  stepMortars(c, h, world);
  stepCopperhead(c, h, world);
  stepMines(c, world);
  const r = c.redleg;
  const m = r.mission;
  if (!m) return;
  if (m.phase === 'flight') {
    if (!m.shot && c.time >= m.next) {
      m.shot = true;
      gunFlashes(c);
      say(c, shotCall(c, m.target));
      m.next = m.rangingDue;
    }
    if (m.shot && !m.whistled && c.time >= m.rangingDue - WHISTLE) whistle(c, m);
    if (c.time < m.rangingDue) return;
    if (m.atOnce) {
      // no ranging shell: the effect comes down now
      m.phase = 'effect';
      m.next = c.time;
      m.whistled = true;
      return;
    }
    // the ranging shell
    burst(c, h, m.rangingAt);
    say(c, adjust(c, world, m));
    if (nearOurs(c, m.aim)) {
      say(c, 'DANGER CLOSE, CHECK FIRE');
      return done(c);
    }
    m.phase = 'effect';
    m.next = c.time + EFFECT_AFTER;
    m.p = scatterAt(c, world, m.aim, m.sheaf);
    m.whistled = false;
    gunFlashes(c);
    return;
  }
  if (!m.whistled && c.time >= m.next - WHISTLE) whistle(c, m);
  if (c.time < m.next) return;
  if (m.icm) {
    icmBurst(c, h, m.p);
    noteDuds(c, [m.aim[0], m.aim[2]]);
  } else burst(c, h, m.p);
  m.left--;
  if (m.left <= 0) {
    say(c, 'ROUNDS COMPLETE');
    return done(c);
  }
  const spec = m.kind === 'barrage' ? BARRAGE : FIRE;
  const volleyEnd = m.left % Math.max(1, Math.round(m.volleyEvery)) === 0;
  // a barrage's volleys come about 8 seconds apart: the guns reload
  m.next = c.time + (volleyEnd ? 6 : 0) + spec.gap[0] + c.rand() * (spec.gap[1] - spec.gap[0]);
  if (volleyEnd) gunFlashes(c);
  m.p = scatterAt(c, world, m.aim, m.sheaf);
  m.whistled = false;
}

/** Halved eyes and tracking for a unit our shells have thrown off. */
export function suppressedNow(c: Combat, u: Unit): boolean {
  return (c.redleg.suppressed.get(u.id) ?? -1) > c.time;
}

/** A shell of ours bursts: units by their armour, crews thrown off, and you if you are near. */
function burst(c: Combat, h: Body, p: Vec3) {
  shellBurst(c, h, p, true);
  // the other player can be hurt by it too
  const co = c.coop;
  if (co?.role === 'host' && co.mates.some((m) => m.age < MATE_TIMEOUT)) co.fire.push({ k: 'arty', p }, { k: 'sound', sound: 'explosion', p });
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air) continue;
    const d = Math.hypot(u.x - p[0], u.z - p[2]);
    if (d < SUPPRESS_RANGE) c.redleg.suppressed.set(u.id, c.time + SUPPRESS_TIME);
    shellHits(c, u, d, KILL_REACH, NEAR_REACH, 1);
  }
  shelledAt(c, p);
}

/**
 * A shell or bomb lands `d` metres from enemy ground unit `u`: within kill reach (by armour, times
 * `scale`) it may be destroyed; in the near ring past it a tank is immobilized or blinded and light
 * armour hurt, and a SAM's or AA gun's radar or launcher is knocked out (section 36.3).
 */
export function shellHits(c: Combat, u: Unit, d: number, kill: Record<Armor, number>, near: Partial<Record<Armor, number>>, scale: number, opt: ShellOptions = {}) {
  const a = armorOf(u.kind);
  // a grenade through a tank's roof (ICM, section 39.2)
  if (a === 'heavy' && opt.roof && d < opt.roof.reach && c.rand() < opt.roof.chance) {
    killUnit(c, u, 'arty');
    return;
  }
  // flat on the ground, men are only hit close in (react.ts, 36.2)
  const reach = kill[a] * scale * (proneNow(c, u) ? (opt.prone ?? PRONE_REACH) : 1);
  if (d < reach) {
    if (c.rand() < (opt.killChance?.[a] ?? KILL_CHANCE) * (1 - d / reach)) killUnit(c, u, 'arty');
    return;
  }
  const outer = (near[a] ?? 0) * scale;
  if (d >= outer || c.rand() >= (opt.nearChance?.[a] ?? NEAR_CHANCE) * (1 - (d - reach) / (outer - reach))) return;
  if (a === 'heavy') {
    // tracks and road wheels, or the sights and periscopes; one already gone, the other
    const legs = u.immobile ? false : u.blind ? true : c.rand() < 0.5;
    if (legs && !u.immobile) {
      u.immobile = true;
      u.hp = Math.min(u.hp, IMMOBILE_HP);
    } else if (!legs && !u.blind) {
      u.blind = true;
      u.sights = Math.max(u.sights ?? 0, BLIND_WEAR);
    } else return;
    if (c.lock === u.id) note(c, u.immobile && u.blind ? 'TARGET OUT OF ACTION' : u.immobile ? 'TARGET IMMOBILIZED' : 'TARGET BLINDED');
    return;
  }
  u.hp -= NEAR_HARM[0] + c.rand() * (NEAR_HARM[1] - NEAR_HARM[0]);
  if (u.hp <= 0) return killUnit(c, u, 'arty');
  if (AIR_DEFENCE.has(u.kind)) c.redleg.knocked.set(u.id, c.time + KNOCKED_TIME);
}

/** How a shell other than HE differs in shellHits (ICM, section 39.2): its chances by armour, what lying flat leaves of its reach, a roof hit on a tank. */
export interface ShellOptions {
  killChance?: Partial<Record<Armor, number>>;
  nearChance?: Partial<Record<Armor, number>>;
  prone?: number;
  roof?: { reach: number; chance: number };
}

/** A SAM or AA gun whose radar or launcher a near miss has put out: it neither tracks nor fires. */
export function knockedNow(c: Combat, u: Unit): boolean {
  return (c.redleg.knocked.get(u.id) ?? -1) > c.time;
}

/** Notes when each enemy ground unit moves (section 36.1). */
function trackMoves(c: Combat) {
  const moved = c.redleg.moved;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air) continue;
    const m = moved.get(u.id);
    if (!m) moved.set(u.id, { x: u.x, z: u.z, at: -99, since: c.time });
    else if (Math.hypot(u.x - m.x, u.z - m.z) > MOVE_STEP) moved.set(u.id, { x: u.x, z: u.z, at: c.time, since: m.since });
  }
}

/**
 * Can the fire skip the ranging round (36.2)? Called on your own lock, in sight, that has stood
 * still for STILL_FOR seconds: the laser gives a grid good enough to fire for effect at once.
 */
export function atOnceOn(c: Combat, t: { source: FireSource; target: number | null }): boolean {
  if (t.source !== 'lock' || t.target === null || c.lock !== t.target || !c.los[t.target]) return false;
  const u = c.units[t.target];
  const m = c.redleg.moved.get(t.target);
  // still since it last moved, or since it was first watched
  return !!u?.alive && u.enemy && !!m && c.time - Math.max(m.at, m.since) >= STILL_FOR;
}

/** Has this unit moved within the last MOVING_FOR seconds? */
export function movingNow(c: Combat, u: Unit): boolean {
  return c.time - (c.redleg.moved.get(u.id)?.at ?? -99) < MOVING_FOR;
}

/** SHOT, and a warning when the target called on is driving. */
export function shotCall(c: Combat, target: number | null): string {
  const t = target === null ? null : c.units[target];
  return t?.alive && t.enemy && movingNow(c, t) ? 'SHOT. TARGET MOVING, OVER' : 'SHOT, OVER';
}

/**
 * The ranging round is down: adjust onto the lock if it still stands near the aim; a target on the
 * move is not chased, the fire for effect comes where it was called. Returns the radio call.
 */
export function adjust(c: Combat, world: World, m: { target: number | null; aim: Vec3 }): string {
  const t = m.target !== null && c.lock === m.target ? c.units[m.target] : null;
  if (!t?.alive || Math.hypot(t.x - m.aim[0], t.z - m.aim[2]) >= ADJUST_NEAR) return 'FIRE FOR EFFECT';
  if (movingNow(c, t)) return 'TARGET MOVING, NO ADJUSTMENT. FIRE FOR EFFECT';
  m.aim = ground(world, t.x + gauss(c.rand) * ADJUST_ERROR, t.z + gauss(c.rand) * ADJUST_ERROR);
  return 'ADJUSTING. FIRE FOR EFFECT';
}

function whistle(c: Combat, m: OurMission) {
  m.whistled = true;
  c.events.push({ sound: 'incoming', p: m.phase === 'flight' ? m.rangingAt : m.p });
}

/** The guns flash and smoke as they fire. */
function gunFlashes(c: Combat) {
  for (const g of guns(c)) {
    const p: Vec3 = [g.x + Math.sin(g.heading) * 7, g.y + 2.8, g.z - Math.cos(g.heading) * 7];
    c.blasts.push({ kind: 'flash', p, age: 0, life: 0.25 }, { kind: 'dust', p: [...p] as Vec3, age: 0, life: 1.5 });
    c.events.push({ sound: 'enemyGun', p });
  }
}

/** Our own barrage waits while the player's mission is on. */
function holdBarrage(c: Combat) {
  const b = c.troops.battery;
  b.next = Math.max(b.next, c.time + RANGING_AFTER.realistic + 60);
}

function done(c: Combat) {
  c.redleg.mission = null;
  c.redleg.readyAt = c.time + REST;
}

function unable(c: Combat, why: string): false {
  say(c, why);
  return false;
}

/** Any of our troops within `d` of a point (the battery's danger close by default)? */
export function nearOurs(c: Combat, p: Vec3, d = DANGER_CLOSE_OURS): boolean {
  return c.units.some((u) => u.alive && !u.enemy && u.troop && Math.hypot(u.x - p[0], u.z - p[2]) < d);
}

export function ground(world: World, x: number, z: number): Vec3 {
  return [x, terrainHeight(world, x, z), z];
}

export function scatterAt(c: Combat, world: World, at: Vec3, sigma: number): Vec3 {
  return ground(world, at[0] + gauss(c.rand) * sigma, at[2] + gauss(c.rand) * sigma);
}
