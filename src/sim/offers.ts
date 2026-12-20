// The missions HQ offers on the war map (PLAN.md 17.5): the choice between them is the war's
// strategy. Three at most, each about a zone, with what rides on it:
//
//   attack  support our attack on the zone HQ means to take next (a ground mission when one
//           fits; otherwise a strike on what holds the zone). Over the last bridge on a river it
//           is TAKE THE BRIDGE INTACT (PLAN.md 24.5, seize.ts): the column's goal is the far bank.
//   spoil   hit the enemy massing for its attack: hit hard enough, the attack is called off
//   bridge  in place of spoil, when their attack crosses by the last bridge on that river and
//           dropping it would change how it goes (PLAN.md 24.5): drop the bridge, the massing
//           group the secondary. Ours cross there at half too while it is down.
//   deep    cut their supply (trucks destroyed starve their zones) or strike deep behind the line
//   flank   with a flank open (PLAN.md 21.4), in place of deep: hit them on that edge, and the
//           brigade there gains ground; not flown, it loses more
//
// The plans come from the war (war.ts planWar); the first groups were placed where they point
// (units.ts). A side with no plan, or a zone with nothing in it, gives its place to a strike at
// the front.

import { planGround, type GroundWant } from './troops';
import { takeBridge } from './seize';
import { targetable, type UnitGroup } from './units';
import { acrossCut, bridgeName, CONTEST, cutsOf, edgeZones, flankSides, frontZones, linkCut, RIVER_HALF, supplied, TAKE, zoneAt, type WarMap, type ZoneState } from './war';
import type { World } from './terrain';

export type OfferKind = 'attack' | 'spoil' | 'deep' | 'strike' | 'flank' | 'bridge';

export interface Offer {
  kind: OfferKind;
  /** The zone it is about. */
  zone: number;
  /** The order, short: "SUPPORT THE ATTACK ON HILL 412". */
  title: string;
  /** What rides on it, in rich text (gfx.ts): "IF {red:HILL 412} FALLS, {blue:BRAVO} IS IN RANGE OF THEIR GUNS". */
  stake: string;
  /** What generateMission flies (mission.ts MissionOptions.aim). */
  aim: { group: number | null; ground: GroundWant | null; bridge?: number };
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
  const cuts = cutsOf(layout, map.bridges);
  const now = supplied(layout, zones, 'enemy', [], cuts), then = supplied(layout, after, 'enemy', [], cuts);
  const cut = layout.zones.filter((c) => c.id !== to && zones[c.id].owner !== 'us' && now[c.id] && !then[c.id]);
  if (cut.length) return `TAKE {red:${name}} AND {green:${shortName(cut[0].name)}} IS CUT OFF`;
  if (z.neighbours.includes(layout.hq)) return `TAKE {red:${name}} AND THEIR HQ IS IN REACH`;
  const base = z.neighbours.find((n) => layout.forward.includes(n) && zones[n].owner === 'us');
  if (base !== undefined) return `TAKE {red:${name}} AND {blue:${shortName(layout.zones[base].name)}} IS OUT OF THEIR GUNS' REACH`;
  return `TAKE {red:${name}} AND THE FRONT MOVES NORTH`;
}

/**
 * What their attack would do if it goes in: a zone or a base lost, or held. Across a cut river
 * it goes in at half (PLAN.md 24.3); over a bridge that, dropped, would make it fail, says so.
 */
function theirStake(world: World, map: WarMap, from: number, to: number): string {
  const { layout, zones } = map;
  const name = shortName(layout.zones[to].name);
  const s = zones[to];
  const cuts = cutsOf(layout, map.bridges);
  const full = zones[from].enemy / Math.max(0.5, s.us);
  const odds = full * (acrossCut(cuts, from, to) ? RIVER_HALF : 1);
  // a standing bridge it crosses by, the only one left on that river link
  const link = (layout.rivers ?? []).find((l) => ((l.a === from && l.b === to) || (l.a === to && l.b === from)) && !linkCut(l, map.bridges ?? []));
  const standing = link?.bridges.filter((i) => map.bridges?.[i]?.state !== 'down') ?? [];
  if (standing.length === 1 && full >= CONTEST && full * RIVER_HALF < CONTEST) return `IF ${bridgeName(world, layout, standing[0])} FALLS, THEIR ATTACK MUST CROSS WITHOUT IT`;
  if (odds < CONTEST && full >= CONTEST) return `NO BRIDGE: {blue:${name}} SHOULD HOLD THE RIVER`;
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

/** How an attack at these odds goes: 2 it takes the zone, 1 contests it, 0 held. */
const outcome = (odds: number) => (odds >= TAKE ? 2 : odds >= CONTEST ? 1 : 0);

/**
 * DROP THE BRIDGE (PLAN.md 24.5): their attack from `from` on `to` crosses a river by one bridge
 * still up and no pontoon, and going in at half would go worse for them. The bridge and the stake, or null.
 */
export function dropOffer(map: WarMap, from: number, to: number): { bridge: number; stake: string } | null {
  const { layout, zones } = map;
  const states = map.bridges ?? [];
  if (from === to) return null;
  const link = (layout.rivers ?? []).find((l) => (l.a === from && l.b === to) || (l.a === to && l.b === from));
  if (!link || linkCut(link, states)) return null;
  const up = link.bridges.filter((i) => (states[i]?.state ?? 'up') === 'up');
  if (up.length !== 1) return null;
  // dropped, the river is cut: no other bridge and no pontoon
  const after = states.map((s, i) => (i === up[0] ? { state: 'down' as const, turns: 0 } : s));
  if (!linkCut(link, after)) return null;
  const full = zones[from].enemy / Math.max(0.5, zones[to].us);
  const now = outcome(full), then = outcome(full * RIVER_HALF);
  if (then >= now) return null;
  const name = shortName(layout.zones[to].name);
  const stake = then === 0 ? `DROP IT AND {blue:${name}} SHOULD HOLD. OUR ATTACKS ACROSS IT GO AT HALF TOO` : `DROP IT AND {blue:${name}} IS ONLY CONTESTED. OUR ATTACKS ACROSS IT GO AT HALF TOO`;
  return { bridge: up[0], stake };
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
    // over the last bridge on the river: take it intact (PLAN.md 24.5), else the attack as it comes
    const take = world.bridges ? takeBridge(world, map) : -1;
    let want: GroundWant = take >= 0 ? { task: 'attack', zone: to, bridge: take } : { task: 'attack', zone: to };
    let ground = planGround(world, seed, all, want);
    if (!ground && take >= 0) ground = planGround(world, seed, all, (want = { task: 'attack', zone: to }));
    // across a cut river our attack goes in at half (PLAN.md 24.3)
    const stake = ground?.seize ? `IF THEY BLOW IT, OUR ATTACK ON {red:${name}} CROSSES AT HALF. INTACT, IT CARRIES OUR SUPPLY`
      : acrossCut(cutsOf(layout, map.bridges), plan.ours.from, to) ? `NO BRIDGE: OUR ATTACK ON {red:${name}} CROSSES AT HALF STRENGTH` : ourStake(map, to);
    const g = ground ? null : groupIn(map, groups, to, used);
    const title = ground?.seize ? `TAKE ${ground.seize.name} INTACT` : `SUPPORT THE ATTACK ON ${name}`;
    if (ground) out.push({ kind: 'attack', zone: to, title, stake, aim: { group: null, ground: want }, x: ground.x, z: ground.z });
    else if (g) out.push(strike('attack', g, `CLEAR ${name} FOR OUR ATTACK`, stake));
  }

  // theirs: the group massing for it
  if (plan?.enemy) {
    const { from, to } = plan.enemy;
    const g = groupIn(map, groups, from, used);
    const drop = g && world.bridges ? dropOffer(map, from, to) : null;
    if (g && drop) {
      // the bridge they mean to cross by, the group massing for it the secondary
      used.add(g.id);
      const b = world.bridges![drop.bridge];
      out.push({ kind: 'bridge', zone: to, title: `DROP ${bridgeName(world, layout, drop.bridge)}`, stake: drop.stake, aim: { group: g.id, ground: null, bridge: drop.bridge }, x: b.x, z: b.z });
    } else if (g) out.push(strike('spoil', g, `BREAK UP THE ${g.label} MASSING AT ${shortName(layout.zones[from].name)}`, theirStake(world, map, from, to)));
  }

  const front = new Set(frontZones(map));
  const home = world.home;
  const depth = (g: UnitGroup) => -Math.hypot(g.x - home.x, g.z - home.z);

  // an open flank, in place of deep: the group nearest that edge in their ground there, the southernmost first
  for (const side of flankSides(map.flanks, 'open')) {
    if (out.length >= 3 || out.some((o) => o.kind === 'flank')) break;
    const edge = new Set(edgeZones(layout, side));
    const there = groups.filter((g) => !used.has(g.id) && edge.has(zoneAt(layout, g.x, g.z)) && map.zones[zoneAt(layout, g.x, g.z)].owner !== 'us');
    there.sort((a, b) => b.z - a.z);
    const g = there[0];
    if (!g) continue;
    const brigade = map.flanks![side].name;
    const left = side === 'west' ? 'LEFT' : 'RIGHT';
    out.push(strike('flank', g, `${left} FLANK: ${g.label} AT ${shortName(layout.zones[zoneAt(layout, g.x, g.z)].name)}`, `HIT THEM HERE AND {blue:${brigade}} GAINS GROUND. LEAVE IT AND {red:IT FALLS BACK}`));
  }

  // deep (unless an open flank took its place): their supply in their own zones, the deepest first; else the deepest group behind the front
  const theirs = groups.filter((g) => !used.has(g.id) && map.zones[zoneAt(layout, g.x, g.z)].owner !== 'us').sort((a, b) => depth(a) - depth(b));
  const supply = theirs.find((g) => g.label === 'SUPPLY');
  const deep = theirs.find((g) => !front.has(zoneAt(layout, g.x, g.z)));
  const flanked = out.some((o) => o.kind === 'flank');
  if (!flanked && supply) out.push(strike('deep', supply, `CUT THEIR SUPPLY AT ${shortName(layout.zones[zoneAt(layout, supply.x, supply.z)].name)}`, 'EVERY TRUCK DESTROYED STARVES {green:ONE OF THEIR ZONES}'));
  else if (!flanked && deep) out.push(strike('deep', deep, `DEEP STRIKE: ${deep.label} AT ${shortName(layout.zones[zoneAt(layout, deep.x, deep.z)].name)}`, 'BEHIND THE LINE: EVERY KILL WEAKENS {green:THE WHOLE FRONT}'));

  // short of three: strikes at the front, the nearest first
  const near = groups.filter((g) => !used.has(g.id)).sort((a, b) => depth(b) - depth(a));
  const atFront = [...near.filter((g) => front.has(zoneAt(layout, g.x, g.z))), ...near.filter((g) => !front.has(zoneAt(layout, g.x, g.z)))];
  for (const g of atFront) {
    if (out.length >= 3) break;
    out.push(strike('strike', g, `STRIKE ${g.label} AT ${shortName(layout.zones[zoneAt(layout, g.x, g.z)].name)}`, 'EVERY KILL WEAKENS {green:THE WHOLE FRONT}'));
  }
  return out.slice(0, 3);
}
