// Our own troops (PLAN.md section 17.4): the positions that hold our zones, the battery behind
// them, and the columns the war's ground missions send.
//
// - Placement: in each of our zones on the border (up to POSITIONS of them), a line of vehicles
//   and infantry dug in 0.5 to 1.5 km back from the border, facing it, hull-down behind rising
//   ground where there is some. How many follows the zone's strength (war.ts): LINE_MAX at a
//   garrison's 7, fewer where it is weaker. Each stands for its share of the zone's strength, so
//   what survives is the zone's strength after the mission. A battery of M109s 3 to 5 km back.
// - Ground fighting, kept simple: every second each unit with a gun may fire at the nearest enemy
//   it can see in range, with a hit chance by weapon, target armour and range (tank on tank 8% a
//   second at 2 km). A unit standing still is seen only within SPOT_STILL; one that moves or
//   fires is seen as far as there is a line of sight. A hit destroys. Shots fly as tracers; a
//   miss throws up dust by the target.
// - Hinds: one that sees our troops give themselves away (moving, firing, or close) makes rocket
//   and gun runs on them when it has no helicopter to go for (enemy.ts), with its anti-tank
//   missiles for our armour while it has them, which it then goes for first. Ours fight back: the
//   infantry's Stingers (none in 1966) and the vehicles' 25 mm and .50 cal wear a Hind down.
// - The battery fires a barrage now and then on the enemy nearest our positions, clear of our
//   own troops and of you: earth thrown up, and a little damage.
// - The war's ground missions (planGround): SUPPORT THE ATTACK (our column drives into a
//   contested zone; an ambush waits on the way), TROOPS IN CONTACT (an enemy tank and BMP group
//   advances on one of our positions) and ESCORT (trucks from home to a forward base, past an
//   ambush and a Hind).
//
// Kills in the ground fight are nobody's score (killer 'troops'), but they count in the war.
// A co-op guest runs none of this: the host's battle sends the deaths across.
//
// Pure simulation: no three.js, no DOM.

import { spot } from './spotting';
import type { Combat } from './combat';
import { blast, killUnit, lineOfSight, unitCentre } from './combat';
import { makePath, pointAt, type Path } from './drive';
import type { Heli } from './flight';
import { gauss, rng } from './math';
import type { ExtraUnit } from './mission';
import { gunReach } from './redleg';
import { REGION, type RegionId } from './region';
import { mineHeld } from './mines';
import { gridRef, HALF, nearChannel, onLowland, terrainHeight, type World, type XZ } from './terrain';
import { armorOf, ATTACK_HELI, UNIT_TYPES, type Unit, type UnitGroup, type UnitKind } from './units';
import { bridgeName, zoneAt, type WarMap } from './war';
import { theirEnd } from './mission';
import { driveOn, newJam, placeAt, routeCut, type Jam } from './traffic';
import { enoughAcross, SEIZE_BEYOND, SEIZE_LATE, SEIZE_SAPPERS, stepSeize, sappersDown, type Seize, type SeizePlan } from './seize';
import { add, len, scale, sub, type Vec3 } from './vec';

// ---------------------------------------------------------------- what we field

/** Group ids of our own troops start here, clear of the enemy's (Combat.groups). */
export const OUR_GROUP = 1000;
/** The column of a ground mission, and the battery. */
export const COLUMN_GROUP = OUR_GROUP + 800;
const BATTERY_GROUP = OUR_GROUP + 900;

export type TroopRole = 'hold' | 'guns' | 'column';

/** On a unit of ours: what it is doing and the zone strength it stands for. */
export interface Troop {
  role: TroopRole;
  /** The zone it holds (hold, guns) or set out from (column). */
  zone: number;
  /** Zone strength (war.ts): a position's units share their zone's; a column's add where they end up. */
  value: number;
}

/** A position's line, from the first in: the first few are what a weak zone has left. */
const LINE: Record<RegionId, UnitKind[]> = {
  europe: ['m1', 'm2', 'gi', 'm1', 'm2', 'm113'],
  mideast: ['m1', 'm2', 'gi', 'm1', 'm2', 'm113'],
  // 1966: no Abrams or Bradleys yet; armoured cavalry in M113s with the infantry
  seasia: ['m113', 'gi', 'm113', 'gi', 'm113', 'gi'],
  // the 82nd Airborne: light
  camerica: ['m551', 'gi', 'hmmwv', 'm551', 'gi', 'hmmwv'],
};
/** The battery (none with the airborne). */
const BATTERY: Record<RegionId, UnitKind[]> = {
  europe: ['m109', 'm109', 'm109', 'm35'],
  mideast: ['m109', 'm109', 'm109', 'm35'],
  seasia: ['m109', 'm109', 'm35'],
  camerica: [],
};
/** SUPPORT THE ATTACK: the column. */
const ATTACK_COLUMN: Record<RegionId, UnitKind[]> = {
  europe: ['m1', 'm2', 'm1', 'm2', 'm1', 'm2'],
  mideast: ['m1', 'm2', 'm1', 'm2', 'm1', 'm2'],
  seasia: ['m113', 'm113', 'm113', 'm113', 'm113'],
  camerica: ['m551', 'hmmwv', 'm551', 'hmmwv', 'm551'],
};
/** ESCORT: a lead vehicle and the trucks. */
const CONVOY: Record<RegionId, UnitKind[]> = {
  europe: ['m113', 'm35', 'm35', 'm35', 'm35'],
  mideast: ['m113', 'm35', 'm35', 'm35', 'm35'],
  seasia: ['m113', 'm35', 'm35', 'm35', 'm35'],
  camerica: ['hmmwv', 'm35', 'm35', 'm35', 'm35'],
};
/** What a column's vehicle adds to the zone strength where it ends up. */
export const COLUMN_VALUE: Partial<Record<UnitKind, number>> = { m1: 1, m2: 0.8, m551: 0.8, m113: 0.6, hmmwv: 0.5, m35: 0.5, gi: 0.4 };

/** Our zones on the border that get a position, nearest home first. */
export const POSITIONS = 5;
/** Units in a position at a garrison's strength (war.ts GARRISON 7); fewer in proportion. */
export const LINE_MAX = 6;
const GARRISON_STRENGTH = 7;
/** A position stands this far back from the border, metres, and spreads this far either way. */
export const DEPTH_MIN = 500;
export const DEPTH_MAX = 1500;
const WIDTH = 700;
/** Where the ground near the border is all hills (rugged terrain), a position may stand this far back and wide. */
const DEPTH_FAR = 3500;
const WIDTH_FAR = 1500;
/** A unit off the open ground finds flat ground this near its place in the line, and keeps this far from the next. */
const SNAP = 200;
const SNAP_APART = 50;
/** Between the units of a position, metres. */
const SPACING = 90;
/** Clear of any base, metres. */
const BASE_CLEAR = 1200;
/** A position keeps this far from the middle of an enemy group, metres: out of sight while both sit still. */
export const GROUP_CLEAR = 1700;
/** The battery stands this far behind the middle of our line, metres. */
export const GUNS_BACK_MIN = 3000;
export const GUNS_BACK_MAX = 5000;
/** The battery stands with the mission's primary this far inside its reach if it can, metres (batteryPlace). */
export const COVER_MARGIN = 1500;

/** Where a position stands and which way it faces (unit heading: 0 north, clockwise). */
export interface Position {
  zone: number;
  x: number;
  z: number;
  heading: number;
  /** How many units: the zone's strength shared out, less those with no flat ground near their place. */
  count: number;
  /** Where each unit stands: in a line abreast, or the nearest flat ground to its place in the line. */
  spots: XZ[];
}

const headingTo = (dx: number, dz: number) => Math.atan2(dx, -dz);

/** Clear of the rivers' water, metres to spare. */
function dry(world: World, x: number, z: number, spare = 40): boolean {
  // RUGGED: the channels' buckets answer it without walking every river
  if (world.channels && spare <= 40) return !nearChannel(world, x, z, spare, true);
  for (const r of world.rivers) {
    if (r.dry) continue;
    const reach = r.width / 2 + spare;
    for (let i = 1; i < r.pts.length; i++) {
      if (segDist(r.pts[i - 1], r.pts[i], x, z) < reach) return false;
    }
  }
  return true;
}

function segDist(a: XZ, b: XZ, x: number, z: number): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
  return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
}

/** Somewhere to park: open lowland, inside the sector, out of the water, clear of the bases. */
export function parkable(world: World, x: number, z: number): boolean {
  if (Math.abs(x) > HALF - 600 || Math.abs(z) > HALF - 600) return false;
  if (!onLowland(world, x, z) || !dry(world, x, z)) return false;
  return !world.bases.some((b) => Math.hypot(b.x - x, b.z - z) < BASE_CLEAR);
}

/** The nearest parkable spot within `reach` metres of a point (rings 100 m apart), or null. */
export function parkNear(world: World, x: number, z: number, reach: number, ok: (x: number, z: number) => boolean = () => true): XZ | null {
  const fits = (px: number, pz: number) => parkable(world, px, pz) && ok(px, pz);
  if (fits(x, z)) return [x, z];
  for (let r = 100; r <= reach; r += 100) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / 100));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const px = x + Math.sin(a) * r, pz = z - Math.cos(a) * r;
      if (fits(px, pz)) return [px, pz];
    }
  }
  return null;
}

/** Our zones on the border: ours, not home, with a neighbour that is not ours. Nearest home first. */
export function borderZones(world: World, map: WarMap): number[] {
  const { layout, zones } = map;
  const home = world.home;
  return layout.zones
    .filter((z) => z.id !== layout.home && zones[z.id].owner === 'us' && z.neighbours.some((n) => zones[n].owner !== 'us'))
    .sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z))
    .map((z) => z.id);
}

/**
 * Where our positions stand this mission: one in each of the first POSITIONS border zones, facing
 * the strongest enemy neighbour, between DEPTH_MIN and DEPTH_MAX behind the border, on the spot
 * with the most rising ground in front of it (hull-down). Seeded: the same for the briefing map,
 * the flight and a co-op guest.
 */
export function positions(world: World, map: WarMap, seed: number, groups: UnitGroup[]): Position[] {
  const { layout, zones } = map;
  const rand = rng(seed * 37 + 19);
  const out: Position[] = [];
  for (const zi of borderZones(world, map)) {
    if (out.length >= POSITIONS) break;
    const s = zones[zi];
    const count = Math.min(LINE_MAX, Math.round((s.us * LINE_MAX) / GARRISON_STRENGTH));
    if (count <= 0) continue;
    const z0 = layout.zones[zi];
    const foes = z0.neighbours.filter((n) => zones[n].owner !== 'us');
    const foe = layout.zones[foes.reduce((a, b) => (zones[b].enemy > zones[a].enemy ? b : a))];
    // the border lies on the line halfway between the two places (the zones are Voronoi cells)
    const d = Math.hypot(foe.x - z0.x, foe.z - z0.z) || 1;
    const fx = (foe.x - z0.x) / d, fz = (foe.z - z0.z) / d;
    const bx = (z0.x + foe.x) / 2, bz = (z0.z + foe.z) / 2;
    const heading = headingTo(fx, fz);
    /** The units' spots for a line centred on (x, z): each on open ground in the zone, apart from the others. */
    const line = (x: number, z: number): XZ[] => {
      const spots: XZ[] = [];
      for (let i = 0; i < count; i++) {
        const off = (i - (count - 1) / 2) * SPACING;
        const sx = x + Math.cos(heading) * off, sz = z + Math.sin(heading) * off;
        const at = parkNear(world, sx, sz, SNAP);
        if (!at || zoneAt(layout, at[0], at[1]) !== zi) continue;
        if (spots.some(([px, pz]) => Math.hypot(px - at[0], pz - at[1]) < SNAP_APART)) continue;
        spots.push(at);
      }
      return spots;
    };
    let best: { x: number; z: number; spots: XZ[]; score: number } | null = null;
    // close to the border first; only where that is all hills, further back
    for (const [deep, wide] of [[DEPTH_MAX, WIDTH], [DEPTH_FAR, WIDTH_FAR]]) {
      for (let k = 0; k < 40; k++) {
        const back = DEPTH_MIN + rand() * (deep - DEPTH_MIN);
        const side = (rand() - 0.5) * 2 * wide;
        const x = bx - fx * back - fz * side, z = bz - fz * back + fx * side;
        // the middle of the line in the zone, on open ground, clear of the enemy's groups
        if (zoneAt(layout, x, z) !== zi || !parkable(world, x, z)) continue;
        if (groups.some((g) => Math.hypot(g.x - x, g.z - z) < GROUP_CLEAR)) continue;
        const spots = line(x, z);
        if (spots.length * 2 < count) continue;
        // rising ground just in front: the hull behind it, the gun over it; a whole line abreast
        const rise = terrainHeight(world, x + fx * 150, z + fz * 150) - terrainHeight(world, x, z);
        const score = (rise > 1.5 && rise < 25 ? 2 : 0) + (spots.length === count ? 3 : spots.length / count) - Math.abs(side) / wide - back / deep;
        if (!best || score > best.score) best = { x, z, spots, score };
      }
      if (best) break;
    }
    if (best) out.push({ zone: zi, x: best.x, z: best.z, heading, count: best.spots.length, spots: best.spots });
  }
  return out;
}

/**
 * The battery's place: GUNS_BACK behind the middle of our line, facing the way the line faces on
 * the whole, in a zone of ours. A direct-support battery stands central to the front it covers,
 * so its reach takes in both ends. If no spot fits there, behind the position nearest the middle.
 * `cover` (the mission's primary): the battery also moves to range the operation it supports, as
 * batteries do: if the middle leaves it out of reach (less COVER_MARGIN), behind the position that
 * brings it in; failing that, the spot nearest it. Null if none fits.
 */
export function batteryPlace(world: World, map: WarMap, ps: Position[], seed: number, cover: XZ | null = null): { x: number; z: number; heading: number } | null {
  if (!ps.length) return null;
  const rand = rng(seed * 53 + 7);
  const cx = ps.reduce((a, p) => a + p.x, 0) / ps.length, cz = ps.reduce((a, p) => a + p.z, 0) / ps.length;
  // the line's facing on the whole: the mean of each position's facing
  let fx = ps.reduce((a, p) => a + Math.sin(p.heading), 0), fz = ps.reduce((a, p) => a - Math.cos(p.heading), 0);
  const fl = Math.hypot(fx, fz);
  if (fl < 0.1) [fx, fz] = [Math.sin(ps[0].heading), -Math.cos(ps[0].heading)];
  else [fx, fz] = [fx / fl, fz / fl];
  const near = [...ps].sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
  const from = [{ x: cx, z: cz, fx, fz }, ...near.map((p) => ({ x: p.x, z: p.z, fx: Math.sin(p.heading), fz: -Math.cos(p.heading) }))];
  const reach = gunReach() - COVER_MARGIN;
  let best: { x: number; z: number; heading: number; d: number } | null = null;
  for (const o of from) {
    for (let k = 0; k < 40; k++) {
      const back = GUNS_BACK_MIN + rand() * (GUNS_BACK_MAX - GUNS_BACK_MIN);
      const side = (rand() - 0.5) * 1500;
      const x = o.x - o.fx * back - o.fz * side, z = o.z - o.fz * back + o.fx * side;
      if (map.zones[zoneAt(map.layout, x, z)].owner !== 'us' || !parkable(world, x, z)) continue;
      const at = { x, z, heading: headingTo(o.fx, o.fz) };
      if (!cover) return at;
      const d = Math.hypot(cover[0] - x, cover[1] - z);
      if (d <= reach) return at;
      if (!best || d < best.d) best = { ...at, d };
      // this origin has a spot; the next may bring the primary in
      break;
    }
  }
  return best && { x: best.x, z: best.z, heading: best.heading };
}

/** A unit of ours on the ground. */
function ourUnit(world: World, id: number, kind: UnitKind, x: number, z: number, heading: number, group: number, troop: Troop): Unit {
  return { id, kind, x, y: terrainHeight(world, x, z), z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: false, group, troop };
}

/**
 * Our troops for this mission (ids from `first`): the positions, in a line abreast across the
 * facing, and the battery. Each position's units share its zone's strength. `groups` are the
 * sector's enemy groups as placed (not a mission's own group): the positions keep clear of them.
 */
export function placeTroops(world: World, map: WarMap, seed: number, groups: UnitGroup[], first: number, cover: XZ | null = null): Unit[] {
  const out: Unit[] = [];
  const line = LINE[REGION.id];
  const ps = positions(world, map, seed, groups);
  for (const p of ps) {
    const value = map.zones[p.zone].us / p.count;
    p.spots.forEach(([x, z], i) => {
      out.push(ourUnit(world, first + out.length, line[i % line.length], x, z, p.heading, OUR_GROUP + p.zone, { role: 'hold', zone: p.zone, value }));
    });
  }
  const guns = BATTERY[REGION.id];
  const at = ps.length && guns.length ? batteryPlace(world, map, ps, seed, cover) : null;
  if (at) {
    const h = at.heading;
    const rx = Math.cos(h), rz = Math.sin(h);
    guns.forEach((kind, i) => {
      // the guns in a line, the truck behind them
      const off = kind === 'm109' ? (i - 1) * 60 : 0;
      const back = kind === 'm109' ? 0 : 80;
      const x = at.x + rx * off - Math.sin(h) * back, z = at.z + rz * off + Math.cos(h) * back;
      out.push(ourUnit(world, first + out.length, kind, x, z, h, BATTERY_GROUP, { role: 'guns', zone: zoneAt(map.layout, at.x, at.z), value: 0 }));
    });
  }
  return out;
}

// ---------------------------------------------------------------- the ground fight

/** A weapon in the ground fight. */
export interface Gun {
  /** Reaches this far, metres; the chance holds full out to `ref` and falls to nothing at `range`. */
  range: number;
  ref: number;
  /** Chance of a kill each second against each armour class, out to `ref`. */
  soft: number;
  light: number;
  heavy: number;
  /** Shots a second (the kill chance per second spread over them), and how fast they fly, m/s. */
  rate: number;
  speed: number;
  /** A main gun or rocket: a big flash and a bright round. */
  big: boolean;
}

export const GROUND_GUNS: Partial<Record<UnitKind, Gun>> = {
  m1: { range: 3000, ref: 2000, heavy: 0.08, light: 0.12, soft: 0.1, rate: 0.25, speed: 1600, big: true },
  tank: { range: 3000, ref: 1500, heavy: 0.06, light: 0.1, soft: 0.08, rate: 0.25, speed: 1500, big: true },
  m551: { range: 3000, ref: 1500, heavy: 0.05, light: 0.08, soft: 0.08, rate: 0.2, speed: 700, big: true },
  m2: { range: 3000, ref: 1500, heavy: 0.04, light: 0.08, soft: 0.1, rate: 0.5, speed: 1100, big: false },
  bmp: { range: 2500, ref: 1200, heavy: 0.03, light: 0.07, soft: 0.1, rate: 0.5, speed: 1000, big: false },
  btr: { range: 1500, ref: 800, heavy: 0, light: 0.04, soft: 0.08, rate: 0.6, speed: 1000, big: false },
  m113: { range: 1500, ref: 800, heavy: 0, light: 0.03, soft: 0.07, rate: 0.6, speed: 900, big: false },
  hmmwv: { range: 1800, ref: 900, heavy: 0.02, light: 0.04, soft: 0.07, rate: 0.6, speed: 900, big: false },
  gi: { range: 1000, ref: 600, heavy: 0.03, light: 0.05, soft: 0.06, rate: 0.6, speed: 850, big: false },
  infantry: { range: 800, ref: 500, heavy: 0.03, light: 0.05, soft: 0.06, rate: 0.6, speed: 850, big: false },
  zsu: { range: 2000, ref: 1200, heavy: 0, light: 0.06, soft: 0.12, rate: 0.6, speed: 1000, big: false },
  s60: { range: 3000, ref: 1500, heavy: 0.01, light: 0.05, soft: 0.08, rate: 0.3, speed: 1000, big: true },
  bunker: { range: 800, ref: 500, heavy: 0.02, light: 0.04, soft: 0.06, rate: 0.5, speed: 850, big: false },
  hind: { range: 3000, ref: 1500, heavy: 0.04, light: 0.08, soft: 0.1, rate: 0.5, speed: 600, big: true },
};

/** A unit standing still is seen only this close, metres; one that moved or fired, for SEEN_FOR seconds, as far as in sight. */
export const SPOT_STILL = 1200;
export const SEEN_FOR = 8;
/** A position dug in is harder to hit; a unit on the move hits less; an attack falling back hardly at all. */
export const HULL_DOWN = 0.6;
export const ON_THE_MOVE = 0.5;
export const FALLING_BACK = 0.3;
/** A tank whose sights the 30 mm shot away (combat.ts wearSights): the commander aims through an open hatch. */
export const BLIND_AIM = 0.25;
/** Seconds between rounds of the fight, and how long a line of sight is trusted. */
const DUEL_STEP = 1;
const LOS_KEEP = 3;

/** The table's chances are for a crew firing flat out; a real fight goes at this share of that, so it lasts for you to join it. */
export const DUEL_PACE = 0.25;

/** The chance a second that `shooter` destroys `target` at `d` metres, before cover and movement. */
export function hitChance(shooter: UnitKind, target: UnitKind, d: number): number {
  const g = GROUND_GUNS[shooter];
  if (!g || d > g.range) return 0;
  const a = armorOf(target);
  const base = (a === 'heavy' ? g.heavy : a === 'bunker' ? g.heavy * 0.5 : a === 'field' ? g.light * 0.5 : a === 'light' ? g.light : g.soft) * DUEL_PACE;
  return d <= g.ref ? base : (base * (g.range - d)) / (g.range - g.ref);
}

export interface TroopShot {
  p: Vec3;
  v: Vec3;
  /** Seconds to go. */
  left: number;
  target: number;
  hit: boolean;
  big: boolean;
  /** Fired by our side (red tracer) or the enemy's (green). */
  ours: boolean;
  /** At a Hind: the damage a hit does (its hp), and a Stinger's smoke trail (seconds to the next puff). */
  harm?: number;
  trail?: number;
}

/** SUPPORT THE ATTACK or ESCORT: our column on its way. */
export interface Column {
  group: number;
  ids: number[];
  path: Path;
  /** Metres along the path of the lead vehicle. */
  s: number;
  speed: number;
  gap: number;
  state: 'wait' | 'move' | 'halt' | 'arrived' | 'failed';
  /** Last fired on (combat time): a column that halts waits HALT_FOR after it. */
  firedAt: number;
  halts: boolean;
  callsign: string;
  dest: string;
  /** It moves out at this combat time, if you haven't come near before. */
  late: number;
  /** TAKE THE BRIDGE INTACT (seize.ts): the bridge on its way, and the sappers there. */
  seize?: Seize;
  /** Held at a bridge down (traffic.ts, PLAN.md 24.6): it holds there, and says so once. */
  jam?: Jam;
  blocked?: boolean;
}

/** TROOPS IN CONTACT: the enemy's attack on one of our positions. */
export interface Assault {
  group: number;
  ids: number[];
  /** Each unit's start and its place on our position. */
  from: XZ[];
  to: XZ[];
  speed: number;
  state: 'wait' | 'move' | 'arrived' | 'back';
  /** Sets off at this combat time, or when you come near. */
  startAt: number;
  /** The position attacked. */
  x: number;
  z: number;
  callsign: string;
  dest: string;
}

export interface Troops {
  shots: TroopShot[];
  /** Seconds to the next round of the fight. */
  tick: number;
  /** Unit id: seen at any range in sight until this combat time (it moved or fired). */
  seen: Map<number, number>;
  /** Positions at the last round, to tell who moved. */
  last: Map<number, XZ>;
  /** Lines of sight between pairs of units, with when they were found. */
  los: Map<number, { t: number; ok: boolean }>;
  battery: { next: number; shells: { at: number; p: XZ }[]; told: boolean };
  column: Column | null;
  assault: Assault | null;
  /** A ground mission's ambush (its group id): dug in, holding its fire until AMBUSH_OPEN. */
  ambush: number | null;
  /** What our troops say on the radio, for the game to pass on. */
  radio: string[];
  /** Stingers fired, by unit id (each infantry team has STINGERS_EACH). */
  stingers: Map<number, number>;
}

export function createTroops(seed: number): Troops {
  const r = rng(seed * 59 + 3);
  return {
    shots: [],
    tick: DUEL_STEP,
    seen: new Map(),
    last: new Map(),
    los: new Map(),
    battery: { next: BARRAGE_FIRST + r() * BARRAGE_FIRST, shells: [], told: false },
    column: null,
    assault: null,
    ambush: null,
    radio: [],
    stingers: new Map(),
  };
}

const say = (c: Combat, s: string) => c.troops.radio.push(s);

/** Seen by the other side at this range: close, or it moved or fired lately, or it flies. */
function spotted(c: Combat, u: Unit, d: number): boolean {
  return d <= SPOT_STILL || !!u.air || (c.troops.seen.get(u.id) ?? -1) > c.time;
}

function muzzle(u: Unit): Vec3 {
  return u.air ? [u.x, u.y, u.z] : [u.x, u.y + UNIT_TYPES[u.kind].height + 0.6, u.z];
}

/** Line of sight between two units, kept LOS_KEEP seconds. */
function sees(c: Combat, world: World, a: Unit, b: Unit): boolean {
  const key = a.id * 8192 + b.id;
  const k = c.troops.los.get(key);
  if (k && c.time - k.t < LOS_KEEP) return k.ok;
  const ok = lineOfSight(world, muzzle(a), unitCentre(b));
  c.troops.los.set(key, { t: c.time, ok });
  return ok;
}

/** One round of the ground fight: who moved is seen; each gun picks the nearest it can see and may fire. */
function duel(c: Combat, world: World, moving: Set<number>) {
  const t = c.troops;
  const ours = c.units.filter((u) => u.alive && u.troop);
  if (!ours.length) return;
  // the enemy on the ground; a Hind fights ours with its own runs (enemy.ts) and they shoot back (antiAir)
  const theirGround = c.units.filter((u) => u.alive && u.enemy && !u.air && !u.post);
  const theirGuns = theirGround.filter((u) => GROUND_GUNS[u.kind]);
  const back = t.assault?.state === 'back' ? new Set(t.assault.ids) : null;
  // the assault fires on the move: that is how it attacks
  const assault = new Set(t.assault?.ids ?? []);
  const fight = (shooters: Unit[], targets: Unit[]) => {
    for (const s of shooters) {
      const g = GROUND_GUNS[s.kind];
      if (!g) continue;
      // an ambush holds its fire until they are close
      const reach = s.group === t.ambush ? Math.min(g.range, AMBUSH_OPEN) : g.range;
      const near = targets
        .map((u) => ({ u, d: Math.hypot(u.x - s.x, u.z - s.z) }))
        .filter((e) => e.d <= reach && spotted(c, e.u, e.d))
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);
      const aim = near.find((e) => sees(c, world, s, e.u));
      if (!aim || c.rand() >= g.rate) continue;
      let p = hitChance(s.kind, aim.u.kind, aim.d) / g.rate;
      if (aim.u.troop?.role === 'hold' || (aim.u.group === t.ambush && !moving.has(aim.u.id))) p *= HULL_DOWN;
      if (moving.has(s.id) && !assault.has(s.id)) p *= ON_THE_MOVE;
      if (back?.has(s.id)) p *= FALLING_BACK;
      if (s.blind) p *= BLIND_AIM;
      fire(c, world, s, aim.u, c.rand() < p, g);
    }
  };
  fight(ours, theirGround);
  fight(theirGuns, ours);
  // and a Hind in reach
  const hinds = c.units.filter((u) => u.alive && u.enemy && ATTACK_HELI.has(u.kind) && !u.air!.falling);
  if (hinds.length) antiAir(c, world, ours, hinds, back);
}

// ---------------------------------------------------------------- Hinds

/** Our troops against a Hind: per round of the fight, the chance a shooter in reach hits it at close range, and the damage (a Hind has 8). */
interface AirGun {
  range: number;
  p: number;
  harm: number;
  speed: number;
}
const AIR_GUNS: Partial<Record<UnitKind, AirGun>> = {
  // the Bradley's 25 mm
  m2: { range: 2000, p: 0.1, harm: 2, speed: 1100 },
  // a .50 cal on the turret or the roof
  m1: { range: 1500, p: 0.05, harm: 1, speed: 900 },
  m113: { range: 1500, p: 0.05, harm: 1, speed: 900 },
  m551: { range: 1500, p: 0.05, harm: 1, speed: 900 },
  hmmwv: { range: 1500, p: 0.05, harm: 1, speed: 900 },
  // rifles and machine guns
  gi: { range: 700, p: 0.04, harm: 1, speed: 850 },
};
/** Each infantry team has this many Stingers (not in 1966), fired from STINGER_MIN to STINGER_REACH when it gets a tone. */
export const STINGERS_EACH = 1;
const STINGER_MIN = 300;
const STINGER_REACH = 3000;
const STINGER_TONE = 0.35;
/** A Hind drops flares and jinks: this share of Stingers find it, and one that does brings it down. */
const STINGER_HIT = 0.55;
const STINGER_SPEED = 600;
const STINGER_HARM = 99;

/** Does this region's infantry carry Stingers? */
function haveStingers(): boolean {
  return REGION.id !== 'seasia';
}

function antiAir(c: Combat, world: World, ours: Unit[], hinds: Unit[], back: Set<number> | null) {
  const t = c.troops;
  for (const s of ours) {
    if (back?.has(s.id)) continue;
    const near = hinds
      .map((u) => ({ u, d: Math.hypot(u.x - s.x, u.z - s.z) }))
      .filter((e) => e.d < STINGER_REACH && sees(c, world, s, e.u))
      .sort((a, b) => a.d - b.d)[0];
    if (!near) continue;
    const { u, d } = near;
    // a Stinger, if the team has one left and gets a tone
    if (s.kind === 'gi' && haveStingers() && (t.stingers.get(s.id) ?? 0) < STINGERS_EACH && d > STINGER_MIN && c.rand() < STINGER_TONE) {
      t.stingers.set(s.id, (t.stingers.get(s.id) ?? 0) + 1);
      airShot(c, s, u, c.rand() < STINGER_HIT, STINGER_HARM, STINGER_SPEED, true);
      c.events.push({ sound: 'launch', p: muzzle(s) });
      say(c, 'GROUND: STINGER AWAY ON THE HIND');
      continue;
    }
    const g = AIR_GUNS[s.kind];
    if (!g || d > g.range) continue;
    const p = g.p * (1 - 0.6 * (d / g.range));
    airShot(c, s, u, c.rand() < p, g.harm, g.speed, false);
  }
}

/** A burst from one of our guns (a base's Vulcan, raid.ts) at a Hind: the tracer flies the ground fight's way. */
export function ourAirShot(c: Combat, s: Unit, u: Unit, hit: boolean, harm: number, speed: number) {
  airShot(c, s, u, hit, harm, speed, false);
}

/** A round or a Stinger from one of ours at a Hind: it flies to where the Hind is, a little off if it misses. */
function airShot(c: Combat, s: Unit, u: Unit, hit: boolean, harm: number, speed: number, stinger: boolean) {
  const t = c.troops;
  const a = muzzle(s);
  let b = unitCentre(u);
  if (!hit) b = add(b, [gauss(c.rand) * 12, gauss(c.rand) * 8, gauss(c.rand) * 12]);
  const d = Math.max(1, len(sub(b, a)));
  t.shots.push({ p: a, v: scale(sub(b, a), speed / d), left: d / speed, target: u.id, hit, big: stinger, ours: true, harm, trail: stinger ? 0 : undefined });
  t.seen.set(s.id, c.time + SEEN_FOR);
  blast(c, stinger ? 'flash' : 'spark', a);
}

/** A Hind finds our troops this far off (one that moved or fired lately, or any close by), and forgets them beyond HIND_FORGETS_TROOPS. */
export const HIND_SEES_TROOPS = 3000;
const HIND_FORGETS_TROOPS = 4500;
/** A Hind rocket bursting this close destroys at this chance, by armour; a dug-in position less. */
const ROCKET_KILL = 18;
const ROCKET_KILLS: Record<string, number> = { soft: 0.7, light: 0.35, heavy: 0.08, field: 0.2, bunker: 0.05 };
/** A Hind gun burst at one of ours: the chance it destroys it, by armour; dug in, less. */
const BURST_KILLS: Record<string, number> = { soft: 0.15, light: 0.03, heavy: 0, field: 0.02, bunker: 0 };

/**
 * The unit of ours a Hind makes runs on: the one it had, while that lives and is near; else the
 * nearest it can see that gives itself away (moved or fired lately, or close). Null: none.
 * With anti-tank missiles left armour counts as half as far; with only those left, only armour.
 */
export function hindTroopTarget(c: Combat, world: World, hind: Unit, had: number | undefined, armourFirst = false, armourOnly = false): number | null {
  if (had !== undefined) {
    const u = c.units[had];
    if (u?.alive && (!armourOnly || armoured(u)) && Math.hypot(u.x - hind.x, u.z - hind.z) < HIND_FORGETS_TROOPS) return had;
  }
  // with anti-tank missiles left, armour counts as half as far
  let best: Unit | null = null, bestScore = Infinity;
  for (const u of c.units) {
    if (!u.alive || !u.troop || u.air || (armourOnly && !armoured(u))) continue;
    const d = Math.hypot(u.x - hind.x, u.z - hind.z);
    const score = d * (armourFirst && armoured(u) ? 0.5 : 1);
    if (d >= HIND_SEES_TROOPS || score >= bestScore || !spotted(c, u, d) || !sees(c, world, hind, u)) continue;
    best = u;
    bestScore = score;
  }
  if (best && had === undefined) say(c, `GROUND: HIND MAKING RUNS ON US AT ${gridRef(best.x, best.z)}`);
  return best ? best.id : null;
}

/** Armour worth one of a Hind's anti-tank missiles: tanks and the tracked and wheeled carriers. */
export function armoured(u: Unit): boolean {
  const a = armorOf(u.kind);
  return a === 'heavy' || a === 'light';
}

/** A Hind's anti-tank missile that finds one of ours destroys it at this chance, by armour; dug in, less. */
const ATGM_KILLS: Record<string, number> = { heavy: 0.55, light: 0.85, soft: 0.9, field: 0.4, bunker: 0.2 };

/** A Hind's anti-tank missile reaches one of ours. */
export function troopMissile(c: Combat, id: number) {
  const u = c.units[id];
  if (!u?.alive || !u.troop) return;
  const k = (ATGM_KILLS[armorOf(u.kind)] ?? 0.5) * (u.troop.role === 'hold' ? HULL_DOWN : 1);
  if (c.rand() < k) killUnit(c, u, 'troops');
}

/** A Hind's rocket salvo lands among our troops. */
export function troopRockets(c: Combat, hits: Vec3[]) {
  for (const p of hits) {
    for (const u of c.units) {
      if (!u.alive || !u.troop || u.air || Math.hypot(u.x - p[0], u.z - p[2]) > ROCKET_KILL) continue;
      const k = (ROCKET_KILLS[armorOf(u.kind)] ?? 0.2) * (u.troop.role === 'hold' ? HULL_DOWN : 1);
      if (c.rand() < k) killUnit(c, u, 'troops');
    }
  }
}

/** A Hind's gun burst at one of ours. */
export function troopBurst(c: Combat, id: number) {
  const u = c.units[id];
  if (u?.alive && u.troop && c.rand() < (BURST_KILLS[armorOf(u.kind)] ?? 0) * (u.troop.role === 'hold' ? HULL_DOWN : 1)) killUnit(c, u, 'troops');
}

function fire(c: Combat, world: World, s: Unit, u: Unit, hit: boolean, g: Gun) {
  const t = c.troops;
  const a = muzzle(s);
  let b = unitCentre(u);
  if (!hit) {
    // a near miss: dust by the target
    const ang = c.rand() * Math.PI * 2, r = 6 + c.rand() * 16;
    const x = u.x + Math.sin(ang) * r, z = u.z - Math.cos(ang) * r;
    b = [x, terrainHeight(world, x, z) + 0.5, z];
  }
  const d = Math.max(1, len(sub(b, a)));
  t.shots.push({ p: a, v: scale(sub(b, a), g.speed / d), left: d / g.speed, target: u.id, hit, big: g.big, ours: !!s.troop });
  t.seen.set(s.id, c.time + SEEN_FOR);
  // the flash gives an enemy gun away to us too (spotting.ts)
  if (s.enemy) spot(c, s.id);
  blast(c, g.big ? 'flash' : 'spark', a);
  if (g.big) c.events.push({ sound: 'enemyGun', p: a });
  const v = t.column;
  if (v && v.ids.includes(u.id) && Math.hypot(s.x - u.x, s.z - u.z) < HALT_RANGE) v.firedAt = c.time;
}

function stepShots(c: Combat, world: World, dt: number) {
  const t = c.troops;
  for (const s of t.shots) {
    s.left -= dt;
    s.p = add(s.p, scale(s.v, dt));
    if (s.trail !== undefined && s.left > 0 && (s.trail -= dt) <= 0) {
      s.trail = 0.03;
      blast(c, 'trail', s.p);
    }
    if (s.left > 0) continue;
    const u = c.units[s.target];
    if (s.harm !== undefined) {
      // at a Hind: a hit wears it down, a miss goes on into the sky
      if (s.hit && u?.alive) {
        u.hp -= s.harm;
        blast(c, 'spark', s.p);
        if (u.hp <= 0) killUnit(c, u, 'troops');
      }
      continue;
    }
    if (s.hit && u?.alive) killUnit(c, u, 'troops');
    else blast(c, 'dust', [s.p[0], terrainHeight(world, s.p[0], s.p[2]) + 0.5, s.p[2]]);
  }
  t.shots = t.shots.filter((s) => s.left > 0);
}

// ---------------------------------------------------------------- our battery

/** Seconds to the first barrage (up to twice this), and between barrages. */
const BARRAGE_FIRST = 45;
const BARRAGE_GAP_MIN = 70;
const BARRAGE_GAP_MAX = 110;
/** Shells in a barrage, seconds between them landing, time of flight, and the scatter (1 sigma), metres. */
export const BARRAGE_SHELLS = 6;
const BARRAGE_SPACING = 0.6;
const BARRAGE_FLIGHT = 18;
const BARRAGE_SHEAF = 70;
/** The battery's reach; it fires on enemy within BARRAGE_NEAR of our positions, none within DANGER_CLOSE of them or CLEAR_OF_YOU of you. */
const BARRAGE_REACH = 12000;
const BARRAGE_NEAR = 4000;
export const DANGER_CLOSE = 500;
const CLEAR_OF_YOU = 400;
/** A shell's splinters: within this of it, a unit may be destroyed, by armour. */
const SHELL_KILL = 30;
const SHELL_CHANCE: Record<string, number> = { soft: 0.35, light: 0.12, heavy: 0.04, field: 0.05, bunker: 0.02 };

/** The barrage's target: the enemy unit nearest our positions, clear of our own troops and of you. */
export function barrageTarget(c: Combat, h: { x: number; z: number }): Unit | null {
  const guns = c.units.filter((u) => u.alive && u.troop?.role === 'guns' && u.kind === 'm109');
  if (!guns.length) return null;
  const ours = c.units.filter((u) => u.alive && u.troop && u.troop.role !== 'guns');
  let best: Unit | null = null;
  let bestD = BARRAGE_NEAR;
  for (const e of c.units) {
    if (!e.alive || !e.enemy || e.air || e.post) continue;
    if (Math.hypot(e.x - guns[0].x, e.z - guns[0].z) > BARRAGE_REACH) continue;
    if (Math.hypot(e.x - h.x, e.z - h.z) < CLEAR_OF_YOU) continue;
    const near = Math.min(...ours.map((u) => Math.hypot(u.x - e.x, u.z - e.z)));
    if (near < DANGER_CLOSE || near >= bestD) continue;
    bestD = near;
    best = e;
  }
  return best;
}

function stepBattery(c: Combat, world: World, h: Heli) {
  const b = c.troops.battery;
  for (const s of b.shells) if (s.at <= c.time) shellLands(c, world, s.p);
  b.shells = b.shells.filter((s) => s.at > c.time);
  if (c.time < b.next) return;
  b.next = c.time + BARRAGE_GAP_MIN + c.rand() * (BARRAGE_GAP_MAX - BARRAGE_GAP_MIN);
  const target = barrageTarget(c, h);
  if (!target) return;
  // the guns flash and smoke as they fire
  for (const g of c.units) {
    if (!g.alive || g.troop?.role !== 'guns' || g.kind !== 'm109') continue;
    const m: Vec3 = [g.x + Math.sin(g.heading) * 7, g.y + 2.8, g.z - Math.cos(g.heading) * 7];
    blast(c, 'flash', m);
    blast(c, 'dust', m);
    c.events.push({ sound: 'enemyGun', p: m });
  }
  for (let i = 0; i < BARRAGE_SHELLS; i++) {
    b.shells.push({ at: c.time + BARRAGE_FLIGHT + i * BARRAGE_SPACING, p: [target.x + gauss(c.rand) * BARRAGE_SHEAF, target.z + gauss(c.rand) * BARRAGE_SHEAF] });
  }
  if (!b.told) {
    b.told = true;
    say(c, `REDLEG: SHOT, OVER. ENEMY AT ${gridRef(target.x, target.z)}`);
  }
}

function shellLands(c: Combat, world: World, [x, z]: XZ) {
  const y = terrainHeight(world, x, z);
  for (let k = 0; k < 3; k++) c.blasts.push({ kind: 'earth', p: [x + (c.rand() - 0.5) * 6, y + k * 4, z + (c.rand() - 0.5) * 6], age: 0, life: 3 - k * 0.3 });
  blast(c, 'shell', [x, y + 2, z]);
  blast(c, 'pall', [x, y + 4, z]);
  c.events.push({ sound: 'explosion', p: [x, y, z] });
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air || Math.hypot(u.x - x, u.z - z) > SHELL_KILL) continue;
    if (c.rand() < SHELL_CHANCE[armorOf(u.kind)]) killUnit(c, u, 'troops');
  }
}

// ---------------------------------------------------------------- columns and the assault

/** SUPPORT THE ATTACK: the column's speed (about 18 km/h) and gap; ESCORT: the trucks'. */
export const ATTACK_SPEED = 5;
export const ESCORT_SPEED = 12;
const COLUMN_GAP = 40;
/** A column sets off when you are this near its lead, or at this combat time. */
export const SET_OFF_NEAR = 5000;
export const SET_OFF_LATE = 120;
/** A column that halts waits this long after the last shot at it from within HALT_RANGE metres, seconds. */
export const HALT_FOR = 20;
export const HALT_RANGE = 1500;
/** The assault: speed (about 18 km/h: on the position in about 8 minutes), its line's spacing, how far out it starts, and where it stops short of the position. */
export const ASSAULT_SPEED = 5;
const ASSAULT_GAP = 70;
export const ASSAULT_OUT = 2500;
export const STOP_SHORT = 120;
/** It sets off at this combat time, or when you are this near the position. */
const ASSAULT_LATE = 90;
const ASSAULT_NEAR = 6000;

function stepColumn(c: Combat, world: World, h: Heli, dt: number) {
  const v = c.troops.column;
  if (!v || v.state === 'arrived' || v.state === 'failed') return;
  const units = v.ids.map((id) => c.units[id]);
  const alive = units.filter((u) => u.alive);
  if (alive.length < Math.ceil(units.length / 2)) {
    v.state = 'failed';
    say(c, `${v.callsign}: TOO MANY LOSSES. WE CAN'T GO ON`);
    return;
  }
  // TAKE THE BRIDGE INTACT: the roll, the charges, a bridge down in front
  if (v.seize) {
    stepSeize(c, world, v, dt);
    if ((v.state as Column['state']) === 'failed') return;
  }
  if (v.state === 'wait') {
    const lead = alive[0];
    if (c.time < v.late && Math.hypot(h.x - lead.x, h.z - lead.z) > SET_OFF_NEAR) return;
    v.state = 'move';
    say(c, `${v.callsign}: MOVING OUT`);
  }
  if (v.halts && c.time - v.firedAt < HALT_FOR) {
    if (v.state === 'move') {
      v.state = 'halt';
      say(c, `${v.callsign}: CONTACT. HOLDING`);
    }
    return;
  }
  if (v.state === 'halt') {
    v.state = 'move';
    say(c, `${v.callsign}: MOVING ON`);
  }
  // short of a bridge down it holds at the river, bunched; over a pontoon it crosses (traffic.ts)
  const d = driveOn(world, v.path, v.s, units.length, v.gap, v.speed * dt, dt, (v.jam ??= newJam()), false);
  v.s = d.s;
  if (d.held && !v.blocked) {
    v.blocked = true;
    say(c, `${v.callsign}: BRIDGE DOWN AHEAD. HOLDING AT THE RIVER`);
  }
  const held = v.seize?.held;
  units.forEach((u, i) => {
    // left on the near bank when the bridge fell
    if (!u.alive || held?.has(i)) return;
    const q = placeAt(world, v.path, d.pos[i]);
    u.x = q.x;
    u.z = q.z;
    u.y = q.y;
    u.heading = q.heading;
  });
  if (v.s >= v.path.length) {
    if (!enoughAcross(c, v)) {
      v.state = 'failed';
      say(c, `${v.callsign}: TOO FEW OF US GOT ACROSS`);
      return;
    }
    v.state = 'arrived';
    say(c, v.halts ? `${v.callsign}: ON THE OBJECTIVE AT ${v.dest}` : `${v.callsign}: ARRIVED AT ${v.dest}. THANKS FOR THE COVER`);
  }
}

function stepAssault(c: Combat, world: World, h: Heli, dt: number) {
  const a = c.troops.assault;
  if (!a) return;
  const units = a.ids.map((id) => c.units[id]);
  const dead = units.filter((u) => !u.alive).length;
  // half of them destroyed: the rest pull back, even off a position they overran
  if (a.state !== 'back' && dead * 2 >= units.length) {
    a.state = 'back';
    say(c, `${a.callsign}: THEY'RE PULLING BACK`);
  }
  if (a.state === 'arrived') return;
  if (a.state === 'wait') {
    if (c.time < a.startAt && Math.hypot(h.x - a.x, h.z - a.z) > ASSAULT_NEAR) return;
    a.state = 'move';
    say(c, `${a.callsign}: ENEMY ARMOR MOVING ON OUR POSITION`);
  }
  const goals = a.state === 'back' ? a.from : a.to;
  units.forEach((u, i) => {
    // off to cover (react.ts): it drives itself
    // an immobilized tank stays where it was stopped
    // halted by a mine strike (mines.ts): it stays put a while, then breaches on
    if (!u.alive || u.immobile || c.react.moves.has(u.id) || mineHeld(c, u)) return;
    // a blinded tank backs off to where the assault set out from
    const [gx, gz] = u.blind ? a.from[i] : goals[i];
    const dx = gx - u.x, dz = gz - u.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return;
    const step = Math.min(d, a.speed * dt);
    u.x += (dx / d) * step;
    u.z += (dz / d) * step;
    u.y = terrainHeight(world, u.x, u.z);
    u.heading = headingTo(dx, dz);
  });
  if (a.state === 'move') {
    // the ones still coming on: not stopped, not blinded and backing off
    const left = units.filter((u) => u.alive && !u.immobile && !u.blind);
    if (!left.length) return;
    const cx = left.reduce((s, u) => s + u.x, 0) / left.length, cz = left.reduce((s, u) => s + u.z, 0) / left.length;
    if (Math.hypot(cx - a.x, cz - a.z) < STOP_SHORT) {
      a.state = 'arrived';
      say(c, `${a.callsign}: WE'RE BEING OVERRUN`);
    }
  }
}

/** The ground fight for this step: columns and the assault move, shots fly, the battery fires. Not on a co-op guest. */
export function stepTroops(c: Combat, world: World, h: Heli, dt: number) {
  const t = c.troops;
  stepColumn(c, world, h, dt);
  stepAssault(c, world, h, dt);
  stepShots(c, world, dt);
  stepBattery(c, world, h);
  t.tick -= dt;
  if (t.tick > 0) return;
  t.tick += DUEL_STEP;
  // who moved since the last round is seen, and shoots worse
  const moving = new Set<number>();
  for (const u of c.units) {
    if (!u.alive || u.air) continue;
    const was = t.last.get(u.id);
    if (was && Math.hypot(u.x - was[0], u.z - was[1]) > 0.5) {
      moving.add(u.id);
      t.seen.set(u.id, c.time + SEEN_FOR);
    }
    t.last.set(u.id, [u.x, u.z]);
  }
  duel(c, world, moving);
}

// ---------------------------------------------------------------- the war's ground missions

export type GroundTask = 'attack' | 'contact' | 'escort';

/** The mission's ground part, from the orders (mission.ts); combat.ts sets it up. */
export interface GroundPlan {
  task: GroundTask;
  /** Our column (attack, escort): what it is, its route, how it drives. */
  column: { kinds: UnitKind[]; route: XZ[]; speed: number; halts: boolean } | null;
  /** The enemy's part: the attackers (contact) or the ambush (attack, escort), a group of its own. */
  enemy: ExtraUnit[];
  /** The enemy part's group id and what it is. */
  group: UnitGroup;
  /** TROOPS IN CONTACT: the position attacked. */
  position: { x: number; z: number } | null;
  /** Our side's call sign. */
  callsign: string;
  /** Where to: the zone or base's name. */
  dest: string;
  /** TAKE THE BRIDGE INTACT (seize.ts): the bridge, and the sappers' group (its units in `enemy`, the id after `group`'s). */
  seize?: SeizePlan;
  /** The objective point: the zone's centre, the base, or where the attack comes from. */
  x: number;
  z: number;
}

/** Of war missions, this share are ground missions; of those, by task. */
export const GROUND_SHARE = 0.45;
const TASK_ODDS: [GroundTask, number][] = [['attack', 0.4], ['contact', 0.4], ['escort', 0.2]];
/** SUPPORT THE ATTACK: the column starts this far behind the border, the first with open ground near. */
const ATTACK_START = [1000, 1600, 2200, 2800];
/** SUPPORT THE ATTACK: the objective is the open ground in the zone nearest its place, at most this far. */
const GOAL_REACH = 3000;
/** SUPPORT THE ATTACK: the route is at most this long, metres. */
const ATTACK_ROUTE = 3000;
/** An ambush stands this far along the route, this far to the side, metres. */
const AMBUSH_AT = [0.5, 0.7];
const AMBUSH_SIDE = [200, 350];
/** The ambush on SUPPORT THE ATTACK: BMPs and missile infantry, with tanks where our column has Abrams. */
const AMBUSH_KINDS: Record<RegionId, UnitKind[]> = {
  europe: ['tank', 'tank', 'bmp', 'bmp', 'bmp', 'infantry', 'infantry'],
  mideast: ['tank', 'tank', 'bmp', 'bmp', 'bmp', 'infantry', 'infantry'],
  seasia: ['bmp', 'bmp', 'infantry', 'infantry'],
  camerica: ['bmp', 'bmp', 'infantry', 'infantry'],
};
const ESCORT_AMBUSH: UnitKind[] = ['btr', 'infantry', 'infantry'];
/** TROOPS IN CONTACT: tanks and BMPs, more where our positions have Abrams. */
const ASSAULT_KINDS: Record<RegionId, UnitKind[]> = {
  europe: ['tank', 'tank', 'tank', 'tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp', 'bmp'],
  mideast: ['tank', 'tank', 'tank', 'tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp', 'bmp'],
  seasia: ['tank', 'tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp', 'bmp'],
  camerica: ['tank', 'tank', 'tank', 'tank', 'bmp', 'bmp', 'bmp', 'bmp'],
};
/** An ambush opens fire at this range, metres. */
export const AMBUSH_OPEN = 1000;
/** ESCORT: the Hind waits this far off the route, metres. */
const HIND_OFF = 1500;
const CALLSIGNS = ['SABRE', 'IRON', 'BULLDOG', 'WARRIOR', 'DRAGON', 'MUSTANG'];

/**
 * The way along the roads from `from` to `to`: on the road that saves most, if driving off-road
 * costs twice as much as on it; straight across when no road helps.
 */
export function roadRoute(world: World, from: XZ, to: XZ): XZ[] {
  const direct = Math.hypot(to[0] - from[0], to[1] - from[1]);
  let best: XZ[] = [from, to];
  let bestCost = direct * 2;
  for (const r of world.roads) {
    const pts = r.pts.filter(([x, z]) => Math.abs(x) < HALF - 200 && Math.abs(z) < HALF - 200);
    if (pts.length < 2) continue;
    const nearest = (p: XZ) => pts.reduce((bi, q, i) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(pts[bi][0] - p[0], pts[bi][1] - p[1]) ? i : bi), 0);
    const i = nearest(from), j = nearest(to);
    if (i === j) continue;
    const part = i < j ? pts.slice(i, j + 1) : pts.slice(j, i + 1).reverse();
    let along = 0;
    for (let k = 1; k < part.length; k++) along += Math.hypot(part[k][0] - part[k - 1][0], part[k][1] - part[k - 1][1]);
    const off = Math.hypot(part[0][0] - from[0], part[0][1] - from[1]) + Math.hypot(part[part.length - 1][0] - to[0], part[part.length - 1][1] - to[1]);
    const cost = off * 2 + along;
    if (cost < bestCost) {
      bestCost = cost;
      best = [from, ...part, to];
    }
  }
  return best;
}

/** The last `max` metres of a route. */
function lastOf(route: XZ[], max: number): XZ[] {
  const p = makePath(route);
  if (p.length <= max) return route;
  const start = pointAt(p, p.length - max);
  return [[start.x, start.z], ...route.filter((_, i) => p.at[i] > p.length - max)];
}

/** A group set up off the route at a share of the way along, facing it. */
function ambushOn(world: World, route: XZ[], kinds: UnitKind[], group: number, rand: () => number, ours: Position[]): ExtraUnit[] | null {
  const p = makePath(route);
  for (let k = 0; k < 60; k++) {
    const q = pointAt(p, p.length * (AMBUSH_AT[0] + rand() * (AMBUSH_AT[1] - AMBUSH_AT[0])));
    const side = (rand() < 0.5 ? -1 : 1) * (AMBUSH_SIDE[0] + rand() * (AMBUSH_SIDE[1] - AMBUSH_SIDE[0]));
    const rx = Math.cos(q.heading), rz = Math.sin(q.heading);
    // the open ground nearest the spot: in the hills the roadside is mostly slope
    const at = parkNear(world, q.x + rx * side, q.z + rz * side, 150);
    if (!at) continue;
    const [x, z] = at;
    if (ours.some((p) => Math.hypot(p.x - x, p.z - z) < GROUP_CLEAR)) continue;
    const facing = headingTo(q.x - x, q.z - z);
    return kinds.map((kind, i) => {
      const a = facing + Math.PI / 2;
      const off = (i - (kinds.length - 1) / 2) * 45;
      const [ux, uz] = parkNear(world, x + Math.sin(a) * off, z - Math.cos(a) * off, 100) ?? [x + Math.sin(a) * off, z - Math.cos(a) * off];
      return { kind, x: ux, z: uz, heading: facing, group };
    });
  }
  return null;
}

/** A ground mission asked for by name (offers.ts): the task, and the zone attacked (ours into it, or theirs at our position there). */
export interface GroundWant {
  task: 'attack' | 'contact';
  zone: number;
  /** TAKE THE BRIDGE INTACT (seize.ts `takeBridge`): the attack goes over this bridge. */
  bridge?: number;
}

/**
 * The war's ground mission for this seed, or null for a strike (most missions, and any whose
 * pieces don't fit). `groups` are the sector's enemy groups: the enemy part gets the next id.
 * `want` asks for one task at one zone (a mission chosen on the war map); null if it doesn't fit.
 */
export function planGround(world: World, seed: number, groups: UnitGroup[], want?: GroundWant): GroundPlan | null {
  const map = world.war;
  if (!map) return null;
  const rand = rng(seed * 43 + 29);
  if (rand() >= GROUND_SHARE && !want) return null;
  let r = rand();
  const first = TASK_ODDS.findIndex(([, p]) => (r -= p) < 0);
  const order = want ? [want.task] : [...TASK_ODDS.slice(first), ...TASK_ODDS.slice(0, first)].map(([t]) => t);
  const callsign = CALLSIGNS[Math.floor(rand() * CALLSIGNS.length)];
  const id = groups.length;
  for (const task of order) {
    const ours = positions(world, map, seed, groups);
    const plan = task === 'attack' && want?.bridge != null ? planSeize(world, map, id, rand, ours, groups, want.zone, want.bridge)
      : task === 'attack' ? planAttack(world, map, id, rand, ours, groups, want?.zone)
      : task === 'contact' ? planContact(world, map, want ? ours.filter((p) => p.zone === want.zone) : ours, id, rand)
      : planEscort(world, map, id, rand, ours);
    if (plan) return { ...plan, callsign };
  }
  return null;
}

type Planned = Omit<GroundPlan, 'callsign'>;

/** SUPPORT THE ATTACK: from a zone of ours into the contested zone next to it, nearest home. */
function planAttack(world: World, map: WarMap, id: number, rand: () => number, ours: Position[], groups: UnitGroup[], zone?: number): Planned | null {
  const { layout, zones } = map;
  const home = world.home;
  // the zone HQ means to take (offers.ts), contested or the enemy's; or the contested one nearest home
  const targets = (zone !== undefined
    ? [layout.zones[zone]].filter((z) => zones[z.id].owner !== 'us')
    : layout.zones.filter((z) => zones[z.id].owner === 'contested' && z.id !== layout.hq))
    .filter((z) => z.neighbours.some((n) => zones[n].owner === 'us'))
    .sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z));
  for (const t of targets) {
    // the place itself may be a hill or a church in the trees: the open ground in its zone nearest it
    const goal = parkNear(world, t.x, t.z, GOAL_REACH, (x, z) => zoneAt(layout, x, z) === t.id);
    if (!goal) continue;
    // start a kilometre or more into a zone of ours from the border, on the line between the two places
    let start: XZ | null = null;
    for (const from of t.neighbours.filter((n) => zones[n].owner === 'us').sort((a, b) => zones[b].us - zones[a].us)) {
      const f = layout.zones[from];
      const d = Math.hypot(t.x - f.x, t.z - f.z) || 1;
      for (const back of ATTACK_START) {
        start = parkNear(world, (t.x + f.x) / 2 - ((t.x - f.x) / d) * back, (t.z + f.z) / 2 - ((t.z - f.z) / d) * back, 500, (x, z) => zones[zoneAt(layout, x, z)].owner === 'us');
        if (start) break;
      }
      if (start) break;
    }
    if (!start) continue;
    // the column sets off out of the enemy's reach, as the positions stand: a longer drive if it must
    const road = roadRoute(world, start, goal);
    const route = [ATTACK_ROUTE, ATTACK_ROUTE * 1.5].map((max) => lastOf(road, max)).find(([[x, z]]) => !groups.some((g) => Math.hypot(g.x - x, g.z - z) < GROUP_CLEAR));
    // a bridge down on the way, no pontoon: the column would only reach the river (PLAN.md 24.6)
    if (!route || routeCut(world, makePath(route))) continue;
    const enemy = ambushOn(world, route, AMBUSH_KINDS[REGION.id], id, rand, ours);
    if (!enemy) continue;
    const ax = enemy.reduce((s, u) => s + u.x, 0) / enemy.length, az = enemy.reduce((s, u) => s + u.z, 0) / enemy.length;
    return {
      task: 'attack',
      // a longer drive (round the enemy's groups) goes faster, so the attack takes about as long
      column: { kinds: ATTACK_COLUMN[REGION.id], route, speed: ATTACK_SPEED * Math.max(1, makePath(route).length / ATTACK_ROUTE), halts: true },
      enemy,
      group: { id, x: ax, z: az, label: 'MECH INFANTRY' },
      position: null,
      dest: t.name,
      x: goal[0],
      z: goal[1],
    };
  }
  return null;
}

/** TAKE THE BRIDGE INTACT: the sappers wait this far past the bridge's far end, and this far off the road, metres. */
const SAPPERS_BEYOND = [30, 70];
/** It starts at least this far back from the bridge, at most this far, searched on a grid this fine, metres. */
const SEIZE_BACK = 1000;
const SEIZE_REACH = 6000;
const SEIZE_GRID = 200;
const SAPPERS_SIDE = [20, 45];

/**
 * TAKE THE BRIDGE INTACT (seize.ts): from our bank over the bridge to SEIZE_BEYOND past its far
 * end in the zone attacked, the ambush on the way, the sappers at the far end.
 */
function planSeize(world: World, map: WarMap, id: number, rand: () => number, ours: Position[], groups: UnitGroup[], zone: number, i: number): Planned | null {
  const b = world.bridges?.[i];
  if (!b) return null;
  const s = theirEnd(world, i);
  const ux = b.ux * s, uz = b.uz * s;
  const at = (k: number, side = 0): XZ => [b.x + ux * k - uz * side, b.z + uz * k + ux * side];
  const nearEnd = at(-b.half - 8), farEnd = at(b.half + 8), goal = at(b.half + SEIZE_BEYOND);
  const { layout, zones } = map;
  const near = zoneAt(layout, ...nearEnd);
  if (zoneAt(layout, ...goal) !== zone || (near !== zone && zones[near]?.owner !== 'us')) return null;
  if (Math.abs(goal[0]) > HALF - 300 || Math.abs(goal[1]) > HALF - 300) return null;
  // start on the open ground of ours nearest the bridge, on our side of it, a kilometre or more back
  // (a RIVER CROSSING zone reaches well back from the river, and the road may wind away from ours)
  const [nx, nz] = nearEnd;
  let start: XZ | null = null;
  let best = SEIZE_REACH;
  for (let gx = -SEIZE_REACH; gx <= SEIZE_REACH; gx += SEIZE_GRID) {
    for (let gz = -SEIZE_REACH; gz <= SEIZE_REACH; gz += SEIZE_GRID) {
      const d = Math.hypot(gx, gz);
      if (d < SEIZE_BACK || d >= best) continue;
      const x = nx + gx, z = nz + gz;
      if ((x - b.x) * ux + (z - b.z) * uz > 0 || zones[zoneAt(layout, x, z)]?.owner !== 'us' || !parkable(world, x, z)) continue;
      best = d;
      start = [x, z];
    }
  }
  if (!start) return null;
  // by road to a point short of the bridge (none of the road on or past it), then over it
  const approach = at(-b.half - 40);
  const onNear = ([x, z]: XZ) => (x - b.x) * ux + (z - b.z) * uz < -b.half - 20;
  const road = roadRoute(world, start, approach).filter((p, k, all) => k === 0 || k === all.length - 1 || onNear(p));
  const full: XZ[] = [...road, nearEnd, farEnd, goal];
  const route = [ATTACK_ROUTE, ATTACK_ROUTE * 1.5].map((max) => lastOf(full, max)).find(([[x, z]]) => !groups.some((g) => Math.hypot(g.x - x, g.z - z) < GROUP_CLEAR));
  if (!route || routeCut(world, makePath(route))) return null;
  const enemy = ambushOn(world, route, AMBUSH_KINDS[REGION.id], id, rand, ours);
  if (!enemy) return null;
  // the sappers: off the road just past the far end, facing the bridge
  const sid = id + 1;
  const side = rand() < 0.5 ? -1 : 1;
  const sappers = SEIZE_SAPPERS.map((kind, k) => {
    const along = b.half + SAPPERS_BEYOND[0] + (k / Math.max(1, SEIZE_SAPPERS.length - 1)) * (SAPPERS_BEYOND[1] - SAPPERS_BEYOND[0]);
    const off = side * (SAPPERS_SIDE[0] + rand() * (SAPPERS_SIDE[1] - SAPPERS_SIDE[0]));
    const [x, z] = at(along, off);
    return { kind, x, z, heading: headingTo(b.x - x, b.z - z), group: sid };
  });
  const roll = rand();
  const ax = enemy.reduce((t, u) => t + u.x, 0) / enemy.length, az = enemy.reduce((t, u) => t + u.z, 0) / enemy.length;
  const sx = sappers.reduce((t, u) => t + u.x, 0) / sappers.length, sz = sappers.reduce((t, u) => t + u.z, 0) / sappers.length;
  return {
    task: 'attack',
    column: { kinds: ATTACK_COLUMN[REGION.id], route, speed: ATTACK_SPEED * Math.max(1, makePath(route).length / ATTACK_ROUTE), halts: true },
    enemy: [...enemy, ...sappers],
    group: { id, x: ax, z: az, label: 'MECH INFANTRY' },
    position: null,
    dest: layout.zones[zone].name,
    x: goal[0],
    z: goal[1],
    seize: { bridge: i, name: bridgeName(world, layout, i), group: { id: sid, x: sx, z: sz, label: 'SAPPERS' }, roll },
  };
}

/** TROOPS IN CONTACT: tanks and BMPs ASSAULT_OUT in front of one of our positions, coming at it. */
function planContact(world: World, map: WarMap, ps: Position[], id: number, rand: () => number): Planned | null {
  const start = Math.floor(rand() * Math.max(1, ps.length));
  for (let k = 0; k < ps.length; k++) {
    const p = ps[(start + k) % ps.length];
    // where it forms up: in front, on open ground in the enemy's zones, out of the position's sight if it can
    const eye: Vec3 = [p.x, terrainHeight(world, p.x, p.z) + 3, p.z];
    let at: { x: number; z: number } | null = null;
    for (const turn of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6]) {
      const h = p.heading + turn;
      const x = p.x + Math.sin(h) * ASSAULT_OUT, z = p.z - Math.cos(h) * ASSAULT_OUT;
      if (!parkable(world, x, z) || map.zones[zoneAt(map.layout, x, z)].owner === 'us') continue;
      at ??= { x, z };
      if (!lineOfSight(world, eye, [x, terrainHeight(world, x, z) + 2, z])) {
        at = { x, z };
        break;
      }
    }
    if (at) {
      const { x, z } = at;
      const facing = headingTo(p.x - x, p.z - z);
      const rx = Math.cos(facing), rz = Math.sin(facing);
      const kinds = ASSAULT_KINDS[REGION.id];
      const enemy = kinds.map((kind, i) => {
        const off = (i - (kinds.length - 1) / 2) * ASSAULT_GAP;
        return { kind, x: x + rx * off, z: z + rz * off, heading: facing, group: id };
      });
      return {
        task: 'contact',
        column: null,
        enemy,
        group: { id, x, z, label: 'ARMOR' },
        position: { x: p.x, z: p.z },
        dest: map.layout.zones[p.zone].name,
        x,
        z,
      };
    }
  }
  return null;
}

/** ESCORT: trucks from home to a forward base we hold, an ambush on the way and a Hind off it. */
function planEscort(world: World, map: WarMap, id: number, rand: () => number, ours: Position[]): Planned | null {
  const home = world.home;
  const bases = world.bases.filter((b) => b.forward && b.friendly && map.zones[zoneAt(map.layout, b.x, b.z)].owner === 'us');
  if (!bases.length) return null;
  const b = bases[Math.floor(rand() * bases.length)];
  // from the edge of home to the edge of the base, so the trucks don't start on the pads
  const d = Math.hypot(b.x - home.x, b.z - home.z) || 1;
  const ux = (b.x - home.x) / d, uz = (b.z - home.z) / d;
  const route = roadRoute(world, [home.x + ux * 400, home.z + uz * 400], [b.x - ux * 300, b.z - uz * 300]);
  // not offered while its route is cut by a bridge down (PLAN.md 24.6)
  if (routeCut(world, makePath(route))) return null;
  const enemy = ambushOn(world, route, ESCORT_AMBUSH, id, rand, ours);
  if (!enemy) return null;
  const p = makePath(route);
  const q = pointAt(p, p.length * 0.65);
  for (const side of [1, -1]) {
    const hx = q.x + Math.cos(q.heading) * HIND_OFF * side, hz = q.z + Math.sin(q.heading) * HIND_OFF * side;
    if (Math.abs(hx) > HALF - 500 || Math.abs(hz) > HALF - 500) continue;
    enemy.push({ kind: 'hind', x: hx, z: hz, heading: headingTo(q.x - hx, q.z - hz), group: id });
    break;
  }
  const ground = enemy.filter((u) => u.kind !== 'hind');
  return {
    task: 'escort',
    column: { kinds: CONVOY[REGION.id], route, speed: ESCORT_SPEED, halts: false },
    enemy,
    group: { id, x: ground.reduce((s, u) => s + u.x, 0) / ground.length, z: ground.reduce((s, u) => s + u.z, 0) / ground.length, label: 'AMBUSH' },
    position: null,
    dest: b.name,
    x: b.x,
    z: b.z,
  };
}

/** Our column's units for a plan, ids from `first`: in line on the route, the lead at the front. */
export function columnUnits(world: World, plan: GroundPlan, first: number): Unit[] {
  if (!plan.column) return [];
  const path = makePath(plan.column.route);
  const zone = world.war ? zoneAt(world.war.layout, plan.column.route[0][0], plan.column.route[0][1]) : 0;
  const n = plan.column.kinds.length;
  return plan.column.kinds.map((kind, i) => {
    const q = pointAt(path, (n - 1 - i) * COLUMN_GAP);
    return ourUnit(world, first + i, kind, q.x, q.z, q.heading, COLUMN_GROUP, { role: 'column', zone, value: COLUMN_VALUE[kind] ?? 0.5 });
  });
}

/** Set the plan going in a new battle: the column and the assault (their units are already in c.units). */
export function startGround(c: Combat, plan: GroundPlan) {
  const t = c.troops;
  if (plan.task !== 'contact') t.ambush = plan.group.id;
  if (plan.column) {
    const ids = c.units.filter((u) => u.group === COLUMN_GROUP).map((u) => u.id);
    t.column = {
      group: COLUMN_GROUP, ids, path: makePath(plan.column.route), s: (ids.length - 1) * COLUMN_GAP, speed: plan.column.speed, gap: COLUMN_GAP,
      state: 'wait', firedAt: -99, halts: plan.column.halts, callsign: plan.callsign, dest: plan.dest, late: SET_OFF_LATE,
    };
    const z = plan.seize;
    if (z) {
      const v = t.column;
      // the bridge's ends are the route's last points but the goal
      const at = v.path.at;
      v.late = SEIZE_LATE;
      v.seize = {
        bridge: z.bridge, name: z.name, group: z.group.id, ids: c.units.filter((u) => u.group === z.group.id).map((u) => u.id), roll: z.roll,
        state: 'waiting', charge: 0, near: at[at.length - 3], far: at[at.length - 2], held: null,
      };
    }
  }
  if (plan.task === 'contact' && plan.position) {
    const units = c.units.filter((u) => u.group === plan.group.id && !u.air);
    const p = plan.position;
    const facing = headingTo(p.x - plan.x, p.z - plan.z);
    const rx = Math.cos(facing), rz = Math.sin(facing);
    t.assault = {
      group: plan.group.id,
      ids: units.map((u) => u.id),
      from: units.map((u) => [u.x, u.z] as XZ),
      to: units.map((_, i) => {
        const off = (i - (units.length - 1) / 2) * ASSAULT_GAP * 0.6;
        return [p.x + rx * off, p.z + rz * off] as XZ;
      }),
      speed: ASSAULT_SPEED,
      state: 'wait',
      startAt: ASSAULT_LATE,
      x: p.x,
      z: p.z,
      callsign: plan.callsign,
      dest: plan.dest,
    };
  }
}

/**
 * A ground mission's objective, or null if `group` is not one: the column on its objective with
 * at least half of it, or the assault beaten back (half of it destroyed).
 */
export function groundDone(c: Combat, group: number): boolean | null {
  const t = c.troops;
  if (t.column && group === t.column.group) return t.column.state === 'arrived';
  // TAKE THE BRIDGE INTACT's sappers: both trucks destroyed
  if (t.column?.seize && group === t.column.seize.group) return sappersDown(c, t.column.seize);
  if (t.assault && group === t.assault.group) return t.assault.state === 'back';
  return null;
}

// ---------------------------------------------------------------- after the mission

/** Our troops' change in each zone's strength (war.ts): survivors of a position against what it stood for, a column's survivors where they are. */
export function troopChange(c: Combat, map: WarMap): { zone: number; change: number }[] {
  const change = new Map<number, number>();
  const addTo = (zone: number, v: number) => change.set(zone, (change.get(zone) ?? 0) + v);
  for (const u of c.units) {
    const t = u.troop;
    if (!t || t.role === 'guns') continue;
    if (t.role === 'hold') {
      if (!u.alive) addTo(t.zone, -t.value);
    } else if (u.alive) addTo(zoneAt(map.layout, u.x, u.z), t.value);
  }
  return [...change.entries()].filter(([, v]) => Math.abs(v) > 0.01).map(([zone, v]) => ({ zone, change: Math.round(v * 10) / 10 }));
}

/** One line for the debrief on how our troops did, or ''. */
export function troopNews(c: Combat): string {
  const t = c.troops;
  const lost = c.units.filter((u) => u.troop && !u.alive).length;
  const v = t.column, a = t.assault;
  if (v) {
    const left = v.ids.filter((id) => c.units[id].alive).length;
    const z = v.seize;
    if (z) {
      const name = z.name.replace(/^THE BRIDGE NEAR /, 'the bridge near ').replace(/^THE (.*) BRIDGE$/, 'the $1 bridge');
      if (v.state === 'arrived') return `${v.callsign} took ${name} intact with ${left} of ${v.ids.length} vehicles. Our supply crosses there.`;
      if (z.state === 'blown') return `They blew ${name} in front of ${v.callsign}: ${left} of ${v.ids.length} vehicles left.`;
      // stopped at a bridge that fell some other way
      if (z.held && v.state === 'failed') return `${name[0].toUpperCase()}${name.slice(1)} fell in front of ${v.callsign}: ${left} of ${v.ids.length} vehicles left.`;
    }
    if (v.state === 'arrived') return v.halts ? `${v.callsign} took ${v.dest} with ${left} of ${v.ids.length} vehicles.` : `The convoy reached ${v.dest} with ${left} of ${v.ids.length} vehicles.`;
    return v.halts ? `The attack on ${v.dest} stalled: ${left} of ${v.ids.length} vehicles left.` : `The convoy did not reach ${v.dest}.`;
  }
  if (a) {
    if (a.state === 'back') return `The attack on ${a.dest} was beaten back.`;
    if (a.state === 'arrived') return `Our position at ${a.dest} was overrun.`;
  }
  return lost > 0 ? `We lost ${lost} of our own vehicles and squads on the ground.` : '';
}
