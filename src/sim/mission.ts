// Missions: orders, objectives and the password pair, generated from a seed.
// The sector's enemy groups (units.ts) supply the targets: a primary and a secondary
// objective, nearer groups being more likely for the primary.

import type { Combat } from './combat';
import { rng } from './math';
import { REGION } from './region';
import { gridRef, HALF, nearChannel, onLowland, terrainHeight, type World } from './terrain';
import { targetable, type UnitGroup, type UnitKind } from './units';
import { lineOfSight } from './combat';
import { armouredPrimary, supportOffers, type SupportOffers, type TeamPlan } from './team';
import { bridgeName, frontZones, zoneAt } from './war';
import { BRIDGE_GROUP } from './bridges';
import { COLUMN_GROUP, groundDone, planGround, type GroundPlan, type GroundWant } from './troops';

export type EnemyLine = 1 | 2 | 3;

/** Reality setting: always day, the orders decide, or always night. */
export type TimeOfDay = 'day' | 'orders' | 'night';
/** Reality setting: always clear skies, or weather that changes from mission to mission. */
export type WeatherSetting = 'clear' | 'real';
/** The weather on the day. */
export type Sky = 'clear' | 'haze' | 'mist' | 'gusty';

export const SKIES: Record<Sky, { name: string; visibility: number; sight: number; turbulence: boolean }> = {
  clear: { name: 'clear', visibility: 17000, sight: 1, turbulence: false },
  haze: { name: 'hazy', visibility: 9000, sight: 0.9, turbulence: false },
  mist: { name: 'mist', visibility: 4500, sight: 0.7, turbulence: false },
  gusty: { name: 'gusty', visibility: 14000, sight: 1, turbulence: true },
};

export interface MissionOptions {
  time?: TimeOfDay;
  weather?: WeatherSetting;
  /**
   * Chosen on the war map (offers.ts): the primary's group for a strike, or the ground mission
   * to fly (it wins when it fits). Left out, the seed decides as before.
   */
  aim?: { group: number | null; ground: GroundWant | null; bridge?: number };
}

export interface Objective {
  group: number;
  /** What it is, e.g. "ARMOR". */
  label: string;
  /** What to do, e.g. "DESTROY ENEMY ARMOR". */
  task: string;
  x: number;
  z: number;
  grid: string;
}

export interface Mission {
  seed: number;
  orderNo: string;
  region: string;
  unit: string;
  password: string;
  countersign: string;
  hHour: string;
  primary: Objective;
  secondary: Objective;
  line: EnemyLine;
  windKt: number;
  /** Direction the wind blows from, degrees. */
  windFrom: number;
  tempF: number;
  /** Flown in the dark: the sight switches to infrared, enemy eyes reach less far. */
  night: boolean;
  sky: Sky;
  /** Haze limit, metres: past it everything fades into the sky. */
  visibility: number;
  /**
   * A standoff strike: the primary sits under an air defence umbrella, and the mission assigns
   * a ground team or the scout to lase it (free), so you can fire from behind the ridge.
   */
  standoff: boolean;
  /** The umbrella's units, added to the primary's group (none on other missions). */
  umbrella: ExtraUnit[];
  /** The support the player may ask for on the transit screen (not on a standoff strike). */
  offers: SupportOffers;
  /** The support flying with this mission: assigned, asked for (chooseSupport), or null. */
  team: TeamPlan | null;
  /**
   * The war's ground mission (troops.ts): SUPPORT THE ATTACK, TROOPS IN CONTACT or ESCORT, with
   * our column or the position attacked and the enemy's group. Null (or missing) on a strike.
   */
  ground?: GroundPlan | null;
  /**
   * DROP THE BRIDGE (PLAN.md 24.5): the bridge to drop (world.bridges index), the primary; the
   * group massing to cross it is the secondary. Null (or missing) on any other mission.
   */
  bridge?: number | null;
}

/** A unit the orders add to the sector (combat.ts places it after the rest). */
export interface ExtraUnit {
  kind: UnitKind;
  x: number;
  z: number;
  heading: number;
  group: number;
}

/** What the player asks for on the transit screen. */
export type SupportChoice = 'none' | 'ground' | 'scout';

/** Of the missions with armour at the primary and a way to lase it, this share are standoff strikes. */
export const STANDOFF_SHARE = 0.35;
/** The umbrella over a standoff primary, and how far out it stands. */
const UMBRELLA: UnitKind[] = ['sa9', 'sa9', 'zsu'];
const UMBRELLA_MIN = 500;
const UMBRELLA_MAX = 1100;

const TASKS: Record<string, string> = {
  ARMOR: 'DESTROY ENEMY ARMOR',
  'AIR DEFENSE': 'SUPPRESS AIR DEFENSES',
  INFANTRY: 'DESTROY INFANTRY POSITION',
  SUPPLY: 'INTERDICT SUPPLY COLUMN',
  BUNKERS: 'DESTROY BUNKER LINE',
};

/** Our own password / countersign pairs. */
const WORDS: [string, string][] = [
  ['GRANITE', 'LANTERN'], ['HARBOR', 'THISTLE'], ['MIDNIGHT', 'COPPER'], ['FALCON', 'MEADOW'], ['ORCHARD', 'ANVIL'],
  ['SILVER', 'BRAMBLE'], ['TIMBER', 'COMET'], ['WINTER', 'SADDLE'], ['RIVER', 'BEACON'], ['CANVAS', 'NORTHSTAR'],
  ['HAMMER', 'WILLOW'], ['PEBBLE', 'TEMPEST'],
];


function objective(g: UnitGroup, task?: string): Objective {
  return { group: g.id, label: g.label, task: task ?? TASKS[g.label] ?? `DESTROY ${g.label}`, x: g.x, z: g.z, grid: gridRef(g.x, g.z) };
}

export function generateMission(seed: number, world: World, groups: UnitGroup[], line: EnemyLine, opts: MissionOptions = {}): Mission {
  const rand = rng(seed * 7 + 1);
  const home = world.home;
  const byDistance = groups.filter(targetable).sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z));
  // with zones (war.ts), the primary is where the fighting is: a contested zone, or an enemy one next to ours
  const war = world.war;
  const fight = war ? new Set(frontZones(war)) : null;
  const atFront = fight ? byDistance.filter((g) => fight.has(zoneAt(war!.layout, g.x, g.z))) : [];
  const pool = atFront.length ? atFront : byDistance;
  const near = pool.slice(0, Math.min(3, pool.length));
  const drawn = near[Math.floor(rand() * near.length)];
  const aim = opts.aim;
  const primary = aim?.group != null ? groups[aim.group] ?? drawn : drawn;
  // a different kind of target for the secondary when the sector has one
  const others = byDistance.filter((g) => g !== primary);
  const unlike = others.filter((g) => g.label !== primary.label);
  const rest = unlike.length > 0 ? unlike : others;
  const secondary = rest[Math.floor(rand() * Math.min(rest.length, 4))];
  const [password, countersign] = WORDS[Math.floor(rand() * WORDS.length)];
  // with the war on, some missions are with our troops (its own stream: the rest stays put)
  const ground = !world.war ? null : aim ? (aim.ground ? planGround(world, seed, groups, aim.ground) : null) : planGround(world, seed, groups);
  // a bridge to drop, still standing (PLAN.md 24.5): the group massing to cross it is the secondary
  const bridge = !ground && aim?.bridge != null && world.war && world.bridges?.[aim.bridge] && !world.bridges[aim.bridge].fallen?.length ? aim.bridge : null;
  let hour = 5 + Math.floor(rand() * 10);
  // time of day and weather have their own stream, so the targets stay the same whatever the settings
  const skyRand = rng(seed * 13 + 3);
  const time = opts.time ?? 'day';
  const night = time === 'night' || (time === 'orders' && skyRand() < 0.3);
  if (night) hour = (21 + Math.floor(skyRand() * 7)) % 24;
  let kind: Sky = 'clear';
  if (opts.weather === 'real') {
    const r = skyRand();
    // the region's odds: Europe 40% clear, the desert mostly clear, the jungle mostly misty
    const [c, h, m] = REGION.skies;
    kind = r < c ? 'clear' : r < c + h ? 'haze' : r < c + h + m ? 'mist' : 'gusty';
  }
  // drawn in the same order as before the weather existed, so old seeds give the same orders
  const orderNo = `86-${String(100 + Math.floor(rand() * 900))}`;
  const minutes = rand() < 0.5 ? '00' : '30';
  const baseWind = Math.round(rand() * 18);
  const windFrom = Math.round(rand() * 35) * 10;
  // the same draw spread over the region's range: Europe 38 to 78 F, Middle East 70 to 108 F
  const [lo, hi] = REGION.temp;
  const tempF = lo + Math.round(rand() * (hi - lo));
  return {
    seed,
    orderNo,
    region: REGION.name,
    unit: REGION.unit,
    password,
    countersign,
    hHour: `${String(hour).padStart(2, '0')}${minutes}`,
    primary: ground ? groundPrimary(ground) : bridge !== null ? bridgeObjective(world, bridge) : objective(primary),
    secondary: ground?.seize ? objective(ground.seize.group, SAPPERS_TASK) : ground && ground.task !== 'contact' ? objective(ground.group, AMBUSH_TASK) : bridge !== null ? objective(primary, MASSING_TASK) : objective(secondary),
    line,
    windKt: kind === 'gusty' ? baseWind + 12 : opts.weather === 'clear' ? Math.min(baseWind, 10) : baseWind,
    windFrom,
    tempF: night ? tempF - 8 : tempF,
    night,
    sky: kind,
    visibility: SKIES[kind].visibility,
    // with our troops: no standoff strike; the support placed for the enemy's group
    ...(ground ? { ...support(world, seed, ground.group, groups), standoff: false, umbrella: [], team: null }
      : bridge !== null ? { ...support(world, seed, primary, groups), standoff: false, umbrella: bridgeGuard(world, seed, line, bridge, primary.id), team: null }
      : support(world, seed, primary, groups)),
    ground,
    bridge,
  };
}

const MASSING_TASK = 'BREAK UP THE ATTACK MASSING';

/** DROP THE BRIDGE's primary: the bridge itself (PLAN.md 24.5). */
function bridgeObjective(world: World, i: number): Objective {
  const b = world.bridges![i];
  return { group: BRIDGE_GROUP, label: 'BRIDGE', task: `DROP ${bridgeName(world, world.war!.layout, i)}`, x: b.x, z: b.z, grid: gridRef(b.x, b.z) };
}

/** The air defence at a crossing, by line (PLAN.md 24.5): a choke point, so a 1st line keeps a ZSU pair there. */
export const BRIDGE_GUARD: Record<EnemyLine, UnitKind[]> = { 1: ['zsu', 'zsu'], 2: ['zsu'], 3: [] };
const GUARD_MIN = 150;
const GUARD_MAX = 450;
const GUARD_APART = 120;

/** Which end of a bridge (+1 or -1 along its road) is on the enemy's bank: the one in their ground, else the one farther from home. */
export function theirEnd(world: World, i: number): 1 | -1 {
  const b = world.bridges![i];
  const map = world.war;
  const end = (s: number): [number, number] => [b.x + b.ux * s * b.half, b.z + b.uz * s * b.half];
  const theirs = (s: number) => (map ? map.zones[zoneAt(map.layout, ...end(s))]?.owner !== 'us' : false);
  const far = (s: number) => Math.hypot(end(s)[0] - world.home.x, end(s)[1] - world.home.z);
  return theirs(1) !== theirs(-1) ? (theirs(1) ? 1 : -1) : far(1) > far(-1) ? 1 : -1;
}

/**
 * The bridge's guard: on the enemy's bank (the end in their ground, else the one farther from
 * home), 150 to 450 m back from the river on open dry ground, apart, facing the bridge.
 */
export function bridgeGuard(world: World, seed: number, line: EnemyLine, i: number, group: number): ExtraUnit[] {
  const b = world.bridges![i];
  const s = theirEnd(world, i);
  const rand = rng(seed * 41 + 17);
  const out: ExtraUnit[] = [];
  for (const kind of BRIDGE_GUARD[line]) {
    for (let k = 0; k < 60; k++) {
      // back from the river along the road's line, up to 50 degrees off it
      const a = Math.atan2(b.ux * s, -b.uz * s) + (rand() - 0.5) * (100 * Math.PI / 180);
      const d = b.half + GUARD_MIN + rand() * (GUARD_MAX - GUARD_MIN);
      const x = b.x + Math.sin(a) * d, z = b.z - Math.cos(a) * d;
      if (Math.abs(x) > HALF - 300 || Math.abs(z) > HALF - 300) continue;
      if (!onLowland(world, x, z) || nearChannel(world, x, z, 20)) continue;
      if (out.some((u) => Math.hypot(u.x - x, u.z - z) < GUARD_APART)) continue;
      out.push({ kind, x, z, heading: Math.atan2(b.x - x, -(b.z - z)), group });
      break;
    }
  }
  return out;
}

const AMBUSH_TASK = 'DESTROY THE AMBUSH';
const SAPPERS_TASK = 'STOP THE SAPPERS AT THE BRIDGE';

/** A ground mission's primary: our column's goal, or the attack to stop. */
function groundPrimary(g: GroundPlan): Objective {
  const at = { x: g.x, z: g.z, grid: gridRef(g.x, g.z) };
  if (g.seize) return { group: COLUMN_GROUP, label: 'BRIDGE', task: `TAKE ${g.seize.name} INTACT`, ...at };
  if (g.task === 'attack') return { group: COLUMN_GROUP, label: 'ATTACK', task: `SUPPORT THE ATTACK ON ${g.dest}`, ...at };
  if (g.task === 'escort') return { group: COLUMN_GROUP, label: 'CONVOY', task: `ESCORT THE CONVOY TO ${g.dest}`, ...at };
  return { group: g.group.id, label: 'ARMOR', task: `TROOPS IN CONTACT AT ${g.dest}: STOP THE ATTACK`, ...at };
}

/** A standoff strike or not, its umbrella, and the support on offer. Their own random streams. */
function support(world: World, seed: number, primary: UnitGroup, groups: UnitGroup[]): Pick<Mission, 'standoff' | 'umbrella' | 'offers' | 'team'> {
  const offers = supportOffers(world, seed, primary, groups);
  const rand = rng(seed * 23 + 11);
  const standoff = armouredPrimary(primary) && rand() < STANDOFF_SHARE;
  if (!standoff) return { standoff, umbrella: [], offers, team: null };
  const team: TeamPlan = { ...(offers.ground ?? offers.scout), assigned: true };
  return { standoff, umbrella: placeUmbrella(world, seed, primary, team), offers, team };
}

/**
 * The umbrella: each unit on the highest open ground 500 to 1100 m from the primary, apart from
 * the others, clear of our bases, and out of sight of a ground team's hill so it does not find
 * them the moment they lase.
 */
export function placeUmbrella(world: World, seed: number, primary: UnitGroup, team: TeamPlan | null): ExtraUnit[] {
  const rand = rng(seed * 29 + 13);
  const out: ExtraUnit[] = [];
  const hill = team && team.kind !== 'scout' ? [team.x, terrainHeight(world, team.x, team.z) + 2, team.z] as [number, number, number] : null;
  for (const kind of UMBRELLA) {
    let best: { x: number; z: number; y: number } | null = null;
    let any: { x: number; z: number; y: number } | null = null;
    for (let k = 0; k < 60; k++) {
      const a = rand() * Math.PI * 2;
      const d = UMBRELLA_MIN + rand() * (UMBRELLA_MAX - UMBRELLA_MIN);
      const x = primary.x + Math.sin(a) * d, z = primary.z - Math.cos(a) * d;
      if (Math.abs(x) > HALF - 300 || Math.abs(z) > HALF - 300) continue;
      if (!onLowland(world, x, z)) continue;
      if (out.some((u) => Math.hypot(u.x - x, u.z - z) < 300)) continue;
      if (world.bases.some((b) => b.friendly && Math.hypot(b.x - x, b.z - z) < 3000)) continue;
      const y = terrainHeight(world, x, z);
      if (!any || y > any.y) any = { x, z, y };
      if (hill && lineOfSight(world, [x, y + 3, z], hill)) continue;
      if (!best || y > best.y) best = { x, z, y };
    }
    const at = best ?? any;
    if (!at) continue;
    // facing out, the way an attack would come
    out.push({ kind, x: at.x, z: at.z, heading: Math.atan2(at.x - primary.x, -(at.z - primary.z)), group: primary.id });
  }
  return out;
}

/** The player's choice of support, on any mission but a standoff strike (which has its own). */
export function chooseSupport(m: Mission, choice: SupportChoice) {
  if (m.standoff) return;
  m.team = choice === 'ground' ? m.offers.ground : choice === 'scout' ? m.offers.scout : null;
}

/** An objective is achieved once three quarters of its group's ground units are destroyed (observation posts and the umbrella aside). */
export function objectiveDone(c: Combat, group: number): boolean {
  // DROP THE BRIDGE's: a span of it down (PLAN.md 24.5)
  if (group === BRIDGE_GROUP) return !!c.bridgeGoal?.done;
  // a ground mission's (troops.ts): the column on its objective, the attack beaten back
  const ground = groundDone(c, group);
  if (ground !== null) return ground;
  const units = c.units.filter((u) => u.group === group && !u.air && !u.post && !u.umbrella);
  if (units.length === 0) return false;
  return units.filter((u) => !u.alive).length / units.length >= 0.75;
}
