// The enemy's order of battle between missions (PLAN.md 17.6): its groups, unit by unit, kept on
// the war. What you destroyed stays destroyed and its wrecks stay, burnt out; what you missed is
// where the last flight left it. Between missions the groups follow the war:
//
//   - a group in a zone we took pulls back into their ground next door, or breaks up;
//   - a group that was hit moves (600 m to 2 km, in its zone);
//   - zones linked to their rear rebuild: a unit back to each hurt group, and new groups where a
//     zone fields fewer than its strength allows (two a turn at most), the massing zone first;
//   - what the enemy has learnt (learn.ts) tilts it: air defence onto high ground, AA guns for
//     BTRs, an ambush on your way in, more or less air defence for your sector.
//
// Missions place from this (units.ts) instead of the seed. Pure: no three.js, no DOM.

import { groupShare, STRONG } from './front';
import { lessons, spendWayIn } from './learn';
import { REGION } from './region';
import { HALF, SCALE, terrainHeight, type World, type XZ } from './terrain';
import { IN_WAIT, CAMPED, boosted, flat, layered, layoutGroup, placeUnits, TEAM_FAR, TEAM_NEAR, zoneCap, type Unit, type UnitGroup, type UnitKind } from './units';
import { cutsOf, enemySide, frontZones, supplied, zoneAt, type War, type WarMap } from './war';

export interface StoredUnit {
  kind: UnitKind;
  x: number;
  z: number;
  heading: number;
}

export interface StoredGroup {
  label: string;
  x: number;
  z: number;
  /** What it is at full strength: a hurt group is rebuilt towards this. */
  full: UnitKind[];
  units: StoredUnit[];
  /** It lost units in the last flight: it moves before the next. */
  hit?: boolean;
  /** Moved onto high ground (learn.ts ridges). */
  high?: boolean;
  /** Took AA guns in place of a carrier (learn.ts guns). */
  guns?: boolean;
  /** A 1st line group: its SAM teams stand out from it (units.ts layoutGroup). */
  teams?: boolean;
  /** Extra air defence it was given for its zone (war.ts adBoost). */
  boost?: number;
}

export interface Orbat {
  groups: StoredGroup[];
  /** Burnt-out wrecks, the oldest first (WRECKS_MAX). */
  wrecks: StoredUnit[];
  /** Groups formed so far: the next one's theme goes round the region's. */
  formed: number;
}

/** An ambush laid on your way in (labelled IN_WAIT): a ZSU and missile infantry. */
const AMBUSH_KINDS: UnitKind[] = ['zsu', 'infantry', 'infantry', 'infantry'];
/** Wrecks kept per war. */
export const WRECKS_MAX = 40;
/** New groups a turn, at most (the massing zone's, and the two a mission needs, besides). */
export const FORM_PER_TURN = 2;
/** Groups the enemy always has in the field: a mission needs a primary and a secondary. */
export const MIN_GROUPS = 2;
/** How far a group that was hit moves, metres. */
export const MOVE_MIN = 600;
export const MOVE_MAX = 2000;
/** Groups that took AA guns, at most. */
export const GUNS_MAX = 3;
/** High ground for air defence: this much above where it stood, metres, within this reach. */
const HIGHER = 40;
const HIGH_REACH = 2500;

/** Kept to 10 cm and a hundredth of a radian: the save stays small. */
const r1 = (v: number) => Math.round(v * 10) / 10;
const keep = (u: { kind: UnitKind; x: number; z: number; heading: number }): StoredUnit => ({ kind: u.kind, x: r1(u.x), z: r1(u.z), heading: Math.round(u.heading * 100) / 100 });

/** The groups' own units: not Hinds, posts, an umbrella, our troops or the base guns. */
const own = (u: Unit) => u.enemy && !u.air && !u.post && !u.umbrella && !u.troop && u.kind !== 'hind';

/** The order of battle a placement made (units.ts placeUnits without one). */
export function orbatFrom(units: Unit[], groups: UnitGroup[]): Orbat {
  return {
    groups: groups.map((g) => {
      const mine = units.filter((u) => u.group === g.id && own(u) && !u.convoy);
      return { label: g.label, x: g.x, z: g.z, full: mine.map((u) => u.kind), units: mine.map(keep) };
    }),
    wrecks: [],
    formed: groups.length,
  };
}

/** A war's first order of battle: the seed's placement, kept from now on. */
export function seedOrbat(world: World, seed: number): Orbat {
  const map = world.war;
  const stored = map?.orbat;
  if (map) map.orbat = undefined;
  const { units, groups } = placeUnits(world, seed);
  if (map) map.orbat = stored;
  const o = orbatFrom(units, groups);
  if (world.enemyLine === 1) for (const g of o.groups) if (g.label !== IN_WAIT) g.teams = true;
  return o;
}

/**
 * What a flight left of the order of battle it was placed from: the dead are wrecks, the
 * living stay where they ended up, reinforcements that reached a group join it, and a group
 * with nobody left is gone. A column that dug in (digin.ts) stays, dug in.
 */
export function orbatAfter(units: Unit[], groups: UnitGroup[], before: Orbat): Orbat {
  const out: Orbat = { groups: [], wrecks: [...before.wrecks], formed: before.formed };
  before.groups.forEach((sg, gi) => {
    const mine = units.filter((u) => u.group === gi && own(u));
    const dead = mine.filter((u) => !u.alive && !u.convoy);
    for (const u of mine) if (!u.alive) out.wrecks.push(keep(u));
    const alive = mine.filter((u) => u.alive);
    if (!alive.length) return;
    const stay = alive.filter((u) => !u.convoy);
    const at = stay.length ? stay : alive;
    const x = at.reduce((a, u) => a + u.x, 0) / at.length, z = at.reduce((a, u) => a + u.z, 0) / at.length;
    out.groups.push({
      ...sg, x: r1(x), z: r1(z),
      // reinforcements still on the road are counted in with the group
      units: alive.map((u) => (u.convoy && Math.hypot(u.x - x, u.z - z) > 150 ? keep({ ...u, x: x + (u.id % 5 - 2) * 30, z: z + 40 }) : keep(u))),
      hit: dead.length > 0,
    });
  });
  for (const g of groups.slice(before.groups.length)) {
    if (g.label !== 'DUG IN') continue;
    const alive = units.filter((u) => u.group === g.id && u.alive && !u.air);
    if (!alive.length) continue;
    out.groups.push({ label: g.label, x: g.x, z: g.z, full: alive.map((u) => u.kind), units: alive.map(keep) });
  }
  out.wrecks = out.wrecks.slice(-WRECKS_MAX);
  return out;
}

/** What changed between missions, for tests and the war page. */
export interface OrbatNews {
  withdrawn: number;
  disbanded: number;
  moved: number;
  refilled: number;
  formed: number;
  high: number;
  guns: number;
  ambush: XZ | null;
  pulledBack: number;
}

interface SpotAsk {
  /** In this zone; otherwise anywhere on their ground. */
  zone?: number;
  /** Within min..max metres of a point. */
  near?: { x: number; z: number; min: number; max: number };
  /** Flat ground round it, metres (units.ts flat); 0: a slope will do. */
  flatR: number;
  /** A camp in the woods first for groups that use them. */
  label?: string;
  /** Room from other groups, metres. */
  room?: number;
  /** The last resort, for the two groups a mission needs: any of their ground, the edge of no man's land and near home will do. */
  loose?: boolean;
}

/** Somewhere a group can stand: their ground, clear of our bases and the other groups. */
function findSpot(world: World, map: WarMap, others: StoredGroup[], ask: SpotAsk, rand: () => number): { x: number; z: number; camp: boolean } | null {
  const { layout, zones } = map;
  const home = world.home;
  const ok = (x: number, z: number, room: number) => {
    if (Math.abs(x) > HALF - 800 || Math.abs(z) > HALF - 800) return false;
    const zi = zoneAt(layout, x, z);
    if (ask.zone !== undefined ? zi !== ask.zone : zones[zi].owner === 'us') return false;
    if (!ask.loose && !enemySide(world, x, z)) return false;
    if (Math.hypot(x - home.x, z - home.z) < (ask.loose ? 1500 : 2500 * SCALE)) return false;
    if (world.bases.some((b) => b.forward && Math.hypot(x - b.x, z - b.z) < 2000)) return false;
    return !others.some((g) => Math.hypot(g.x - x, g.z - z) < room);
  };
  const room = ask.room ?? 1500 * SCALE;
  if (ask.label && CAMPED.includes(ask.label)) {
    const open = (world.camps ?? []).filter((c) => ok(c.x, c.z, room) && (!ask.near || Math.hypot(c.x - ask.near.x, c.z - ask.near.z) <= ask.near.max));
    if (open.length) {
      const c = open[Math.floor(rand() * open.length)];
      return { x: c.x, z: c.z, camp: true };
    }
  }
  const poly = ask.zone !== undefined ? layout.zones[ask.zone].poly : null;
  const xs = poly?.map((p) => p[0]) ?? [-HALF, HALF], zs = poly?.map((p) => p[1]) ?? [-HALF, HALF];
  for (let t = 0; t < 160; t++) {
    let x: number, z: number;
    if (ask.near) {
      const a = rand() * Math.PI * 2, d = ask.near.min + rand() * (ask.near.max - ask.near.min);
      x = ask.near.x + Math.sin(a) * d;
      z = ask.near.z - Math.cos(a) * d;
    } else {
      x = Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs));
      z = Math.min(...zs) + rand() * (Math.max(...zs) - Math.min(...zs));
    }
    // late in the search, closer to the others will do
    if (!ok(x, z, t < 110 ? room : room * 0.6)) continue;
    if (ask.flatR > 0 && !flat(world, x, z, ask.flatR)) continue;
    return { x, z, camp: false };
  }
  return null;
}

/** The highest ground near a group on their side, if it is HIGHER than where the group is. */
function highSpot(world: World, map: WarMap, g: StoredGroup, others: StoredGroup[], rand: () => number): XZ | null {
  const here = terrainHeight(world, g.x, g.z);
  let best: { x: number; z: number; y: number } | null = null;
  for (let t = 0; t < 90; t++) {
    const a = rand() * Math.PI * 2, d = 500 + rand() * (HIGH_REACH - 500);
    const x = g.x + Math.sin(a) * d, z = g.z - Math.cos(a) * d;
    if (Math.abs(x) > HALF - 800 || Math.abs(z) > HALF - 800) continue;
    if (map.zones[zoneAt(map.layout, x, z)].owner === 'us' || !enemySide(world, x, z)) continue;
    if (world.bases.some((b) => b.forward && Math.hypot(x - b.x, z - b.z) < 2000)) continue;
    if (others.some((o) => o !== g && Math.hypot(o.x - x, o.z - z) < 900 * SCALE)) continue;
    const y = terrainHeight(world, x, z);
    if (!best || y > best.y) best = { x, z, y };
  }
  return best && best.y >= here + HIGHER ? [best.x, best.z] : null;
}

/** Put a group somewhere new, its units laid out round it again. */
function moveGroup(g: StoredGroup, x: number, z: number, camp: boolean, rand: () => number) {
  g.x = r1(x);
  g.z = r1(z);
  g.units = layoutGroup(g.units.map((u) => u.kind), x, z, camp, rand, !!g.teams).map(keep);
}

/** The kinds a group is missing from its full strength, in its order. */
function missing(g: StoredGroup): UnitKind[] {
  const have = g.units.map((u) => u.kind);
  const out: UnitKind[] = [];
  for (const k of g.full) {
    const i = have.indexOf(k);
    if (i >= 0) have.splice(i, 1);
    else out.push(k);
  }
  return out;
}

const isAir = (g: StoredGroup) => g.label === 'AIR DEFENSE';
/** An AA gun for a carrier: ZSUs and S-60s by turns. */
const gunFor = (n: number): UnitKind => (n % 2 === 0 ? 'zsu' : 's60');

/**
 * Between missions, after the war turn (war.ts settleWar): the order of battle follows the new
 * zones. `world.war` must be the war as it now stands (applyWar). `strength` is the enemy's
 * overall strength (front.ts), which caps how many groups it fields.
 */
export function evolveOrbat(world: World, war: War, strength: number, rand: () => number): OrbatNews {
  const news: OrbatNews = { withdrawn: 0, disbanded: 0, moved: 0, refilled: 0, formed: 0, high: 0, guns: 0, ambush: null, pulledBack: 0 };
  const map = world.war;
  const o = war.orbat;
  if (!map || !o) return news;
  const { layout, zones } = map;
  const learnt = lessons(war.habits);
  // not across a cut river (PLAN.md 24.3)
  const fed = supplied(layout, zones, 'enemy', [], cutsOf(layout, map.bridges));
  const zoneOf = (g: { x: number; z: number }) => zoneAt(layout, g.x, g.z);
  const theirs = (i: number) => zones[i].owner !== 'us';
  const others = (g: StoredGroup) => o.groups.filter((x) => x !== g);
  const home = world.home;
  const fromHome = (g: { x: number; z: number }) => Math.hypot(g.x - home.x, g.z - home.z);

  // a group in a zone we took pulls back into their ground next door, or breaks up
  for (const g of [...o.groups]) {
    const zi = zoneOf(g);
    if (theirs(zi)) continue;
    const near = layout.zones.filter((z) => theirs(z.id)).sort((a, b) => Math.hypot(a.x - g.x, a.z - g.z) - Math.hypot(b.x - g.x, b.z - g.z)).slice(0, 3);
    let spot = null;
    for (const z of near) if ((spot = findSpot(world, map, others(g), { zone: z.id, flatR: 80, label: g.label }, rand))) break;
    if (spot) {
      moveGroup(g, spot.x, spot.z, spot.camp, rand);
      g.hit = false;
      news.withdrawn++;
    } else {
      o.groups.splice(o.groups.indexOf(g), 1);
      news.disbanded++;
    }
  }

  // a group that was hit moves on
  for (const g of o.groups) {
    if (!g.hit) continue;
    const spot = findSpot(world, map, others(g), { zone: zoneOf(g), near: { x: g.x, z: g.z, min: MOVE_MIN, max: MOVE_MAX }, flatR: 80, label: g.label, room: 900 * SCALE }, rand);
    if (spot) {
      moveGroup(g, spot.x, spot.z, spot.camp, rand);
      news.moved++;
    }
    g.hit = false;
  }

  // struggling: the enemy pulls an air defence group back (it keeps one)
  if (learnt.attention < 0) {
    const air = o.groups.filter(isAir).sort((a, b) => fromHome(a) - fromHome(b));
    if (air.length > 1) {
      o.groups.splice(o.groups.indexOf(air[0]), 1);
      news.pulledBack++;
    }
  }

  // you kill from cover: its air defence takes the high ground
  if (learnt.ridges) {
    for (const g of o.groups) {
      if (!isAir(g) || g.high) continue;
      const at = highSpot(world, map, g, o.groups, rand);
      g.high = true;
      if (!at) continue;
      moveGroup(g, at[0], at[1], false, rand);
      news.high++;
    }
  }

  // you come in close: AA guns in place of carriers, in a few groups, the front first
  if (learnt.guns) {
    const front = new Set(frontZones(map));
    const order = [...o.groups].sort((a, b) => Number(front.has(zoneOf(b))) - Number(front.has(zoneOf(a))));
    for (const g of order) {
      if (o.groups.filter((x) => x.guns).length >= GUNS_MAX) break;
      if (g.guns) continue;
      const i = g.units.findIndex((u) => u.kind === 'btr' || u.kind === 'bmp');
      if (i < 0) continue;
      const gun = gunFor(news.guns);
      const fi = g.full.indexOf(g.units[i].kind);
      if (fi >= 0) g.full[fi] = gun;
      g.units[i] = { ...g.units[i], kind: gun };
      g.guns = true;
      news.guns++;
    }
  }

  // by line (PLAN.md 20.6): a 1st line group pairs its air defence and gains a SAM team; and
  // where you hurt them most, the groups take more air defence. Both come as the rebuild below.
  const line = world.enemyLine;
  for (const g of o.groups) {
    if (g.label === IN_WAIT) continue;
    if (line === 1) {
      g.full = layered(g.full, 1);
      g.teams = true;
    }
    const want = war.adBoost?.[zoneOf(g)] ?? 0;
    if (want > (g.boost ?? 0)) {
      g.full = [...g.full, ...boosted([], want).slice(g.boost ?? 0)];
      g.boost = want;
    }
  }

  // zones linked to their rear rebuild: a unit back to each hurt group
  for (const g of o.groups) {
    const zi = zoneOf(g);
    if (!theirs(zi) || !fed[zi] || zones[zi].enemy < 1) continue;
    const need = missing(g);
    if (!need.length) continue;
    const kind = learnt.guns && (need[0] === 'btr' || need[0] === 'bmp') ? 'zsu' : need[0];
    const a = rand() * Math.PI * 2, r = g.teams && kind === 'infantry' ? TEAM_NEAR + rand() * (TEAM_FAR - TEAM_NEAR) : 25 + rand() * 70;
    g.units.push({ kind, x: g.x + Math.sin(a) * r, z: g.z - Math.cos(a) * r, heading: rand() * Math.PI * 2 });
    news.refilled++;
  }

  // and new groups where a zone fields fewer than its strength allows: the massing zone and
  // HQ's target first, then the front
  const themes = REGION.themes;
  const usual = themes.length * SCALE;
  const airUsual = themes.filter((t) => t.label === 'AIR DEFENSE').length * SCALE + (strength > STRONG ? 1 : 0);
  const cap = Math.max(2, Math.round(usual * groupShare(strength))) + (strength > STRONG ? 1 : 0) + Math.max(0, learnt.attention);
  const field = () => o.groups.filter((g) => g.label !== IN_WAIT);
  const inZone = (zi: number) => field().filter((g) => zoneOf(g) === zi).length;
  const armour = themes.find((t) => t.label === 'ARMOR');
  /** A new group in a zone (anywhere on their ground without one): the theme given, else round the region's. */
  const form = (zi: number | undefined, given?: (typeof themes)[number], loose = false) => {
    // air defence while the enemy has its eye on you; less of it while it eases off
    const airNow = o.groups.filter(isAir).length;
    let theme = given ?? themes[o.formed % themes.length];
    if (!given && learnt.attention > 0 && airNow < airUsual + learnt.attention) theme = themes.find((t) => t.label === 'AIR DEFENSE') ?? theme;
    else if (!given && learnt.attention < 0 && theme.label === 'AIR DEFENSE') theme = themes.find((t) => t.label !== 'AIR DEFENSE') ?? theme;
    const spot = findSpot(world, map, o.groups, { zone: zi, flatR: 80, label: theme.label }, rand)
      // the last resort: a camp or any open ground of theirs, then a hillside (a zone with no lowland)
      ?? (loose ? findSpot(world, map, o.groups, { flatR: 20, room: 600, loose, label: 'INFANTRY' }, rand) ?? findSpot(world, map, o.groups, { flatR: 0, room: 600, loose }, rand) : null);
    if (!spot) return false;
    const extra = zi === undefined ? 0 : war.adBoost?.[zi] ?? 0;
    const full = boosted(layered(theme.kinds, world.enemyLine), extra);
    if (learnt.guns) {
      const i = full.findIndex((k) => k === 'btr' || k === 'bmp');
      if (i >= 0) full[i] = gunFor(news.formed);
    }
    const teams = world.enemyLine === 1;
    o.groups.push({
      label: theme.label, x: r1(spot.x), z: r1(spot.z), full, units: layoutGroup(full, spot.x, spot.z, spot.camp, rand, teams).map(keep),
      ...(teams ? { teams } : {}), ...(extra ? { boost: extra } : {}),
    });
    o.formed++;
    news.formed++;
    return true;
  };
  // where they mass there is always a group: armour
  for (const massing of [war.plan?.enemy?.from, war.plan?.second?.from]) {
    if (massing !== undefined && theirs(massing) && inZone(massing) === 0) form(massing, armour);
  }
  const front = frontZones(map);
  const wanted = [war.plan?.ours?.to, ...front, ...layout.zones.map((z) => z.id)]
    .filter((zi, i, all): zi is number => zi !== undefined && all.indexOf(zi) === i)
    .filter((zi) => theirs(zi) && fed[zi] && zones[zi].enemy >= 1);
  for (const zi of wanted) {
    if (news.formed >= FORM_PER_TURN || field().length >= cap) break;
    if (inZone(zi) >= zoneCap(zones[zi])) continue;
    form(zi);
  }
  // and a mission needs two targets: the enemy always has two groups in the field
  for (let t = 0; t < 4 && field().length < MIN_GROUPS; t++) form(undefined, undefined, true);

  // the same way in three times: an ambush waits there (and the lesson is spent)
  if (learnt.ambush && war.habits && !o.groups.some((g) => g.label === IN_WAIT)) {
    const [ax, az] = learnt.ambush;
    const spot = findSpot(world, map, o.groups, { near: { x: ax, z: az, min: 0, max: 1500 }, flatR: 40, room: 600 }, rand);
    if (spot) {
      o.groups.push({ label: IN_WAIT, x: spot.x, z: spot.z, full: [...AMBUSH_KINDS], units: layoutGroup(AMBUSH_KINDS, spot.x, spot.z, false, rand).map(keep) });
      news.ambush = [spot.x, spot.z];
      war.habits = spendWayIn(war.habits, learnt.ambush);
    }
  }
  o.wrecks = o.wrecks.slice(-WRECKS_MAX);
  return news;
}
