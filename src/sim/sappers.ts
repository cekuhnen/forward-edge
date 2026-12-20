// Flash traffic (PLAN.md 24.5): sappers at the bridge. Our attack crosses a river next turn by the
// last bridge on that link; a BTR and two engineer trucks drive in from the north to drop it.
// Stop the trucks before the charges are set and it stands; fail, and the bridge falls in front
// of our attack, which then goes in at half (24.3).
//
// - HQ calls it as it calls the dig-in race (flash.ts, digin.ts): due, airborne, unseen, fuelled,
//   armed for trucks, the bridge in reach with a clear route (raid.ts rules).
// - Which bridge: `sappersBridge`, the only one standing on the link our planned attack crosses,
//   with no pontoon there either. Without one the flight never draws this event (flash.ts).
// - The column drives the road in from the north to the bridge's end on the enemy's bank so that
//   it arrives as the clock (raid.ts `raidClock`) runs out, then takes CHARGE_TIME to set the
//   charges. Both engineer trucks destroyed before then: beaten, the QUICK REACTION bonus.
//
// Pure simulation: no three.js, no DOM.

import { bridgeDown, dropSpan } from './bridges';
import { spanFalls, type Combat } from './combat';
import { armedForTrucks, COLUMN_GAP, COLUMN_SPEED } from './digin';
import { createThreatStates } from './enemy';
import { pointAt, routeFromNorth, type Path } from './drive';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { theirEnd } from './mission';
import { RAID_FAR, RAID_NEAR, raidClock, routeClear } from './raid';
import { spanCount, terrainHeight, type World } from './terrain';
import { driveOn, newJam, placeAt, routeCut, type Jam } from './traffic';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { bridgeName, linkCut, type WarMap } from './war';

export const SAPPER_KINDS: UnitKind[] = ['btr', 'truck', 'truck'];
/** Seconds at the bridge to set the charges. */
export const CHARGE_TIME = 45;
/** HQ calls the column's time left at these seconds (to the bridge). */
const CALLS = [120, 60];

/**
 * `moot`: the bridge fell some other way (your own hand) before the charges did. `turned`: they
 * turned back at another bridge down on their road (PLAN.md 24.6): it stands, no bonus.
 */
export type SappersState = 'none' | 'pending' | 'on' | 'charging' | 'beaten' | 'blown' | 'moot' | 'dropped' | 'turned';

export interface Sappers extends FlashTimer {
  state: SappersState;
  /** The bridge (world.bridges index) and its name: THE BRIDGE NEAR BERGHEIM. */
  bridge: number;
  name: string;
  path: Path;
  /** Metres along the path of the lead vehicle. */
  s: number;
  /** Unit ids, lead first. */
  ids: number[];
  group: number;
  /** Seconds left setting the charges, once at the bridge. */
  charge: number;
  calls: number;
  /** Held at a bridge down on their road (traffic.ts). */
  jam?: Jam;
}

/** Decided at take-off: `on` when the flight's flash traffic is the sappers (flash.ts). */
export function createSappers(seed: number, on: boolean): Sappers {
  return { ...flashTimer(seed), state: on ? 'pending' : 'none', bridge: -1, name: '', path: { pts: [], at: [], length: 0 }, s: 0, ids: [], group: -1, charge: CHARGE_TIME, calls: 0 };
}

/**
 * The bridge the sappers go for: the only one standing on the river link our planned attack
 * crosses, with no pontoon beside it. -1: none (no attack planned, no river, or more ways across).
 */
export function sappersBridge(world: World, map: WarMap | undefined = world.war): number {
  const ours = map?.plan?.ours;
  if (!map || !ours || !world.bridges || ours.from === ours.to) return -1;
  const states = map.bridges ?? [];
  const link = (map.layout.rivers ?? []).find((l) => (l.a === ours.from && l.b === ours.to) || (l.a === ours.to && l.b === ours.from));
  if (!link || linkCut(link, states)) return -1;
  const up = link.bridges.filter((i) => (states[i]?.state ?? 'up') === 'up');
  if (up.length !== 1) return -1;
  const after = states.map((s, i) => (i === up[0] ? { state: 'down' as const, turns: 0 } : s));
  return linkCut(link, after) ? up[0] : -1;
}

/** The road in for the helicopter at (x, z): the path and where the column starts. Null: out of reach, or the way is closed. */
export function sappersPlace(c: Combat, world: World, x: number, z: number, i: number): { path: Path; s: number; clock: number } | null {
  const b = world.bridges?.[i];
  if (!b || bridgeDown(b)) return null;
  const d = Math.hypot(b.x - x, b.z - z);
  if (d < RAID_NEAR || d > RAID_FAR || !routeClear(c, x, z, b.x, b.z)) return null;
  const s = theirEnd(world, i);
  const { path } = routeFromNorth(world, [b.x + b.ux * s * b.half, b.z + b.uz * s * b.half]);
  const clock = Math.min(raidClock(d), path.length / COLUMN_SPEED);
  const start = path.length - COLUMN_SPEED * clock;
  // another bridge down on their road, no pontoon: they can't get there (PLAN.md 24.6)
  if (routeCut(world, path, start)) return null;
  return { path, s: start, clock };
}

function addUnit(c: Combat, world: World, kind: UnitKind, x: number, z: number, heading: number, group: number): Unit {
  const u: Unit = { id: c.units.length, kind, x, y: terrainHeight(world, x, z), z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, convoy: true };
  c.units.push(u);
  c.threats.push(createThreatStates([u])[0]);
  c.los.push(false);
  c.unitsVersion++;
  return u;
}

function launch(p: Sappers, c: Combat, world: World, h: Heli, place: NonNullable<ReturnType<typeof sappersPlace>>): FlashNews {
  const b = world.bridges![p.bridge];
  p.state = 'on';
  p.name = bridgeName(world, world.war!.layout, p.bridge);
  p.path = place.path;
  p.s = place.s;
  p.group = c.groups.length;
  const start = pointAt(p.path, p.s);
  c.groups.push({ id: p.group, x: start.x, z: start.z, label: 'SAPPERS' });
  p.ids = SAPPER_KINDS.map((kind, i) => {
    const q = pointAt(p.path, p.s - i * COLUMN_GAP);
    return addUnit(c, world, kind, q.x, q.z, q.heading, p.group).id;
  });
  const dist = Math.hypot(b.x - h.x, b.z - h.z);
  return {
    ...noNews(),
    radio: [`HQ: FLASH. SAPPERS GOING TO DROP ${p.name} BEFORE OUR ATTACK. ${clockFrom(h, b.x, b.z)} O'CLOCK ${Math.round(dist / 1000)} KM. INS SET`],
    marks: [{ x: start.x, z: start.z, kind: 'spotted', label: 'SAPPERS' }],
    ins: [b.x, b.z],
  };
}

/** The engineer trucks are all destroyed. */
const trucksDown = (p: Sappers, c: Combat) => p.ids.every((id) => c.units[id].kind !== 'truck' || !c.units[id].alive);

function beaten(p: Sappers): FlashNews {
  p.state = 'beaten';
  return { ...noNews(), radio: [`HQ: SAPPERS STOPPED. ${p.name} STANDS. GOOD WORK`], ins: 'restore' };
}

/** The charges go off: the middle span falls. */
function blow(p: Sappers, c: Combat, world: World): FlashNews {
  p.state = 'blown';
  const b = world.bridges![p.bridge];
  const span = Math.floor(spanCount(b) / 2);
  if (dropSpan(world, p.bridge, span)) spanFalls(c, world, { bridge: p.bridge, span });
  return { ...noNews(), radio: [`HQ: SAPPERS DROPPED ${p.name}. OUR ATTACK MUST CROSS WITHOUT IT`], marks: [{ x: b.x, z: b.z, kind: 'hit', label: 'BRIDGE BLOWN' }], ins: 'restore' };
}

/**
 * Move the column `dist` metres on in `dt` seconds, unless a vehicle is off to cover; held short
 * of another bridge down, then back the way it came (traffic.ts). True when the lead is there.
 */
function drive(p: Sappers, c: Combat, world: World, dist: number, dt: number): boolean {
  const vehicles = p.ids.map((id) => c.units[id]);
  if (vehicles.some((u) => u.alive && c.react.moves.has(u.id))) return false;
  const jam = (p.jam ??= newJam());
  const r = driveOn(world, p.path, p.s, vehicles.length, COLUMN_GAP, dist, dt, jam, true);
  p.s = r.s;
  vehicles.forEach((u, i) => {
    if (!u.alive || u.immobile) return;
    const q = placeAt(world, p.path, r.pos[i], !!jam.back);
    u.x = q.x;
    u.z = q.z;
    u.y = q.y;
    u.heading = q.heading;
  });
  if (r.turned) p.state = 'turned';
  return !jam.back && p.s >= p.path.length;
}

/** `dt` seconds of the column on: driving, then setting the charges. */
function onward(p: Sappers, c: Combat, world: World, dt: number): FlashNews {
  const news = noNews();
  // turned back: home along the road
  if (p.state === 'turned') {
    drive(p, c, world, COLUMN_SPEED * dt, dt);
    return news;
  }
  // dropped some other way meanwhile: nothing left to do
  if (bridgeDown(world.bridges![p.bridge])) {
    p.state = 'moot';
    return { ...news, ins: 'restore' };
  }
  if (trucksDown(p, c)) return beaten(p);
  if (p.state === 'on') {
    const left = (p.path.length - p.s) / COLUMN_SPEED;
    if (!drive(p, c, world, COLUMN_SPEED * dt, dt)) {
      if ((p.state as SappersState) === 'turned') return { ...news, radio: [`HQ: SAPPERS TURNED BACK AT THE RIVER. ${p.name} STANDS`], ins: 'restore' };
      if (p.calls < CALLS.length && left <= CALLS[p.calls]) {
        while (p.calls < CALLS.length && left <= CALLS[p.calls]) p.calls++;
        const m = Math.round(left / 60);
        news.radio.push(`HQ: SAPPERS ${m} MINUTE${m === 1 ? '' : 'S'} FROM THE BRIDGE`);
      }
      return news;
    }
    p.state = 'charging';
    // what the drive did not use goes on the charges
    dt = Math.max(0, dt - left);
    news.radio.push(`HQ: SAPPERS AT THE BRIDGE. CHARGES IN ${CHARGE_TIME} SECONDS`);
  }
  p.charge -= dt;
  if (p.charge <= 0) {
    const out = blow(p, c, world);
    return { ...out, radio: [...news.radio, ...out.radio] };
  }
  return news;
}

/**
 * One step of the sappers. `fuel` is the share of a full load left; `allowed` is false in
 * training and co-op, where HQ never calls one.
 */
export function stepSappers(p: Sappers, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): FlashNews {
  if (p.state === 'pending') {
    if (!allowed) return noNews();
    const step = flashStep(p, c, h, fuel, dt);
    if (step === 'drop') p.state = 'dropped';
    if (step !== 'try' || !armedForTrucks(c)) return noNews();
    const i = sappersBridge(world);
    const place = i >= 0 ? sappersPlace(c, world, h.x, h.z, i) : null;
    if (!place) return noNews();
    p.bridge = i;
    return launch(p, c, world, h, place);
  }
  if (p.state !== 'on' && p.state !== 'charging' && p.state !== 'turned') return noNews();
  return onward(p, c, world, dt);
}

/** Time on the ground (rearm, repair) while the sappers drive: they go on for `seconds`. */
export function sappersPass(p: Sappers, c: Combat, world: World, seconds: number): FlashNews {
  if (p.state !== 'on' && p.state !== 'charging' && p.state !== 'turned') return noNews();
  return onward(p, c, world, seconds);
}
