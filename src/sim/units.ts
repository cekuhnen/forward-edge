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

/**
 * How a target takes damage. Soft targets fall to the cannon and rockets, armour needs Hellfires.
 * bunker is reinforced concrete; field is a sandbag or log bunker, which the 30 mm wears down (armorOf).
 */
export type Armor = 'soft' | 'light' | 'heavy' | 'bunker' | 'field';

export type UnitKind = 'tank' | 'bmp' | 'btr' | 'zsu' | 'sa9' | 'truck' | 'infantry' | 'bunker' | 'hind' | 'vulcan' | 's60'
  // the Ka-50, a helicopter hunter: 1997 cockpit, Western Europe only (hokum.ts, PLAN.md section 33)
  | 'hokum'
  // a transport helicopter, only in the airmobile drop (airmobile.ts)
  | 'hip'
  // our own troops (troops.ts)
  | 'm1' | 'm2' | 'm113' | 'm35' | 'gi' | 'm109' | 'hmmwv' | 'm551';

/** The enemy's attack helicopters: the Hind and the Hokum (not the Hip, which carries troops). */
export const ATTACK_HELI: ReadonlySet<UnitKind> = new Set<UnitKind>(['hind', 'hokum']);

/** Our own troops' kinds: friend or foe at a glance for the TADS and the map. */
export const OUR_KINDS: ReadonlySet<UnitKind> = new Set<UnitKind>(['m1', 'm2', 'm113', 'm35', 'gi', 'm109', 'hmmwv', 'm551']);

export interface UnitType {
  name: string;
  armor: Armor;
  hp: number;
  /** Hit sphere radius and the height of its centre above the ground, metres. */
  radius: number;
  height: number;
  /** Flies (Hind, Hip). */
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
  hip: { name: 'MI-8 HIP', armor: 'light', hp: 6, radius: 10, height: 2.4, air: true },
  hokum: { name: 'KA-50 HOKUM', armor: 'light', hp: 8, radius: 8, height: 2, air: true },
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

/** Bunker models built of sandbags or logs rather than concrete. */
const FIELD_WORKS: ReadonlySet<string> = new Set(['sandbagBunker', 'logBunker']);

/** A unit's armour as fielded in the current region: a sandbag or log bunker is field works, not concrete. */
export function armorOf(kind: UnitKind): Armor {
  const a = UNIT_TYPES[kind].armor;
  return a === 'bunker' && FIELD_WORKS.has(REGION.kit[kind]?.model ?? '') ? 'field' : a;
}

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
  /**
   * wait: parked in the open; return: flying back to its spot after losing you; raid: making runs on one of our bases (raid.ts);
   * lift: a Hip flying its own way (airmobile.ts); search: scrambled to a post's grid to look for you (scramble.ts);
   * patrol: a Hokum hopping between lookout spots (hokum.ts).
   */
  mode: 'wait' | 'attack' | 'extend' | 'return' | 'raid' | 'lift' | 'search' | 'patrol';
  /** A raider's target base centre (raid.ts), and seconds left on its run out. Cleared when the raid ends. */
  raidX?: number;
  raidZ?: number;
  raidOut?: number;
  /** A raider's waypoints still to fly before the base, its speed on them (m/s), seconds still to wait on the ground, and whether it presses on to the base when it sees you. */
  raidRoute?: [number, number][];
  raidSpeed?: number;
  raidHold?: number;
  raidPress?: boolean;
  /** Scrambled (scramble.ts): the grid it searches, when it stops looking there (set on arriving), and whether it has flown its one search. */
  searchX?: number;
  searchZ?: number;
  lookUntil?: number;
  searched?: boolean;
  /** Where it waits; set on its first step. */
  homeX?: number;
  homeZ?: number;
  modeTime: number;
  gunCool: number;
  /** IR air-to-air missiles left (left out: a full load, HIND_AAM), and seconds to the next launch. */
  aam?: number;
  aamCool?: number;
  /** It has found our ground team and makes rocket runs on it (team.ts), seconds to the next salvo, and the salvo in flight. */
  teamHunt?: boolean;
  /** The unit of our troops it makes runs on (troops.ts). */
  troopHunt?: number;
  /** Rocket salvos left (left out: a full load, HIND_SALVOS). */
  salvos?: number;
  /** Its last prey was on the ground: with that gone and nothing else in sight, it goes home. */
  onGround?: boolean;
  /** Anti-tank missiles left (left out: a full load, HIND_ATGM), seconds to the next, and the one in flight. */
  atgm?: number;
  atgmCool?: number;
  guided?: { p: [number, number, number]; v: [number, number, number]; target: number; hit: boolean; lost: boolean; life: number; trail: number; speed?: number };
  rocketCool?: number;
  salvo?: { from: [number, number, number]; hits: [number, number, number][]; t0: number; t1: number; trail: number; on: 'team' | 'troops' };
  /** Shot down and falling. */
  falling: boolean;
  /** The last burst was at our scout helicopter, not you. */
  onScout?: boolean;
  /** Co-op: the last burst was at the other player (their mark id). */
  onMate?: number;
  /** Flare salvos left (left out: a full load, HIND_FLARES). */
  flares?: number;
  /** Breaking away from a missile until this time, turning toward this heading (section 23). */
  breakUntil?: number;
  breakHeading?: number;
  /** Diving for cover from a Starstreak until breakUntil: the spot it drops into, x and z (PLAN.md section 32). */
  duck?: [number, number];
  /** Seconds to its next puff of smoke, crippled. */
  smoke?: number;
  /**
   * A Hokum (hokum.ts): Vikhrs left (left out: a full load, HOKUM_VIKHR), its lookout spots and
   * the one it is going to, and how long it holds there; seconds its laser has been on its prey
   * and on whom; sliding sideways until this time, to this side (1 right, -1 left); and, for the
   * second of a pair, the unit id of its lead.
   */
  vikhr?: number;
  spots?: [number, number][];
  spot?: number;
  holdUntil?: number;
  lase?: number;
  laseOn?: string;
  slipUntil?: number;
  slip?: number;
  lead?: number;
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
  killer?: 'wing' | 'mate' | 'troops' | 'arty';
  /** Came with a reinforcement convoy (onpad.ts): not part of any objective. */
  convoy?: boolean;
  /** Raiders being hunted (search.ts): not on the maps, HQ only gives a circle. */
  hunted?: boolean;
  /** One of our own troops (troops.ts): a position, the battery, or a mission's column. */
  troop?: Troop;
  /** How it was destroyed, when you did it (learn.ts): the weapon, and how far off you were, metres. */
  downBy?: string;
  downFrom?: number;
  /** Lies in wait on your usual way in (orbat.ts): not on the maps, never a target in the orders. */
  ambush?: boolean;
  /** A tank worn down by the 30 mm (combat.ts IMMOBILE_HP): it no longer moves, and scores half until finished off. */
  immobile?: boolean;
  /** Wear on a tank's sights from 30 mm hits (combat.ts wearSights), and blinded by it: it aims poorly, pulls back, and scores half until finished off. */
  sights?: number;
  blind?: boolean;
  /** A Hind or Hokum hurt to half its health (enemy.ts): it goes home trailing smoke, fights no more, and scores half until finished off. */
  crippled?: boolean;
}

export interface UnitGroup {
  id: number;
  x: number;
  z: number;
  /** Short description for the radio, e.g. "ARMOR". */
  label: string;
}

/** The label of a group lying in wait on your usual way in (orbat.ts, learn.ts); not the ground missions' AMBUSH, which is a target. */
export const IN_WAIT = 'LYING IN WAIT';
/** Groups the orders may name as targets: not an ambush, which nobody knows of. */
export const targetable = (g: UnitGroup) => g.label !== IN_WAIT;

/** Groups that set up in a camp in the woods where the region has them. */
export const CAMPED = ['INFANTRY', 'BUNKERS', 'SUPPLY'];

/** The enemy groups come from the region (region.ts). */
const themes = () => REGION.themes;

/** A 1st line Hind's pair waits this far beside it, metres. */
const HIND_PAIR = 150;
/** The air defence vehicles. */
export const AIR_DEFENCE: ReadonlySet<UnitKind> = new Set<UnitKind>(['zsu', 'sa9', 's60']);
const VEHICLES: ReadonlySet<UnitKind> = new Set<UnitKind>(['tank', 'bmp', 'btr', 'zsu', 'sa9', 's60', 'truck']);
/** A 1st line vehicle group's SAM team stands this far out from it, metres (PLAN.md 20.6). */
export const TEAM_NEAR = 300;
export const TEAM_FAR = 600;

/**
 * A group's kinds as the enemy line fields them (PLAN.md 20.6). 1st line: a lone air defence
 * vehicle gets its pair (a ZSU with an SA-9), and a vehicle group without infantry a SAM team.
 * 3rd line: a group with two or more air defence vehicles has one fewer. 2nd line: as given.
 * The 1st line's is idempotent: a group already layered stays as it is.
 */
export function layered(kinds: UnitKind[], line: EnemyLine | undefined): UnitKind[] {
  const out = [...kinds];
  const ad = out.filter((k) => AIR_DEFENCE.has(k));
  if (line === 1) {
    if (ad.length === 1) out.push(ad[0] === 'zsu' ? 'sa9' : 'zsu');
    if (out.some((k) => VEHICLES.has(k)) && !out.includes('infantry')) out.push('infantry');
  } else if (line === 3 && ad.length >= 2) out.splice(out.lastIndexOf(ad[ad.length - 1]), 1);
  return out;
}

/** The extra air defence a zone's groups take where you hurt the enemy (war.ts adBoost): SA-9s and ZSUs by turns. */
export function boosted(kinds: UnitKind[], extra: number): UnitKind[] {
  return [...kinds, ...Array.from({ length: Math.max(0, extra) }, (_, i): UnitKind => (i % 2 === 0 ? 'sa9' : 'zsu'))];
}

/** Flat enough to park on: open country under the spot and close around it. */
export function flat(world: World, x: number, z: number, r: number): boolean {
  for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
    if (!onLowland(world, x + dx, z + dz)) return false;
  }
  return true;
}

/** How many groups a zone fields: none in ours, two where the enemy holds in strength (4 of 10 and up), one where it is weak. */
export function zoneCap(s: ZoneState): number {
  return s.owner === 'us' ? 0 : s.enemy >= 4 ? 2 : s.enemy >= 1 ? 1 : 0;
}

/**
 * A group's units around its place: a loose column or cluster facing one way, or close
 * together under the trees in a camp. `rand` draws the facing, then each unit's spot. With
 * `teams` (a 1st line group), a vehicle group's infantry, its SAM teams, stand TEAM_NEAR to
 * TEAM_FAR out.
 */
export function layoutGroup(kinds: UnitKind[], x: number, z: number, camp: boolean, rand: () => number, teams = false): { kind: UnitKind; x: number; z: number; heading: number }[] {
  const facing = rand() * Math.PI * 2;
  const vehicles = teams && kinds.some((k) => VEHICLES.has(k));
  return kinds.map((kind, i) => {
    const a = facing + (i - kinds.length / 2) * 0.5 + (rand() - 0.5) * 0.4;
    const far = vehicles && kind === 'infantry';
    const r = far ? TEAM_NEAR + rand() * (TEAM_FAR - TEAM_NEAR) : camp ? 15 + rand() * (CAMP_SPREAD - 15) : 25 + rand() * 70;
    return { kind, x: x + Math.sin(a) * r, z: z - Math.cos(a) * r, heading: facing + (rand() - 0.5) * 0.8 };
  });
}

/**
 * The sector's enemy (and our bases' Vulcans). With the war's stored order of battle
 * (orbat.ts), its groups stand where they were left; otherwise they are placed from the seed.
 */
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
  const aimed = war?.plan ? [war.plan.enemy?.from ?? null, war.plan.ours?.to ?? null, war.plan.second?.from ?? null] : [];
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
  // the war remembers its groups (orbat.ts): placed as they were left
  const stored = war?.orbat;
  if (stored) {
    stored.groups.forEach((sg, gi) => {
      groups.push({ id: gi, x: sg.x, z: sg.z, label: sg.label });
      for (const su of sg.units) {
        units.push({
          id: units.length, kind: su.kind, x: su.x, y: terrainHeight(world, su.x, su.z), z: su.z, heading: su.heading, hp: UNIT_TYPES[su.kind].hp, alive: true, enemy: true, group: gi,
          ...(sg.label === IN_WAIT ? { ambush: true } : {}),
        });
      }
    });
  }
  // (a mission needs two targets: should the stored ones be fewer, the seed adds some for this flight)
  while ((stored ? groups.filter(targetable).length < 2 : groups.length < want) && tries < 500 * k * k) {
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
    const laid = layoutGroup(layered(theme.kinds, world.enemyLine), x, z, camp, rand, world.enemyLine === 1);
    // RUGGED: every vehicle in open country, not just the spots flat() looks at (a river's
    // banks or a steep bit can lie between them)
    if (world.heights && laid.some((u) => !onLowland(world, u.x, u.z))) continue;
    const group: UnitGroup = { id: groups.length, x, z, label: theme.label };
    groups.push(group);
    if (war) inZone[zoneAt(war.layout, x, z)]++;
    for (const u of laid) {
      units.push({ id: units.length, kind: u.kind, x: u.x, y: terrainHeight(world, u.x, u.z), z: u.z, heading: u.heading, hp: UNIT_TYPES[u.kind].hp, alive: true, enemy: true, group: group.id });
    }
  }
  // Hinds wait in the open some way off far groups (two per six in Europe, one in the Middle East); if a group is too near our
  // bases for that, the next one takes its Hind
  let hinds = 0;
  const order = [2, 4, 5, 3, 1, 0].flatMap((i) => Array.from({ length: k }, (_, n) => i + n * THEMES.length));
  // a pilot who kills from cover gets one more (learn.ts); a 1st line enemy flies them in pairs (PLAN.md 20.6)
  const hindsUsual = REGION.hinds * k + (strong ? 1 : 0) + (war?.lessons?.ridges ? 1 : 0);
  const pairs = world.enemyLine === 1 && hindsUsual > 0;
  const hindCap = pairs ? Math.max(2, hindsUsual + (hindsUsual % 2)) : hindsUsual;
  for (const gi of order) {
    const g = groups[gi];
    if (!g || hinds >= hindCap) continue;
    for (let k = 0; k < 20; k++) {
      const a = rand() * Math.PI * 2;
      const x = g.x + Math.sin(a) * 700, z = g.z - Math.cos(a) * 700;
      if (!flat(world, x, z, 20)) continue;
      // well clear of our bases, so they don't come for you before you are airborne
      if (world.bases.some((b) => b.friendly && Math.hypot(x - b.x, z - b.z) < (b.forward ? 3000 : 5000))) continue;
      const hind = (hx: number, hz: number) => {
        units.push({
          id: units.length, kind: 'hind', x: hx, y: terrainHeight(world, hx, hz) + 15, z: hz, heading: a + Math.PI, hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group: g.id,
          air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false },
        });
        hinds++;
      };
      hind(x, z);
      // its pair waits beside it
      if (pairs && hinds < hindCap) hind(x + Math.cos(a) * HIND_PAIR, z + Math.sin(a) * HIND_PAIR);
      break;
    }
  }
  if (world.hokums) addHokums(world, seed, units, groups, world.hokums);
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

/** The second of a pair of Hokums waits this far from its lead, metres. */
const HOKUM_PAIR = 400;

/**
 * The Hokum (PLAN.md section 33): it waits at a spot like a Hind's, off one of the far groups and
 * well clear of our bases; the second of a pair beside it, flying with it (its `lead`). Its own
 * random stream, so the rest of the sector stays as it was.
 */
function addHokums(world: World, seed: number, units: Unit[], groups: UnitGroup[], n: number) {
  const rand = rng(seed * 13 + 5);
  // the group farthest from home first: it waits deep on the enemy's side
  const far = [...groups].sort((p, q) => Math.hypot(q.x - world.home.x, q.z - world.home.z) - Math.hypot(p.x - world.home.x, p.z - world.home.z));
  for (const g of far) {
    for (let k = 0; k < 30; k++) {
      const a = rand() * Math.PI * 2;
      const x = g.x + Math.sin(a) * 900, z = g.z - Math.cos(a) * 900;
      if (Math.abs(x) > HALF - 800 || Math.abs(z) > HALF - 800 || !flat(world, x, z, 20)) continue;
      if (world.bases.some((b) => b.friendly && Math.hypot(x - b.x, z - b.z) < (b.forward ? 4000 : 6000))) continue;
      const lead = units.length;
      for (let i = 0; i < Math.min(2, n); i++) {
        const hx = x + Math.cos(a) * HOKUM_PAIR * i, hz = z + Math.sin(a) * HOKUM_PAIR * i;
        units.push({
          id: units.length, kind: 'hokum', x: hx, y: terrainHeight(world, hx, hz) + 15, z: hz, heading: a + Math.PI, hp: UNIT_TYPES.hokum.hp, alive: true, enemy: true, group: g.id,
          air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false, ...(i > 0 ? { lead } : {}) },
        });
      }
      return;
    }
  }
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
