// The missions HQ offers on the war map (PLAN.md 17.5): the choice between them is the war's
// strategy. Three at most, each about a zone, with what rides on it:
//
//   attack  support our attack on the zone HQ means to take next (a ground mission when one
//           fits; otherwise a strike on what holds the zone)
//   spoil   hit the enemy massing for its attack: hit hard enough, the attack is called off
//   deep    cut their supply (trucks destroyed starve their zones) or strike deep behind the line
//
// The plans come from the war (war.ts planWar); the first groups were placed where they point
// (units.ts). A side with no plan, or a zone with nothing in it, gives its place to a strike at
// the front.

import { planGround, type GroundWant } from './troops';
import { targetable, type UnitGroup } from './units';
import { CONTEST, frontZones, supplied, TAKE, zoneAt, type WarMap, type ZoneState } from './war';
import type { World } from './terrain';

export type OfferKind = 'attack' | 'spoil' | 'deep' | 'strike';

export interface Offer {
  kind: OfferKind;
  /** The zone it is about. */
  zone: number;
  /** The order, short: "SUPPORT THE ATTACK ON HILL 412". */
  title: string;
  /** What rides on it, in rich text (gfx.ts): "IF {red:HILL 412} FALLS, {blue:BRAVO} IS IN RANGE OF THEIR GUNS". */
  stake: string;
  /** What generateMission flies (mission.ts MissionOptions.aim). */
  aim: { group: number | null; ground: GroundWant | null };
  /** Where the war map marks it. */
  x: number;
  z: number;
}

/** Short names for the war map and the stakes: FORWARD BASE BRAVO is BRAVO. */
export const shortName = (name: string) => name.replace(/^FORWARD BASE /, '');

/** The group nearest the middle of a zone, of those standing in it and not used yet. */
function groupIn(map: WarMap, groups: UnitGroup[], zone: number, used: Set<number>, label?: string): UnitGroup | null {
  const z = map.layout.zones[zone];
  const here = groups.filter((g) => !used.has(g.id) && zoneAt(map.layout, g.x, g.z) === zone && (!label || g.label === label));
  here.sort((a, b) => Math.hypot(a.x - z.x, a.z - z.z) - Math.hypot(b.x - z.x, b.z - z.z));
  return here[0] ?? null;
}

/** What taking a zone would do: the region won, their zones cut off, their HQ in reach, a base back. */
function ourStake(map: WarMap, to: number): string {
  const { layout, zones } = map;
  const z = layout.zones[to];
  const name = shortName(z.name);
  if (to === layout.hq) return `TAKE {red:${name}} AND THE REGION IS OURS`;
  if (layout.forward.includes(to)) return `TAKE IT BACK AND {blue:${name}} IS OURS AGAIN`;
  const after: ZoneState[] = zones.map((s, i) => (i === to ? { owner: 'us', us: 1, enemy: 0 } : s));
  const now = supplied(layout, zones, 'enemy'), then = supplied(layout, after, 'enemy');
  const cut = layout.zones.filter((c) => c.id !== to && zones[c.id].owner !== 'us' && now[c.id] && !then[c.id]);
  if (cut.length) return `TAKE {red:${name}} AND {green:${shortName(cut[0].name)}} IS CUT OFF`;
  if (z.neighbours.includes(layout.hq)) return `TAKE {red:${name}} AND THEIR HQ IS IN REACH`;
  const base = z.neighbours.find((n) => layout.forward.includes(n) && zones[n].owner === 'us');
  if (base !== undefined) return `TAKE {red:${name}} AND {blue:${shortName(layout.zones[base].name)}} IS OUT OF THEIR GUNS' REACH`;
  return `TAKE {red:${name}} AND THE FRONT MOVES NORTH`;
}

/** What their attack would do if it goes in: a zone or a base lost, or held. */
function theirStake(map: WarMap, from: number, to: number): string {
  const { layout, zones } = map;
  const name = shortName(layout.zones[to].name);
  const s = zones[to];
  const odds = zones[from].enemy / Math.max(0.5, s.us);
  const base = layout.forward.includes(to);
  const inside = from === to;
  if (odds >= TAKE) {
    const near = layout.zones[to].neighbours.find((n) => layout.forward.includes(n) && zones[n].owner === 'us');
    if (!base && near !== undefined) return `IF {blue:${name}} FALLS, {blue:${shortName(layout.zones[near].name)}} IS IN RANGE OF THEIR GUNS`;
    return inside ? `IF IT GOES IN, WE LOSE {blue:${name}}` : `IF IT GOES IN, {blue:${name}} FALLS`;
  }
  if (inside) return `IF IT GOES IN, THE FIGHT FOR {blue:${name}} GOES ON`;
  if (odds >= CONTEST) return base ? `IF IT GOES IN, NO LANDING AT {blue:${name}}` : `IF IT GOES IN, {blue:${name}} IS CONTESTED`;
  return `{blue:${name}} SHOULD HOLD THIS TIME`;
}

/**
 * The missions offered on the war map for this seed and these groups, in order: our attack,
 * theirs to spoil, and one deep. Empty without the war.
 */
export function warOffers(world: World, seed: number, all: UnitGroup[]): Offer[] {
  // an ambush is nobody's target; the ground plan keeps clear of every group
  const groups = all.filter(targetable);
  const map = world.war;
  if (!map) return [];
  const { layout } = map;
  const plan = map.plan;
  const used = new Set<number>();
  const out: Offer[] = [];
  const strike = (kind: OfferKind, g: UnitGroup, title: string, stake: string): Offer => {
    used.add(g.id);
    return { kind, zone: zoneAt(layout, g.x, g.z), title, stake, aim: { group: g.id, ground: null }, x: g.x, z: g.z };
  };

  // ours: the ground attack when it fits, else a strike on what holds the zone
  if (plan?.ours) {
    const to = plan.ours.to;
    const name = shortName(layout.zones[to].name);
    const want: GroundWant = { task: 'attack', zone: to };
    const ground = planGround(world, seed, all, want);
    const g = ground ? null : groupIn(map, groups, to, used);
    if (ground) out.push({ kind: 'attack', zone: to, title: `SUPPORT THE ATTACK ON ${name}`, stake: ourStake(map, to), aim: { group: null, ground: want }, x: ground.x, z: ground.z });
    else if (g) out.push(strike('attack', g, `CLEAR ${name} FOR OUR ATTACK`, ourStake(map, to)));
  }

  // theirs: the group massing for it
  if (plan?.enemy) {
    const { from, to } = plan.enemy;
    const g = groupIn(map, groups, from, used);
    if (g) out.push(strike('spoil', g, `BREAK UP THE ${g.label} MASSING AT ${shortName(layout.zones[from].name)}`, theirStake(map, from, to)));
  }

  // deep: their supply in their own zones, the deepest first; else the deepest group behind the front
  const front = new Set(frontZones(map));
  const home = world.home;
  const depth = (g: UnitGroup) => -Math.hypot(g.x - home.x, g.z - home.z);
  const theirs = groups.filter((g) => !used.has(g.id) && map.zones[zoneAt(layout, g.x, g.z)].owner !== 'us').sort((a, b) => depth(a) - depth(b));
  const supply = theirs.find((g) => g.label === 'SUPPLY');
  const deep = theirs.find((g) => !front.has(zoneAt(layout, g.x, g.z)));
  if (supply) out.push(strike('deep', supply, `CUT THEIR SUPPLY AT ${shortName(layout.zones[zoneAt(layout, supply.x, supply.z)].name)}`, 'EVERY TRUCK DESTROYED STARVES {green:ONE OF THEIR ZONES}'));
  else if (deep) out.push(strike('deep', deep, `DEEP STRIKE: ${deep.label} AT ${shortName(layout.zones[zoneAt(layout, deep.x, deep.z)].name)}`, 'BEHIND THE LINE: EVERY KILL WEAKENS {green:THE WHOLE FRONT}'));

  // short of three: strikes at the front, the nearest first
  const near = groups.filter((g) => !used.has(g.id)).sort((a, b) => depth(b) - depth(a));
  const atFront = [...near.filter((g) => front.has(zoneAt(layout, g.x, g.z))), ...near.filter((g) => !front.has(zoneAt(layout, g.x, g.z)))];
  for (const g of atFront) {
    if (out.length >= 3) break;
    out.push(strike('strike', g, `STRIKE ${g.label} AT ${shortName(layout.zones[zoneAt(layout, g.x, g.z)].name)}`, 'EVERY KILL WEAKENS {green:THE WHOLE FRONT}'));
  }
  return out.slice(0, 3);
}
