// Flash traffic (PLAN.md section 18.3): search and destroy. Enemy raiders, a BMP, two BTRs and a
// truck, hit our lines and are pulling back north. HQ only knows roughly where: a circle round
// where they were, smaller with each report. Reading where the roads run north out of the circle
// finds them; once 2.5 km into the enemy's ground they are gone, so the hunt stays near the front.
//
// - HQ calls it as it calls the others (flash.ts), armed with anything that kills a vehicle.
// - Where: a zone of ours next to the fighting, or one in the contested band (not a base's, home
//   or the enemy HQ), in reach with a clear route (raid.ts rules); the nearest.
// - The raiders drive the road home (`routeFromNorth`, reversed), started so that they get away
//   when the clock (the raid's, plus time to search) runs out. They halt under fire (react.ts).
// - Reports every 60 to 90 s, the circle 1.5 km, 1 km, 700 m, 500 m; faster and one step smaller
//   with the scout flying. The INS goes to each centre. In sight: HQ holds its reports.
// - All four destroyed first: beaten, the QUICK REACTION bonus. Away: they drive on to the north
//   edge as ordinary units.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { makePath, pointAt, routeFromNorth, type Path } from './drive';
import { createThreatStates } from './enemy';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { CRUISE, RAID_FAR, RAID_MAX, RAID_NEAR, RAID_ROUNDS, raidClock, routeClear } from './raid';
import { scoutFlying } from './scout';
import { gridRef, terrainHeight, type World } from './terrain';
import { driveOn, newJam, placeAt, routeCut, type Jam } from './traffic';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { enemySide, frontZones } from './war';

/** Raider speed, m/s (about 32 km/h), and the gap between vehicles, metres. */
export const RAIDER_SPEED = 9;
export const RAIDER_GAP = 40;
export const RAIDER_KINDS: UnitKind[] = ['bmp', 'btr', 'btr', 'truck'];
/** This far into the enemy's ground, metres, the raiders are home. */
export const ESCAPE_MARGIN = 2500;
/** They start no deeper than this into the enemy's ground, metres. */
export const START_MARGIN = 1000;
/** Time to search, on top of the raid's clock, seconds. */
export const SEARCH_EXTRA = 90;
/** A short road still leaves 1.2 x your trip plus this, seconds. */
const TRIP_MARGIN = 1.2;
const TRIP_SPARE = 120;
/** The circles HQ reports, metres, in order; the last one repeats. */
export const CIRCLES = [1500, 1000, 700, 500];
/** The centre is off by up to this share of the radius. */
export const REPORT_ERROR = 0.6;
/** Seconds between reports: 60 plus up to 30; with the scout flying, 40. */
export const REPORT_EVERY = 60;
export const REPORT_SPREAD = 30;
export const SCOUT_REPORT = 40;
/** A raider in your sight within this is contact, metres. */
export const CONTACT_RANGE = 3500;
/** HQ warns this long before they get away, seconds. */
const WARN = 60;

export type SearchState = 'none' | 'pending' | 'on' | 'beaten' | 'escaped' | 'dropped';

export interface SearchReport {
  x: number;
  z: number;
  r: number;
  /** Seconds since the hunt began, when it was given. */
  t: number;
}

export interface Search extends FlashTimer {
  state: SearchState;
  path: Path;
  /** Metres along the path of the lead vehicle, and where they are home. */
  s: number;
  escapeS: number;
  ids: number[];
  group: number;
  /** The clock it was set, seconds, and seconds since the hunt began. */
  clock: number;
  time: number;
  /** The latest report, how many there have been, and when the next is due (hunt seconds). */
  report: SearchReport | null;
  reports: number;
  nextReport: number;
  contact: boolean;
  warned: boolean;
  /** Held at a bridge down on their way home (traffic.ts): trapped, they don't turn back. */
  jam?: Jam;
  /** HQ has said they are trapped at the river. */
  trapped?: boolean;
}

/** Decided at take-off: `on` when the flight's flash traffic is search and destroy (flash.ts), and when. */
export function createSearch(seed: number, on: boolean): Search {
  return {
    ...flashTimer(seed), state: on ? 'pending' : 'none', path: makePath([[0, 0]]), s: 0, escapeS: 0, ids: [], group: -1, clock: 0, time: 0,
    report: null, reports: 0, nextReport: 0, contact: false, warned: false,
  };
}

/** Something to kill a vehicle with. */
export function armedForRaiders(c: Combat): boolean {
  return c.stores.hellfire > 0 || c.stores.rockets > 0 || c.stores.cannon >= RAID_ROUNDS;
}

/** Where along `path` the raiders are home: the first point 2.5 km into the enemy's ground, or its end. */
export function escapeAlong(world: World, path: Path): number {
  for (let s = 0; s < path.length; s += 100) {
    const q = pointAt(path, s);
    if (enemySide(world, q.x, q.z, ESCAPE_MARGIN)) return s;
  }
  return path.length;
}

export interface SearchPlace {
  zone: number;
  path: Path;
  s: number;
  escapeS: number;
  clock: number;
}

/** Where the raiders start, for the helicopter at (x, z): the nearest zone that qualifies. Null: none. */
export function searchPlace(c: Combat, world: World, x: number, z: number): SearchPlace | null {
  const war = world.war;
  if (!war) return null;
  const { layout, zones } = war;
  const front = frontZones(war);
  // the fighting, and our zones next to it
  const ours = layout.zones.filter((zn) => zones[zn.id].owner === 'us' && zn.neighbours.some((n) => front.includes(n))).map((zn) => zn.id);
  let best: SearchPlace | null = null;
  let bestD = Infinity;
  for (const id of [...front, ...ours]) {
    const zone = layout.zones[id];
    if (zone.kind === 'base' || id === layout.hq || id === layout.home) continue;
    // home: the road in from the north, driven the other way
    const path = makePath([...routeFromNorth(world, [zone.x, zone.z]).path.pts].reverse());
    const escapeS = escapeAlong(world, path);
    // the road winds: they start up it where the clock (from your distance to the zone) puts them,
    // and the rules are checked against that start
    const want = Math.min(RAID_MAX, raidClock(Math.hypot(zone.x - x, zone.z - z))) + SEARCH_EXTRA;
    const clock = Math.min(escapeS / RAIDER_SPEED, want);
    const s0 = escapeS - RAIDER_SPEED * clock;
    const start = pointAt(path, s0);
    const d = Math.hypot(start.x - x, start.z - z);
    if (d < RAID_NEAR || d > RAID_FAR || d >= bestD) continue;
    if (clock < (TRIP_MARGIN * d) / CRUISE + TRIP_SPARE) continue;
    // near the fighting, not already in the enemy's ground
    if (enemySide(world, start.x, start.z, START_MARGIN)) continue;
    if (!routeClear(c, x, z, start.x, start.z)) continue;
    // a bridge down on their way home, no pontoon: they would never get away (PLAN.md 24.6)
    if (routeCut(world, path, s0)) continue;
    best = { zone: id, path, s: s0, escapeS, clock };
    bestD = d;
  }
  return best;
}

/** "1.5 KM", "700 M". */
function radius(r: number): string {
  return r >= 1000 ? `${Math.round(r / 100) / 10} KM` : `${r} M`;
}

/** HQ's word on where they are: a circle round the lead, off centre. */
function report(f: Search, c: Combat): SearchReport {
  const lead = c.units[f.ids.find((id) => c.units[id].alive) ?? f.ids[0]];
  const scout = scoutFlying(c.team) ? 1 : 0;
  const r = CIRCLES[Math.min(CIRCLES.length - 1, f.reports + scout)];
  const a = c.rand() * 2 * Math.PI, off = c.rand() * REPORT_ERROR * r;
  f.reports++;
  f.nextReport = f.time + (scout ? SCOUT_REPORT : REPORT_EVERY + c.rand() * REPORT_SPREAD);
  return (f.report = { x: lead.x + Math.sin(a) * off, z: lead.z - Math.cos(a) * off, r, t: f.time });
}

function addUnit(c: Combat, world: World, kind: UnitKind, x: number, z: number, heading: number, group: number): Unit {
  const u: Unit = { id: c.units.length, kind, x, y: terrainHeight(world, x, z), z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, convoy: true, hunted: true };
  c.units.push(u);
  c.threats.push(createThreatStates([u])[0]);
  c.los.push(false);
  c.unitsVersion++;
  return u;
}

function launch(f: Search, c: Combat, world: World, place: SearchPlace): FlashNews {
  f.state = 'on';
  f.path = place.path;
  f.s = place.s;
  f.escapeS = place.escapeS;
  f.clock = place.clock;
  f.time = 0;
  f.group = c.groups.length;
  const start = pointAt(f.path, f.s);
  c.groups.push({ id: f.group, x: start.x, z: start.z, label: 'RAIDERS' });
  f.ids = RAIDER_KINDS.map((kind, i) => {
    const q = pointAt(f.path, f.s - i * RAIDER_GAP);
    return addUnit(c, world, kind, q.x, q.z, q.heading, f.group).id;
  });
  const r = report(f, c);
  return {
    ...noNews(),
    radio: [`HQ: FLASH. ENEMY RAIDERS PULLING BACK NORTH. WITHIN ${radius(r.r)} OF ${gridRef(r.x, r.z)}. INS SET`],
    marks: [{ x: start.x, z: start.z, kind: 'spotted', label: 'RAIDERS' }],
    ins: [r.x, r.z],
  };
}

/**
 * Drive on `dist` metres in `dt` seconds, unless a vehicle is off to cover; on to the north edge
 * once home. A bridge down in the way traps them at the river (traffic.ts). True when held there.
 */
function drive(f: Search, c: Combat, world: World, dist: number, dt: number): boolean {
  const vehicles = f.ids.map((id) => c.units[id]);
  if (vehicles.some((u) => u.alive && c.react.moves.has(u.id))) return false;
  const r = driveOn(world, f.path, f.s, vehicles.length, RAIDER_GAP, dist, dt, (f.jam ??= newJam()), false, true);
  f.s = r.s;
  vehicles.forEach((u, i) => {
    if (!u.alive || u.immobile) return;
    const q = placeAt(world, f.path, r.pos[i]);
    u.x = q.x;
    u.z = q.z;
    u.y = q.y;
    u.heading = q.heading;
  });
  return r.held;
}

/** How the hunt ends, if it has: all destroyed, or home. */
function settle(f: Search, c: Combat): FlashNews | null {
  if (f.ids.every((id) => !c.units[id].alive)) {
    f.state = 'beaten';
    return { ...noNews(), radio: ['HQ: RAIDERS DESTROYED. GOOD HUNTING'], ins: 'restore' };
  }
  if (f.s >= f.escapeS) {
    f.state = 'escaped';
    const lead = c.units[f.ids.find((id) => c.units[id].alive)!];
    return { ...noNews(), radio: ['HQ: RAIDERS HAVE MADE IT BACK. LET THEM GO'], marks: [{ x: lead.x, z: lead.z, kind: 'hit', label: 'RAIDERS GOT AWAY' }], ins: 'restore' };
  }
  return null;
}

/**
 * One step of search and destroy. `fuel` is the share of a full load left; `allowed` is false in
 * training and co-op, where HQ never calls one.
 */
export function stepSearch(f: Search, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): FlashNews {
  if (f.state === 'pending') {
    if (!allowed) return noNews();
    const step = flashStep(f, c, h, fuel, dt);
    if (step === 'drop') f.state = 'dropped';
    if (step !== 'try' || !armedForRaiders(c)) return noNews();
    const place = searchPlace(c, world, h.x, h.z);
    return place ? launch(f, c, world, place) : noNews();
  }
  // home, they drive on to the edge as ordinary units
  if (f.state === 'escaped') drive(f, c, world, RAIDER_SPEED * dt, dt);
  if (f.state !== 'on') return noNews();
  f.time += dt;
  const held = drive(f, c, world, RAIDER_SPEED * dt, dt);
  const end = settle(f, c);
  if (end) return end;
  const news = noNews();
  if (held && !f.trapped) {
    f.trapped = true;
    news.radio.push('HQ: RAIDERS TRAPPED AT THE RIVER. THE BRIDGE IS DOWN');
  }
  // in sight: the gunner calls it, once; HQ holds its reports meanwhile
  const sight = f.ids.find((id) => {
    const u = c.units[id];
    return u.alive && c.los[id] && Math.hypot(u.x - h.x, u.z - h.z) < CONTACT_RANGE;
  });
  if (sight !== undefined && !f.contact) {
    f.contact = true;
    const u = c.units[sight];
    news.radio.push(`RAIDERS IN SIGHT. ${clockFrom(h, u.x, u.z)} O'CLOCK`);
  }
  if (sight === undefined && f.time >= f.nextReport) {
    const r = report(f, c);
    news.radio.push(`HQ: RAIDERS WITHIN ${radius(r.r)} OF ${gridRef(r.x, r.z)}. INS SET`);
    news.ins = [r.x, r.z];
  }
  if (sight !== undefined) f.nextReport = Math.max(f.nextReport, f.time + 10);
  if (!f.warned && (f.escapeS - f.s) / RAIDER_SPEED <= WARN) {
    f.warned = true;
    news.radio.push('HQ: RAIDERS 1 MINUTE FROM THEIR LINES');
  }
  return news;
}

/** Time on the ground (rearm, repair) while the raiders drive: they go on for `seconds`; a fresh report on take-off. */
export function searchPass(f: Search, c: Combat, world: World, seconds: number): FlashNews {
  if (f.state === 'escaped') drive(f, c, world, RAIDER_SPEED * seconds, seconds);
  if (f.state !== 'on') return noNews();
  f.time += seconds;
  drive(f, c, world, RAIDER_SPEED * seconds, seconds);
  f.nextReport = f.time;
  return settle(f, c) ?? noNews();
}

/** The latest circle for the sector map, while the hunt is on. */
export function searchCircle(f: Search | null): (SearchReport & { age: number }) | null {
  return f?.state === 'on' && f.report ? { ...f.report, age: f.time - f.report.t } : null;
}

