// The enemy uses your time on the ground (PLAN.md 17.1). Rearming, refuelling and repairs take
// minutes on the mission clock, and the enemy does something with them, more the harder you hit
// it and the more it saw of you:
//
// - Groups that lost units move: the survivors drive 400 to 1200 m to new cover out of sight of
//   where they last saw you (air defence always, the rest about 60% of the time). You are on the
//   ground and can't see, so they are simply put there. Stored targets that moved go stale: their
//   marks stay where they were, and a Hellfire fired at one flies there.
// - Air defence moves to your route: one SA-9 or ZSU of a group you have not touched moves (up to
//   2 km) to cover the place where you were seen most.
// - A convoy comes: after three or more losses, trucks with a BTR set off from the north edge along
//   a road toward the worst-hit group. It drives in the open in flight too; when it arrives, the
//   group's dead come back in proportion to the trucks that made it. Destroyed on the way, nothing.
// - Hinds come looking: if you were seen not long before you landed and near the base, up to two
//   Hinds wait outside the base's cover for you to take off again.
//
// Short stays do less: everything scales with the time on the ground up to FULL_MINUTES, and the
// air defence only moves to your route on a full rearm or a repair. Not in co-op (each pilot keeps
// its own clock there).
//
// Pure simulation: no three.js, no DOM.

import { lineOfSight, unitCentre, type Combat } from './combat';
import { pointAt, routeFromNorth, type Path } from './drive';
import { BASE_COVER, createThreatStates } from './enemy';
import type { FlightLog } from './flightlog';
import { enemySide } from './war';
import { objectiveDone } from './mission';
import { driveOn, newJam, placeAt, routeCut, type Jam } from './traffic';
import { onLowland, terrainHeight, type World, type XZ } from './terrain';
import { THREATS, UNIT_TYPES, type Unit, type UnitKind } from './units';
import type { Vec3 } from './vec';

/** A quick turn-round: half the missiles and rockets, minutes. */
export const HOT_REARM_MINUTES = 3;
/** The enemy gets its full turn from this long on the ground, minutes. */
export const FULL_MINUTES = 6;
/** Survivors of a hit group move this far, metres. */
export const RELOCATE_NEAR = 400;
export const RELOCATE_FAR = 1200;
/** Chance a survivor moves (on a full turn): air defence always, the rest less. */
const MOVE_CHANCE: Partial<Record<UnitKind, number>> = { sa9: 1, zsu: 1, s60: 0.6, tank: 0.6, bmp: 0.6, btr: 0.6, truck: 0.6, infantry: 0.6 };
/** A stored target this far from where it was stored has moved: its mark is stale, metres. */
export const STALE_AFTER = 60;
/** Air defence moves at most this far from its group to cover your route, metres. */
export const RESTAGE_REACH = 2000;
/** ...and only from a group whose centre is within this of the place you were seen most. */
const RESTAGE_FROM = 6000;
/** Sightings this close together count as the same place, metres. */
const SIGHTING_CLUSTER = 1500;
/** Losses that bring a convoy. */
export const CONVOY_LOSSES = 3;
/** Convoy speed, m/s (about 25 km/h), and the gap between its vehicles, metres. */
export const CONVOY_SPEED = 7;
export const CONVOY_GAP = 40;
const CONVOY_KINDS: UnitKind[] = ['btr', 'truck', 'truck', 'truck'];
/** Hinds come looking if you were last seen within this of the base you landed at, metres... */
export const HIND_CALL = 6000;
/** ...and within this long before you landed, seconds. */
const HIND_RECENT = 600;
/** They wait this much farther out than the base's air defence reaches (BASE_COVER), metres. */
export const HIND_OUTSIDE = 1000;

/** Where the helicopter was when an enemy unit first saw it. */
export interface Sighting {
  t: number;
  x: number;
  z: number;
  agl: number;
}

/** A reinforcement convoy on its way to a group. */
export interface Convoy {
  path: Path;
  /** Metres along the path of the lead vehicle. */
  s: number;
  /** Unit ids, lead first. */
  ids: number[];
  /** The group it reinforces, and its own group (for alarms when it is hit). */
  to: number;
  own: number;
  /** It came along a road (else straight across country). */
  road: boolean;
  /** Done: arrived, destroyed, or turned back at a bridge down and gone home. */
  over: boolean;
  /** Held at a bridge down (traffic.ts, PLAN.md 24.6): it waits, then turns back. */
  jam?: Jam;
}

export interface PadTurn {
  minutes: number;
  sightings: Sighting[];
  /** Where you are on the ground, and the base's name for the radio. */
  at: XZ;
  base: string;
  /** Mission clock now (when you landed), seconds. */
  now: number;
}

export interface PadReport {
  /** Units of hit groups that moved. */
  moved: number;
  /** Stored targets that are stale now. */
  stale: number;
  /** An air defence unit moved to cover your route. */
  restaged: boolean;
  convoy: 'new' | 'driving' | 'arrived' | 'lost' | null;
  /** Units brought back by a convoy that arrived while you waited. */
  back: number;
  hinds: number;
  /** One line from HQ for the landed page and the radio, or ''. */
  intel: string;
}

/** Where you were each time an enemy unit first saw you, from the flight log. */
export function sightingsOf(log: FlightLog): Sighting[] {
  const out: Sighting[] = [];
  let i = 0;
  for (const m of log.marks) {
    if (m.kind !== 'spotted') continue;
    // the track is in time order, and so are the marks
    while (i + 1 < log.track.length && Math.abs(log.track[i + 1].t - m.t) <= Math.abs(log.track[i].t - m.t)) i++;
    const p = log.track[i];
    if (p) out.push({ t: m.t, x: p.x, z: p.z, agl: p.agl });
  }
  return out;
}

const ground = (u: Unit) => !u.air && !u.post && u.kind !== 'bunker' && u.kind !== 'vulcan';

/** Groups that lost ground units (the convoy aside). */
function hitGroups(c: Combat): Map<number, number> {
  const lost = new Map<number, number>();
  for (const u of c.units) {
    if (u.alive || u.air || !u.enemy || u.convoy) continue;
    lost.set(u.group, (lost.get(u.group) ?? 0) + 1);
  }
  return lost;
}

/** The helicopter as seen at a sighting: a little above the ground. */
function seenAt(world: World, s: Sighting): Vec3 {
  return [s.x, terrainHeight(world, s.x, s.z) + Math.max(5, s.agl), s.z];
}

/** On the enemy's side of the front, and clear of our bases. */
function enemyGround(world: World, x: number, z: number): boolean {
  if (!enemySide(world, x, z)) return false;
  if (world.bases.some((b) => b.friendly && Math.hypot(x - b.x, z - b.z) < (b.forward ? 2000 : 4000))) return false;
  return onLowland(world, x, z) && Number.isFinite(terrainHeight(world, x, z));
}

function place(c: Combat, world: World, u: Unit, x: number, z: number, heading: number) {
  u.x = x;
  u.z = z;
  u.y = terrainHeight(world, x, z) + (u.air ? 15 : 0);
  u.heading = heading;
  c.react.moves.delete(u.id);
  const t = c.threats[u.id];
  if (t) {
    t.track = 0;
    t.seen = false;
  }
}

/** Time passes: reactions under way finish (units back where they stood), alarms and smoke are over. */
function settle(c: Combat, world: World) {
  for (const [id, mv] of c.react.moves) {
    const u = c.units[id];
    if (u?.alive) {
      u.x = mv.homeX;
      u.z = mv.homeZ;
      u.y = terrainHeight(world, u.x, u.z);
      u.heading = mv.homeHeading;
    }
  }
  c.react.moves.clear();
  c.react.groups.clear();
  c.react.searches?.clear();
  c.alerted = [];
  world.smoke = [];
  c.react.smoke = [];
  if (c.react.pendingSmoke) c.react.pendingSmoke = [];
}

/** Survivors of the groups you hit drive off to new cover, out of sight of where they last saw you. */
function relocate(c: Combat, world: World, turn: PadTurn, f: number): number {
  const last = turn.sightings[turn.sightings.length - 1];
  let moved = 0;
  for (const g of hitGroups(c).keys()) {
    const movers = c.units.filter((u) => u.group === g && u.alive && u.enemy && ground(u) && !u.convoy && !u.immobile && c.rand() < (MOVE_CHANCE[u.kind] ?? 0) * f);
    if (!movers.length) continue;
    const cx = movers.reduce((a, u) => a + u.x, 0) / movers.length;
    const cz = movers.reduce((a, u) => a + u.z, 0) / movers.length;
    // where they think you were: their own alarm's guess, else the last place you were seen
    const from: Vec3 | null = c.react.groups.get(g)?.from ?? (last ? seenAt(world, last) : null);
    let best: XZ | null = null;
    let bestScore = -Infinity;
    const start = c.rand() * Math.PI * 2;
    for (let i = 0; i < 16; i++) {
      const a = start + (i / 16) * Math.PI * 2;
      for (const d of [RELOCATE_NEAR, 700, 1000, RELOCATE_FAR]) {
        const x = cx + Math.sin(a) * d, z = cz - Math.cos(a) * d;
        if (!enemyGround(world, x, z) || !onLowland(world, x + 60, z) || !onLowland(world, x - 60, z)) continue;
        const y = terrainHeight(world, x, z);
        const hidden = from ? !lineOfSight(world, from, [x, y + 2.5, z]) : false;
        const away = from ? Math.hypot(x - from[0], z - from[2]) : -z;
        const score = (hidden ? 10000 : 0) + away * 0.5 - d * 0.3 + c.rand() * 50;
        if (score > bestScore) {
          bestScore = score;
          best = [x, z];
        }
      }
    }
    if (!best) continue;
    const facing = from ? Math.atan2(from[0] - best[0], -(from[2] - best[1])) : c.rand() * Math.PI * 2;
    for (const u of movers) {
      // the same spacing as before, a little closer
      let x = best[0] + (u.x - cx) * 0.7, z = best[1] + (u.z - cz) * 0.7;
      if (u.kind !== 'infantry' && !onLowland(world, x, z)) {
        x = best[0];
        z = best[1];
      }
      place(c, world, u, x, z, facing + (c.rand() - 0.5) * 0.8);
      moved++;
    }
  }
  return moved;
}

/** Stored targets whose unit is no longer where it was stored: stale marks. */
function markStale(c: Combat): number {
  let n = 0;
  for (const e of c.stored) {
    const u = c.units[e.id];
    const p = unitCentre(u);
    if (Math.hypot(p[0] - e.p[0], p[2] - e.p[2]) > STALE_AFTER) e.stale = true;
    if (e.stale) n++;
  }
  return n;
}

/** The place you were seen most: the sighting with the most others near it (the latest on a tie). */
export function busiestSighting(sightings: Sighting[]): Sighting | null {
  let best: Sighting | null = null;
  let most = -1;
  for (const s of sightings) {
    const n = sightings.filter((o) => Math.hypot(o.x - s.x, o.z - s.z) < SIGHTING_CLUSTER).length;
    if (n >= most) {
      most = n;
      best = s;
    }
  }
  return best;
}

/** One SA-9 or ZSU from a group you have not touched moves to cover the place you were seen most. */
function restage(c: Combat, world: World, turn: PadTurn, lost: Map<number, number>): boolean {
  if (turn.sightings.length < 2) return false;
  const p = busiestSighting(turn.sightings)!;
  const eye = seenAt(world, p);
  const centre = (g: number): XZ => {
    const us = c.units.filter((u) => u.group === g && u.alive && !u.air);
    return [us.reduce((a, u) => a + u.x, 0) / us.length, us.reduce((a, u) => a + u.z, 0) / us.length];
  };
  const pick = c.units
    .filter((u) => u.alive && u.enemy && !u.air && !u.convoy && (u.kind === 'sa9' || u.kind === 'zsu') && !lost.has(u.group))
    .map((u) => ({ u, g: centre(u.group) }))
    .filter(({ g }) => Math.hypot(g[0] - p.x, g[1] - p.z) < RESTAGE_FROM)
    .sort((a, b) => Math.hypot(a.g[0] - p.x, a.g[1] - p.z) - Math.hypot(b.g[0] - p.x, b.g[1] - p.z))[0];
  if (!pick) return false;
  const reach = Math.min(3000, (THREATS[pick.u.kind]?.range ?? 2500) - 400);
  let best: XZ | null = null;
  let bestScore = Infinity;
  for (const d of [400, 800, 1200, 1600, RESTAGE_REACH]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const x = pick.g[0] + Math.sin(a) * d, z = pick.g[1] - Math.cos(a) * d;
      const toP = Math.hypot(x - p.x, z - p.z);
      if (toP < 800 || toP > reach || !enemyGround(world, x, z)) continue;
      if (!lineOfSight(world, [x, terrainHeight(world, x, z) + 3, z], eye)) continue;
      // as little a move as will do; nearer your route on a tie
      const score = d * 10 + toP * 0.01;
      if (score < bestScore) {
        bestScore = score;
        best = [x, z];
      }
    }
  }
  if (!best) return false;
  place(c, world, pick.u, best[0], best[1], Math.atan2(p.x - best[0], -(p.z - best[1])));
  return true;
}

/** Put a new enemy unit into the battle, with its threat state and line of sight. */
function addUnit(c: Combat, world: World, kind: UnitKind, x: number, z: number, heading: number, group: number): Unit {
  const u: Unit = { id: c.units.length, kind, x, y: terrainHeight(world, x, z), z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, convoy: true };
  c.units.push(u);
  c.threats.push(createThreatStates([u])[0]);
  c.los.push(false);
  c.unitsVersion++;
  return u;
}

/** A convoy sets off from the north edge for the worst-hit group not yet beaten. */
function sendConvoy(c: Combat, world: World, lost: Map<number, number>): boolean {
  const total = [...lost.values()].reduce((a, n) => a + n, 0);
  if (total < CONVOY_LOSSES) return false;
  const to = [...lost.entries()].filter(([g]) => !objectiveDone(c, g)).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (to === undefined) return false;
  const us = c.units.filter((u) => u.group === to && !u.air);
  const dest: XZ = [us.reduce((a, u) => a + u.x, 0) / us.length, us.reduce((a, u) => a + u.z, 0) / us.length];
  const { path, road } = routeFromNorth(world, dest);
  // a bridge down on the way, no pontoon: it can't get there (PLAN.md 24.6)
  if (routeCut(world, path)) return false;
  const own = c.groups.length;
  const start = pointAt(path, 0);
  c.groups.push({ id: own, x: start.x, z: start.z, label: 'CONVOY' });
  const s = (CONVOY_KINDS.length - 1) * CONVOY_GAP;
  const ids = CONVOY_KINDS.map((kind, i) => {
    const q = pointAt(path, s - i * CONVOY_GAP);
    return addUnit(c, world, kind, q.x, q.z, q.heading, own).id;
  });
  c.convoy = { path, s, ids, to, own, road, over: false };
  return true;
}

/**
 * The convoy drives on, unless one of its vehicles is off to cover (react.ts): then it waits.
 * On arrival the group it was sent to gets its dead back, in proportion to the trucks still
 * running, unless you have beaten that group by then. Returns how many came back.
 */
export function stepConvoy(c: Combat, world: World, dt: number): number {
  const v = c.convoy;
  if (!v || v.over) return 0;
  const vehicles = v.ids.map((id) => c.units[id]);
  if (vehicles.every((u) => !u.alive)) {
    v.over = true;
    return 0;
  }
  if (vehicles.some((u) => u.alive && c.react.moves.has(u.id))) return 0;
  // held short of a bridge down, bunched; after a while it turns back (traffic.ts)
  const jam = (v.jam ??= newJam());
  const d = driveOn(world, v.path, v.s, vehicles.length, CONVOY_GAP, CONVOY_SPEED * dt, dt, jam, true);
  v.s = d.s;
  vehicles.forEach((u, i) => {
    // an immobilized tank stays where it was stopped
    if (!u.alive || u.immobile) return;
    const q = placeAt(world, v.path, d.pos[i], !!jam.back);
    u.x = q.x;
    u.z = q.z;
    u.y = q.y;
    u.heading = q.heading;
  });
  // turned back: home along the road, and nothing for the group it was sent to
  if (jam.back) {
    if (d.pos.every((p) => p <= 0)) v.over = true;
    return 0;
  }
  if (v.s < v.path.length) return 0;
  v.over = true;
  if (objectiveDone(c, v.to)) return 0;
  const trucks = vehicles.filter((u) => u.kind === 'truck');
  const running = trucks.filter((u) => u.alive).length;
  const dead = c.units.filter((u) => u.group === v.to && !u.alive && !u.air && !u.post && !u.umbrella && !u.convoy);
  const n = trucks.length ? Math.round((dead.length * running) / trucks.length) : 0;
  for (const u of dead.slice(0, n)) {
    u.alive = true;
    u.hp = UNIT_TYPES[u.kind].hp;
    u.killer = undefined;
    const fresh = createThreatStates([u])[0];
    c.threats[u.id] = fresh;
  }
  if (n > 0) c.unitsVersion++;
  return n;
}

/** Up to two Hinds wait for you just outside the base's air defence, on the enemy's side. */
function sendHinds(c: Combat, world: World, turn: PadTurn, f: number): number {
  const last = turn.sightings[turn.sightings.length - 1];
  if (!last || turn.now - last.t > HIND_RECENT) return 0;
  if (Math.hypot(last.x - turn.at[0], last.z - turn.at[1]) > HIND_CALL) return 0;
  if (c.rand() >= f) return 0;
  const hinds = c.units
    .filter((u) => u.alive && u.kind === 'hind' && !u.air!.falling && (u.air!.mode === 'wait' || u.air!.mode === 'return' || u.air!.mode === 'search'))
    .sort((a, b) => Math.hypot(a.x - turn.at[0], a.z - turn.at[1]) - Math.hypot(b.x - turn.at[0], b.z - turn.at[1]))
    .slice(0, 2);
  let n = 0;
  for (const u of hinds) {
    for (let k = 0; k < 24; k++) {
      // toward the enemy (north), give or take 50 degrees, the second one a little apart
      const a = (c.rand() - 0.5) * (100 * Math.PI) / 180;
      // BASE_COVER is read here, not at load: enemy.ts and this file import each other through combat.ts
      const d = BASE_COVER + HIND_OUTSIDE + n * 300 + c.rand() * 400;
      const x = turn.at[0] + Math.sin(a) * d, z = turn.at[1] - Math.cos(a) * d;
      if (!onLowland(world, x, z)) continue;
      if (world.bases.some((b) => b.friendly && Math.hypot(x - b.x, z - b.z) < BASE_COVER + 200)) continue;
      place(c, world, u, x, z, Math.atan2(turn.at[0] - x, -(turn.at[1] - z)));
      u.air!.mode = 'wait';
      u.air!.modeTime = 0;
      u.air!.homeX = x;
      u.air!.homeZ = z;
      u.air!.vx = u.air!.vy = u.air!.vz = 0;
      n++;
      break;
    }
  }
  return n;
}

/** The enemy's turn while you are on the ground for `turn.minutes`. */
export function enemyTurn(c: Combat, world: World, turn: PadTurn): PadReport {
  const f = Math.min(1, turn.minutes / FULL_MINUTES);
  const lost = hitGroups(c);
  settle(c, world);
  const moved = relocate(c, world, turn, f);
  const stale = markStale(c);
  const restaged = f >= 1 && restage(c, world, turn, lost);
  const hinds = sendHinds(c, world, turn, f);
  let convoy: PadReport['convoy'] = null;
  if (!c.convoy && sendConvoy(c, world, lost)) convoy = 'new';
  else if (c.convoy && !c.convoy.over) convoy = 'driving';
  const back = convoy ? stepConvoy(c, world, turn.minutes * 60) : 0;
  if (convoy && c.convoy!.over) convoy = c.convoy!.ids.some((id) => c.units[id].alive) ? 'arrived' : 'lost';
  const road = c.convoy?.road;
  const intel = hinds > 0 ? `HQ: HINDS REPORTED NORTH OF ${turn.base}`
    : back > 0 ? 'HQ: ENEMY REINFORCEMENTS HAVE ARRIVED'
      : convoy === 'new' ? (road ? 'HQ: ENEMY TRAFFIC ON THE NORTH ROAD' : 'HQ: ENEMY TRAFFIC FROM THE NORTH')
        : moved > 0 ? 'HQ: ENEMY UNITS ON THE MOVE' : '';
  return { moved, stale, restaged, convoy, back, hinds, intel };
}

