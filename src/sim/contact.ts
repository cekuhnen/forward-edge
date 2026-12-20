// Flash traffic (PLAN.md section 18.5): troops in contact. An armour push on one of our own
// positions (troops.ts), out of the enemy's ground in front of it. The position fights back, but
// left alone it is outnumbered: tanks and BMPs on the move against a line dug in.
//
// - HQ calls it as it calls the others (flash.ts): due, airborne, unseen, fuelled, and here armed
//   with Hellfires or rockets (tanks).
// - Where: a position of ours with two or more units standing, in reach and with a clear route
//   (raid.ts rules); the nearest. Not while the mission's own TROOPS IN CONTACT is on.
// - The attackers form up in the enemy's ground in front of it, out of its sight if they can, as
//   far out as the clock (raid.ts `raidClock`, from your distance) lets them drive at assault
//   speed, nearer and faster on a short clock. The ground fight (troops.ts) moves them and fights.
// - Half of them destroyed: the rest pull back. With you (or the wingman) in it, beaten, the
//   QUICK REACTION bonus; if the position did it alone, held, no bonus.
// - On the position first: overrun. Whatever stands of it is cut down, and the war takes the zone
//   strength it stood for (troops.ts `troopChange`).
//
// Pure simulation: no three.js, no DOM.

import { killUnit, lineOfSight, type Combat } from './combat';
import { createThreatStates } from './enemy';
import { clockFrom, flashStep, flashTimer, noNews, type FlashNews, type FlashTimer } from './flash';
import type { Heli } from './flight';
import { REGION, type RegionId } from './region';
import { RAID_FAR, RAID_NEAR, raidClock, routeClear } from './raid';
import { terrainHeight, type World, type XZ } from './terrain';
import { ASSAULT_SPEED, parkable, STOP_SHORT, type Assault } from './troops';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { zoneAt } from './war';

/** The attackers, by region: fewer than the mission's push, more than a position alone can hold. */
export const CONTACT_KINDS: Record<RegionId, UnitKind[]> = {
  europe: ['tank', 'tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp'],
  mideast: ['tank', 'tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp'],
  seasia: ['tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp'],
  camerica: ['tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp'],
};
/** They form up this far in front of the position, metres: the clock at assault speed, within these. */
export const OUT_MIN = 1500;
export const OUT_MAX = 2700;
/** Their line's spacing, metres, and on the position. */
const GAP = 70;
const GAP_ON = 40;
/** A position with fewer standing than this is not worth the call. */
export const POSITION_MIN = 2;
/** The position calls the attackers' time left at these seconds. */
const CALLS = [120, 60];
const CALLSIGNS = ['HAMMER', 'LANCER', 'VIKING', 'SPARTAN', 'TALON', 'RANGER'];

export type ContactState = 'none' | 'pending' | 'on' | 'beaten' | 'held' | 'overrun' | 'dropped';

export interface Contact extends FlashTimer {
  state: ContactState;
  /** The position's group (troops.ts OUR_GROUP + zone), its call sign, its zone's name and where it stands. */
  position: number;
  callsign: string;
  name: string;
  /** "ON HILL 412" or "AT KRANZBACH". */
  on: string;
  at: XZ;
  /** The attackers' group and unit ids. */
  group: number;
  ids: number[];
  clock: number;
  calls: number;
}

/** Decided at take-off: `on` when the flight's flash traffic is troops in contact (flash.ts), and when. */
export function createContact(seed: number, on: boolean): Contact {
  return {
    ...flashTimer(seed), state: on ? 'pending' : 'none', position: -1, callsign: '', name: '', on: '', at: [0, 0], group: -1, ids: [], clock: 0, calls: 0,
  };
}

/** Something to kill tanks with. */
export function armedForArmor(c: Combat): boolean {
  return c.stores.hellfire > 0 || c.stores.rockets > 0;
}

/** Our positions as they stand: each one's units still alive, by group. */
function standing(c: Combat): Map<number, Unit[]> {
  const out = new Map<number, Unit[]>();
  for (const u of c.units) {
    if (!u.alive || u.troop?.role !== 'hold') continue;
    const list = out.get(u.group);
    if (list) list.push(u);
    else out.set(u.group, [u]);
  }
  return out;
}

export interface ContactPlace {
  position: number;
  zone: number;
  /** The position's middle, and where the attackers form up. */
  x: number;
  z: number;
  from: XZ;
  clock: number;
  speed: number;
}

/** A position to attack, for the helicopter at (x, z), and where the attack comes from. Null: none. */
export function contactPlace(c: Combat, world: World, x: number, z: number): ContactPlace | null {
  const war = world.war;
  if (!war || c.troops.assault) return null;
  let best: ContactPlace | null = null;
  let bestD = Infinity;
  for (const [position, units] of standing(c)) {
    if (units.length < POSITION_MIN) continue;
    const px = units.reduce((s, u) => s + u.x, 0) / units.length, pz = units.reduce((s, u) => s + u.z, 0) / units.length;
    const d = Math.hypot(px - x, pz - z);
    if (d < RAID_NEAR || d > RAID_FAR || d >= bestD) continue;
    if (!routeClear(c, x, z, px, pz)) continue;
    const want = raidClock(d);
    const out = Math.max(OUT_MIN, Math.min(OUT_MAX, ASSAULT_SPEED * want));
    // in front, on open ground in the enemy's ground, out of the position's sight if it can
    const eye: [number, number, number] = [px, terrainHeight(world, px, pz) + 3, pz];
    let from: XZ | null = null;
    for (const turn of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6]) {
      const hd = units[0].heading + turn;
      const fx = px + Math.sin(hd) * out, fz = pz - Math.cos(hd) * out;
      if (!parkable(world, fx, fz) || war.zones[zoneAt(war.layout, fx, fz)].owner === 'us') continue;
      from ??= [fx, fz];
      if (!lineOfSight(world, eye, [fx, terrainHeight(world, fx, fz) + 2, fz])) {
        from = [fx, fz];
        break;
      }
    }
    if (!from) continue;
    best = { position, zone: units[0].troop!.zone, x: px, z: pz, from, clock: want, speed: (out - STOP_SHORT) / want };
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

const headingTo = (dx: number, dz: number) => Math.atan2(dx, -dz);

function launch(k: Contact, c: Combat, world: World, h: Heli, p: ContactPlace): FlashNews {
  const zone = world.war!.layout.zones[p.zone];
  k.state = 'on';
  k.position = p.position;
  k.callsign = CALLSIGNS[Math.floor(c.rand() * CALLSIGNS.length)];
  k.name = zone.name;
  k.on = `${zone.kind === 'hill' || zone.kind === 'point' ? 'ON' : 'AT'} ${zone.name}`;
  k.at = [p.x, p.z];
  k.clock = p.clock;
  k.group = c.groups.length;
  c.groups.push({ id: k.group, x: p.from[0], z: p.from[1], label: 'ARMOR' });
  // a line abreast, facing the position; on it, closer together
  const facing = headingTo(p.x - p.from[0], p.z - p.from[1]);
  const rx = Math.cos(facing), rz = Math.sin(facing);
  const kinds = CONTACT_KINDS[REGION.id];
  const off = (i: number, gap: number) => (i - (kinds.length - 1) / 2) * gap;
  const from: XZ[] = kinds.map((_, i) => [p.from[0] + rx * off(i, GAP), p.from[1] + rz * off(i, GAP)]);
  k.ids = kinds.map((kind, i) => addUnit(c, world, kind, from[i][0], from[i][1], facing, k.group).id);
  const a: Assault = {
    group: k.group, ids: k.ids, from, to: kinds.map((_, i) => [p.x + rx * off(i, GAP_ON), p.z + rz * off(i, GAP_ON)]),
    speed: p.speed, state: 'move', startAt: 0, x: p.x, z: p.z, callsign: k.callsign, dest: zone.name,
  };
  c.troops.assault = a;
  const dist = Math.hypot(p.x - h.x, p.z - h.z);
  return {
    ...noNews(),
    radio: [`HQ: FLASH. TROOPS IN CONTACT ${k.on}. ENEMY ARMOR ATTACKING. ${clockFrom(h, p.x, p.z)} O'CLOCK ${Math.round(dist / 1000)} KM. INS SET`],
    marks: [{ x: p.from[0], z: p.from[1], kind: 'spotted', label: `ARMOR ON ${k.callsign}` }],
    ins: [p.x, p.z],
  };
}

/** The flash's assault, while it is still the battle's. */
const assaultOf = (k: Contact, c: Combat): Assault | null => (c.troops.assault?.group === k.group ? c.troops.assault : null);

/** The attackers pulled back: beaten if you or the wingman had a hand in it, else the position held alone. */
function pulledBack(k: Contact, c: Combat): FlashNews {
  const yours = k.ids.some((id) => !c.units[id].alive && c.units[id].killer !== 'troops');
  k.state = yours ? 'beaten' : 'held';
  return { ...noNews(), radio: [yours ? `HQ: ATTACK ON ${k.callsign} BEATEN OFF. GOOD WORK` : `HQ: ${k.callsign} HELD ON THEIR OWN`], ins: 'restore' };
}

/** On the position first: whatever stands of it is cut down. The attackers stay on it as an ordinary group. */
function overrun(k: Contact, c: Combat, said: boolean): FlashNews {
  k.state = 'overrun';
  for (const u of c.units) if (u.alive && u.group === k.position && u.troop) killUnit(c, u, 'troops');
  if (assaultOf(k, c)) c.troops.assault = null;
  c.groups[k.group].label = 'ARMOR';
  [c.groups[k.group].x, c.groups[k.group].z] = k.at;
  return {
    ...noNews(),
    radio: [...(said ? [] : [`${k.callsign}: WE'RE BEING OVERRUN`]), `HQ: WE'VE LOST ${k.callsign} ${k.on}`],
    marks: [{ x: k.at[0], z: k.at[1], kind: 'hit', label: `${k.callsign} OVERRUN` }],
    ins: 'restore',
  };
}

/** The attackers' middle and seconds to the position, from those left. */
function timeLeft(k: Contact, c: Combat, a: Assault): number {
  const left = k.ids.map((id) => c.units[id]).filter((u) => u.alive);
  if (!left.length) return Infinity;
  const x = left.reduce((s, u) => s + u.x, 0) / left.length, z = left.reduce((s, u) => s + u.z, 0) / left.length;
  return Math.max(0, Math.hypot(x - k.at[0], z - k.at[1]) - STOP_SHORT) / a.speed;
}

/** What the battle did to it this step: pulled back, on the position, or the position gone. */
function settle(k: Contact, c: Combat, said: boolean): FlashNews | null {
  const a = assaultOf(k, c);
  if (!a) return null;
  if (a.state === 'back') return pulledBack(k, c);
  if (a.state === 'arrived') return overrun(k, c, said);
  // nobody left on the position: nothing to save
  if (!c.units.some((u) => u.alive && u.group === k.position && u.troop)) return overrun(k, c, true);
  return null;
}

/**
 * One step of troops in contact, after the battle's (the ground fight moves the attackers).
 * `fuel` is the share of a full load left; `allowed` is false in training and co-op.
 */
export function stepContact(k: Contact, c: Combat, world: World, h: Heli, fuel: number, dt: number, allowed = true): FlashNews {
  const news = noNews();
  if (k.state === 'pending') {
    if (!allowed) return news;
    const step = flashStep(k, c, h, fuel, dt);
    if (step === 'drop') k.state = 'dropped';
    if (step !== 'try' || !armedForArmor(c)) return news;
    const place = contactPlace(c, world, h.x, h.z);
    return place ? launch(k, c, world, h, place) : news;
  }
  if (k.state !== 'on') return news;
  const done = settle(k, c, true);
  if (done) return done;
  const a = assaultOf(k, c)!;
  const left = timeLeft(k, c, a);
  if (k.calls < CALLS.length && left <= CALLS[k.calls]) {
    // a call skipped by a short clock is not made late
    while (k.calls < CALLS.length && left <= CALLS[k.calls]) k.calls++;
    const m = Math.max(1, Math.round(left / 60));
    news.radio.push(`${k.callsign}: ENEMY ARMOR ${m} MINUTE${m === 1 ? '' : 'S'} OUT. WE NEED YOU`);
  }
  return news;
}

/**
 * Time on the ground (rearm, repair): the attackers drive on for `seconds`, the fight held off
 * meanwhile; on the position by then, it is overrun.
 */
export function contactPass(k: Contact, c: Combat, world: World, seconds: number): FlashNews {
  if (k.state !== 'on') return noNews();
  const done = settle(k, c, false);
  if (done) return done;
  const a = assaultOf(k, c)!;
  if (timeLeft(k, c, a) <= seconds) return overrun(k, c, false);
  k.ids.forEach((id, i) => {
    const u = c.units[id];
    if (!u.alive || u.immobile) return;
    // a blinded tank backs off to where the assault set out from
    const [gx, gz] = u.blind ? a.from[i] : a.to[i];
    const dx = gx - u.x, dz = gz - u.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return;
    const step = Math.min(d, a.speed * seconds);
    u.x += (dx / d) * step;
    u.z += (dz / d) * step;
    u.y = terrainHeight(world, u.x, u.z);
    u.heading = headingTo(dx, dz);
  });
  return noNews();
}
