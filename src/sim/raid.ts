// Flash traffic (PLAN.md section 18.1): two Hinds raid one of our forward bases in flight.
//
// The rule that keeps it fair: the enemy comes into our ground, so answering means flying
// toward home over country you have mostly cleared. HQ only calls it when the base is in reach
// with time to spare, the straight route to it passes no live enemy air defence, nobody has seen
// you for half a minute, you have fuel and something to shoot a Hind with.
//
// - Decided at take-off (flash.ts): 40% of flights get flash traffic, a third of those the raid
//   (all of them without zones), due 5 to 15 minutes of flying in; if the
//   rules don't hold, HQ tries again every 30 s for 10 minutes, then drops it.
// - An interception (the 18.1 rework, part A): two Hinds lift off 10 to 15 km out on the enemy
//   side and fly a dog-legged route to the base, low, timed to arrive when the clock runs out
//   (your trip to the base plus a minute and a half, 3 to 10 minutes). Too much time: they wait
//   on the ground first. HQ reports where they are every 45 s (25 s with the scout flying) and
//   sets the INS on the point where you can meet them; once you have them in sight, it stops.
// - Over the base they make rocket and gun runs: in to 400 m, out for 8 s, round again (enemy.ts
//   flies them, `raidHeading`). The base's Vulcan shoots at raiders in its reach.
// - The base holds out about 2.5 minutes under both: its strength (100) drains only while raiders
//   make runs within 2 km, half the rate each. A raider that sees you comes for you (the usual
//   Hind attack); the other then presses on to the base.
// - Both raiders down first: beaten, the QUICK REACTION bonus, and a CLEAN INTERCEPT bonus too if
//   neither got near the base. Downed by the Vulcan alone: held, no bonus. The base at 0: lost,
//   its Vulcan destroyed (not your friendly fire), no service there, and a loss for the war.
// - HOLD IT (PLAN.md 24.5): with the war on and our attack crossing by the last bridge standing on
//   its river (sappers.ts `sappersBridge`), in reach with a clear route, the raid goes for that
//   bridge instead of the base half the time (all of the time when no base qualifies). Rocket
//   runs over it; it holds BRIDGE_HOLD under both, then its middle span falls and our attack must
//   cross at half (24.3). No Vulcan there; HQ does the talking. Dropped some other way first
//   (your own Hellfires): the raid is moot and they go home.
//
// Pure simulation: no three.js, no DOM.

import { bridgeDown, dropSpan } from './bridges';
import { lineOfSight, spanFalls, unitCentre, type Combat, type CombatEvent, type Vec3 } from './combat';
import { BASE_COVER, createThreatStates } from './enemy';
import { flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { scoutFlying } from './scout';
import { sappersBridge } from './sappers';
import { gridRef, HALF, spanCount, terrainHeight, type World } from './terrain';
import { ourAirShot } from './troops';
import { threatOf, UNIT_TYPES, type Unit } from './units';
import { bridgeName } from './war';

/** Rounds the gun needs, without Sidewinders, to take on two Hinds. */
export const RAID_ROUNDS = 100;
/** A base this near or far may be called, metres. */
export const RAID_NEAR = 1500;
export const RAID_FAR = 11000;
/** Cruise for the trip, m/s (about 120 kt). */
export const CRUISE = 62;
/** The clock: 1.5 x the trip plus this, between RAID_MIN and RAID_MAX, seconds. */
export const RAID_SPARE = 120;
export const RAID_MIN = 150;
export const RAID_MAX = 540;
/** The raiders lift off this far from the base, metres (less on a small sector, or a short clock). */
export const RAID_FROM_MIN = 10000;
export const RAID_FROM_MAX = 15000;
/** The arrival clock: your trip to the base at cruise plus this, between ARRIVE_MIN and ARRIVE_MAX, seconds. */
export const ARRIVE_LEAD = 90;
export const ARRIVE_MIN = 180;
export const ARRIVE_MAX = 600;
/** Their speed on the route, m/s: what the clock asks, no slower than this (then they wait on the ground first), no faster than a Hind. */
export const RAID_SLOW = 35;
const HIND_TOP = 72;
/** The dog-leg: this far along the route, pushed this far aside, metres. */
const LEG_AT = [0.45, 0.6];
const LEG_OFF = [800, 1800];
/** A waypoint this near is passed, metres. */
const WAYPOINT = 250;
/** Both raiders over the base empty its strength in about this long, seconds. */
export const RAID_HOLD = 150;
/** A bridge, concrete and no Vulcan to help it, holds this long under both, seconds. */
export const BRIDGE_HOLD = 180;
/** With both a base and the bridge to go for, the raid picks the bridge this often. */
export const BRIDGE_SHARE = 0.5;
/** HQ's reports on the raiders, seconds apart: with the scout flying, sooner. */
export const REPORT_GAP = 45;
export const REPORT_SCOUT = 25;
/** You have them in sight within this, metres: HQ stops reporting. */
export const IN_SIGHT = 5000;
/** A raider pressing on to the base turns on you only this close, metres. */
export const PRESS_DEFEND = 1000;
/** The base's Vulcan: reach, metres, seconds between bursts, the chance a burst hits close in, and the harm (a Hind has 8). */
export const VULCAN_REACH = 1600;
export const VULCAN_GAP = 1.2;
const VULCAN_P = 0.12;
const VULCAN_HARM = 1.5;
const VULCAN_SPEED = 1000;
/** A raider within this of the base is making runs on it, metres. */
export const RAID_REACH = 2000;
/** A run goes in to this distance, then out for RUN_OUT seconds. */
export const RUN_IN = 400;
export const RUN_OUT = 8;
/** The air defence along the route counts within this share of its reach (terrain masks the rest). */
const ROUTE_REACH = 0.75;
/** What counts as air defence on the route: not the armour and infantry, which you would see coming. */
const AIR_DEFENCE = new Set(['sa9', 'zsu', 's60']);

/** `moot`: the bridge they came for fell some other way first (HOLD IT). */
export type RaidState = 'none' | 'pending' | 'on' | 'beaten' | 'held' | 'lost' | 'dropped' | 'moot';

/** HQ's report: where the raiders were, their heading, how many, and the raid's time then. */
export interface RaidReport {
  x: number;
  z: number;
  heading: number;
  n: number;
  t: number;
}

export interface Raid extends FlashTimer {
  state: RaidState;
  /** Index in world.bases of the base under attack (-1 on a bridge), its name, and the raiders' unit ids. */
  base: number;
  name: string;
  /** HOLD IT: index in world.bridges of the bridge under attack, -1 on a base. */
  bridge: number;
  /** Where they are going: the base or the bridge. */
  tx: number;
  tz: number;
  ids: number[];
  /** The base's strength, 100 down to 0, and the loss a second for each raider making runs. */
  strength: number;
  drain: number;
  /** The clock it was set, seconds (for tests and the debrief). */
  clock: number;
  /** Radio calls made about the base's strength: 1 at half, 2 at a quarter. */
  calls: number;
  /** Seconds since launch, HQ's reports (the last three) and when the next is due. */
  time: number;
  reports: RaidReport[];
  nextReport: number;
  /** You have had them in sight: HQ stops reporting and the map shows them as they are. */
  contact: boolean;
  /** A raider got within RAID_REACH of the base: no clean intercept. */
  reached: boolean;
  /** Both down before either reached the base, at least one by you or the wingman. */
  clean: boolean;
  /** Seconds to the Vulcan's next burst. */
  vulcanCool: number;
}

export type RaidNews = FlashNews;

/** Decided at take-off: `on` when the flight's flash traffic is the raid (flash.ts), and when. */
export function createRaid(seed: number, on: boolean): Raid {
  return {
    ...flashTimer(seed), state: on ? 'pending' : 'none', base: -1, name: '', bridge: -1, tx: 0, tz: 0, ids: [], strength: 100, drain: 0, clock: 0, calls: 0,
    time: 0, reports: [], nextReport: 0, contact: false, reached: false, clean: false, vulcanCool: 0,
  };
}

/** The raid's clock for a trip of `dist` metres to the base: when the Hinds get there, seconds. */
export function arrivalClock(dist: number): number {
  return Math.min(ARRIVE_MAX, Math.max(ARRIVE_MIN, dist / CRUISE + ARRIVE_LEAD));
}

/** The clock for a trip of `dist` metres, seconds. */
export function raidClock(dist: number): number {
  return Math.min(RAID_MAX, Math.max(RAID_MIN, (1.5 * dist) / CRUISE + RAID_SPARE));
}

/** Distance from (px, pz) to the segment a-b, metres. */
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** No live enemy air defence reaches the straight line from (x, z) to the point. */
export function routeClear(c: Combat, x: number, z: number, tx: number, tz: number): boolean {
  return !c.units.some((u) => {
    if (!u.alive || !u.enemy || u.air || u.post || !AIR_DEFENCE.has(u.kind)) return false;
    const t = threatOf(u.kind, c.line);
    return !!t && segDist(u.x, u.z, x, z, tx, tz) < t.range * ROUTE_REACH;
  });
}

/** The nearest forward base of ours that qualifies for a raid now, or -1. */
export function raidBase(c: Combat, world: World, x: number, z: number): number {
  let best = -1, bestD = Infinity;
  world.bases.forEach((b, i) => {
    if (!b.friendly || !b.forward || c.hostileBases.includes(i)) return;
    // its Vulcan stands
    if (!c.units.some((u) => u.base === i && u.alive)) return;
    const d = Math.hypot(b.x - x, b.z - z);
    if (d < RAID_NEAR || d > RAID_FAR || d >= bestD) return;
    if (!routeClear(c, x, z, b.x, b.z)) return;
    best = i;
    bestD = d;
  });
  return best;
}

/** HOLD IT: the bridge our attack needs, standing, in reach with a clear route, or -1. */
export function raidBridge(c: Combat, world: World, x: number, z: number): number {
  const i = sappersBridge(world);
  const b = i >= 0 ? world.bridges![i] : null;
  if (!b || bridgeDown(b)) return -1;
  const d = Math.hypot(b.x - x, b.z - z);
  return d >= RAID_NEAR && d <= RAID_FAR && routeClear(c, x, z, b.x, b.z) ? i : -1;
}

/** The raid's target as the debrief says it: ALPHA, or the bridge near BERGHEIM. */
export function raidPlace(r: Raid): string {
  return r.bridge < 0 ? r.name : r.name.replace(/^THE BRIDGE NEAR /, 'the bridge near ').replace(/^THE (.*) BRIDGE$/, 'the $1 bridge');
}

/** Something to shoot a Hind with. */
export function armedForHinds(c: Combat): boolean {
  return c.stores.sidewinder > 0 || c.stores.cannon >= RAID_ROUNDS;
}

const inMap = (v: number) => Math.max(-HALF + 400, Math.min(HALF - 400, v));

/**
 * The raiders' route to base `i` (or to the point `to`, a bridge): where they lift off, the
 * dog-leg, the target, for a clock of `clock` seconds.
 */
export function raidRoute(c: Combat, world: World, i: number, clock: number, to?: { x: number; z: number }): { from: [number, number]; leg: [number, number]; length: number } {
  const b = to ?? world.bases[i];
  // from the enemy side, the north, give or take 40 degrees; no farther than they can fly in the time
  const a = ((c.rand() - 0.5) * 80 * Math.PI) / 180;
  let d = RAID_FROM_MIN + c.rand() * (RAID_FROM_MAX - RAID_FROM_MIN);
  d = Math.min(d, 0.85 * HIND_TOP * clock);
  const from: [number, number] = [inMap(b.x + Math.sin(a) * d), inMap(b.z - Math.cos(a) * d)];
  // the dog-leg, aside from the straight line, on the side clear of our other bases' guns
  const f = LEG_AT[0] + c.rand() * (LEG_AT[1] - LEG_AT[0]);
  const off = (LEG_OFF[0] + c.rand() * (LEG_OFF[1] - LEG_OFF[0])) * (c.rand() < 0.5 ? -1 : 1);
  const dx = b.x - from[0], dz = b.z - from[1], dl = Math.hypot(dx, dz) || 1;
  const legAt = (side: number): [number, number] => [inMap(from[0] + dx * f + (-dz / dl) * off * side), inMap(from[1] + dz * f + (dx / dl) * off * side)];
  const covered = (p: [number, number]) => world.bases.some((o, k) => k !== i && o.friendly && Math.hypot(p[0] - o.x, p[1] - o.z) < BASE_COVER);
  let leg = legAt(1);
  if (covered(leg)) leg = legAt(-1);
  const length = Math.hypot(leg[0] - from[0], leg[1] - from[1]) + Math.hypot(b.x - leg[0], b.z - leg[1]);
  return { from, leg, length };
}

/** Two Hinds set off for base `i`, or for bridge `bridge` (HOLD IT). */
function launch(r: Raid, c: Combat, world: World, h: Heli, i: number, bridge = -1): RaidNews {
  const b = bridge >= 0 ? world.bridges![bridge] : world.bases[i];
  const dist = Math.hypot(b.x - h.x, b.z - h.z);
  const clock = arrivalClock(dist);
  const { from, leg, length } = raidRoute(c, world, i, clock, bridge >= 0 ? b : undefined);
  // what the clock asks, but no crawling: then they wait on the ground first
  const speed = Math.max(RAID_SLOW, Math.min(HIND_TOP, length / clock));
  const hold = Math.max(0, clock - length / speed);
  const group = c.groups.length;
  c.groups.push({ id: group, x: from[0], z: from[1], label: 'HIND RAID' });
  const back = Math.atan2(from[0] - leg[0], -(from[1] - leg[1]));
  r.ids = [0, 1].map((k) => {
    // the second 300 m behind and 150 m aside
    const x = from[0] + Math.sin(back) * 300 * k + Math.cos(back) * 150 * k, z = from[1] - Math.cos(back) * 300 * k + Math.sin(back) * 150 * k;
    const u: Unit = {
      id: c.units.length, kind: 'hind', x, y: terrainHeight(world, x, z) + 15, z, heading: Math.atan2(leg[0] - x, -(leg[1] - z)),
      hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group,
      air: { vx: 0, vy: 0, vz: 0, mode: 'raid', modeTime: 0, gunCool: 2 + k, falling: false, raidX: b.x, raidZ: b.z, raidRoute: [leg], raidSpeed: speed, raidHold: hold },
    };
    c.units.push(u);
    c.threats.push(createThreatStates([u])[0]);
    c.los.push(false);
    return u.id;
  });
  c.unitsVersion++;
  r.state = 'on';
  r.base = bridge >= 0 ? -1 : i;
  r.bridge = bridge;
  r.tx = b.x;
  r.tz = b.z;
  // ALPHA, not FORWARD BASE ALPHA: the radio line is long enough
  r.name = bridge >= 0 ? bridgeName(world, world.war!.layout, bridge) : world.bases[i].name.replace(/^FORWARD BASE /, '');
  r.clock = clock;
  r.drain = 100 / (bridge >= 0 ? BRIDGE_HOLD : RAID_HOLD) / r.ids.length;
  r.strength = 100;
  r.time = 0;
  r.reports = [];
  r.nextReport = reportGap(c);
  r.contact = r.reached = r.clean = false;
  report(r, c);
  const meet = meetPoint(r, c, world, h);
  return {
    ...noNews(),
    radio: [`HQ: FLASH. 2 HINDS INBOUND TO ${r.name}. ETA ${minutes(clock)}. INS SET`],
    marks: [{ x: b.x, z: b.z, kind: 'spotted', label: bridge >= 0 ? 'HINDS RAID BRIDGE' : `HINDS RAID ${r.name}` }],
    ins: meet,
  };
}

/** "5 MINUTES", "1 MINUTE". */
function minutes(s: number): string {
  const m = Math.max(1, Math.round(s / 60));
  return `${m} MINUTE${m === 1 ? '' : 'S'}`;
}

function reportGap(c: Combat): number {
  return scoutFlying(c.team) ? REPORT_SCOUT : REPORT_GAP;
}

/** The raiders still flying the raid. */
function raiders(r: Raid, c: Combat): Unit[] {
  return r.ids.map((id) => c.units[id]).filter((u) => u.alive && !u.air!.falling && !u.crippled);
}

/** HQ notes where the raiders are now (the lead, or the one left). */
function report(r: Raid, c: Combat): RaidReport | null {
  const live = raiders(r, c);
  if (!live.length) return null;
  const u = live[0];
  const rep = { x: u.x, z: u.z, heading: u.heading, n: live.length, t: r.time };
  r.reports = [...r.reports, rep].slice(-3);
  return rep;
}

/**
 * The path a raider has left to fly, from where it is, with the seconds to each point: its wait
 * on the ground first, its route speed to the last waypoint, a Hind's top speed from there.
 */
function pathAhead(u: Unit, r: Raid): { x: number; z: number; t: number }[] {
  const a = u.air!;
  const b = { x: r.tx, z: r.tz };
  const pts = [{ x: u.x, z: u.z, t: a.raidHold ?? 0 }];
  if (a.mode !== 'raid') return pts;
  const legs: [number, number][] = [...(a.raidRoute ?? []), [b.x, b.z]];
  for (const [x, z] of legs) {
    const p = pts[pts.length - 1];
    pts.push({ x, z, t: p.t + Math.hypot(x - p.x, z - p.z) / (a.raidSpeed ?? HIND_TOP) });
  }
  return pts;
}

/** Seconds until the first raider still on its way reaches the base; 0 when one is there. */
export function raidEta(r: Raid, c: Combat, _world: World): number {
  const ts = raiders(r, c).filter((u) => u.air!.mode === 'raid').map((u) => pathAhead(u, r).at(-1)!.t);
  return ts.length ? Math.min(...ts) : 0;
}

/**
 * Where you can meet the lead raider: the first point on its path you can reach at cruise before
 * it does (with 15 s in hand); the base if there is none.
 */
export function meetPoint(r: Raid, c: Combat, _world: World, h: Heli): [number, number] {
  const b = { x: r.tx, z: r.tz };
  const u = raiders(r, c)[0];
  if (!u) return [b.x, b.z];
  const pts = pathAhead(u, r);
  for (let k = 1; k < pts.length; k++) {
    const p = pts[k - 1], q = pts[k];
    const len = Math.hypot(q.x - p.x, q.z - p.z);
    const steps = Math.max(1, Math.ceil(len / 200));
    for (let s = k === 1 ? 0 : 1; s <= steps; s++) {
      const f = s / steps;
      const x = p.x + (q.x - p.x) * f, z = p.z + (q.z - p.z) * f, t = p.t + (q.t - p.t) * f;
      if (Math.hypot(x - h.x, z - h.z) / CRUISE + 15 <= t) return [x, z];
    }
  }
  return [b.x, b.z];
}

/** The raid is over: raiders still flying go home and wait as ordinary Hinds. */
function standDown(r: Raid, c: Combat) {
  for (const id of r.ids) {
    const a = c.units[id].air!;
    a.raidX = a.raidZ = undefined;
    a.raidRoute = undefined;
    a.raidHold = 0;
    a.raidPress = false;
    if (a.mode === 'raid') {
      a.mode = 'return';
      a.modeTime = 0;
    }
  }
}

/** The base falls: its Vulcan goes up and the pad burns. Not your friendly fire. */
function baseLost(r: Raid, c: Combat, world: World): CombatEvent[] {
  const b = world.bases[r.base];
  const events: CombatEvent[] = [];
  for (const u of c.units) {
    if (u.base !== r.base || !u.alive) continue;
    u.alive = false;
    u.hp = Math.min(u.hp, 0);
    c.los[u.id] = false;
    const p: Vec3 = [u.x, u.y + 2, u.z];
    c.blasts.push({ kind: 'kill', p, age: 0, life: 2.5 });
    events.push({ sound: 'explosion', p });
  }
  for (let k = 0; k < 4; k++) {
    const x = b.x + (c.rand() - 0.5) * b.w, z = b.z + (c.rand() - 0.5) * b.l;
    c.blasts.push({ kind: 'earth', p: [x, terrainHeight(world, x, z) + 1, z], age: 0, life: 3 });
  }
  c.unitsVersion++;
  return events;
}

/** HOLD IT: the bridge gives way, its middle span into the river with whatever is on it. */
function bridgeLost(r: Raid, c: Combat, world: World) {
  const b = world.bridges![r.bridge];
  const span = Math.floor(spanCount(b) / 2);
  if (dropSpan(world, r.bridge, span)) spanFalls(c, world, { bridge: r.bridge, span });
}

/** The target at 0: the base out of action, or the bridge down. */
function targetLost(r: Raid, c: Combat, world: World, news: RaidNews) {
  r.strength = 0;
  r.state = 'lost';
  standDown(r, c);
  if (r.bridge >= 0) {
    bridgeLost(r, c, world);
    news.radio.push(`HQ: HINDS DROPPED ${r.name}. OUR ATTACK MUST CROSS WITHOUT IT`);
    news.marks.push({ x: r.tx, z: r.tz, kind: 'hit', label: 'BRIDGE DOWN' });
  } else {
    news.events.push(...baseLost(r, c, world));
    news.radio.push(`${r.name}: PAD IS HIT. NO FUEL OR AMMO HERE`);
    news.marks.push({ x: r.tx, z: r.tz, kind: 'hit', label: `${r.name} OUT OF ACTION` });
  }
  news.ins = 'restore';
}

/**
 * One step of the raid. `fuel` is the share of a full load left; `allowed` is false in training
 * and co-op, where HQ never calls one.
 */
export function stepRaid(r: Raid, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): RaidNews {
  const news = noNews();
  if (r.state === 'pending') {
    if (!allowed) return news;
    const step = flashStep(r, c, h, fuel, dt);
    if (step === 'drop') r.state = 'dropped';
    if (step !== 'try' || !armedForHinds(c)) return news;
    const i = raidBase(c, world, h.x, h.z);
    // HOLD IT: the bridge our attack needs, half the time (always when no base will do)
    const j = raidBridge(c, world, h.x, h.z);
    if (j >= 0 && (i < 0 || c.rand() < BRIDGE_SHARE)) return launch(r, c, world, h, -1, j);
    return i < 0 ? news : launch(r, c, world, h, i);
  }
  if (r.state !== 'on') return news;
  const b = r.bridge >= 0 ? world.bridges![r.bridge] : world.bases[r.base];
  // the bridge they came for fell some other way: nothing left to do here
  if (r.bridge >= 0 && bridgeDown(world.bridges![r.bridge])) {
    r.state = 'moot';
    standDown(r, c);
    news.ins = 'restore';
    return news;
  }
  // a bridge has no voice of its own: HQ speaks for it
  const voice = r.bridge >= 0 ? 'HQ' : r.name;
  r.time += dt;
  const live = raiders(r, c);
  if (live.length === 0) {
    // the Vulcan alone: the base held, no bonus; any by you or the wingman: beaten
    const yours = r.ids.some((id) => c.units[id].killer !== 'troops');
    r.state = yours ? 'beaten' : 'held';
    r.clean = yours && !r.reached;
    news.radio.push(r.bridge >= 0
      ? `HQ: HINDS DOWN. ${r.name} STANDS${yours ? '. GOOD SHOOTING' : ''}`
      : r.clean ? `${r.name}: THANKS, WE NEVER SAW THEM` : `${r.name}: HINDS DOWN. ${yours ? 'GOOD SHOOTING' : 'WE GOT THEM'}`);
    news.ins = 'restore';
    return news;
  }
  // in sight: HQ has nothing to add
  if (!r.contact && live.some((u) => (c.los[u.id] && Math.hypot(u.x - h.x, u.z - h.z) < IN_SIGHT) || u.air!.mode === 'attack' || u.air!.mode === 'extend')) {
    r.contact = true;
  }
  if (!r.contact && r.time >= r.nextReport) {
    r.nextReport = r.time + reportGap(c);
    const rep = report(r, c)!;
    const deg = String(Math.round((((rep.heading * 180) / Math.PI) % 360 + 360) % 360)).padStart(3, '0');
    const eta = raidEta(r, c, world);
    const who = rep.n === 1 ? 'HIND' : 'HINDS';
    const hold = live[0].air!.raidHold ?? 0;
    news.radio.push(hold > 0
      ? `HQ: ${who} ON THE GROUND AT GRID ${gridRef(rep.x, rep.z)}. ${minutes(eta)} FROM ${r.name}`
      : eta > 0 ? `HQ: ${who} GRID ${gridRef(rep.x, rep.z)}, HEADING ${deg}, ${minutes(eta)} FROM ${r.name}` : `HQ: ${who} OVER ${r.name}`);
    news.ins = eta > 0 ? meetPoint(r, c, world, h) : [b.x, b.z];
  }
  // one turns on you: the other presses on to the base
  if (live.some((u) => u.air!.mode === 'attack' || u.air!.mode === 'extend')) {
    for (const u of live) if (u.air!.mode === 'raid') u.air!.raidPress = true;
  }
  // the base's Vulcan at the nearest raider it can see
  r.vulcanCool -= dt;
  const gun = c.units.find((u) => u.base === r.base && u.alive);
  if (gun && r.vulcanCool <= 0 && !c.hostileBases.includes(r.base)) {
    const target = live
      .map((u) => ({ u, d: Math.hypot(u.x - gun.x, u.z - gun.z) }))
      .filter((e) => e.d < VULCAN_REACH)
      .sort((p, q) => p.d - q.d)
      .find((e) => lineOfSight(world, [gun.x, gun.y + 3, gun.z], unitCentre(e.u)));
    if (target) {
      r.vulcanCool = VULCAN_GAP;
      const p = VULCAN_P * (1 - 0.6 * (target.d / VULCAN_REACH));
      ourAirShot(c, gun, target.u, c.rand() < p, VULCAN_HARM, VULCAN_SPEED);
      news.events.push({ sound: 'cannon', p: [gun.x, gun.y + 3, gun.z] });
    }
  }
  for (const u of live) {
    const a = u.air!;
    const d = Math.hypot(u.x - b.x, u.z - b.z);
    if (a.mode !== 'raid' || d > RAID_REACH) continue;
    if (!r.reached) {
      r.reached = true;
      news.radio.push(r.bridge >= 0 ? `HQ: HINDS OVER ${r.name}` : `${r.name}: HINDS ON US`);
    }
    r.strength -= r.drain * dt;
    // rockets and gun on the pad when the nose is on it
    const off = Math.abs(Math.atan2(Math.sin(Math.atan2(b.x - u.x, -(b.z - u.z)) - u.heading), Math.cos(Math.atan2(b.x - u.x, -(b.z - u.z)) - u.heading)));
    if (d > RUN_IN && d < 1600 && off < 0.2 && a.gunCool <= 0) {
      a.gunCool = 3 * c.skill.reload;
      news.events.push({ sound: 'enemyGun', p: [u.x, u.y, u.z] });
      // over the base's pad, or along the bridge's deck
      const [w, l] = 'w' in b ? [b.w, b.l] : [b.half * 2, b.half * 2];
      for (let k = 0; k < 3; k++) {
        const x = b.x + (c.rand() - 0.5) * (w + 60), z = b.z + (c.rand() - 0.5) * (l + 60);
        const p: Vec3 = [x, terrainHeight(world, x, z) + 1, z];
        c.blasts.push({ kind: 'rocket', p, age: 0, life: 0.8 });
        if (k === 0) news.events.push({ sound: 'explosion', p });
      }
    }
  }
  if (r.strength <= 50 && r.calls < 1) {
    r.calls = 1;
    news.radio.push(r.bridge >= 0 ? `${voice}: ${r.name} IS TAKING HITS. HURRY` : `${voice}: TAKING FIRE. HURRY`);
  }
  if (r.strength <= 25 && r.calls < 2) {
    r.calls = 2;
    news.radio.push(r.bridge >= 0 ? `${voice}: IT WON'T TAKE MUCH MORE` : `${voice}: WE CAN'T HOLD MUCH LONGER`);
  }
  if (r.strength <= 0) targetLost(r, c, world, news);
  return news;
}

/**
 * Which way a raider wants to fly: along its route (waypoints passed within 250 m), then at the
 * base until RUN_IN, straight on for RUN_OUT seconds, and round again. Called by enemy.ts for a
 * Hind in 'raid' mode once it has lifted off.
 */
export function raidHeading(u: Unit, dt: number): number {
  const a = u.air!;
  if (a.raidX === undefined || a.raidZ === undefined) return u.heading;
  const route = a.raidRoute;
  while (route?.length && Math.hypot(route[0][0] - u.x, route[0][1] - u.z) < WAYPOINT) route.shift();
  if (route?.length) return Math.atan2(route[0][0] - u.x, -(route[0][1] - u.z));
  if ((a.raidOut ?? 0) > 0) {
    a.raidOut! -= dt;
    return u.heading;
  }
  const dx = a.raidX - u.x, dz = a.raidZ - u.z;
  if (Math.hypot(dx, dz) < RUN_IN) {
    a.raidOut = RUN_OUT;
    return u.heading;
  }
  return Math.atan2(dx, -dz);
}

/** A raider's speed: still on its route, the speed set for the clock; over the base, null (a Hind's own). */
export function raidSpeed(u: Unit): number | null {
  const a = u.air!;
  return a.raidRoute?.length ? a.raidSpeed ?? null : null;
}

/**
 * The raid on the sector map: before you have them in sight, HQ's last reports (the latest
 * labelled with its age, older ones fading); after, nothing here (the map shows them as they are).
 */
export function raidReports(r: Raid | null): { x: number; z: number; heading: number; kind: 'hind'; n: number; age: number; fade: number }[] {
  if (!r || r.state !== 'on' || r.contact) return [];
  const last = r.reports.length - 1;
  return r.reports.map((p, k) => ({ x: p.x, z: p.z, heading: p.heading, kind: 'hind', n: p.n, age: r.time - p.t, fade: k === last ? 1 : k === last - 1 ? 0.5 : 0.25 }));
}

/** A base of ours the raid has put out of action: no service there. */
export function baseOut(r: Raid | null, i: number): boolean {
  return !!r && r.state === 'lost' && r.base === i;
}

/**
 * Time on the ground (rearm, repair) while the raid is on: the raiders keep at the base, all of
 * them, for `seconds`. Returns the news if that settles it.
 */
export function raidPass(r: Raid, c: Combat, world: World, seconds: number): RaidNews {
  const news = noNews();
  if (r.state !== 'on') return news;
  // first they finish the flight in: the time left over is spent over the base
  if (r.bridge >= 0 && bridgeDown(world.bridges![r.bridge])) {
    r.state = 'moot';
    standDown(r, c);
    return { ...news, ins: 'restore' };
  }
  const eta = raidEta(r, c, world);
  r.time += seconds;
  const b = { x: r.tx, z: r.tz };
  for (const u of raiders(r, c)) {
    const a = u.air!;
    if (a.mode !== 'raid') continue;
    const pts = pathAhead(u, r);
    const end = pts[pts.length - 1];
    if (seconds >= end.t) {
      a.raidRoute = [];
      a.raidHold = 0;
      u.x = b.x + (c.rand() - 0.5) * 800;
      u.z = b.z + (c.rand() - 0.5) * 800;
      continue;
    }
    // part way: wait out the ground time, then along the route
    let k = 1;
    while (k < pts.length - 1 && pts[k].t <= seconds) k++;
    const p = pts[k - 1], q = pts[k];
    const f = q.t > p.t ? Math.max(0, (seconds - p.t) / (q.t - p.t)) : 0;
    u.x = p.x + (q.x - p.x) * f;
    u.z = p.z + (q.z - p.z) * f;
    a.raidHold = Math.max(0, (a.raidHold ?? 0) - seconds);
    a.raidRoute = (a.raidRoute ?? []).slice(k - 1);
  }
  const over = seconds - eta;
  if (over <= 0) return news;
  r.reached = true;
  const n = raiders(r, c).length;
  r.strength -= r.drain * n * over;
  if (r.strength > 0) return news;
  targetLost(r, c, world, news);
  return news;
}
