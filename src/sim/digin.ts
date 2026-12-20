// Flash traffic (PLAN.md section 18.2): the dig-in race. A column, a BTR and three trucks of
// infantry, drives in from the north to dig in on a hill or village in the contested band.
// Trucks in the open are easy for the gun and rockets; dug in they are a position with shoulder
// SAMs, and the zone is stronger for the enemy in the war.
//
// - HQ calls it as it calls the raid (flash.ts): due, airborne, unseen, fuelled, and here armed
//   with rockets or the gun (trucks are soft: the Hellfire won't do).
// - Where: a zone in the contested band (war.ts `frontZones`), not a base's zone or the enemy HQ,
//   in reach and with a clear route (raid.ts rules); the nearest.
// - The column starts on the road in from the north so that it arrives when the clock (raid.ts
//   `raidClock`, from your distance) runs out. It halts while one of its vehicles is off to
//   cover (react.ts), as the reinforcement convoy does.
// - Every truck destroyed first: beaten, the QUICK REACTION bonus. A truck still running at the
//   place: dug in. Two infantry for each running truck, a bunker if two or more, round the place.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { pointAt, routeFromNorth, type Path } from './drive';
import { driveOn, newJam, placeAt, routeCut, type Jam } from './traffic';
import { createThreatStates } from './enemy';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { CRUISE, RAID_FAR, RAID_NEAR, RAID_ROUNDS, raidClock, routeClear } from './raid';
import { terrainHeight, type World, type XZ } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { frontZones } from './war';

/** Column speed, m/s (about 25 km/h, as the convoy), and the gap between its vehicles, metres. */
export const COLUMN_SPEED = 7;
export const COLUMN_GAP = 40;
export const COLUMN_KINDS: UnitKind[] = ['btr', 'truck', 'truck', 'truck'];
/** A column on a short road still leaves this: 1.2 x your trip plus a minute, seconds. */
const TRIP_MARGIN = 1.2;
const TRIP_SPARE = 60;
/** Dug in: infantry for each truck still running, a bunker from this many, within this of the place, metres. */
export const INFANTRY_PER_TRUCK = 2;
export const BUNKER_FROM = 2;
const DIG_SPREAD = 70;
/** HQ calls the column's time left at these seconds. */
const CALLS = [120, 60];

/** `turned`: the column turned back at a bridge down (PLAN.md 24.6): nobody digs in, no bonus. */
export type DigInState = 'none' | 'pending' | 'on' | 'beaten' | 'dug' | 'dropped' | 'turned';

export interface DigIn extends FlashTimer {
  state: DigInState;
  /** The zone it makes for: its name (HILL 412), and where it digs in. */
  name: string;
  at: XZ;
  /** "ON HILL 412" or "AT KRANZBACH". */
  on: string;
  path: Path;
  /** Metres along the path of the lead vehicle. */
  s: number;
  /** Unit ids, lead first, and the dug-in units once there. */
  ids: number[];
  dug: number[];
  group: number;
  /** The clock it was set, seconds, and the time calls made. */
  clock: number;
  calls: number;
  /** Held at a bridge down (traffic.ts). */
  jam?: Jam;
}

/** Decided at take-off: `on` when the flight's flash traffic is the dig-in race (flash.ts), and when. */
export function createDigIn(seed: number, on: boolean): DigIn {
  return {
    ...flashTimer(seed), state: on ? 'pending' : 'none', name: '', at: [0, 0], on: '', path: { pts: [], at: [], length: 0 }, s: 0, ids: [], dug: [], group: -1, clock: 0, calls: 0,
  };
}

/** Something to stop trucks with. */
export function armedForTrucks(c: Combat): boolean {
  return c.stores.rockets > 0 || c.stores.cannon >= RAID_ROUNDS;
}

/** A place to dig in, for the helicopter at (x, z): its zone id, the route in and where the column starts. Null: none. */
export function digInPlace(c: Combat, world: World, x: number, z: number): { zone: number; path: Path; s: number; clock: number } | null {
  const war = world.war;
  if (!war) return null;
  const { layout } = war;
  let best: { zone: number; path: Path; s: number; clock: number } | null = null;
  let bestD = Infinity;
  for (const id of frontZones(war)) {
    const zone = layout.zones[id];
    if (zone.kind === 'base' || id === layout.hq) continue;
    const d = Math.hypot(zone.x - x, zone.z - z);
    if (d < RAID_NEAR || d > RAID_FAR || d >= bestD) continue;
    if (!routeClear(c, x, z, zone.x, zone.z)) continue;
    const { path } = routeFromNorth(world, [zone.x, zone.z]);
    let clock = raidClock(d);
    // a short road: the column starts at its end and arrives sooner, if that still leaves time
    if (path.length < COLUMN_SPEED * clock) {
      clock = path.length / COLUMN_SPEED;
      if (clock < (TRIP_MARGIN * d) / CRUISE + TRIP_SPARE) continue;
    }
    const s = path.length - COLUMN_SPEED * clock;
    // a bridge down on the way, no pontoon: it can't get there (PLAN.md 24.6)
    if (routeCut(world, path, s)) continue;
    best = { zone: id, path, s, clock };
    bestD = d;
  }
  return best;
}

/** Put a new enemy unit into the battle, outside any objective. */
function addUnit(c: Combat, world: World, kind: UnitKind, x: number, z: number, heading: number, group: number): Unit {
  const u: Unit = { id: c.units.length, kind, x, y: terrainHeight(world, x, z), z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, convoy: true };
  c.units.push(u);
  c.threats.push(createThreatStates([u])[0]);
  c.los.push(false);
  c.unitsVersion++;
  return u;
}

function launch(d: DigIn, c: Combat, world: World, h: Heli, place: NonNullable<ReturnType<typeof digInPlace>>): FlashNews {
  const zone = world.war!.layout.zones[place.zone];
  d.state = 'on';
  d.name = zone.name;
  d.at = [zone.x, zone.z];
  d.on = `${zone.kind === 'hill' || zone.kind === 'point' ? 'ON' : 'AT'} ${zone.name}`;
  d.path = place.path;
  d.s = place.s;
  d.clock = place.clock;
  d.group = c.groups.length;
  const start = pointAt(d.path, d.s);
  c.groups.push({ id: d.group, x: start.x, z: start.z, label: 'COLUMN' });
  d.ids = COLUMN_KINDS.map((kind, i) => {
    const q = pointAt(d.path, d.s - i * COLUMN_GAP);
    return addUnit(c, world, kind, q.x, q.z, q.heading, d.group).id;
  });
  const dist = Math.hypot(zone.x - h.x, zone.z - h.z);
  return {
    ...noNews(),
    radio: [`HQ: FLASH. ENEMY COLUMN TO DIG IN ${d.on}. ${clockFrom(h, zone.x, zone.z)} O'CLOCK ${Math.round(dist / 1000)} KM. INS SET`],
    marks: [{ x: start.x, z: start.z, kind: 'spotted', label: `COLUMN FOR ${zone.name}` }],
    ins: [zone.x, zone.z],
  };
}

/** The column at its place: the trucks park and their infantry digs in, with a bunker from two trucks. */
function digIn(d: DigIn, c: Combat, world: World): FlashNews {
  const news = noNews();
  const running = d.ids.map((id) => c.units[id]).filter((u) => u.alive && u.kind === 'truck').length;
  d.state = 'dug';
  c.groups[d.group].label = 'DUG IN';
  [c.groups[d.group].x, c.groups[d.group].z] = d.at;
  const n = running * INFANTRY_PER_TRUCK;
  const kinds: UnitKind[] = [...Array(n).fill('infantry'), ...(running >= BUNKER_FROM ? ['bunker' as const] : [])];
  kinds.forEach((kind, i) => {
    const a = (i / kinds.length) * 2 * Math.PI + c.rand() * 0.5;
    const r = kind === 'bunker' ? 0 : DIG_SPREAD * (0.5 + 0.5 * c.rand());
    const x = d.at[0] + Math.sin(a) * r, z = d.at[1] - Math.cos(a) * r;
    // facing south, toward us
    d.dug.push(addUnit(c, world, kind, x, z, Math.PI, d.group).id);
  });
  news.radio.push(`HQ: ENEMY DUG IN ${d.on}. SHOULDER SAMS`);
  news.marks.push({ x: d.at[0], z: d.at[1], kind: 'hit', label: `DUG IN ${d.on}` });
  news.ins = 'restore';
  return news;
}

/**
 * Move the column `dist` metres on in `dt` seconds, unless a vehicle is off to cover; held short
 * of a bridge down, then back the way it came (traffic.ts). 'there' when the lead is there,
 * 'turned' on the step it turns back.
 */
function drive(d: DigIn, c: Combat, world: World, dist: number, dt: number): 'there' | 'turned' | null {
  const vehicles = d.ids.map((id) => c.units[id]);
  if (vehicles.some((u) => u.alive && c.react.moves.has(u.id))) return null;
  const jam = (d.jam ??= newJam());
  const r = driveOn(world, d.path, d.s, vehicles.length, COLUMN_GAP, dist, dt, jam, true);
  d.s = r.s;
  vehicles.forEach((u, i) => {
    if (!u.alive || u.immobile) return;
    const q = placeAt(world, d.path, r.pos[i], !!jam.back);
    u.x = q.x;
    u.z = q.z;
    u.y = q.y;
    u.heading = q.heading;
  });
  return r.turned ? 'turned' : !jam.back && d.s >= d.path.length ? 'there' : null;
}

/** Held at a bridge down too long: back the way it came. Nobody digs in. */
function turned(d: DigIn): FlashNews {
  d.state = 'turned';
  return { ...noNews(), radio: ['HQ: COLUMN TURNED BACK AT THE RIVER'], ins: 'restore' };
}

/** Every truck destroyed before the place: the race is won. */
function beaten(d: DigIn): FlashNews {
  d.state = 'beaten';
  return { ...noNews(), radio: ['HQ: COLUMN STOPPED. GOOD WORK'], ins: 'restore' };
}

/** The column's trucks are all destroyed. */
const trucksDown = (d: DigIn, c: Combat) => d.ids.every((id) => c.units[id].kind !== 'truck' || !c.units[id].alive);

/**
 * One step of the dig-in race. `fuel` is the share of a full load left; `allowed` is false in
 * training and co-op, where HQ never calls one.
 */
export function stepDigIn(d: DigIn, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): FlashNews {
  const news = noNews();
  if (d.state === 'pending') {
    if (!allowed) return news;
    const step = flashStep(d, c, h, fuel, dt);
    if (step === 'drop') d.state = 'dropped';
    if (step !== 'try' || !armedForTrucks(c)) return news;
    const place = digInPlace(c, world, h.x, h.z);
    return place ? launch(d, c, world, h, place) : news;
  }
  // turned back: home along the road
  if (d.state === 'turned') drive(d, c, world, COLUMN_SPEED * dt, dt);
  if (d.state !== 'on') return news;
  if (trucksDown(d, c)) return beaten(d);
  const r = drive(d, c, world, COLUMN_SPEED * dt, dt);
  if (r === 'there') return digIn(d, c, world);
  if (r === 'turned') return turned(d);
  const left = (d.path.length - d.s) / COLUMN_SPEED;
  if (d.calls < CALLS.length && left <= CALLS[d.calls]) {
    // a call skipped by a short clock is not made late
    while (d.calls < CALLS.length && left <= CALLS[d.calls]) d.calls++;
    news.radio.push(`HQ: COLUMN ${Math.round(left / 60)} MINUTE${Math.round(left / 60) === 1 ? '' : 'S'} FROM ${d.name}`);
  }
  return news;
}

/** Time on the ground (rearm, repair) while the column drives: it goes on for `seconds`. */
export function digInPass(d: DigIn, c: Combat, world: World, seconds: number): FlashNews {
  if (d.state === 'turned') drive(d, c, world, COLUMN_SPEED * seconds, seconds);
  if (d.state !== 'on') return noNews();
  if (trucksDown(d, c)) return beaten(d);
  const r = drive(d, c, world, COLUMN_SPEED * seconds, seconds);
  return r === 'there' ? digIn(d, c, world) : r === 'turned' ? turned(d) : noNews();
}
