// Flash traffic (PLAN.md section 18.4): the airmobile drop. Two Mi-8 Hips fly infantry low across
// the front to a landing zone in our ground, sometimes with a Hind ahead of them. Shot down in the
// air they are easy kills for a Sidewinder or the gun; landed, their troops are a new enemy group
// behind our lines, and a stronger enemy in that zone for the war.
//
// - HQ calls it as it calls the raid (flash.ts): due, airborne, unseen, fuelled, and armed for
//   helicopters (raid.ts `armedForHinds`).
// - Where: open ground near the place of one of our zones (not home, not a base's zone), clear of
//   our troops, in reach and with a clear route (raid.ts rules); the nearest.
// - The Hips start on the enemy's side, toward the nearest zone not ours, so that they touch down
//   when the clock (raid.ts `raidClock`, from your distance) runs out; at the map's edge, sooner,
//   if that still leaves time. They fly straight and low, come down over the last DESCENT metres,
//   sit UNLOAD seconds, and their troops jump out; then they fly home and wait there.
// - Beaten: both Hips destroyed before either unloads (an escorting Hind doesn't count).
//
// The Hips fly here, not in enemy.ts (it leaves a live Hip alone); shot down, they fall as a Hind.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { createThreatStates } from './enemy';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { armedForHinds, CRUISE, RAID_FAR, RAID_NEAR, raidClock, routeClear } from './raid';
import { clamp } from './math';
import { REGION } from './region';
import { HALF, terrainHeight, type World, type XZ } from './terrain';
import { parkNear } from './troops';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { zoneAt } from './war';

/** The Hips' speed (about 200 km/h), height over the ground, and how far out they come down, metres. */
export const HIP_SPEED = 55;
export const HIP_AGL = 35;
export const DESCENT = 400;
/** Two Hips, this far apart side by side, metres. */
export const HIPS = 2;
const HIP_APART = 120;
/** Seconds on the ground before the troops are out, and how many each carries. */
export const UNLOAD = 10;
export const TROOPS_PER_HIP = 4;
const TROOP_SPREAD = 40;
/** The LZ: within this of a zone's place, and this clear of our troops, metres. */
const LZ_REACH = 800;
export const LZ_CLEAR = 1000;
/** A short clock (the map's edge) still leaves 1.2 x your trip plus a minute, seconds. */
const TRIP_MARGIN = 1.2;
const TRIP_SPARE = 60;
/** The Hips start this far inside the map's edge at most, metres. */
const EDGE = 300;
/** Share of drops with a Hind ahead, where the enemy has Hinds; it waits this far short of the LZ, metres. */
export const ESCORT_CHANCE = 0.5;
const ESCORT_SHORT = 300;
/** HQ calls the Hips' time left at these seconds. */
const CALLS = [120, 60];

export type AirmobileState = 'none' | 'pending' | 'on' | 'beaten' | 'landed' | 'dropped';

/** One Hip's flight: in to the LZ, down, out to where it came from, home. */
export interface HipFlight {
  id: number;
  from: XZ;
  to: XZ;
  /** Metres flown on this leg, and seconds on the ground. */
  s: number;
  ground: number;
  leg: 'in' | 'down' | 'out' | 'home';
  /** Took off from the ground for its way in (supply.ts): it climbs out first. */
  fromGround?: boolean;
}

export interface Airmobile extends FlashTimer {
  state: AirmobileState;
  /** The LZ, and the zone it is near: its name. */
  lz: XZ;
  name: string;
  hips: HipFlight[];
  /** The escorting Hind's unit id, or -1. */
  escort: number;
  group: number;
  /** Hips that got their troops out, and the troops' unit ids. */
  landed: number;
  troops: number[];
  clock: number;
  calls: number;
}

/** Decided at take-off: `on` when the flight's flash traffic is the airmobile drop (flash.ts), and when. */
export function createAirmobile(seed: number, on: boolean): Airmobile {
  return {
    ...flashTimer(seed), state: on ? 'pending' : 'none', lz: [0, 0], name: '', hips: [], escort: -1, group: -1, landed: 0, troops: [], clock: 0, calls: 0,
  };
}

export interface LandingZone {
  zone: number;
  lz: XZ;
  /** Where the Hips start, the clock to touchdown, and the way they come (unit vector, LZ to start). */
  from: XZ;
  clock: number;
  dir: XZ;
}

/** How far from (x, z) along `dir` stays inside the map, metres. */
export function insideFor(x: number, z: number, dir: XZ): number {
  const lim = HALF - EDGE;
  let t = Infinity;
  for (const [p, d] of [[x, dir[0]], [z, dir[1]]]) {
    if (d > 1e-9) t = Math.min(t, (lim - p) / d);
    else if (d < -1e-9) t = Math.min(t, (-lim - p) / d);
  }
  return Math.max(0, t);
}

/** A landing zone for the helicopter at (x, z), and where the Hips come from. Null: none. */
export function landingZone(c: Combat, world: World, x: number, z: number): LandingZone | null {
  const war = world.war;
  if (!war) return null;
  const { layout, zones } = war;
  const ours = c.units.filter((u) => u.alive && u.troop);
  let best: LandingZone | null = null;
  let bestD = Infinity;
  for (const zone of layout.zones) {
    if (zones[zone.id].owner !== 'us' || zone.id === layout.home || zone.kind === 'base') continue;
    const lz = parkNear(world, zone.x, zone.z, LZ_REACH, (px, pz) =>
      zoneAt(layout, px, pz) === zone.id && !ours.some((u) => Math.hypot(u.x - px, u.z - pz) < LZ_CLEAR));
    if (!lz) continue;
    const d = Math.hypot(lz[0] - x, lz[1] - z);
    if (d < RAID_NEAR || d > RAID_FAR || d >= bestD) continue;
    if (!routeClear(c, x, z, lz[0], lz[1])) continue;
    // they come from the nearest zone not ours
    const foe = layout.zones
      .filter((f) => zones[f.id].owner !== 'us')
      .reduce<{ x: number; z: number } | null>((a, f) => (!a || Math.hypot(f.x - lz[0], f.z - lz[1]) < Math.hypot(a.x - lz[0], a.z - lz[1]) ? f : a), null);
    if (!foe) continue;
    const fd = Math.hypot(foe.x - lz[0], foe.z - lz[1]) || 1;
    const dir: XZ = [(foe.x - lz[0]) / fd, (foe.z - lz[1]) / fd];
    let clock = raidClock(d);
    const room = insideFor(lz[0], lz[1], dir);
    // at the map's edge: they start there, and are down sooner, if that still leaves time
    if (HIP_SPEED * clock > room) {
      clock = room / HIP_SPEED;
      if (clock < (TRIP_MARGIN * d) / CRUISE + TRIP_SPARE) continue;
    }
    const from: XZ = [lz[0] + dir[0] * HIP_SPEED * clock, lz[1] + dir[1] * HIP_SPEED * clock];
    // from the enemy's ground, across the front
    if (zones[zoneAt(layout, from[0], from[1])].owner === 'us') continue;
    best = { zone: zone.id, lz, from, clock, dir };
    bestD = d;
  }
  return best;
}

/** Put a new enemy unit into the battle, outside any objective; a flier gets its air state. */
export function addUnit(c: Combat, world: World, kind: UnitKind, x: number, z: number, heading: number, group: number, agl = 0): Unit {
  const air = UNIT_TYPES[kind].air ? { vx: 0, vy: 0, vz: 0, mode: 'lift' as const, modeTime: 0, gunCool: 0, falling: false } : undefined;
  const u: Unit = {
    id: c.units.length, kind, x, y: terrainHeight(world, x, z) + agl, z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, convoy: true,
    ...(air ? { air } : {}),
  };
  c.units.push(u);
  c.threats.push(createThreatStates([u])[0]);
  c.los.push(false);
  c.unitsVersion++;
  return u;
}

const headingTo = (dx: number, dz: number) => Math.atan2(dx, -dz);

function launch(m: Airmobile, c: Combat, world: World, h: Heli, p: LandingZone): FlashNews {
  const zone = world.war!.layout.zones[p.zone];
  m.state = 'on';
  m.lz = p.lz;
  m.name = zone.name;
  m.clock = p.clock;
  m.group = c.groups.length;
  c.groups.push({ id: m.group, x: p.lz[0], z: p.lz[1], label: 'AIR ASSAULT' });
  // side by side across their way in, each to its own spot on the LZ
  const [dx, dz] = p.dir;
  const heading = headingTo(-dx, -dz);
  m.hips = Array.from({ length: HIPS }, (_, i) => {
    const off = (i - (HIPS - 1) / 2) * HIP_APART;
    const from: XZ = [p.from[0] - dz * off, p.from[1] + dx * off];
    const to: XZ = [p.lz[0] - dz * off, p.lz[1] + dx * off];
    const u = addUnit(c, world, 'hip', from[0], from[1], heading, m.group, HIP_AGL);
    return { id: u.id, from, to, s: 0, ground: 0, leg: 'in' as const };
  });
  // a Hind ahead, half the time where the enemy has them: it waits short of the LZ, a Hind as ever
  const escort = REGION.hinds > 0 && c.rand() < ESCORT_CHANCE;
  if (escort) {
    const u = addUnit(c, world, 'hind', p.from[0], p.from[1], heading, m.group, HIP_AGL);
    u.air!.mode = 'return';
    u.air!.homeX = p.lz[0] + dx * ESCORT_SHORT;
    u.air!.homeZ = p.lz[1] + dz * ESCORT_SHORT;
    m.escort = u.id;
  }
  const dist = Math.hypot(p.lz[0] - h.x, p.lz[1] - h.z);
  return {
    ...noNews(),
    radio: [`HQ: FLASH. ${HIPS} HIPS${escort ? ' AND A HIND' : ''} INBOUND TO AN LZ NEAR ${zone.name}. ${clockFrom(h, p.lz[0], p.lz[1])} O'CLOCK ${Math.round(dist / 1000)} KM. INS SET`],
    marks: [{ x: p.from[0], z: p.from[1], kind: 'spotted', label: `HIPS FOR ${zone.name}` }],
    ins: [p.lz[0], p.lz[1]],
  };
}

/**
 * Over the hills the Hips climb and sink at most this fast, m/s, planning on HIP_PLAN of it, and
 * look this far along the leg every this many metres. Their speed over the ground never changes:
 * HQ's time calls and the clock go by it.
 */
const HIP_CLIMB = 15;
const HIP_SINK = 10;
const HIP_PLAN = 0.8;
const HIP_LOOK = 2000;
const HIP_LOOK_STEP = 40;
/** Closer in it looks every this many metres out to this far, not to miss a sharp crest. */
const HIP_NEAR_STEP = 10;
const HIP_NEAR = 200;
/** However the LZ lies, it stays this clear of the ground on the way, metres. */
const HIP_CLEAR = 8;

/**
 * The Hip's height over the ground `s` metres along its leg: up over the first DESCENT metres
 * out of the LZ, down over the last DESCENT metres of each leg (in onto the LZ, out onto home).
 */
function aglAt(f: HipFlight, len: number, s: number): number {
  const up = f.leg === 'out' || f.fromGround ? s / DESCENT : 1;
  return HIP_AGL * Math.max(0, Math.min(1, up, (len - s) / DESCENT));
}

/**
 * The Hip's place on its leg: low over the ground, starting up a hill just soon enough to climb
 * it at its rate (no jump up a cliff), and low enough to sink onto the end of its leg in time.
 */
function place(u: Unit, f: HipFlight, world: World, speed: number, dt: number) {
  const len = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]) || 1;
  const k = Math.min(1, f.s / len);
  const dx = (f.to[0] - f.from[0]) / len, dz = (f.to[1] - f.from[1]) / len;
  u.x = f.from[0] + (f.to[0] - f.from[0]) * k;
  u.z = f.from[1] + (f.to[1] - f.from[1]) * k;
  const ground = terrainHeight(world, u.x, u.z);
  // the height it wants over each rise ahead, less what it can climb on the way: the most of these
  // is where to be now; `clear` likewise, just clear of the ground, which the LZ can't overrule;
  // a rise too steep for its climb at its speed (the clock goes by that) it climbs harder
  let up = HIP_CLIMB;
  let want = ground + aglAt(f, len, f.s), clear = ground + Math.min(HIP_CLEAR, aglAt(f, len, f.s));
  const reach = Math.min(HIP_LOOK, len - f.s);
  for (let d = HIP_NEAR_STEP; d <= reach; d += d < HIP_NEAR ? HIP_NEAR_STEP : HIP_LOOK_STEP) {
    const s = f.s + d;
    const g = terrainHeight(world, f.from[0] + dx * s, f.from[1] + dz * s);
    const climb = (HIP_CLIMB * HIP_PLAN * d) / speed;
    want = Math.max(want, g + aglAt(f, len, s) - climb);
    const top = g + Math.min(HIP_CLEAR, aglAt(f, len, s));
    clear = Math.max(clear, top - climb);
    up = Math.max(up, ((top - u.y) * speed) / d);
  }
  // low enough to come down onto the end of its leg at its sink rate; if the hills don't let it,
  // a steeper straight glide down at the end
  const end = terrainHeight(world, f.to[0], f.to[1]), left = Math.max(1, len - f.s);
  want = Math.max(clear, Math.min(want, end + (HIP_SINK * HIP_PLAN * left) / speed));
  const sink = Math.max(HIP_SINK, ((u.y - end) * speed) / left);
  const y = Math.max(ground, u.y + clamp(want - u.y, -sink * dt, up * dt));
  const a = u.air!;
  a.vy = dt > 0 ? (y - u.y) / dt : 0;
  u.y = y;
  u.heading = headingTo(dx, dz);
  a.vx = dx * speed;
  a.vz = dz * speed;
}

/** Troops out of a Hip on the ground: around it, facing our way. */
function unload(m: Airmobile, c: Combat, world: World, u: Unit) {
  m.landed++;
  for (let i = 0; i < TROOPS_PER_HIP; i++) {
    const a = (i / TROOPS_PER_HIP) * Math.PI * 2 + c.rand() * 0.6;
    const r = TROOP_SPREAD * (0.5 + 0.5 * c.rand());
    m.troops.push(addUnit(c, world, 'infantry', u.x + Math.sin(a) * r, u.z - Math.cos(a) * r, u.heading, m.group).id);
  }
}

/** The Hips fly on `dt` seconds: in, down, troops out, and home. Some news when troops get out. */
function fly(m: Airmobile, c: Combat, world: World, dt: number): FlashNews {
  const news = noNews();
  for (const f of m.hips) {
    const u = c.units[f.id];
    if (!u.alive || f.leg === 'home') continue;
    if (f.leg === 'down') {
      f.ground += dt;
      if (f.ground < UNLOAD) continue;
      const first = m.landed === 0;
      unload(m, c, world, u);
      if (first) {
        news.radio.push(`HQ: ENEMY TROOPS ON THE GROUND NEAR ${m.name}`);
        news.marks.push({ x: m.lz[0], z: m.lz[1], kind: 'hit', label: `AIR ASSAULT NEAR ${m.name}` });
      }
      liftOff(u, f);
      continue;
    }
    if (flyLeg(u, f, world, dt)) f.leg = f.leg === 'in' ? 'down' : 'home';
  }
  return news;
}

/** A Hip flies `dt` seconds on its leg; true when it touched down at the end (it sits there, level, rotor turning). */
export function flyLeg(u: Unit, f: HipFlight, world: World, dt: number): boolean {
  const len = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]);
  f.s = Math.min(len, f.s + HIP_SPEED * dt);
  place(u, f, world, HIP_SPEED, dt);
  if (f.s < len) return false;
  u.y = terrainHeight(world, u.x, u.z);
  u.air!.vx = u.air!.vz = 0;
  u.air!.mode = 'wait';
  return true;
}

/** A Hip on the ground lifts off for where it came from. */
export function liftOff(u: Unit, f: HipFlight) {
  f.leg = 'out';
  [f.from, f.to] = [f.to, f.from];
  f.s = 0;
  u.air!.mode = 'lift';
}

/** Seconds a Hip has left on its leg. */
export const legLeft = (f: HipFlight) => (Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]) - f.s) / HIP_SPEED;

/** Hips still on their way in or unloading. */
const coming = (m: Airmobile, c: Combat) => m.hips.filter((f) => c.units[f.id].alive && (f.leg === 'in' || f.leg === 'down'));

/** How it stands after the Hips' step: beaten, landed, or still on. */
function settle(m: Airmobile, c: Combat, news: FlashNews): FlashNews {
  if (m.state !== 'on') return news;
  if (m.landed > 0) {
    m.state = 'landed';
    news.ins = 'restore';
  } else if (!coming(m, c).length) {
    m.state = 'beaten';
    news.radio.push('HQ: HIPS DOWN. AIR ASSAULT STOPPED');
    news.ins = 'restore';
  }
  return news;
}

/**
 * One step of the airmobile drop. `fuel` is the share of a full load left; `allowed` is false in
 * training and co-op, where HQ never calls one. The Hips fly on after it is settled, home.
 */
export function stepAirmobile(m: Airmobile, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): FlashNews {
  if (m.state === 'pending') {
    if (!allowed) return noNews();
    const step = flashStep(m, c, h, fuel, dt);
    if (step === 'drop') m.state = 'dropped';
    if (step !== 'try' || !armedForHinds(c)) return noNews();
    const p = landingZone(c, world, h.x, h.z);
    return p ? launch(m, c, world, h, p) : noNews();
  }
  if (!m.hips.length) return noNews();
  const news = settle(m, c, fly(m, c, world, dt));
  if (m.state !== 'on') return news;
  const inbound = m.hips.filter((f) => f.leg === 'in' && c.units[f.id].alive);
  const left = Math.min(...inbound.map(legLeft));
  if (m.calls < CALLS.length && left <= CALLS[m.calls]) {
    // a call skipped by a short clock is not made late
    while (m.calls < CALLS.length && left <= CALLS[m.calls]) m.calls++;
    const n = Math.max(1, Math.round(left / 60));
    news.radio.push(`HQ: HIPS ${n} MINUTE${n === 1 ? '' : 'S'} FROM THE LZ`);
  }
  return news;
}

/** Time on the ground (rearm, repair): the Hips fly on for `seconds`, land and unload. */
export function airmobilePass(m: Airmobile, c: Combat, world: World, seconds: number): FlashNews {
  if (!m.hips.length) return noNews();
  // in steps, so each leg ends where it should
  let news = noNews();
  for (let t = 0; t < seconds; t += 1) {
    const n = fly(m, c, world, Math.min(1, seconds - t));
    news = { ...news, radio: [...news.radio, ...n.radio], marks: [...news.marks, ...n.marks] };
  }
  return settle(m, c, news);
}
