// Ground units: what they are, how tough they are, and where they stand in the sector.
// Placement is seeded, so the same seed always gives the same targets.

import { groupShare, STRONG } from './front';
import { enemySide, frontZones, reachToEnemy, zoneAt, type ZoneState } from './war';
import { REGION } from './region';
import type { EnemyLine } from './mission';
import { CAMP_SPREAD, HALF, SCALE, onLowland, terrainHeight, type World } from './terrain';
import { fieldValue } from './heightfield';
import { rng } from './math';
import type { Troop } from './troops';

/** How a target takes damage. Soft targets fall to the cannon and rockets, armour needs Hellfires. */
export type Armor = 'soft' | 'light' | 'heavy' | 'bunker';

export type UnitKind = 'tank' | 'bmp' | 'btr' | 'zsu' | 'sa9' | 'truck' | 'infantry' | 'bunker' | 'hind' | 'vulcan' | 's60'
  // our own troops (troops.ts)
  | 'm1' | 'm2' | 'm113' | 'm35' | 'gi' | 'm109' | 'hmmwv' | 'm551';

/** Our own troops' kinds: friend or foe at a glance for the TADS and the map. */
export const OUR_KINDS: ReadonlySet<UnitKind> = new Set<UnitKind>(['m1', 'm2', 'm113', 'm35', 'gi', 'm109', 'hmmwv', 'm551']);

export interface UnitType {
  name: string;
  armor: Armor;
  hp: number;
  /** Hit sphere radius and the height of its centre above the ground, metres. */
  radius: number;
  height: number;
  /** Flies (Hind). */
  air?: boolean;
}

export const UNIT_TYPES: Record<UnitKind, UnitType> = {
  tank: { name: 'T-74 TANK', armor: 'heavy', hp: 10, radius: 4.2, height: 1.4 },
  bmp: { name: 'BMP-2 APC', armor: 'light', hp: 6, radius: 3.8, height: 1.2 },
  btr: { name: 'BTR-70 APC', armor: 'light', hp: 6, radius: 4, height: 1.2 },
  zsu: { name: 'ZSU-23-4', armor: 'light', hp: 6, radius: 3.8, height: 1.4 },
  sa9: { name: 'SA-9 SAM', armor: 'light', hp: 6, radius: 3.8, height: 1.4 },
  truck: { name: 'SUPPLY TRUCK', armor: 'soft', hp: 4, radius: 3.5, height: 1.3 },
  infantry: { name: 'INFANTRY', armor: 'soft', hp: 3, radius: 5, height: 0.9 },
  bunker: { name: 'BUNKER', armor: 'bunker', hp: 10, radius: 5, height: 1.2 },
  hind: { name: 'MI-24 HIND', armor: 'light', hp: 8, radius: 9, height: 2, air: true },
  s60: { name: 'S-60 57MM', armor: 'light', hp: 5, radius: 4, height: 1.4 },
  /** Friendly air defence guarding each of our bases. */
  vulcan: { name: 'M163 VULCAN', armor: 'light', hp: 6, radius: 3.6, height: 1.3 },
  // our own troops (troops.ts)
  m1: { name: 'M1 ABRAMS', armor: 'heavy', hp: 10, radius: 4.4, height: 1.3 },
  m2: { name: 'M2 BRADLEY', armor: 'light', hp: 6, radius: 3.8, height: 1.4 },
  m113: { name: 'M113 APC', armor: 'light', hp: 5, radius: 3.4, height: 1.1 },
  m35: { name: 'M35 TRUCK', armor: 'soft', hp: 4, radius: 3.6, height: 1.4 },
  gi: { name: 'US INFANTRY', armor: 'soft', hp: 3, radius: 5, height: 0.9 },
  m109: { name: 'M109 HOWITZER', armor: 'light', hp: 6, radius: 4, height: 1.6 },
  hmmwv: { name: 'HMMWV', armor: 'soft', hp: 4, radius: 2.8, height: 1 },
  m551: { name: 'M551 SHERIDAN', armor: 'light', hp: 7, radius: 3.8, height: 1.3 },
};

/** A unit's name as fielded in the current region, e.g. "T-62 TANK" in the Middle East. */
export function unitName(kind: UnitKind): string {
  return REGION.kit[kind]?.name ?? UNIT_TYPES[kind].name;
}

/** Missile seeker quality: how easily flares and the IR jammer fool it. */
export type Seeker = 'poor' | 'fair' | 'good';

/**
 * What a ground unit can do against the helicopter.
 * Search finds you; tracking takes `trackTime` seconds of continuous sight (radar tracking is
 * faster, and is what chaff and the radar jammer break); then it fires when in `range`.
 */
export interface Threat {
  /** flak: single heavy shells on time fuzes that burst in the air. */
  weapon: 'gun' | 'sam' | 'flak';
  track: 'optical' | 'radar';
  seeker?: Seeker;
  range: number;
  trackTime: number;
  /** Seconds between bursts or launches. */
  reload: number;
  /** Missiles carried; guns never run dry. */
  ammo: number;
  /** A radar director sees this much farther than the crew's eyes (unless jammed). */
  reach?: number;
}

export const THREATS: Partial<Record<UnitKind, Threat>> = {
  zsu: { weapon: 'gun', track: 'radar', range: 2500, trackTime: 6, reload: 1.5, ammo: Infinity },
  s60: { weapon: 'flak', track: 'radar', range: 4000, trackTime: 7, reload: 4.5, ammo: Infinity, reach: 1.6 },
  bunker: { weapon: 'gun', track: 'optical', range: 2000, trackTime: 8, reload: 3, ammo: Infinity },
  sa9: { weapon: 'sam', track: 'optical', seeker: 'fair', range: 4200, trackTime: 9, reload: 12, ammo: 4 },
  infantry: { weapon: 'sam', track: 'optical', seeker: 'poor', range: 3500, trackTime: 12, reload: 20, ammo: 2 },
  bmp: { weapon: 'sam', track: 'optical', seeker: 'poor', range: 3500, trackTime: 14, reload: 30, ammo: 1 },
  // ours: fires only on a helicopter that failed the countersign
  vulcan: { weapon: 'gun', track: 'radar', range: 2200, trackTime: 4, reload: 2, ammo: Infinity },
};

const OPTICAL_S60: Threat = { ...THREATS.s60!, track: 'optical' };
/** A towed 14.5 or 23 mm mount: the same fire, but aimed by eye with no radar. */
const OPTICAL_ZSU: Threat = { ...THREATS.zsu!, track: 'optical' };
/** The newer shoulder-fired missile: a better seeker, a little more reach, three rounds. */
const NEW_MISSILE: Threat = { ...THREATS.infantry!, seeker: 'fair', range: 4200, trackTime: 10, ammo: 3 };

/** A unit's weapon as fielded in the current region and enemy line (some 57s have no radar). */
export function threatOf(kind: UnitKind, line: EnemyLine): Threat | undefined {
  if (kind === 's60' && REGION.opticalGuns.includes(line)) return OPTICAL_S60;
  if (kind === 'zsu' && REGION.kit.zsu?.optical) return OPTICAL_ZSU;
  if (kind === 'infantry' && REGION.newMissiles) return NEW_MISSILE;
  return THREATS[kind];
}

/** Flight state of an air unit. */
export interface AirState {
  vx: number;
  vy: number;
  vz: number;
  /** wait: parked in the open; return: flying back to its spot after losing you; raid: making runs on one of our bases (raid.ts). */
  mode: 'wait' | 'attack' | 'extend' | 'return' | 'raid';
  /** A raider's target base centre (raid.ts), and seconds left on its run out. Cleared when the raid ends. */
  raidX?: number;
  raidZ?: number;
  raidOut?: number;
  /** Where it waits; set on its first step. */
  homeX?: number;
  homeZ?: number;
  modeTime: number;
  gunCool: number;
  /** Shot down and falling. */
  falling: boolean;
  /** The last burst was at our scout helicopter, not you. */
  onScout?: boolean;
  /** Co-op: the last burst was at the other player (their mark id). */
  onMate?: number;
}

export interface Unit {
  id: number;
  kind: UnitKind;
  x: number;
  y: number;
  z: number;
  heading: number;
  hp: number;
  alive: boolean;
  enemy: boolean;
  group: number;
  air?: AirState;
  /** Index in world.bases of the base a friendly unit guards. */
  base?: number;
  /** RUGGED: an observation post on high ground. It does not fight; it spots you and alerts its group. */
  post?: boolean;
  /** A standoff strike's air defence umbrella over the primary (mission.ts): not part of the objective. */
  umbrella?: boolean;
  /** Destroyed by the wingman (wingman.ts, half the target points), by the other player in co-op (none of yours), or in the ground fight (troops.ts: nobody's). */
  killer?: 'wing' | 'mate' | 'troops';
  /** Came with a reinforcement convoy (onpad.ts): not part of any objective. */
  convoy?: boolean;
  /** One of our own troops (troops.ts): a position, the battery, or a mission's column. */
  troop?: Troop;
}

export interface UnitGroup {
  id: number;
  x: number;
  z: number;
  /** Short description for the radio, e.g. "ARMOR". */
  label: string;
}

/** Groups that set up in a camp in the woods where the region has them. */
const CAMPED = ['INFANTRY', 'BUNKERS', 'SUPPLY'];

/** The enemy groups come from the region (region.ts). */
const themes = () => REGION.themes;

/** Flat enough to park on: open country under the spot and close around it. */
function flat(world: World, x: number, z: number, r: number): boolean {
  for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
    if (!onLowland(world, x + dx, z + dz)) return false;
  }
  return true;
}

/** How many groups a zone fields: none in ours, two where the enemy holds in strength (4 of 10 and up), one where it is weak. */
export function zoneCap(s: ZoneState): number {
  return s.owner === 'us' ? 0 : s.enemy >= 4 ? 2 : s.enemy >= 1 ? 1 : 0;
}

export function placeUnits(world: World, seed: number): { units: Unit[]; groups: UnitGroup[] } {
  const rand = rng(seed);
  const units: Unit[] = [];
  const groups: UnitGroup[] = [];
  const home = world.home;
  let tries = 0;
  // RUGGED: air defence sets up where the roads run through valleys and passes
  const passes = world.heights ? valleyPoints(world) : [];
  const camps = world.camps ?? [];
  // a bigger sector gets the set of groups again for each doubling of its side
  const THEMES = themes();
  const k = SCALE;
  // the enemy's strength on this front (front.ts): a weak enemy fields fewer groups, a strong one
  // an extra air defence group (and an extra Hind, below)
  const strength = world.enemyStrength;
  const usual = THEMES.length * SCALE;
  const plan = Array.from({ length: strength === undefined ? usual : Math.max(2, Math.round(usual * groupShare(strength))) }, (_, i) => THEMES[i % THEMES.length]);
  const strong = strength !== undefined && strength > STRONG;
  const air = THEMES.find((t) => t.label === 'AIR DEFENSE');
  // early in the list: a crowded sector runs out of room for the last groups
  if (strong && air) plan.splice(2, 0, air);
  const want = plan.length;
  const themeOf = (i: number) => plan[i] ?? THEMES[i % THEMES.length];
  /** Room for a group here: not too near home or too far, clear of our forward bases and the other groups. */
  // the front (front.ts, war.ts): groups stand on the enemy's ground, and the near band starts at its edge
  const toLine = Math.max(0, reachToEnemy(world, home.x, home.z) - 2500 * k);
  // with zones, each zone fields what its enemy strength allows, and the first groups stand where the fighting is
  const war = world.war;
  const inZone = war ? war.zones.map(() => 0) : [];
  const fight = new Set(war ? frontZones(war) : []);
  // the war's plans (war.ts): the first group masses where the enemy will attack, the second holds the zone HQ means to take
  const aimed = war?.plan ? [war.plan.enemy?.from ?? null, war.plan.ours?.to ?? null] : [];
  /** The zone the next group is sent to, while there is time to find room in it. */
  const aim = () => (war && tries < 300 * k * k ? aimed[groups.length] ?? null : null);
  const fits = (x: number, z: number, near: boolean) => {
    // a mission needs two groups: late in the search the first two may stand anywhere
    const late = groups.length < 2 && tries > 400 * k * k;
    if (!late && !enemySide(world, x, z)) return false;
    const want = aim();
    const aiming = want !== null;
    if (war && !late) {
      const zi = zoneAt(war.layout, x, z);
      if (inZone[zi] >= zoneCap(war.zones[zi])) return false;
      if (aiming && zi !== want) return false;
      if (near && fight.size && !fight.has(zi) && tries < 250 * k * k) return false;
    }
    const d = Math.hypot(x - home.x, z - home.z);
    // first groups closer to home so there is something to find quickly (unless sent somewhere)
    if (d < 2500 * k || d > (near && !aiming && tries < 250 * k * k ? 5000 * k : 9000 * k) + toLine) return false;
    if (world.bases.some((b) => b.forward && Math.hypot(x - b.x, z - b.z) < 2000)) return false;
    return !groups.some((g) => Math.hypot(g.x - x, g.z - z) < 1500 * k);
  };
  while (groups.length < want && tries < 500 * k * k) {
    tries++;
    // jungle and highland: infantry, bunkers and supplies hide in a camp in the woods, if one is free
    const open = CAMPED.includes(themeOf(groups.length).label) ? camps.filter((c) => fits(c.x, c.z, groups.length < 2)) : [];
    const camp = open.length > 0;
    const want = aim();
    const guard = !camp && want === null && passes.length > 0 && (themeOf(groups.length).label === 'AIR DEFENSE' || themeOf(groups.length).label === 'BUNKERS') && tries < 300 * k * k;
    let x: number, z: number;
    if (camp) {
      ({ x, z } = open[Math.floor(rand() * open.length)]);
    } else if (want !== null) {
      // somewhere in the zone it is sent to
      const poly = war!.layout.zones[want].poly;
      const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
      x = Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs));
      z = Math.min(...zs) + rand() * (Math.max(...zs) - Math.min(...zs));
    } else if (guard) {
      // beside the road, not on it
      const p = passes[Math.floor(rand() * passes.length)];
      x = p.x + p.nx * 110;
      z = p.z + p.nz * 110;
    } else {
      x = (rand() - 0.5) * (2 * HALF - 1600);
      z = (rand() - 0.5) * (2 * HALF - 1600);
    }
    if (!fits(x, z, groups.length < 2 && !guard)) continue;
    // (a group sent to a hilly zone, like one guarding a pass, makes do with less flat ground)
    if (!camp && !flat(world, x, z, guard || want !== null ? 80 : 160)) continue;
    const theme = themeOf(groups.length);
    const group: UnitGroup = { id: groups.length, x, z, label: theme.label };
    groups.push(group);
    if (war) inZone[zoneAt(war.layout, x, z)]++;
    const facing = rand() * Math.PI * 2;
    theme.kinds.forEach((kind, i) => {
      // loose column or cluster around the group centre
      const a = facing + (i - theme.kinds.length / 2) * 0.5 + (rand() - 0.5) * 0.4;
      // in a camp, close together under the edge of the trees
      const r = camp ? 15 + rand() * (CAMP_SPREAD - 15) : 25 + rand() * 70;
      const ux = x + Math.sin(a) * r;
      const uz = z - Math.cos(a) * r;
      units.push({ id: units.length, kind, x: ux, y: terrainHeight(world, ux, uz), z: uz, heading: facing + (rand() - 0.5) * 0.8, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: group.id });
    });
  }
  // Hinds wait in the open some way off far groups (two per six in Europe, one in the Middle East); if a group is too near our
  // bases for that, the next one takes its Hind
  let hinds = 0;
  const order = [2, 4, 5, 3, 1, 0].flatMap((i) => Array.from({ length: k }, (_, n) => i + n * THEMES.length));
  for (const gi of order) {
    const g = groups[gi];
    if (!g || hinds >= REGION.hinds * k + (strong ? 1 : 0)) continue;
    for (let k = 0; k < 20; k++) {
      const a = rand() * Math.PI * 2;
      const x = g.x + Math.sin(a) * 700, z = g.z - Math.cos(a) * 700;
      if (!flat(world, x, z, 20)) continue;
      // well clear of our bases, so they don't come for you before you are airborne
      if (world.bases.some((b) => b.friendly && Math.hypot(x - b.x, z - b.z) < (b.forward ? 3000 : 5000))) continue;
      units.push({
        id: units.length, kind: 'hind', x, y: terrainHeight(world, x, z) + 15, z, heading: a + Math.PI, hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group: g.id,
        air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false },
      });
      hinds++;
      break;
    }
  }
  // a Vulcan at the corner of each of our bases
  world.bases.forEach((b, i) => {
    if (!b.friendly) return;
    units.push({
      id: units.length, kind: 'vulcan', x: b.x + b.w / 2 - 12, y: terrainHeight(world, b.x + b.w / 2 - 12, b.z - b.l / 2 + 12), z: b.z - b.l / 2 + 12, heading: 0,
      hp: UNIT_TYPES.vulcan.hp, alive: true, enemy: false, group: -1, base: i,
    });
  });
  if (world.heights) addPosts(world, seed, units, groups);
  return { units, groups };
}

/** Road points that run between high ground on both sides, with the sideways direction. */
function valleyPoints(world: World): { x: number; z: number; nx: number; nz: number }[] {
  const out: { x: number; z: number; nx: number; nz: number }[] = [];
  for (const r of world.roads) {
    for (let i = 1; i < r.pts.length - 1; i += 3) {
      const [x, z] = r.pts[i];
      if (Math.abs(x) > HALF - 1500 || Math.abs(z) > HALF - 1500) continue;
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      const here = terrainHeight(world, x, z);
      const side = Math.min(terrainHeight(world, x + nx * 600, z + nz * 600), terrainHeight(world, x - nx * 600, z - nz * 600));
      if (side - here > 60) out.push({ x, z, nx, nz });
    }
  }
  return out;
}

/**
 * One observation post per group where there is a summit for it: the highest of a few spots
 * 0.8 to 2.8 km out, well up a mountain. Its own random stream, so the rest stays put.
 */
function addPosts(world: World, seed: number, units: Unit[], groups: UnitGroup[]) {
  const f = world.heights!;
  const rand = rng(seed * 7 + 3);
  for (const g of groups) {
    let best: { x: number; z: number; y: number } | null = null;
    for (let k = 0; k < 80; k++) {
      const a = rand() * Math.PI * 2, d = 800 + rand() * 2000;
      const x = g.x + Math.sin(a) * d, z = g.z - Math.cos(a) * d;
      if (Math.abs(x) > HALF - 400 || Math.abs(z) > HALF - 400) continue;
      if (fieldValue(f, f.rise, x, z) < 100) continue;
      const y = terrainHeight(world, x, z);
      if (!best || y > best.y) best = { x, z, y };
    }
    if (!best) continue;
    units.push({ id: units.length, kind: 'infantry', x: best.x, y: best.y, z: best.z, heading: Math.atan2(g.x - best.x, -(g.z - best.z)), hp: UNIT_TYPES.infantry.hp, alive: true, enemy: true, group: g.id, post: true });
  }
}
