// Flash traffic (PLAN.md section 18.6): the supply run. Hips or trucks bring supplies to a group you
// hit; what gets through brings its dead back, as the reinforcement convoy does between landings
// (onpad.ts, 17.1). Stop them and the work you did there stands.
//
// - HQ calls it as it calls the others (flash.ts): due, airborne, unseen, fuelled, and armed for
//   one kind of carrier: Hips (raid.ts `armedForHinds`) where the enemy has helicopters, trucks
//   (digin.ts `armedForTrucks`); half and half when both.
// - Which group: two or more of its ground units destroyed by you or the wingman, not yet beaten
//   (mission.ts `objectiveDone`), not a convoy's, in reach with a clear route (raid.ts rules); the
//   worst hit, then the nearest. However deep it is: you have been there already.
// - The Hips fly in from the group's far side, away from home, as in the airmobile drop; the
//   trucks drive the road in from the north at convoy speed. Both arrive when the clock (raid.ts
//   `raidClock`) runs out: from as far as that takes them, or from the map's edge or the road's
//   start, where they load up first (the Hips on the ground) and set off in time. The Hips sit
//   UNLOAD seconds by the group, then fly home; the trucks park.
// - Each carrier that delivers brings back its share of the dead (the dead at the call, over the
//   carriers). Every carrier destroyed first, or the group beaten first: beaten.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { addUnit, flyLeg, HIP_AGL, HIP_SPEED, insideFor, legLeft, liftOff, UNLOAD, type HipFlight } from './airmobile';
import { armedForTrucks, COLUMN_GAP, COLUMN_SPEED } from './digin';
import { pointAt, routeFromNorth, type Path } from './drive';
import { createThreatStates } from './enemy';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { objectiveDone } from './mission';
import { armedForHinds, RAID_FAR, RAID_NEAR, raidClock, routeClear } from './raid';
import { REGION } from './region';
import { gridRef, type World, type XZ } from './terrain';
import { driveOn, newJam, placeAt, routeCut, type Jam } from './traffic';
import { UNIT_TYPES, type Unit } from './units';

/** A group with this many of its ground units destroyed is worth resupplying. */
export const SUPPLY_LOSSES = 2;
export const SUPPLY_HIPS = 2;
export const SUPPLY_TRUCKS = 3;
/** The Hips set down this far short of the group, side by side this far apart; the trucks park this short of it, metres. */
export const HIP_SHORT = 150;
const HIP_APART = 100;
const PARK_SHORT = 100;
/** HQ calls the carriers' time left at these seconds. */
const CALLS = [120, 60];

/** `turned`: the trucks turned back at a bridge down (PLAN.md 24.6): nothing delivered, no bonus. */
export type SupplyState = 'none' | 'pending' | 'on' | 'beaten' | 'delivered' | 'dropped' | 'turned';
export type Carrier = 'hips' | 'trucks';

export interface Supply extends FlashTimer {
  state: SupplyState;
  carrier: Carrier;
  /** The group it is for, its label and grid, and where it stands. */
  to: number;
  label: string;
  grid: string;
  at: XZ;
  /** The carriers' unit ids and their own group. */
  ids: number[];
  group: number;
  /** The Hips' flights; the trucks' road and the lead's metres along it, and where they stop. */
  hips: HipFlight[];
  path: Path;
  s: number;
  end: number;
  /** Seconds the carriers still load where they start before setting off. */
  wait: number;
  /** Carriers that delivered, units each brings back, and how many came back in all. */
  delivered: number;
  quota: number;
  back: number;
  clock: number;
  calls: number;
  /** The trucks held at a bridge down (traffic.ts). */
  jam?: Jam;
}

/** Decided at take-off: `on` when the flight's flash traffic is the supply run (flash.ts), and when. */
export function createSupply(seed: number, on: boolean): Supply {
  return {
    ...flashTimer(seed), state: on ? 'pending' : 'none', carrier: 'trucks', to: -1, label: '', grid: '', at: [0, 0], ids: [], group: -1,
    hips: [], path: { pts: [], at: [], length: 0 }, s: 0, end: 0, wait: 0, delivered: 0, quota: 0, back: 0, clock: 0, calls: 0,
  };
}

/** A group's dead that can come back: on the ground, not a post or an umbrella, not brought in by a convoy. */
const deadOf = (c: Combat, g: number) => c.units.filter((u) => u.group === g && u.enemy && !u.alive && !u.air && !u.post && !u.umbrella && !u.convoy);

/** Carriers you are armed for here: Hips only where the enemy has helicopters. */
export function carriersFor(c: Combat): Carrier[] {
  return [...(REGION.hinds > 0 && armedForHinds(c) ? ['hips' as const] : []), ...(armedForTrucks(c) ? ['trucks' as const] : [])];
}

export interface SupplyPlace {
  to: number;
  at: XZ;
  /** The clock: the carriers arrive when it runs out. */
  clock: number;
  /** Hips: where they start, and seconds loading there first. */
  hipFrom: XZ;
  hipWait: number;
  /** Trucks: the road, the lead's start along it, and seconds loading there first. */
  path: Path;
  s: number;
  /** A bridge down on the trucks' road (PLAN.md 24.6): only the Hips can go. */
  cut: boolean;
  truckWait: number;
}

/** The group to resupply for the helicopter at (x, z), and how each kind of carrier would come. Null: none. */
export function supplyPlace(c: Combat, world: World, x: number, z: number): SupplyPlace | null {
  const lost = new Map<number, number>();
  for (const u of c.units) {
    // yours or the wingman's: not the ground fight's, nor the other pilot's in co-op
    if (u.alive || !u.enemy || u.air || u.post || u.umbrella || u.convoy || u.killer === 'troops' || u.killer === 'mate') continue;
    lost.set(u.group, (lost.get(u.group) ?? 0) + 1);
  }
  const home = world.home;
  const groups = [...lost.entries()]
    .filter(([g, n]) => n >= SUPPLY_LOSSES && g !== c.convoy?.to && !objectiveDone(c, g))
    .map(([g, n]) => {
      const left = c.units.filter((u) => u.group === g && u.alive && !u.air);
      const at: XZ = [left.reduce((s, u) => s + u.x, 0) / left.length, left.reduce((s, u) => s + u.z, 0) / left.length];
      return { g, n, at, d: Math.hypot(at[0] - x, at[1] - z) };
    })
    .sort((a, b) => b.n - a.n || a.d - b.d);
  for (const { g, at, d } of groups) {
    if (d < RAID_NEAR || d > RAID_FAR) continue;
    if (!routeClear(c, x, z, at[0], at[1])) continue;
    const clock = raidClock(d);
    // the Hips from the group's far side, away from home: from the map's edge, they wait there first
    const hd = Math.hypot(at[0] - home.x, at[1] - home.z) || 1;
    const dir: XZ = [(at[0] - home.x) / hd, (at[1] - home.z) / hd];
    const fly = Math.min(clock, insideFor(at[0], at[1], dir) / HIP_SPEED);
    const hipFrom: XZ = [at[0] + dir[0] * HIP_SPEED * fly, at[1] + dir[1] * HIP_SPEED * fly];
    // the trucks down the road in from the north: from its start, they wait there first
    const path = routeFromNorth(world, at).path;
    const end = Math.max(0, path.length - PARK_SHORT);
    const drive = Math.min(clock, end / COLUMN_SPEED);
    const s = end - COLUMN_SPEED * drive;
    return { to: g, at, clock, hipFrom, hipWait: clock - fly, path, s, truckWait: clock - drive, cut: routeCut(world, path, s) };
  }
  return null;
}

const headingTo = (dx: number, dz: number) => Math.atan2(dx, -dz);

function launch(v: Supply, c: Combat, world: World, h: Heli, p: SupplyPlace, carrier: Carrier): FlashNews {
  v.state = 'on';
  v.carrier = carrier;
  v.to = p.to;
  const label = c.groups[p.to]?.label ?? 'GROUP';
  // "SUPPLIES TO THE SUPPLY" reads badly
  v.label = label === 'SUPPLY' ? 'SUPPLY DUMP' : label;
  v.grid = gridRef(p.at[0], p.at[1]);
  v.at = p.at;
  v.group = c.groups.length;
  const dead = deadOf(c, p.to).length;
  const n = carrier === 'hips' ? SUPPLY_HIPS : SUPPLY_TRUCKS;
  v.quota = Math.ceil(dead / n);
  let start: XZ;
  v.clock = p.clock;
  if (carrier === 'hips') {
    const from = p.hipFrom;
    v.wait = p.hipWait;
    start = from;
    const d = Math.hypot(from[0] - p.at[0], from[1] - p.at[1]) || 1;
    const ux = (from[0] - p.at[0]) / d, uz = (from[1] - p.at[1]) / d;
    v.hips = Array.from({ length: n }, (_, i) => {
      const off = (i - (n - 1) / 2) * HIP_APART;
      const a: XZ = [from[0] - uz * off, from[1] + ux * off];
      const b: XZ = [p.at[0] + ux * HIP_SHORT - uz * off, p.at[1] + uz * HIP_SHORT + ux * off];
      return { id: -1, from: a, to: b, s: 0, ground: 0, leg: 'in' as const, fromGround: v.wait > 0 };
    });
    c.groups.push({ id: v.group, x: from[0], z: from[1], label: 'SUPPLY' });
    v.ids = v.hips.map((f) => {
      const u = addUnit(c, world, 'hip', f.from[0], f.from[1], headingTo(-ux, -uz), v.group, v.wait > 0 ? 0 : HIP_AGL);
      // loading: on the ground until they set off
      if (v.wait > 0) u.air!.mode = 'wait';
      return (f.id = u.id);
    });
  } else {
    v.path = p.path;
    v.s = p.s;
    v.wait = p.truckWait;
    v.end = p.s + COLUMN_SPEED * (p.clock - p.truckWait);
    const q0 = pointAt(v.path, v.s);
    start = [q0.x, q0.z];
    c.groups.push({ id: v.group, x: q0.x, z: q0.z, label: 'SUPPLY' });
    v.ids = Array.from({ length: n }, (_, i) => {
      const q = pointAt(v.path, v.s - i * COLUMN_GAP);
      return addUnit(c, world, 'truck', q.x, q.z, q.heading, v.group).id;
    });
  }
  const dist = Math.hypot(p.at[0] - h.x, p.at[1] - h.z);
  const what = carrier === 'hips' ? `${n} HIPS FLYING SUPPLIES TO` : 'SUPPLY TRUCKS HEADING FOR';
  return {
    ...noNews(),
    radio: [`HQ: FLASH. ${what} THE ${v.label} YOU HIT AT ${v.grid}. ${clockFrom(h, p.at[0], p.at[1])} O'CLOCK ${Math.round(dist / 1000)} KM. INS SET`],
    marks: [{ x: start[0], z: start[1], kind: 'spotted', label: `SUPPLY FOR ${v.grid}` }],
    ins: [p.at[0], p.at[1]],
  };
}

/** One carrier gets its load to the group: its share of the dead back, as the convoy brings them (onpad.ts). */
function deliver(v: Supply, c: Combat, news: FlashNews) {
  v.delivered++;
  const dead = deadOf(c, v.to).slice(0, v.quota);
  for (const u of dead) {
    u.alive = true;
    u.hp = UNIT_TYPES[u.kind].hp;
    u.killer = undefined;
    u.downBy = undefined;
    u.downFrom = undefined;
    c.threats[u.id] = createThreatStates([u])[0];
  }
  if (dead.length) c.unitsVersion++;
  v.back += dead.length;
  if (v.state === 'on') {
    v.state = 'delivered';
    news.ins = 'restore';
  }
  if (dead.length) news.radio.push(`HQ: SUPPLIES DELIVERED. ${v.back} OF THE ${v.label} BACK IN ACTION`);
}

/** The carriers move `dt` seconds on: the Hips fly, sit, unload and go home; the trucks drive and park. */
function move(v: Supply, c: Combat, world: World, dt: number): FlashNews {
  const news = noNews();
  if (v.wait > 0) {
    v.wait -= dt;
    if (v.wait > 0) return news;
    // loaded: off they go, with what is left of the step
    dt = -v.wait;
    v.wait = 0;
    for (const f of v.hips) if (c.units[f.id].alive) c.units[f.id].air!.mode = 'lift';
  }
  if (v.carrier === 'hips') {
    for (const f of v.hips) {
      const u = c.units[f.id];
      if (!u.alive || f.leg === 'home') continue;
      if (f.leg === 'down') {
        f.ground += dt;
        if (f.ground < UNLOAD) continue;
        if (!objectiveDone(c, v.to)) deliver(v, c, news);
        liftOff(u, f);
        continue;
      }
      if (flyLeg(u, f, world, dt)) f.leg = f.leg === 'in' ? 'down' : 'home';
    }
    return news;
  }
  const jam = (v.jam ??= newJam());
  if (v.s >= v.end && !jam.back) return news;
  const trucks = v.ids.map((id) => c.units[id]);
  // halted while one is off to cover (react.ts), as the convoy
  if (trucks.some((u) => u.alive && c.react.moves.has(u.id))) return news;
  // held short of a bridge down; after a while they turn back (traffic.ts)
  const d = driveOn(world, v.path, v.s, trucks.length, COLUMN_GAP, Math.min(v.end - v.s, COLUMN_SPEED * dt), dt, jam, true);
  v.s = d.s;
  trucks.forEach((u, i) => {
    if (!u.alive) return;
    const q = placeAt(world, v.path, d.pos[i], !!jam.back);
    u.x = q.x;
    u.z = q.z;
    u.y = q.y;
    u.heading = q.heading;
  });
  if (d.turned && v.state === 'on') {
    v.state = 'turned';
    news.radio.push('HQ: SUPPLY TRUCKS TURNED BACK AT THE RIVER');
    news.ins = 'restore';
  }
  if (!jam.back && v.s >= v.end && !objectiveDone(c, v.to)) for (const u of trucks) if (u.alive) deliver(v, c, news);
  return news;
}

/** Carriers still to deliver: alive, and on their way in (or unloading). */
function coming(v: Supply, c: Combat): Unit[] {
  if (v.carrier === 'hips') return v.hips.filter((f) => c.units[f.id].alive && (f.leg === 'in' || f.leg === 'down')).map((f) => c.units[f.id]);
  return v.s < v.end ? v.ids.map((id) => c.units[id]).filter((u) => u.alive) : [];
}

/** How it stands after the carriers' step: beaten, or still on (delivered is set as it happens). */
function settle(v: Supply, c: Combat, news: FlashNews): FlashNews {
  if (v.state !== 'on') return news;
  // every carrier down before one got through, or nothing left there to resupply
  if (!coming(v, c).length || objectiveDone(c, v.to)) {
    v.state = 'beaten';
    news.radio.push('HQ: SUPPLY RUN STOPPED. GOOD WORK');
    news.ins = 'restore';
  }
  return news;
}

/**
 * One step of the supply run. `fuel` is the share of a full load left; `allowed` is false in
 * training and co-op. The Hips fly on home after it is settled.
 */
export function stepSupply(v: Supply, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): FlashNews {
  if (v.state === 'pending') {
    if (!allowed) return noNews();
    const step = flashStep(v, c, h, fuel, dt);
    if (step === 'drop') v.state = 'dropped';
    if (step !== 'try') return noNews();
    const carriers = carriersFor(c);
    if (!carriers.length) return noNews();
    const p = supplyPlace(c, world, h.x, h.z);
    if (!p) return noNews();
    // the trucks can't get there over a bridge down: the Hips, if you are armed for them
    const can = p.cut ? carriers.filter((k) => k === 'hips') : carriers;
    if (!can.length) return noNews();
    // what you are armed for; half and half when both
    return launch(v, c, world, h, p, can.length > 1 && c.rand() < 0.5 ? can[1] : can[0]);
  }
  if (!v.ids.length) return noNews();
  const news = settle(v, c, move(v, c, world, dt));
  if (v.state !== 'on') return news;
  const left = v.wait + (v.carrier === 'hips'
    ? Math.min(...v.hips.filter((f) => f.leg === 'in' && c.units[f.id].alive).map(legLeft))
    : (v.end - v.s) / COLUMN_SPEED);
  if (v.calls < CALLS.length && left <= CALLS[v.calls]) {
    // a call skipped by a short clock is not made late
    while (v.calls < CALLS.length && left <= CALLS[v.calls]) v.calls++;
    const n = Math.max(1, Math.round(left / 60));
    news.radio.push(`HQ: SUPPLIES ${n} MINUTE${n === 1 ? '' : 'S'} FROM ${v.grid}`);
  }
  return news;
}

/** Time on the ground (rearm, repair): the carriers go on for `seconds`, and deliver. */
export function supplyPass(v: Supply, c: Combat, world: World, seconds: number): FlashNews {
  if (!v.ids.length) return noNews();
  let news = noNews();
  for (let t = 0; t < seconds; t += 1) {
    const n = move(v, c, world, Math.min(1, seconds - t));
    news = { ...news, radio: [...news.radio, ...n.radio], ins: n.ins ?? news.ins };
  }
  return settle(v, c, news);
}
