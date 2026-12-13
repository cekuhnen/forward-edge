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
// - Two Hinds appear 3.2 km north of the base and fly in (about 45 s), then make rocket and gun
//   runs over it: in to 400 m, out for 8 s, round again (enemy.ts flies them, `raidHeading`).
// - The base holds out for the clock: its strength (100) drains only while raiders make runs
//   within 2 km, half the rate each, so killing one doubles the time left. A raider that sees you
//   comes for you instead (the usual Hind attack): drawing them off saves the base too.
// - Both raiders down first: beaten, the QUICK REACTION bonus. The base at 0: lost, its Vulcan
//   destroyed (not your friendly fire), no service there, and a loss for the war.
//
// Pure simulation: no three.js, no DOM.

import type { Combat, CombatEvent, Vec3 } from './combat';
import { createThreatStates } from './enemy';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { terrainHeight, type World } from './terrain';
import { threatOf, UNIT_TYPES, type Unit } from './units';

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
/** The raiders start this far from the base, metres, and take about this long to arrive, seconds. */
export const RAID_SPAWN = 3200;
export const RAID_ARRIVE = 45;
/** A raider within this of the base is making runs on it, metres. */
export const RAID_REACH = 2000;
/** A run goes in to this distance, then out for RUN_OUT seconds. */
export const RUN_IN = 400;
export const RUN_OUT = 8;
/** The air defence along the route counts within this share of its reach (terrain masks the rest). */
const ROUTE_REACH = 0.75;
/** What counts as air defence on the route: not the armour and infantry, which you would see coming. */
const AIR_DEFENCE = new Set(['sa9', 'zsu', 's60']);

export type RaidState = 'none' | 'pending' | 'on' | 'beaten' | 'lost' | 'dropped';

export interface Raid extends FlashTimer {
  state: RaidState;
  /** Index in world.bases of the base under attack, its name, and the raiders' unit ids. */
  base: number;
  name: string;
  ids: number[];
  /** The base's strength, 100 down to 0, and the loss a second for each raider making runs. */
  strength: number;
  drain: number;
  /** The clock it was set, seconds (for tests and the debrief). */
  clock: number;
  /** Radio calls made about the base's strength: 1 at half, 2 at a quarter. */
  calls: number;
}

export type RaidNews = FlashNews;

/** Decided at take-off: `on` when the flight's flash traffic is the raid (flash.ts), and when. */
export function createRaid(seed: number, on: boolean): Raid {
  return { ...flashTimer(seed), state: on ? 'pending' : 'none', base: -1, name: '', ids: [], strength: 100, drain: 0, clock: 0, calls: 0 };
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

/** Something to shoot a Hind with. */
export function armedForHinds(c: Combat): boolean {
  return c.stores.sidewinder > 0 || c.stores.cannon >= RAID_ROUNDS;
}

/** Two Hinds set off for base `i`. */
function launch(r: Raid, c: Combat, world: World, h: Heli, i: number): RaidNews {
  const b = world.bases[i];
  const group = c.groups.length;
  c.groups.push({ id: group, x: b.x, z: b.z - RAID_SPAWN, label: 'HIND RAID' });
  // from the north, give or take 40 degrees, the second 300 m off the first
  const a = ((c.rand() - 0.5) * 80 * Math.PI) / 180;
  r.ids = [0, 1].map((k) => {
    const d = RAID_SPAWN + k * 300;
    const x = b.x + Math.sin(a) * d + k * 200, z = b.z - Math.cos(a) * d;
    const u: Unit = {
      id: c.units.length, kind: 'hind', x, y: terrainHeight(world, x, z) + 40, z, heading: Math.atan2(b.x - x, -(b.z - z)),
      hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group,
      air: { vx: 0, vy: 0, vz: 0, mode: 'raid', modeTime: 0, gunCool: 2 + k, falling: false, raidX: b.x, raidZ: b.z },
    };
    c.units.push(u);
    c.threats.push(createThreatStates([u])[0]);
    c.los.push(false);
    return u.id;
  });
  c.unitsVersion++;
  const dist = Math.hypot(b.x - h.x, b.z - h.z);
  r.state = 'on';
  r.base = i;
  // ALPHA, not FORWARD BASE ALPHA: the radio line is long enough
  r.name = b.name.replace(/^FORWARD BASE /, '');
  r.clock = raidClock(dist);
  r.drain = 100 / Math.max(60, r.clock - RAID_ARRIVE) / r.ids.length;
  r.strength = 100;
  return {
    ...noNews(),
    radio: [`HQ: FLASH. 2 HINDS INBOUND TO ${r.name}. ${clockFrom(h, b.x, b.z)} O'CLOCK ${Math.round(dist / 1000)} KM. INS SET`],
    marks: [{ x: b.x, z: b.z, kind: 'spotted', label: `HINDS RAID ${r.name}` }],
    ins: [b.x, b.z],
  };
}

/** The raid is over: raiders still flying go home and wait as ordinary Hinds. */
function standDown(r: Raid, c: Combat) {
  for (const id of r.ids) {
    const a = c.units[id].air!;
    a.raidX = a.raidZ = undefined;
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
    return i < 0 ? news : launch(r, c, world, h, i);
  }
  if (r.state !== 'on') return news;
  const b = world.bases[r.base];
  const raiders = r.ids.map((id) => c.units[id]).filter((u) => u.alive);
  if (raiders.length === 0) {
    r.state = 'beaten';
    news.radio.push(`${r.name}: HINDS DOWN. GOOD SHOOTING`);
    news.ins = 'restore';
    return news;
  }
  for (const u of raiders) {
    const a = u.air!;
    const d = Math.hypot(u.x - b.x, u.z - b.z);
    if (a.mode !== 'raid' || d > RAID_REACH) continue;
    r.strength -= r.drain * dt;
    // rockets and gun on the pad when the nose is on it
    const off = Math.abs(Math.atan2(Math.sin(Math.atan2(b.x - u.x, -(b.z - u.z)) - u.heading), Math.cos(Math.atan2(b.x - u.x, -(b.z - u.z)) - u.heading)));
    if (d > RUN_IN && d < 1600 && off < 0.2 && a.gunCool <= 0) {
      a.gunCool = 3 * c.skill.reload;
      news.events.push({ sound: 'enemyGun', p: [u.x, u.y, u.z] });
      for (let k = 0; k < 3; k++) {
        const x = b.x + (c.rand() - 0.5) * (b.w + 60), z = b.z + (c.rand() - 0.5) * (b.l + 60);
        const p: Vec3 = [x, terrainHeight(world, x, z) + 1, z];
        c.blasts.push({ kind: 'rocket', p, age: 0, life: 0.8 });
        if (k === 0) news.events.push({ sound: 'explosion', p });
      }
    }
  }
  if (r.strength <= 50 && r.calls < 1) {
    r.calls = 1;
    news.radio.push(`${r.name}: TAKING FIRE. HURRY`);
  }
  if (r.strength <= 25 && r.calls < 2) {
    r.calls = 2;
    news.radio.push(`${r.name}: WE CAN'T HOLD MUCH LONGER`);
  }
  if (r.strength <= 0) {
    r.strength = 0;
    r.state = 'lost';
    standDown(r, c);
    news.events.push(...baseLost(r, c, world));
    news.radio.push(`${r.name}: PAD IS HIT. NO FUEL OR AMMO HERE`);
    news.marks.push({ x: b.x, z: b.z, kind: 'hit', label: `${r.name} OUT OF ACTION` });
    news.ins = 'restore';
  }
  return news;
}

/**
 * Which way a raider wants to fly: at the base until RUN_IN, then straight on for RUN_OUT
 * seconds, then round again. Called by enemy.ts for a Hind in 'raid' mode.
 */
export function raidHeading(u: Unit, dt: number): number {
  const a = u.air!;
  if (a.raidX === undefined || a.raidZ === undefined) return u.heading;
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
  const n = r.ids.filter((id) => c.units[id].alive).length;
  r.strength -= r.drain * n * seconds;
  if (r.strength > 0) return news;
  r.strength = 0;
  r.state = 'lost';
  standDown(r, c);
  baseLost(r, c, world);
  news.radio.push(`${r.name}: PAD IS HIT. NO FUEL OR AMMO HERE`);
  const b = world.bases[r.base];
  news.marks.push({ x: b.x, z: b.z, kind: 'hit', label: `${r.name} OUT OF ACTION` });
  news.ins = 'restore';
  return news;
}
