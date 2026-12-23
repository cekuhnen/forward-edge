// The war on a map of zones (PLAN.md 17.3). The sector is cut into 12 to 20 zones around its
// towns, villages, crossroads, river crossings and high points, each with a name the radio can
// say. Each side holds zones with a strength, 0 to 10, a little like the armies in RISK. The
// front is the border between the zones we hold and the rest.
//
// After a mission the borders settle. Kills take strength off the zones they happened in, our
// losses off ours. Then across each border a side 1.5 times stronger takes the zone, and one 1.2
// times stronger makes it contested; a contested zone goes to whoever is 1.5 times stronger
// inside it, and the zones next door move up to hold it. The enemy HQ never attacks. The enemy's zones regrow up to what its overall strength allows (front.ts), and
// shrink towards it when that falls; ours regrow up to a garrison.
//
// The war turn (PLAN.md 17.5): only zones linked to their side's rear get that supply (ours to
// the home base, the enemy's to the north edge, through zones it holds or fights for). A
// cut-off pocket loses 1 a turn and gives up at 0. Supply trucks destroyed starve the enemy's
// front. At the end of each turn both sides plan: the enemy masses at the border where its odds
// are best, HQ at the zone it means to take next (2 more strength each). A strike that hits the
// massing zone hard enough breaks the attack up before it goes in. Their HQ, once it is all they
// have left, is under siege and loses 1 a turn.
//
// The layout comes from the terrain, on its own random stream, so a sector always has the same
// zones. Pure: no three.js, no DOM.

import { BASE_AHEAD, frontZ, FRONT_MIN, FRONT_WIN, KILL_VALUE, LOSS_VALUE, NO_MANS_LAND, type OurLoss } from './front';
import { rng } from './math';
import { REGION, type RegionId } from './region';
import { HALF, terrainHeight, type World, type XZ } from './terrain';
import type { UnitKind } from './units';
import { lessons, type Habits, type Lessons } from './learn';
import { setBridges } from './bridges';
import { DUD_ATTACK, liveDuds, type DudField } from './duds';
import type { Orbat } from './orbat';
import type { OfferKind } from './offers';
import type { Flanks, Side } from './theater';
import type { Company } from './company';

export type ZoneKind = 'base' | 'town' | 'village' | 'crossroads' | 'crossing' | 'hill' | 'point';

export interface Zone {
  id: number;
  name: string;
  kind: ZoneKind;
  /** The place the zone is named after: the middle of its cell. */
  x: number;
  z: number;
  /** Its cell, convex, inside the sector (counter-clockwise or clockwise; drawing does not care). */
  poly: XZ[];
  /** Zones sharing a border with it. */
  neighbours: number[];
}

export interface ZoneLayout {
  zones: Zone[];
  /** The zone of the home base: always ours. */
  home: number;
  /** The enemy HQ: the northernmost zone. Taking it wins the region. */
  hq: number;
  /** The zones of the forward bases, in the order of `world.bases`' forward ones. */
  forward: number[];
  /** Tells layouts apart, so a saved war is only used on the zones it was made for. */
  key: string;
  /** Borders across a wet river (PLAN.md 24.1); missing or empty without bridges (CLASSIC, training layouts). */
  rivers?: RiverLink[];
}

/**
 * A border between two neighbouring zones on opposite banks of a wet river (PLAN.md 24.1).
 * The bridges it uses are those in its two zones, else the nearest on that river within
 * LINK_REACH; with none at all it is fordable and never cut.
 */
export interface RiverLink {
  /** The two zones, a < b. */
  a: number;
  b: number;
  /** The river, as an index into `world.rivers`. */
  river: number;
  /** Where the line between the zones crosses the river. */
  at: XZ;
  /** Indices into `world.bridges`. */
  bridges: number[];
}

/** A road bridge in the war (PLAN.md 24): standing, dropped, or replaced by a pontoon (24.4). */
export type BridgeState = 'up' | 'down' | 'pontoon';

export interface BridgeRecord {
  state: BridgeState;
  /** War turns in this state (a pontoon being laid, a span being rebuilt). */
  turns?: number;
  /** Down: the spans that fell (bridges.ts). Missing: the middle one. */
  spans?: number[];
  /** Down: a side's engineers laying a pontoon beside it, and the turns before it opens (PLAN.md 24.4). */
  laying?: { side: 'us' | 'enemy'; left: number };
  /** Down or a pontoon: turns a side holding both banks has spent rebuilding the span (REBUILD_TURNS to stand again). */
  rebuild?: number;
}

/** A river link with no bridge of its own uses the nearest on its river within this, metres. */
const LINK_REACH = 4000;

export type Owner = 'us' | 'enemy' | 'contested';

export interface ZoneState {
  owner: Owner;
  /** Strength on each side, 0 to 10. A zone of ours has no enemy strength, an enemy one none of ours. */
  us: number;
  enemy: number;
}

/** An attack one side means to make next turn: massed in `from`, going into `to` (the same zone when it fights inside a contested one). */
export interface Thrust {
  from: number;
  to: number;
}

/** What each side means to do next turn, chosen at the end of the last (planWar). */
export interface WarPlan {
  enemy: Thrust | null;
  ours: Thrust | null;
  /** A 1st line enemy's second attack, from another zone (PLAN.md 20.3). Missing in older saves: none. */
  second?: Thrust | null;
}

/** A pilot's war in a region, as saved. */
export interface War {
  /** The layout it was made for (`ZoneLayout.key`); another layout (the terrain changed) starts again from the front. */
  key: string;
  zones: ZoneState[];
  /** Times the front has collapsed. */
  collapsed?: number;
  /** The plans for the next turn, their massing already in the zones' strength. Missing in older saves: made on first use (ensurePlan). */
  plan?: WarPlan;
  /** The enemy's groups between missions (orbat.ts, PLAN.md 17.6); made at the first mission, again after the war starts over. */
  orbat?: Orbat;
  /** How the pilot flies, as the enemy reads it (learn.ts); kept when the war starts over. */
  habits?: Habits;
  /** War turns settled (for the waves); missing in older saves: 0. */
  turn?: number;
  /** Zones the enemy lost last turn: a better enemy counter-attacks them (PLAN.md 20.3). */
  retake?: number[];
  /** Extra air defence the enemy's groups take in each zone, 0 to AD_MAX (PLAN.md 20.6; orbat.ts). */
  adBoost?: number[];
  /** The pilot's company: Apaches, crews and the depot (company.ts, PLAN.md 20.4). Made on first use. */
  company?: Company;
  /** Each of `world.bridges` (PLAN.md 24.1), in its order. Missing in older saves, or not matching the bridges: all standing. */
  bridges?: BridgeRecord[];
  /** Fresh formations held at a cut river last turn (PLAN.md 24.3): they come up this turn, wherever they can reach. */
  heldWave?: number;
  /** The sector's Hokum (PLAN.md section 33): known once it has been met, and the war turn it was shot down (none come after). */
  hokum?: { known?: boolean; downTurn?: number };
  /** Dud fields our ICM left (duds.ts, PLAN.md 39.3): on the map for the rest of this war, slowing attacks for DUD_TURNS. */
  duds?: DudField[];
}

/** The war on the world for a flight: where each side is. Left out in training and without a war. */
export interface WarMap {
  layout: ZoneLayout;
  zones: ZoneState[];
  /** Next turn's plans: the enemy's massing zone and HQ's target get the first groups (units.ts). */
  plan?: WarPlan;
  /** The enemy's groups as the last flight left them (orbat.ts): placed from this, not the seed. */
  orbat?: Orbat;
  /** What the enemy has learnt of the pilot (learn.ts): one more Hind for a pilot who kills from cover. */
  lessons?: Lessons;
  /** The brigades either side against us (theater.ts, PLAN.md 21.4): an open flank lets the enemy in from that edge. */
  flanks?: Flanks;
  /** Each of `world.bridges`, in its order (PLAN.md 24.1). Missing: all standing. */
  bridges?: BridgeRecord[];
  /** Dud fields from earlier flights (duds.ts, 39.3): the ground team keeps out, landing in one is a risk. */
  duds?: DudField[];
}

export const MIN_ZONES = 12;
export const MAX_ZONES = 20;
/** Places named after are at least this far apart, metres. */
const SPACING = 5000;
/** No point of the sector is further than this from a zone's place, metres. */
const HOLE = 6500;
/** Places keep this far in from the sector's edge, metres. */
const EDGE = 1000;
/** Heights are named above sea level: the valley floor is this high, metres. */
const DATUM = 180;

/** Our minefields in the war turn (39.4): the enemy attacks into or out of a mined zone at MINED_ENEMY; we attack into one at MINED_OURS (we know the gaps). */
export const MINED_ENEMY = 0.7;
export const MINED_OURS = 0.85;
/** Strength: the most a zone holds, our garrison, and a contested zone at the start. */
export const ZONE_MAX = 10;
export const GARRISON = 7;
const CONTESTED_START = 4;
/** The enemy's start: zones near ours at the garrison's strength, deeper ones the same, its HQ full. */
const ENEMY_START = 7;
/**
 * Kill points that take one strength off a zone (front.ts values: a tank 3, a truck 1). A zone
 * at full strength is a regiment of some ninety vehicles: a sortie's handful of tanks dents it,
 * no more. Our losses count at LOSS_POINTS: a crew or a team is a large share of what we have.
 */
export const POINTS_PER_STRENGTH = 8;
export const LOSS_POINTS = 3;
/** An objective destroyed (a headquarters, a bridge, a dump) takes this much more off its zone: it is what breaks a regiment. */
export const PRIMARY_HIT = 3;
export const SECONDARY_HIT = 1.5;
/** A side this many times stronger takes a zone held by the other; this many contests it. */
export const TAKE = 1.5;
export const CONTEST = 1.2;
/** A column that dug in (digin.ts) adds this much enemy strength to its zone. */
export const DUG_IN = 2;
/** A side massing for an attack adds this much to the zone it attacks from. */
export const MASS = 2;
/** Hits on the enemy's massing zone that break its attack up (the massing goes too), in strength: the primary, or sixteen kill points. */
export const SPOIL_HIT = 2;
/** A pocket that gives up: the other side moves in this strong. */
export const POCKET_HOLD = 2;
/** Each supply truck destroyed keeps one enemy zone, the front first, from growing back this turn. */
export const INTERDICT = 1;
/**
 * Fresh formations come up from the north edge on a clock (the second echelon): every this many
 * war turns, by enemy line, this much strength, spread over the zones they can reach, the front
 * first, at most WAVE_EACH a zone. Holding their whole rear edge stops them coming at all.
 */
export const WAVE_EVERY: Record<1 | 2 | 3, number> = { 1: 2, 2: 3, 3: 5 };
export const WAVE_SIZE: Record<1 | 2 | 3, number> = { 1: 6, 2: 4, 3: 3 };
export const WAVE_EACH = 2;
/** A wave adds this many points of the enemy's overall strength (front.ts) per strength it brings. */
export const WAVE_FRONT = 2;
/**
 * The missions offered but not flown (PLAN.md 20.2) are fought without you. Our attack without
 * air cover: the zone it came from loses this much, half of what it massed (MASS). It was the
 * whole of it at first; softened 2026-12-20, so passing on an attack for a good reason costs less.
 * Their supply run not cut: the zone it was going to grows this much more.
 */
export const UNFLOWN_ATTACK = MASS / 2;
export const UNFLOWN_DEEP = 1;
/** Our troops who lost men in a zone where nothing of the enemy was hit: they give it up to this much more strength (TAKE otherwise). */
export const TAKE_SHAKEN = 1.3;
/** Collapses in one region that lose it: the sector is given up (PLAN.md 20.5). */
export const COLLAPSES_TO_LOSE = 2;
/**
 * How the enemy line fights the war (PLAN.md 20.3), by line. Attacks it plans a turn; the odds
 * (with its massing) it needs to attack at all; the odds it needs to counter-attack a zone it lost
 * last turn (null: it doesn't); what a dug-in column adds to its zone; what a quiet zone regrows.
 */
export const ATTACKS: Record<1 | 2 | 3, number> = { 1: 2, 2: 1, 3: 1 };
export const ATTACK_ODDS: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 1.5 };
export const COUNTER_ODDS: Record<1 | 2 | 3, number | null> = { 1: 1, 2: 1.3, 3: null };
export const DUG_IN_BY: Record<1 | 2 | 3, number> = { 1: 3, 2: 2, 3: 1 };
export const REGROW_BY: Record<1 | 2 | 3, number> = { 1: 1.5, 2: 1, 3: 1 };
/** Kill points in one zone in one flight that bring the enemy's air defence up there and next door, at most AD_MAX extra a zone (PLAN.md 20.6). */
export const AD_GROW = 10;
export const AD_MAX = 3;
/** A covered flank: our zones on that edge regrow this much more a turn (PLAN.md 21.4). */
export const COVER_REGROW = 1;
/** Their HQ, the last of their ground, loses this much a turn. */
export const SIEGE = 1;
/** An attack across a cut river goes in at this share of its strength (boats, swimming tanks, a ford in the dark). */
export const RIVER_HALF = 0.5;
/** Engineers (PLAN.md 24.4): how often a falling-back enemy blows the bridge behind it, by its line. */
export const BLOW_CHANCE: Record<1 | 2 | 3, number> = { 1: 0.8, 2: 0.5, 3: 0.2 };
/** Turns to lay a pontoon: ours (a ribbon bridge company), the enemy's by line (the PMP). */
export const PONTOON_OURS = 2;
export const PONTOON_THEIRS: Record<1 | 2 | 3, number> = { 1: 1, 2: 2, 3: 3 };
/** Turns for a side holding both banks to rebuild a fallen span. */
export const REBUILD_TURNS = 6;
/** A zone fed only over a pontoon regrows at this share (one lane). */
export const PONTOON_SUPPLY = 0.5;
/** At the start, enemy zones next to ours this far north of the old line, or less, are contested, metres. */
const CONTESTED_BAND = 5000;

/** Names for the towns and villages, by region: invented, in the style of the country. */
const PLACE_NAMES: Record<RegionId, string[]> = {
  europe: [
    'ALTDORF', 'BERGHEIM', 'KIRCHBERG', 'LINDENAU', 'HOHENFELD', 'WALDHAUSEN', 'NEUSTADT', 'ROSSBACH', 'EICHENAU', 'STEINFURT', 'OBERHOF', 'BUCHHOLZ', 'HASSELBACH', 'GRUENWALD', 'DORNSTEIN', 'MARKTHEIM',
    // the next sectors' own names, so a new sector does not reuse the first's (SECTOR_NAMES)
    'WIESENTAL', 'LAUTERBACH', 'HOLZHAUSEN', 'BIRKENFELD', 'TANNENBERG', 'MUEHLHEIM', 'SCHOENAU', 'RODENKIRCHEN', 'FALKENSTEIN', 'ERLENBACH', 'KALTENBORN', 'WOLFSHAGEN', 'BRUNNWALD', 'HAGENDORF', 'SEEBRUCK', 'ELLERNHOF',
  ],
  mideast: [
    'AL QASR', 'BIR HAMID', 'TELL ZAHRA', 'KAFR NASIM', 'DEIR SALAM', 'AIN TALIB', 'QARYAT NUR', 'SUQ HAMRA', 'ARAB SALIM', 'BEIT FARIS', 'KHIRBET RAS', 'NAHR ZAID', 'BIR SALEH', 'QASR AMIN', 'TELL HADID', 'KAFR SAMIR',
    // the next sectors' own names, so a new sector does not reuse the first's (SECTOR_NAMES)
    'BIR ZAKI', 'TELL AMRA', 'KAFR HUSN', 'DEIR ABAN', 'AIN KARMA', 'QARYAT SAFI', 'SUQ ADIL', 'ARAB HAKIM', 'BEIT NAJI', 'KHIRBET ZUR', 'NAHR SAAD', 'RAS HILAL', 'QASR WARDA', 'TELL SABR', 'KAFR RAMI', 'AIN DHAHAB',
  ],
  seasia: [
    'XOM BAC', 'THON DONG', 'BAN LAO', 'LANG MAI', 'PHU THANH', 'XA THUY', 'BAN KHE', 'PHU AN', 'THON HA', 'XOM TRE', 'LANG CHAU', 'BAN MOC', 'AN PHU', 'CAU TRE', 'THON VINH', 'XOM DUA',
    // the next sectors' own names, so a new sector does not reuse the first's (SECTOR_NAMES)
    'THON BAC', 'XOM GIA', 'BAN NAM', 'LANG KHE', 'PHU LOC', 'XA BINH', 'BAN PHAI', 'PHU MY', 'THON TAY', 'XOM CAU', 'LANG VAN', 'BAN HUOI', 'AN LAC', 'CAU DONG', 'THON NAM', 'XOM MOI',
  ],
  camerica: [
    'SAN ISIDRO', 'LA CRUZ', 'EL CARMEN', 'SANTA ROSA', 'LAS PALMAS', 'LA ESPERANZA', 'EL ROSARIO', 'SAN PEDRO', 'SANTA LUCIA', 'EL PARAISO', 'SAN MIGUEL', 'LA UNION', 'EL TRANSITO', 'CERRO VERDE', 'LAS FLORES', 'EL PORVENIR',
    // the next sectors' own names, so a new sector does not reuse the first's (SECTOR_NAMES)
    'SAN ANTONIO', 'LOS LLANOS', 'EL ZAPOTE', 'SANTA ANA', 'LAS LOMAS', 'LA LAGUNA', 'EL JICARO', 'SAN JOSE', 'SANTA CLARA', 'EL NARANJO', 'SAN LUCAS', 'LA PRIMAVERA', 'EL CEDRO', 'LOS ALTOS', 'LAS MINAS', 'EL TABLON',
  ],
};

/** How far down the place names each new sector of a region starts. */
const SECTOR_NAMES = 7;

// ------------------------------------------------------------------------------ layout

interface Place {
  x: number;
  z: number;
  kind: ZoneKind;
  /** Height above the valley floor, for HILL and POINT names. */
  h?: number;
}

const inside = (x: number, z: number) => Math.abs(x) <= HALF - EDGE && Math.abs(z) <= HALF - EDGE;

/** Polylines thinned to points at least `step` apart, for crossing tests. */
function thin(pts: XZ[], step: number): XZ[] {
  const out: XZ[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= step) out.push(p);
  }
  const end = pts[pts.length - 1];
  if (end && out[out.length - 1] !== end) out.push(end);
  return out;
}

/** Where two polylines cross. */
function crossings(a: XZ[], b: XZ[]): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < a.length - 1; i++) {
    const [ax, az] = a[i], [bx, bz] = a[i + 1];
    for (let j = 0; j < b.length - 1; j++) {
      const [cx, cz] = b[j], [dx, dz] = b[j + 1];
      if (Math.max(cx, dx) < Math.min(ax, bx) || Math.min(cx, dx) > Math.max(ax, bx)) continue;
      if (Math.max(cz, dz) < Math.min(az, bz) || Math.min(cz, dz) > Math.max(az, bz)) continue;
      const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  return out;
}

/** High points: the tops of the hills, highest first. */
function highPoints(world: World): Place[] {
  const out: Place[] = [];
  if (world.heights) {
    const step = 700;
    for (let x = -HALF + EDGE; x <= HALF - EDGE; x += step) {
      for (let z = -HALF + EDGE; z <= HALF - EDGE; z += step) {
        const h = terrainHeight(world, x, z);
        let top = h > 60;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          if (!top) break;
          if (terrainHeight(world, x + dx * step, z + dz * step) >= h) top = false;
        }
        if (top) out.push({ x, z, kind: 'hill', h });
      }
    }
  } else {
    for (const hill of world.hills) out.push({ x: hill.cx, z: hill.cz, kind: 'hill', h: hill.h });
  }
  return out.sort((a, b) => b.h! - a.h!);
}

/** Every place a zone could be named after, in order of preference: our bases first, so each is the middle of its zone. */
function places(world: World): Place[] {
  const bases: Place[] = world.bases.map((b) => ({ x: b.x, z: b.z, kind: 'base' }));
  const churches = world.buildings.filter((b) => b.kind === 'church');
  const towns: Place[] = churches.filter((b) => b.h >= 30).map((b) => ({ x: b.x, z: b.z, kind: 'town' }));
  const villages: Place[] = churches.filter((b) => b.h < 30).map((b) => ({ x: b.x, z: b.z, kind: 'village' }));
  const roads = world.roads.map((r) => thin(r.pts, 150));
  const rivers = world.rivers.map((r) => thin(r.pts, 150));
  const junctions: Place[] = [];
  for (let i = 0; i < roads.length; i++) {
    for (let j = i + 1; j < roads.length; j++) for (const [x, z] of crossings(roads[i], roads[j])) junctions.push({ x, z, kind: 'crossroads' });
  }
  const bridges: Place[] = [];
  for (const r of roads) for (const river of rivers) for (const [x, z] of crossings(r, river)) bridges.push({ x, z, kind: 'crossing' });
  return [...bases, ...towns, ...villages, ...junctions, ...bridges, ...highPoints(world)];
}

/** Keep the half of a convex polygon where nx*x + nz*z <= d. */
function clip(poly: XZ[], nx: number, nz: number, d: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = nx * a[0] + nz * a[1] - d, db = nx * b[0] + nz * b[1] - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** The cells: each the part of the sector nearer its place than any other. */
function cells(seeds: { x: number; z: number }[]): { poly: XZ[]; neighbours: number[] }[] {
  return seeds.map((s, i) => {
    let poly: XZ[] = [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]];
    seeds.forEach((t, j) => {
      if (j === i) return;
      const nx = t.x - s.x, nz = t.z - s.z;
      poly = clip(poly, nx, nz, (nx * (s.x + t.x) + nz * (s.z + t.z)) / 2);
    });
    // a neighbour shares an edge: its middle is as near the other place as this one
    const neighbours = new Set<number>();
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 50) continue;
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const own = Math.hypot(mx - s.x, mz - s.z);
      seeds.forEach((t, j) => {
        if (j !== i && Math.abs(Math.hypot(mx - t.x, mz - t.z) - own) < 1) neighbours.add(j);
      });
    }
    return { poly, neighbours: [...neighbours].sort((a, b) => a - b) };
  });
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const layouts = new WeakMap<World, ZoneLayout>();

/** The sector's zones. Made once per world, from its terrain and on its own random stream. */
export function zoneLayout(world: World): ZoneLayout {
  const known = layouts.get(world);
  if (known) return known;
  const rand = rng(world.seed * 89 + 17);
  const seeds: (Place & { name: string })[] = [];
  const used = new Set<string>();
  const list = PLACE_NAMES[REGION.id] ?? PLACE_NAMES.europe;
  // each sector of a region starts further down the list: new ground, other towns (the first as it always was)
  const from = ((world.sector ?? 0) * SECTOR_NAMES) % list.length;
  const names = [...list.slice(from), ...list.slice(0, from)];
  const roomAt = (x: number, z: number) => inside(x, z) && seeds.every((s) => Math.hypot(s.x - x, s.z - z) >= SPACING);
  const heightName = (word: string, h: number) => {
    let n = DATUM + Math.round(h);
    while (used.has(`${word} ${n}`)) n++;
    return `${word} ${n}`;
  };
  const bases = world.bases.map((b) => b.name);
  const nameOf = (p: Place): string | null => {
    if (p.kind === 'base') return bases.shift() ?? null;
    if (p.kind === 'town' || p.kind === 'village') return names.shift() ?? null;
    if (p.kind === 'crossroads') return 'CROSSROADS';
    if (p.kind === 'crossing') return REGION.land === 'desert' ? 'WADI CROSSING' : 'RIVER CROSSING';
    return heightName(p.kind === 'hill' ? 'HILL' : 'POINT', p.h ?? 0);
  };
  for (const p of places(world)) {
    if (seeds.length >= MAX_ZONES) break;
    // the bases always get their zone (they are far enough apart); the rest keep their distance
    if (p.kind !== 'base' && !roomAt(p.x, p.z)) continue;
    const name = nameOf(p);
    if (!name || used.has(name)) continue;
    used.add(name);
    seeds.push({ ...p, name });
  }
  // open country nobody named: a spot height where the biggest gap is, until no gap is too big
  while (seeds.length < MAX_ZONES) {
    let best: { x: number; z: number; d: number } | null = null;
    for (let t = 0; t < 400; t++) {
      const x = (rand() - 0.5) * 2 * (HALF - EDGE), z = (rand() - 0.5) * 2 * (HALF - EDGE);
      const d = Math.min(...seeds.map((s) => Math.hypot(s.x - x, s.z - z)), Infinity);
      if (!best || d > best.d) best = { x, z, d };
    }
    if (!best || (seeds.length >= MIN_ZONES && best.d <= HOLE)) break;
    const h = terrainHeight(world, best.x, best.z);
    const name = heightName('POINT', Number.isFinite(h) ? h : 0);
    used.add(name);
    seeds.push({ x: best.x, z: best.z, kind: 'point', h, name });
  }
  const cut = cells(seeds);
  const zones: Zone[] = seeds.map((s, i) => ({ id: i, name: s.name, kind: s.kind, x: s.x, z: s.z, poly: cut[i].poly, neighbours: cut[i].neighbours }));
  const at = (x: number, z: number) => nearest(zones, x, z);
  const hq = zones.reduce((a, b) => (b.z < a.z ? b : a)).id;
  const layout: ZoneLayout = {
    zones, home: at(world.home.x, world.home.z), hq,
    forward: world.bases.filter((b) => b.forward).map((b) => at(b.x, b.z)),
    key: hash(zones.map((z) => z.name).join('|')),
    rivers: riverLinks(world, zones),
  };
  layouts.set(world, layout);
  return layout;
}

/** A convex cell's centroid: clear of the river even where the zone is named after a crossing on it. */
function centroid(poly: XZ[]): XZ {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length];
    const c = x0 * z1 - x1 * z0;
    a += c;
    cx += (x0 + x1) * c;
    cz += (z0 + z1) * c;
  }
  return Math.abs(a) < 1e-6 ? poly[0] : [cx / (3 * a), cz / (3 * a)];
}

/** Which river each of `world.bridges` spans, as an index into `world.rivers`. */
function bridgeRivers(world: World): number[] {
  const out: number[] = [];
  world.channels?.list.forEach((c, ri) => c.bridges.forEach(() => out.push(ri)));
  return out;
}

/**
 * The borders across wet rivers: neighbouring zones whose cells' middles lie on opposite banks
 * (the line between them crosses the river an odd number of times), each with the bridges it
 * uses. Only where the world has bridges (RUGGED).
 */
function riverLinks(world: World, zones: Zone[]): RiverLink[] {
  const bridges = world.bridges ?? [];
  if (!bridges.length) return [];
  const riverOf = bridgeRivers(world);
  const mids = zones.map((z) => centroid(z.poly));
  const rivers = world.rivers.map((r) => (r.dry ? null : thin(r.pts, 60)));
  const out: RiverLink[] = [];
  for (const za of zones) {
    for (const b of za.neighbours) {
      if (b <= za.id) continue;
      rivers.forEach((pts, ri) => {
        if (!pts) return;
        const hits = crossings([mids[za.id], mids[b]], pts);
        if (hits.length % 2 === 0) return;
        const at = hits[0];
        const on = riverOf.map((_, i) => i).filter((i) => riverOf[i] === ri);
        let use = on.filter((i) => [za.id, b].includes(nearest(zones, bridges[i].x, bridges[i].z)));
        if (!use.length) {
          const near = on.filter((i) => Math.hypot(bridges[i].x - at[0], bridges[i].z - at[1]) <= LINK_REACH);
          if (near.length) use = [near.reduce((p, i) => (Math.hypot(bridges[i].x - at[0], bridges[i].z - at[1]) < Math.hypot(bridges[p].x - at[0], bridges[p].z - at[1]) ? i : p))];
        }
        out.push({ a: za.id, b, river: ri, at, bridges: use });
      });
    }
  }
  return out;
}

function nearest(zones: { x: number; z: number }[], x: number, z: number): number {
  let best = 0, bd = Infinity;
  zones.forEach((s, i) => {
    const d = (s.x - x) ** 2 + (s.z - z) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

/** The zone a point is in. */
export function zoneAt(layout: ZoneLayout, x: number, z: number): number {
  return nearest(layout.zones, x, z);
}

/** How far a point in a zone that is not ours is from our zones, metres (0 in ours). Never more than the truth. */
export function distanceToOurs(map: WarMap, x: number, z: number): number {
  const { layout, zones } = map;
  const i = zoneAt(layout, x, z);
  if (zones[i].owner === 'us') return 0;
  const s = layout.zones[i];
  let best = Infinity;
  layout.zones.forEach((t, j) => {
    if (zones[j].owner !== 'us') return;
    // the distance to the border with t's cell is at least the distance to the line halfway between
    const d = ((x - t.x) ** 2 + (z - t.z) ** 2 - (x - s.x) ** 2 - (z - s.z) ** 2) / (2 * Math.hypot(t.x - s.x, t.z - s.z));
    best = Math.min(best, d);
  });
  return best;
}

/** Zones not ours with one of ours next door: where the fighting is. */
export function frontZones(map: WarMap): number[] {
  const { layout, zones } = map;
  return layout.zones
    .filter((z) => zones[z.id].owner !== 'us' && (zones[z.id].owner === 'contested' || z.neighbours.some((n) => zones[n].owner === 'us')))
    .map((z) => z.id);
}

/**
 * The enemy's ground: where its groups may stand and where its units move to. With zones, a
 * zone that is not ours, `margin` clear of ours; with the straight line, north of it; in
 * training, anywhere.
 */
export function enemySide(world: World, x: number, z: number, margin = NO_MANS_LAND): boolean {
  if (world.war) return distanceToOurs(world.war, x, z) >= margin;
  if (world.front !== undefined) return z <= world.front - margin;
  return true;
}

/** How far the enemy's ground is from a point, roughly, metres: 0 on it. */
export function reachToEnemy(world: World, x: number, z: number): number {
  if (world.war) {
    const { layout, zones } = world.war;
    if (zones[zoneAt(layout, x, z)].owner !== 'us') return 0;
    let best = Infinity;
    for (const zone of layout.zones) {
      if (zones[zone.id].owner === 'us') continue;
      for (const [px, pz] of zone.poly) best = Math.min(best, Math.hypot(px - x, pz - z));
      best = Math.min(best, Math.hypot(zone.x - x, zone.z - z));
    }
    return best === Infinity ? 0 : best;
  }
  if (world.front !== undefined) return Math.max(0, z - world.front);
  return 0;
}

// ------------------------------------------------------------------------------ the war

/** Where the line of the old front (km north of the start line) would put each side. Old saves start from here. */
export function newWar(world: World, km = 0): War {
  const layout = zoneLayout(world);
  const line = frontZ(world, km);
  const zones: ZoneState[] = layout.zones.map((z) => (z.z > line ? { owner: 'us', us: GARRISON, enemy: 0 } : { owner: 'enemy', us: 0, enemy: ENEMY_START }));
  const forward = world.bases.filter((b) => b.forward);
  layout.forward.forEach((id, i) => {
    if (forward[i].z > line - BASE_AHEAD) zones[id] = { owner: 'us', us: GARRISON, enemy: 0 };
  });
  zones[layout.home] = { owner: 'us', us: GARRISON, enemy: 0 };
  // the fighting: enemy zones next to ours, near the line
  const border = layout.zones.filter((z) => zones[z.id].owner === 'enemy' && z.neighbours.some((n) => zones[n].owner === 'us'));
  let fight = border.filter((z) => z.z > line - CONTESTED_BAND);
  if (!fight.length && border.length) fight = [border.reduce((a, b) => (b.z > a.z ? b : a))];
  for (const z of fight) if (z.id !== layout.hq) zones[z.id] = { owner: 'contested', us: CONTESTED_START, enemy: CONTESTED_START };
  zones[layout.hq] = { owner: 'enemy', us: 0, enemy: ZONE_MAX };
  return { key: layout.key, zones };
}

/** The war on the world: groups stand in the enemy's zones, forward bases in zones not ours are lost. Null: none. */
export function applyWar(world: World, war: War | null) {
  // a war for other zones (a lead on another version) is no war: the straight line stays
  const layout = war ? zoneLayout(world) : null;
  if (!war || !layout || war.zones.length !== layout.zones.length) {
    world.war = undefined;
    setBridges(world, undefined);
    return;
  }
  // the flanks come from the theater (theater.ts markFlanks), not the war: kept across a re-apply
  world.war = { layout, zones: war.zones, plan: war.plan, orbat: war.orbat, lessons: lessons(war.habits), flanks: world.war?.flanks, bridges: bridgeStates(world, war), duds: war.duds };
  // and the bridges stand or lie as the war has them
  setBridges(world, world.war.bridges);
  world.front = undefined;
  const forward = world.bases.filter((b) => b.forward);
  layout.forward.forEach((id, i) => (forward[i].friendly = war.zones[id].owner === 'us'));
}

/** Every bridge's state on this world, in `world.bridges`' order: the war's, or all standing where it has none that fit. */
export function bridgeStates(world: World, war: { bridges?: BridgeRecord[] } | null | undefined): BridgeRecord[] {
  const n = world.bridges?.length ?? 0;
  const saved = war?.bridges;
  if (saved && saved.length === n) return saved.map((b) => ({ ...b }));
  return Array.from({ length: n }, () => ({ state: 'up' }));
}

/** A river link is cut when it has bridges and all of them are down (a pontoon keeps it open). */
export function linkCut(link: RiverLink, states: BridgeRecord[]): boolean {
  return link.bridges.length > 0 && link.bridges.every((i) => states[i]?.state === 'down');
}

/** The river links cut on this map. */
export function cutLinks(map: { layout: ZoneLayout; bridges?: BridgeRecord[] }): RiverLink[] {
  const states = map.bridges ?? [];
  return (map.layout.rivers ?? []).filter((l) => linkCut(l, states));
}

/**
 * The borders a cut river closes (PLAN.md 24.3), as keys of zone pairs. A border over two rivers
 * is closed when either is cut: both have to be crossed.
 */
export type Cuts = ReadonlySet<string>;

const borderKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** The closed borders for these bridge states. */
export function cutsOf(layout: ZoneLayout, states: BridgeRecord[] | undefined): Cuts {
  return new Set((layout.rivers ?? []).filter((l) => linkCut(l, states ?? [])).map((l) => borderKey(l.a, l.b)));
}

/** The closed borders of a war on this world. */
export function warCuts(world: World, war: War): Cuts {
  return cutsOf(zoneLayout(world), bridgeStates(world, war));
}

/** From zone a to b crosses a cut river (never inside one zone). */
export function acrossCut(cuts: Cuts, a: number, b: number): boolean {
  return a !== b && cuts.has(borderKey(a, b));
}

/** How a bridge is named on the radio and in the intel: by its zone, at its grid square. */
export function bridgeName(world: World, layout: ZoneLayout, i: number): string {
  const b = world.bridges![i];
  const zone = layout.zones[nearest(layout.zones, b.x, b.z)];
  return zone.kind === 'crossing' ? `THE ${zone.name} BRIDGE` : `THE BRIDGE NEAR ${zone.name}`;
}

/** A bridge's name in a sentence: "the bridge near BERGHEIM", "the RIVER CROSSING bridge". */
export function bridgeTitle(world: World, layout: ZoneLayout, i: number): string {
  return bridgeName(world, layout, i).replace(/^THE BRIDGE NEAR /, 'the bridge near ').replace(/^THE (.*) BRIDGE$/, 'the $1 bridge');
}

/**
 * The debrief's word on bridges dropped in the flight (PLAN.md 24.2): which, and HQ's warning when
 * one was on the way our own attack was to cross this turn (`plan`, as it stood in the flight).
 * Not scored: its worth shows on the war map, where the river is cut.
 */
export function droppedNews(world: World, dropped: number[], plan: WarPlan | undefined, states: BridgeRecord[]): string[] {
  if (!dropped.length || !world.bridges) return [];
  const layout = zoneLayout(world);
  const names = dropped.map((i) => `{blue:${bridgeTitle(world, layout, i)}}`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const out = [`You dropped ${list}.`];
  const ours = plan?.ours;
  const across = ours && (layout.rivers ?? []).find((l) => ((l.a === ours.from && l.b === ours.to) || (l.a === ours.to && l.b === ours.from)) && l.bridges.some((i) => dropped.includes(i)) && linkCut(l, states));
  if (across) out.push(`{red:HQ: THAT WAS OUR WAY ACROSS.} Our attack on ${layout.zones[ours.to].name} has to cross the river without it.`);
  return out;
}

/** A saved war fits this world's zones. */
export function warFits(world: World, war: War | undefined): war is War {
  return !!war && war.key === zoneLayout(world).key && war.zones.length === zoneLayout(world).zones.length;
}

/** Roughly where the old line would be, km north of the start line: kept on the front, so a new layout starts near it. */
export function warKm(world: World, war: War): number {
  const layout = zoneLayout(world);
  const zs = layout.zones;
  const fight = zs.filter((z) => war.zones[z.id].owner === 'contested');
  let line: number;
  if (fight.length) line = fight.reduce((a, z) => a + z.z, 0) / fight.length;
  else {
    const ours = zs.filter((z) => war.zones[z.id].owner === 'us').map((z) => z.z);
    const theirs = zs.filter((z) => war.zones[z.id].owner !== 'us').map((z) => z.z);
    line = ours.length && theirs.length ? (Math.min(...ours) + Math.max(...theirs)) / 2 : frontZ(world, 0);
  }
  const km = Math.round(((frontZ(world, 0) - line) / 1000) * 2) / 2;
  return Math.max(FRONT_MIN, Math.min(FRONT_WIN - 1, km));
}

/** What happened in a mission, for the zones. */
export interface Battle {
  /** Enemy units destroyed, by anyone, where they were. */
  kills: { kind: UnitKind; x: number; z: number }[];
  /** Our losses, where they happened. */
  losses: { loss: OurLoss; x: number; z: number }[];
  /** The mission's objectives and whether they were destroyed. */
  objectives: { x: number; z: number; done: boolean; primary: boolean; bridge?: boolean }[];
  /** The enemy's overall strength after the mission (front.ts): its zones hold a tenth of it. */
  strength: number;
  /** Where a column dug in this flight (digin.ts): DUG_IN more enemy strength in that zone. */
  dugIn?: XZ[];
  /**
   * Our troops (troops.ts): each zone's change in our strength. A position's dead take their
   * share off; a column's survivors add theirs where they stand, and in the enemy's ground
   * make a fight of it.
   */
  troops?: { zone: number; change: number }[];
  /** The enemy's line: how often fresh formations come up, and how strong. None given: none come. */
  line?: 1 | 2 | 3;
  /**
   * Easy flight: the enemy's line no longer runs the war (PLAN.md 20.3 asked, 2026-12-20). No
   * fresh formations (20.1 waves), one attack a turn and no counter-attacks, the usual dig-in and
   * regrow. The engineers still go by the line: the bridges are the same war (24.4).
   */
  easy?: boolean;
  /** The missions offered and not flown (offers.ts): fought without you. */
  unflown?: { kind: OfferKind; zone: number }[];
  /** Our flanks (theater.ts): open, the enemy supplies and reinforces from that edge; covered, our zones there regrow faster. */
  flanks?: Flanks;
  /** Our minefields laid this flight (mines.ts, PLAN.md 39.4): they last into this war turn and no further. */
  mines?: XZ[];
}

/** A mission offered and not flown, and how it went without you. */
export interface Elsewhere {
  kind: 'attack' | 'spoil' | 'deep';
  /** The zone it was about. */
  name: string;
  /** attack and spoil: what came of the attack; deep: their supply got through. */
  result: Move['result'] | 'supplied';
}

export interface Settlement {
  /** Zone names: taken by us, lost to the enemy, now contested. */
  taken: string[];
  lost: string[];
  contested: string[];
  /** Forward bases lost (their zone the enemy's, or contested: under attack), and retaken. Their zones are not in the lists above. */
  basesLost: string[];
  basesAttacked: string[];
  basesRetaken: string[];
  /** The enemy HQ, or its last zone, fell: the region is won and the war starts again, on a new sector (App.ensureWorld). */
  won: boolean;
  /** Both forward bases' zones fell to the enemy: HQ pulls the line back to the start. */
  collapsed: boolean;
  /** The attacks across the borders, for the war map's arrows; a planned one that got nowhere is `held`. */
  moves: Move[];
  /** The enemy's planned attack was broken up before it went in (its zone hit hard enough): the zone it was aimed at. */
  spoiled: string | null;
  /** Pockets that gave up, and which side gave them up. */
  surrendered: { name: string; side: 'us' | 'enemy' }[];
  /** The planned attacks that had to cross a cut river, at half strength (PLAN.md 24.3): the zone attacked. */
  river: { name: string; side: 'us' | 'enemy' }[];
  /** The planned attacks our minefields slowed this turn (PLAN.md 39.4): the enemy's into or out of a mined zone, ours into one. */
  mined: { name: string; side: 'us' | 'enemy' }[];
  /** The engineers' work this turn (PLAN.md 24.4), each at the zone its bridge is in: bridges blown in the retreat, pontoons begun and open, spans rebuilt. */
  engineers: { kind: 'blown' | 'bridging' | 'pontoon' | 'rebuilt'; side: 'us' | 'enemy'; name: string }[];
  /** Zones cut off from their side's rear after the attacks: they lose strength each turn. `river`: a cut river did it (PLAN.md 24.3). */
  cut: { name: string; side: 'us' | 'enemy'; river?: boolean }[];
  /** Enemy zones that got no supply because trucks were destroyed. */
  interdicted: number;
  /** Fresh formations that came up this turn: the zones they reached and the strength they brought (0: none). `held`: strength held at a cut river for a turn (PLAN.md 24.3). */
  wave: { zones: string[]; strength: number; held?: number };
  /** War turns until the next wave, by the line given (null: no line given). */
  nextWave: number | null;
  /** The missions not flown, as they went without you. */
  elsewhere: Elsewhere[];
  /** Zones of ours whose troops lost men with no help from the air: they give way sooner (TAKE_SHAKEN). */
  shaken: string[];
  /** A second collapse: the sector is given up, and the war moves to a new one (PLAN.md 20.5). */
  regionLost: boolean;
  /** Our flanks this turn (21.4): open ones let the enemy in from that edge, covered ones help our zones there. */
  openFlanks: Side[];
  coveredFlanks: Side[];
  /** Zones where you killed enough that the enemy brings up more air defence there and next door. */
  thickened: string[];
  /** The zones at each step of the turn, for the war map: before, after the mission, after the attacks, after supply, with next turn's massing. */
  frames: { start: ZoneState[]; mission: ZoneState[]; attacks: ZoneState[]; supply: ZoneState[]; plans: ZoneState[] };
  /** The plans for next turn (also on the war). */
  plan: WarPlan;
}

/** An attack across a border, or inside a contested zone (from === to). */
export interface Move extends Thrust {
  side: 'us' | 'enemy';
  result: 'taken' | 'contested' | 'held';
  /** The side's planned attack (its massing). */
  planned: boolean;
  /** Across a cut river: it went in at half strength (PLAN.md 24.3). */
  river?: boolean;
  /** Slowed by our minefield (PLAN.md 39.4). */
  mined?: boolean;
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** Settle the borders after a mission. Changes the war; a won region or a collapse starts it again. */
export function settleWar(world: World, war: War, b: Battle): Settlement {
  const layout = zoneLayout(world);
  // the plans made last turn (none in an older save: nothing massed this time)
  const plan: WarPlan = war.plan ?? { enemy: null, ours: null };
  // the rivers cut by bridges down, those dropped in this flight too (PLAN.md 24.3): the same for both sides
  const bridges = (war.bridges = bridgeStates(world, war));
  let cuts = cutsOf(layout, bridges);
  const river = (a: number, b: number) => (acrossCut(cuts, a, b) ? RIVER_HALF : 1);
  // dud fields (39.3): an attack into a zone with live ones goes in weaker, whoever makes it
  const dudded = new Set(liveDuds(war.duds, war.turn ?? 0).map((d) => zoneAt(layout, d.x, d.z)));
  const duds = (i: number) => (dudded.has(i) ? DUD_ATTACK : 1);
  // our minefields (39.4, this turn only): the enemy's attack into or out of a mined zone is slowed;
  // ours into one goes round it, at less cost
  const mined = new Set((b.mines ?? []).map(([x, z]) => zoneAt(layout, x, z)));
  const mineCut = (n: number, i: number, side: Owner) => (side === 'enemy' ? (mined.has(i) || mined.has(n) ? MINED_ENEMY : 1) : mined.has(i) ? MINED_OURS : 1);
  const zs = war.zones;
  const start = snapshot(zs);
  // the line that runs the enemy's war (20.1 waves, 20.3): none in Easy flight
  const line = b.easy ? undefined : b.line;
  const at = (x: number, z: number) => zoneAt(layout, x, z);
  const hitEnemy = zs.map(() => 0), hitUs = zs.map(() => 0);
  for (const k of b.kills) hitEnemy[at(k.x, k.z)] += (KILL_VALUE[k.kind] ?? 1) / POINTS_PER_STRENGTH;
  for (const o of b.objectives) if (o.done && !o.bridge) hitEnemy[at(o.x, o.z)] += o.primary ? PRIMARY_HIT : SECONDARY_HIT;
  for (const l of b.losses) {
    // lost in the enemy's ground: it came from the nearest zone of ours
    let i = at(l.x, l.z);
    if (zs[i].us <= 0) {
      const ours = layout.zones.filter((z) => zs[z.id].owner === 'us');
      if (ours.length) i = ours[nearest(ours, l.x, l.z)].id;
    }
    hitUs[i] += LOSS_VALUE[l.loss] / LOSS_POINTS;
  }
  zs.forEach((s, i) => {
    s.enemy = tenth(Math.max(0, s.enemy - hitEnemy[i]));
    if (i !== layout.home) s.us = tenth(Math.max(0, s.us - hitUs[i]));
  });
  // our troops who lost men where nothing of the enemy was hit were left on their own: shaken
  const shaken = new Set((b.troops ?? []).filter((t) => t.change < 0 && hitEnemy[t.zone] === 0 && t.zone !== layout.home && zs[t.zone]?.owner !== 'enemy').map((t) => t.zone));
  for (const t of b.troops ?? []) {
    const s = zs[t.zone];
    if (!s || t.zone === layout.home) continue;
    if (s.owner === 'enemy') {
      // enough of them to hold on make a fight of it; a few pull out
      if (t.change * TAKE > s.enemy) Object.assign(s, { owner: 'contested', us: tenth(Math.min(ZONE_MAX, t.change)) });
    } else s.us = tenth(Math.min(ZONE_MAX, Math.max(0, s.us + t.change)));
    // a zone whose troops fought does not grow back this time
    if (t.change < 0) hitUs[t.zone] += -t.change;
  }
  // a column that dug in holds its zone harder; in one of ours it makes a fight of it
  for (const [x, z] of b.dugIn ?? []) {
    const s = zs[at(x, z)];
    s.enemy = Math.min(ZONE_MAX, s.enemy + (line ? DUG_IN_BY[line] : DUG_IN));
    if (s.owner === 'us') s.owner = 'contested';
  }

  // the missions not flown: our attack goes in without air cover
  const unflown = new Set((b.unflown ?? []).map((u) => u.kind));
  if (unflown.has('attack') && plan.ours && zs[plan.ours.from].owner !== 'enemy' && plan.ours.from !== layout.home) {
    const s = zs[plan.ours.from];
    s.us = tenth(Math.max(0, s.us - UNFLOWN_ATTACK));
  }

  // hit hard enough, the zone the enemy massed in calls its attack off: the massing goes as well
  let spoiled: string | null = null;
  for (const t of [plan.enemy, plan.second]) {
    if (!t || hitEnemy[t.from] < SPOIL_HIT || zs[t.from].owner === 'us') continue;
    const s = zs[t.from];
    s.enemy = tenth(Math.max(0, s.enemy - MASS));
    spoiled ??= layout.zones[t.to].name;
  }

  const before = zs.map((s) => ({ ...s }));
  const out: Settlement = {
    taken: [], lost: [], contested: [], basesLost: [], basesAttacked: [], basesRetaken: [], won: false, collapsed: false,
    moves: [], spoiled, surrendered: [], river: [], mined: [], engineers: [], cut: [], interdicted: 0, wave: { zones: [], strength: 0 }, nextWave: null,
    elsewhere: [], shaken: [...shaken].map((i) => layout.zones[i].name), regionLost: false, thickened: [], openFlanks: [], coveredFlanks: [],
    frames: { start, mission: snapshot(zs), attacks: [], supply: [], plans: [] }, plan: { enemy: null, ours: null },
  };
  // the bases' zones are told as the bases, below
  const note = (list: string[], i: number) => layout.zones[i].kind !== 'base' && list.push(layout.zones[i].name);
  // the strongest zone next door on a side, as its attack would go in (at half across a cut
  // river); the enemy HQ holds its own ground but sends nobody
  const strongestZone = (i: number, side: Owner): number | null => {
    let best: number | null = null;
    const hits = (n: number) => power(before[n], side) * river(n, i) * duds(i) * mineCut(n, i, side);
    for (const n of layout.zones[i].neighbours) {
      if (before[n].owner !== side || n === layout.hq) continue;
      if (best === null || hits(n) > hits(best)) best = n;
    }
    return best;
  };
  const strongest = (i: number, side: Owner) => {
    const n = strongestZone(i, side);
    return n === null ? 0 : Math.max(0, power(before[n], side) * river(n, i) * duds(i) * mineCut(n, i, side));
  };
  const planned = (side: 'us' | 'enemy', from: number, to: number) =>
    (side === 'us' ? [plan.ours] : [plan.enemy, plan.second]).some((t) => !!t && t.to === to && (t.from === from || t.from === to));
  const move = (side: 'us' | 'enemy', from: number | null, to: number, result: Move['result']) =>
    out.moves.push({ side, from: from ?? to, to, result, planned: planned(side, from ?? to, to), ...(acrossCut(cuts, from ?? to, to) ? { river: true } : {}), ...(mineCut(from ?? to, to, side) < 1 ? { mined: true } : {}) });
  zs.forEach((s, i) => {
    if (i === layout.home) return;
    const was = before[i];
    if (was.owner === 'enemy') {
      const a = strongest(i, 'us');
      if (a <= 0) return;
      if (a >= TAKE * was.enemy) {
        Object.assign(s, { owner: 'us', us: a, enemy: 0 });
        note(out.taken, i);
        move('us', strongestZone(i, 'us'), i, 'taken');
      } else if (a >= CONTEST * was.enemy) {
        Object.assign(s, { owner: 'contested', us: a });
        note(out.contested, i);
        move('us', strongestZone(i, 'us'), i, 'contested');
      }
    } else if (was.owner === 'us') {
      const e = strongest(i, 'enemy');
      if (e <= 0) return;
      if (e >= (shaken.has(i) ? TAKE_SHAKEN : TAKE) * was.us) {
        Object.assign(s, { owner: 'enemy', us: 0, enemy: e });
        note(out.lost, i);
        move('enemy', strongestZone(i, 'enemy'), i, 'taken');
      } else if (e >= CONTEST * was.us) {
        Object.assign(s, { owner: 'contested', enemy: e });
        note(out.contested, i);
        move('enemy', strongestZone(i, 'enemy'), i, 'contested');
      }
    } else if (was.us > 0 && was.us >= TAKE * was.enemy) {
      // won inside: the troops next door move up to hold it
      Object.assign(s, { owner: 'us', us: Math.max(was.us, strongest(i, 'us')), enemy: 0 });
      note(out.taken, i);
      move('us', i, i, 'taken');
    } else if (was.enemy > 0 && was.enemy >= (shaken.has(i) ? TAKE_SHAKEN : TAKE) * was.us) {
      Object.assign(s, { owner: 'enemy', us: 0, enemy: Math.max(was.enemy, strongest(i, 'enemy')) });
      note(out.lost, i);
      move('enemy', i, i, 'taken');
    }
  });
  // the planned attacks that got nowhere: held (or broken up before they went in)
  for (const [side, t] of [['us', plan.ours], ['enemy', plan.enemy], ['enemy', plan.second]] as const) {
    if (t && !out.moves.some((m) => m.side === side && m.to === t.to)) out.moves.push({ ...t, side, result: 'held', planned: true, ...(acrossCut(cuts, t.from, t.to) ? { river: true } : {}), ...(mineCut(t.from, t.to, side) < 1 ? { mined: true } : {}) });
  }
  for (const m of out.moves) if (m.river && m.planned && !(spoiled && m.side === 'enemy' && m.result === 'held')) out.river.push({ name: layout.zones[m.to].name, side: m.side });
  // the planned attacks our minefields slowed (39.4)
  for (const m of out.moves) {
    if (!m.planned || !m.mined || (spoiled && m.side === 'enemy' && m.result === 'held')) continue;
    out.mined.push({ name: layout.zones[m.to].name, side: m.side });
  }
  // falling back over a river, the enemy blows the bridge behind it (PLAN.md 24.4): the cut counts from now
  if (blowBridges(world, layout, zs, before, bridges, b.line ?? 2, war.turn ?? 0, out)) cuts = cutsOf(layout, bridges);
  out.frames.attacks = snapshot(zs);
  // how the missions not flown went
  const went = (side: 'us' | 'enemy', to: number) => out.moves.find((m) => m.side === side && m.to === to)?.result ?? 'held';
  if (unflown.has('attack') && plan.ours) out.elsewhere.push({ kind: 'attack', name: layout.zones[plan.ours.to].name, result: went('us', plan.ours.to) });
  // DROP THE BRIDGE stood in for spoiling it (PLAN.md 24.5)
  if ((unflown.has('spoil') || unflown.has('bridge')) && plan.enemy && !spoiled) out.elsewhere.push({ kind: 'spoil', name: layout.zones[plan.enemy.to].name, result: went('enemy', plan.enemy.to) });

  // between missions, supply: zones linked to their side's rear and not fought over regrow, the
  // enemy's towards what it can hold (and down to it), less what the trucks destroyed would have
  // brought; a pocket cut off loses 1, and at 0 gives up
  const cap = Math.min(ZONE_MAX, Math.ceil(b.strength / 10));
  const open = flankSides(b.flanks, 'open'), covered = flankSides(b.flanks, 'covered');
  out.openFlanks = open;
  out.coveredFlanks = covered;
  const fed = { us: supplied(layout, zs, 'us', [], cuts), enemy: supplied(layout, zs, 'enemy', open, cuts) };
  // fed only over a pontoon (one lane): half the regrowth
  const bridged = cutsOf(layout, bridges.map((r) => (r.state === 'pontoon' ? { ...r, state: 'down' as const } : r)));
  const lane = bridged.size > cuts.size ? { us: supplied(layout, zs, 'us', [], bridged), enemy: supplied(layout, zs, 'enemy', open, bridged) } : fed;
  const share = (i: number, side: 'us' | 'enemy') => (lane[side][i] ? 1 : PONTOON_SUPPLY);
  // what a cut river alone cuts off: supplied but for it
  const fedDry = cuts.size ? { us: supplied(layout, zs, 'us'), enemy: supplied(layout, zs, 'enemy', open) } : fed;
  const cutOff = (i: number, side: 'us' | 'enemy') => out.cut.push({ name: layout.zones[i].name, side, ...(fedDry[side][i] && !fed[side][i] ? { river: true } : {}) });
  // a covered flank: our zones on that edge regrow faster
  const coveredEdge = new Set(covered.flatMap((side) => edgeZones(layout, side)));
  const regrowUs = (i: number) => 1 + (coveredEdge.has(i) ? COVER_REGROW : 0);
  let trucks = Math.floor(b.kills.filter((k) => k.kind === 'truck' && zs[at(k.x, k.z)].owner !== 'us').length * INTERDICT);
  // the enemy feeds its front first
  const order = layout.zones.map((z) => z.id).sort((a, c) => frontRank(layout, zs, a) - frontRank(layout, zs, c));
  // their HQ with no other ground left is under siege (a mountain HQ no mission can reach still falls)
  const besieged = zs.every((z, j) => j === layout.hq || z.owner === 'us');
  for (const i of order) {
    const s = zs[i];
    const quiet = s.owner === before[i].owner && hitEnemy[i] === 0 && hitUs[i] === 0;
    if (s.owner === 'us' && i !== layout.home) {
      if (!fed.us[i]) {
        s.us = tenth(Math.max(0, s.us - 1));
        if (s.us > 0) cutOff(i, 'us');
        else {
          Object.assign(s, { owner: 'enemy', us: 0, enemy: POCKET_HOLD });
          out.surrendered.push({ name: layout.zones[i].name, side: 'us' });
          note(out.lost, i);
        }
      } else if (quiet) s.us = tenth(Math.min(GARRISON, s.us + regrowUs(i) * share(i, 'us')));
    } else if (s.owner === 'us' && quiet) s.us = tenth(Math.min(GARRISON, s.us + regrowUs(i) * share(i, 'us')));
    else if (s.owner === 'contested') {
      // a fight cut off from one side's rear: that side withers in it (their HQ, alone, is under siege)
      const name = layout.zones[i].name;
      if (i === layout.hq ? besieged : !fed.enemy[i]) {
        s.enemy = tenth(Math.max(0, s.enemy - (i === layout.hq ? SIEGE : 1)));
        if (s.enemy > 0) cutOff(i, 'enemy');
        else {
          Object.assign(s, { owner: 'us', us: Math.max(s.us, POCKET_HOLD), enemy: 0 });
          out.surrendered.push({ name, side: 'enemy' });
          note(out.taken, i);
        }
      } else if (!fed.us[i]) {
        s.us = tenth(Math.max(0, s.us - 1));
        if (s.us > 0) cutOff(i, 'us');
        else {
          Object.assign(s, { owner: 'enemy', us: 0, enemy: Math.max(s.enemy, POCKET_HOLD) });
          out.surrendered.push({ name, side: 'us' });
          note(out.lost, i);
        }
      }
    } else if (s.owner === 'enemy' && i === layout.hq) {
      if (besieged) {
        s.enemy = tenth(Math.max(0, s.enemy - SIEGE));
        if (s.enemy > 0) out.cut.push({ name: layout.zones[i].name, side: 'enemy' });
        else {
          Object.assign(s, { owner: 'us', us: POCKET_HOLD, enemy: 0 });
          out.surrendered.push({ name: layout.zones[i].name, side: 'enemy' });
        }
      }
    } else if (s.owner === 'enemy') {
      if (!fed.enemy[i]) {
        s.enemy = tenth(Math.max(0, s.enemy - 1));
        if (s.enemy > 0) cutOff(i, 'enemy');
        else {
          Object.assign(s, { owner: 'us', us: POCKET_HOLD, enemy: 0 });
          out.surrendered.push({ name: layout.zones[i].name, side: 'enemy' });
          note(out.taken, i);
        }
      } else if (quiet) {
        if (s.enemy < cap && trucks > 0) {
          trucks--;
          out.interdicted++;
        } else s.enemy = s.enemy < cap ? tenth(Math.min(cap, s.enemy + (line ? REGROW_BY[line] : 1) * share(i, 'enemy'))) : Math.max(cap, s.enemy - 1);
      }
    }
  }
  // their supply run not cut gets through: its zone grows a little more
  for (const u of b.unflown ?? []) {
    if (u.kind !== 'deep') continue;
    const s = zs[u.zone];
    if (!s || s.owner !== 'enemy' || !fed.enemy[u.zone] || hitEnemy[u.zone] > 0) continue;
    s.enemy = tenth(Math.min(ZONE_MAX, s.enemy + UNFLOWN_DEEP));
    out.elsewhere.push({ kind: 'deep', name: layout.zones[u.zone].name, result: 'supplied' });
  }

  // where you killed the most, the enemy brings up air defence: in that zone and next door
  const points = zs.map(() => 0);
  for (const k of b.kills) points[at(k.x, k.z)] += KILL_VALUE[k.kind] ?? 1;
  const boost = (war.adBoost = zs.map((_, i) => war.adBoost?.[i] ?? 0));
  points.forEach((p, i) => {
    if (p < AD_GROW) return;
    let more = false;
    for (const j of [i, ...layout.zones[i].neighbours]) {
      if (zs[j].owner === 'us' || boost[j] >= AD_MAX) continue;
      boost[j]++;
      more = true;
    }
    if (more) out.thickened.push(layout.zones[i].name);
  });

  // the second echelon, on its clock: to the zones it can reach, the front's weakest first
  const turn = (war.turn = (war.turn ?? 0) + 1);
  if (line) {
    const every = WAVE_EVERY[line];
    // an open flank: they come in from that edge, into our zones there too
    const openEdge = new Set(open.flatMap((side) => edgeZones(layout, side)));
    // round an open flank first: its edge zones at the front
    const flankFirst = (i: number) => (openEdge.has(i) && frontRank(layout, zs, i) === 0 ? 0 : 1);
    const targetsOf = (reach: boolean[]) => layout.zones.map((z) => z.id)
      .filter((i) => ((reach[i] && zs[i].owner !== 'us') || openEdge.has(i)) && zs[i].enemy < ZONE_MAX)
      .sort((a, c) => flankFirst(a) - flankFirst(c) || frontRank(layout, zs, a) - frontRank(layout, zs, c) || zs[a].enemy - zs[c].enemy);
    const reach = supplied(layout, zs, 'enemy', open, cuts);
    /** Brings up to `n` to these zones in order, two at most to each; what is left over. */
    const bring = (targets: number[], n: number) => {
      for (const i of targets) {
        if (n <= 0) break;
        const add = Math.min(WAVE_EACH, n, ZONE_MAX - zs[i].enemy);
        if (add <= 0) continue;
        zs[i].enemy = tenth(zs[i].enemy + add);
        if (zs[i].owner === 'us') {
          zs[i].owner = 'contested';
          note(out.contested, i);
        }
        n -= add;
        if (layout.zones[i].kind !== 'base' && !out.wave.zones.includes(layout.zones[i].name)) out.wave.zones.push(layout.zones[i].name);
      }
      return n;
    };
    // held at a river last turn: they come up now, where they can reach (they find another way)
    let brought = 0;
    const late = war.heldWave ?? 0;
    war.heldWave = undefined;
    if (late > 0) brought += late - bring(targetsOf(reach), late);
    if (turn % every === 0) {
      // the zones they were meant for, as if no river were cut; those behind a cut one wait a turn
      const meant = cuts.size ? targetsOf(supplied(layout, zs, 'enemy', open)) : targetsOf(reach);
      let left = WAVE_SIZE[line], held = 0;
      for (const i of meant) {
        if (left <= 0) break;
        const add = Math.min(WAVE_EACH, left, ZONE_MAX - zs[i].enemy);
        if (add <= 0) continue;
        if (reach[i] || openEdge.has(i)) bring([i], add);
        else held += add;
        left -= add;
      }
      brought += WAVE_SIZE[line] - left - held;
      if (held > 0) {
        war.heldWave = tenth(held);
        out.wave.held = tenth(held);
      }
    }
    out.wave.strength = tenth(brought);
    out.nextWave = every - (turn % every);
  }
  // the engineers' turn: pontoons laid over cut rivers, spans rebuilt where one side holds both banks
  engineerTurn(world, layout, zs, bridges, b.line ?? 2, out);
  out.frames.supply = snapshot(zs);

  const forward = world.bases.filter((b) => b.forward);
  layout.forward.forEach((id, i) => {
    const had = before[id].owner === 'us', has = zs[id].owner === 'us';
    if (had && !has) (zs[id].owner === 'contested' ? out.basesAttacked : out.basesLost).push(forward[i].name);
    if (!had && has) out.basesRetaken.push(forward[i].name);
  });
  out.won = zs[layout.hq].owner === 'us' || zs.every((s) => s.owner === 'us');
  // contested is not fallen: the front collapses when the enemy holds both
  out.collapsed = !out.won && layout.forward.length > 0 && layout.forward.every((id) => zs[id].owner === 'enemy');
  if (out.won || out.collapsed) {
    war.zones = newWar(world, 0).zones;
    // a new enemy line: its groups are placed afresh (what it learnt of you it keeps)
    war.orbat = undefined;
    war.adBoost = undefined;
    // and the bridges stand again
    war.bridges = undefined;
    war.heldWave = undefined;
    if (out.collapsed) war.collapsed = (war.collapsed ?? 0) + 1;
    // collapsed once too often: the sector is given up, and the count starts again on the next
    if (out.collapsed && war.collapsed! >= COLLAPSES_TO_LOSE) {
      out.regionLost = true;
      war.collapsed = 0;
    }
  }
  // the zones the enemy lost this turn, for a counter-attack
  war.retake = out.won || out.collapsed ? [] : zs.map((z, i) => (start[i].owner !== 'us' && z.owner === 'us' && i !== layout.hq ? i : -1)).filter((i) => i >= 0);
  // and both sides plan the next turn
  war.plan = undefined;
  out.plan = ensurePlan(world, war, line);
  out.frames.plans = snapshot(war.zones);
  return out;
}

/** The river links a bridge serves. */
function linksOf(layout: ZoneLayout, i: number): RiverLink[] {
  return (layout.rivers ?? []).filter((l) => l.bridges.includes(i));
}

/** The zone a bridge is in, by name, for the war screen and the debrief. */
function bridgeZone(world: World, layout: ZoneLayout, i: number): string {
  const b = world.bridges![i];
  return layout.zones[nearest(layout.zones, b.x, b.z)].name;
}

/**
 * Falling back over a river, the enemy blows the bridges behind it (PLAN.md 24.4): for each zone
 * it lost this turn, each river link from it to a zone it still holds, each bridge still standing
 * there, by its line's chance. We never blow our own on the war board. True if any went.
 */
function blowBridges(world: World, layout: ZoneLayout, zs: ZoneState[], before: ZoneState[], bridges: BridgeRecord[], line: 1 | 2 | 3, turn: number, out: Settlement): boolean {
  let any = false;
  zs.forEach((s, i) => {
    if (before[i].owner === 'us' || s.owner !== 'us') return;
    for (const l of layout.rivers ?? []) {
      const n = l.a === i ? l.b : l.b === i ? l.a : -1;
      if (n < 0 || zs[n].owner !== 'enemy') continue;
      for (const j of l.bridges) {
        if (bridges[j].state === 'down') continue;
        if (rng(turn * 1009 + j * 97 + i * 13 + 7)() >= BLOW_CHANCE[line]) continue;
        bridges[j] = { state: 'down', turns: 0 };
        out.engineers.push({ kind: 'blown', side: 'enemy', name: bridgeZone(world, layout, j) });
        any = true;
      }
    }
  });
  return any;
}

/**
 * The engineers between missions (PLAN.md 24.4). A side holding both banks of every link a
 * fallen bridge serves rebuilds its span in REBUILD_TURNS. A side holding one bank of a cut link,
 * the other its own or contested, lays a pontoon beside it (when only one side can): ours in
 * PONTOON_OURS turns, theirs by line. Losing the bank stops the work.
 */
function engineerTurn(world: World, layout: ZoneLayout, zs: ZoneState[], bridges: BridgeRecord[], line: 1 | 2 | 3, out: Settlement) {
  bridges.forEach((r, j) => {
    const links = linksOf(layout, j);
    if (r.state === 'up' || !links.length) return;
    r.turns = (r.turns ?? 0) + 1;
    const name = bridgeZone(world, layout, j);
    // one side on both banks: the span goes back up
    const holder = (['us', 'enemy'] as const).find((side) => links.every((l) => zs[l.a].owner === side && zs[l.b].owner === side));
    if (holder) {
      r.rebuild = (r.rebuild ?? 0) + 1;
      if (r.rebuild >= REBUILD_TURNS) {
        bridges[j] = { state: 'up' };
        out.engineers.push({ kind: 'rebuilt', side: holder, name });
        return;
      }
    } else r.rebuild = undefined;
    if (r.state !== 'down') return;
    // who can bridge it: a side on one bank, the far one its own or contested
    const sides = new Set<'us' | 'enemy'>();
    for (const l of links) {
      for (const [near, far] of [[l.a, l.b], [l.b, l.a]]) {
        const side = zs[near].owner;
        if (side !== 'contested' && (zs[far].owner === side || zs[far].owner === 'contested')) sides.add(side);
      }
    }
    if (r.laying) {
      if (!sides.has(r.laying.side)) r.laying = undefined;
      else if (--r.laying.left <= 0) {
        out.engineers.push({ kind: 'pontoon', side: r.laying.side, name });
        bridges[j] = { state: 'pontoon', turns: 0, spans: r.spans, ...(r.rebuild ? { rebuild: r.rebuild } : {}) };
      }
    } else if (sides.size === 1) {
      const side = [...sides][0];
      r.laying = { side, left: side === 'us' ? PONTOON_OURS : PONTOON_THEIRS[line] };
      out.engineers.push({ kind: 'bridging', side, name });
    }
  });
}

const snapshot = (zs: ZoneState[]): ZoneState[] => zs.map((s) => ({ ...s }));

/** A side's strength in a zone. */
const power = (s: ZoneState, side: Owner) => (side === 'us' ? s.us : s.enemy);

/** Where a zone stands from the front, for who gets fed first: 0 contested or on the border, 1 behind. */
function frontRank(layout: ZoneLayout, zs: ZoneState[], i: number): number {
  if (zs[i].owner === 'contested') return 0;
  return layout.zones[i].neighbours.some((n) => zs[n].owner !== zs[i].owner) ? 0 : 1;
}

/** The zones on the sector's west or east edge (not the home base's). */
export function edgeZones(layout: ZoneLayout, side: Side): number[] {
  const edge = side === 'west' ? -HALF : HALF;
  return layout.zones.filter((z) => z.id !== layout.home && z.poly.some(([px]) => Math.abs(px - edge) <= 1)).map((z) => z.id);
}

/** The sides whose flank is in this state. */
export function flankSides(flanks: Flanks | undefined, state: 'open' | 'covered'): Side[] {
  return flanks ? (['west', 'east'] as const).filter((f) => flanks[f].state === state) : [];
}

/** The zones on the sector's north edge: the enemy's rear. */
export function enemyRear(layout: ZoneLayout): number[] {
  return layout.zones.filter((z) => z.poly.some(([, pz]) => pz <= -HALF + 1)).map((z) => z.id);
}

/**
 * Which zones a side can supply: those linked to its rear (ours the home base, the enemy's the
 * north edge) through zones it holds or is fighting for, and not across a cut river.
 */
export function supplied(layout: ZoneLayout, zs: ZoneState[], side: 'us' | 'enemy', openFlanks: Side[] = [], cuts: Cuts = new Set()): boolean[] {
  const pass = (i: number) => zs[i].owner === side || zs[i].owner === 'contested';
  const out = zs.map(() => false);
  // the enemy's rear is its north edge, and the side edge of an open flank (PLAN.md 21.4)
  const rear = side === 'us' ? [layout.home] : [...enemyRear(layout), ...openFlanks.flatMap((f) => edgeZones(layout, f))];
  const queue = [...new Set(rear)].filter(pass);
  for (const i of queue) out[i] = true;
  while (queue.length) {
    const i = queue.shift()!;
    for (const n of layout.zones[i].neighbours) {
      // nothing goes over a cut river (PLAN.md 24.3), either side's
      if (out[n] || !pass(n) || acrossCut(cuts, i, n)) continue;
      out[n] = true;
      queue.push(n);
    }
  }
  return out;
}

/**
 * Next turn's attacks: each side where its odds are best. The enemy from a zone it holds (never
 * its HQ) into one of ours or a contested one (inside it); we into an enemy zone (the HQ too) or
 * a contested one, away from the enemy's when we can (HQ holds there, and attacks elsewhere).
 * Massing takes supply: never from a zone cut off from its side's rear, nor in their HQ under
 * siege. Ties go to a forward base for the enemy, and the zone nearest home for both. Across a
 * cut river the odds are halved (PLAN.md 24.3): a side goes elsewhere, or there only if they
 * still pass its line's rule.
 */
export function planWar(layout: ZoneLayout, zs: ZoneState[], line?: 1 | 2 | 3, retake: number[] = [], cuts: Cuts = new Set()): WarPlan {
  const fedUs = supplied(layout, zs, 'us', [], cuts), fedThem = supplied(layout, zs, 'enemy', [], cuts);
  const river = (a: number, b: number) => (acrossCut(cuts, a, b) ? RIVER_HALF : 1);
  const siege = zs.every((z, j) => j === layout.hq || z.owner === 'us');
  const fedEnemy = (i: number) => fedThem[i] && !siege;
  const home = layout.zones[layout.home];
  const far = (i: number) => Math.hypot(layout.zones[i].x - home.x, layout.zones[i].z - home.z);
  const best = (list: (Thrust & { odds: number; base: boolean })[]): Thrust | null => {
    list.sort((a, b) => b.odds - a.odds || Number(b.base) - Number(a.base) || far(a.to) - far(b.to));
    return list.length ? { from: list[0].from, to: list[0].to } : null;
  };
  const theirs: (Thrust & { odds: number; base: boolean })[] = [];
  const ours: (Thrust & { odds: number; base: boolean })[] = [];
  for (const z of layout.zones) {
    const s = zs[z.id];
    const base = layout.forward.includes(z.id);
    if (s.owner === 'contested') {
      if (s.enemy > 0 && fedEnemy(z.id)) theirs.push({ from: z.id, to: z.id, odds: (s.enemy + MASS) / Math.max(0.5, s.us), base });
      if (s.us > 0 && fedUs[z.id]) ours.push({ from: z.id, to: z.id, odds: (s.us + MASS) / Math.max(0.5, s.enemy), base });
      continue;
    }
    for (const n of z.neighbours) {
      const t = zs[n];
      if (s.owner === 'enemy' && z.id !== layout.hq && fedEnemy(z.id) && t.owner === 'us' && n !== layout.home)
        theirs.push({ from: z.id, to: n, odds: ((s.enemy + MASS) * river(z.id, n)) / Math.max(0.5, t.us), base: layout.forward.includes(n) });
      if (s.owner === 'us' && fedUs[z.id] && t.owner === 'enemy') ours.push({ from: z.id, to: n, odds: ((s.us + MASS) * river(z.id, n)) / Math.max(0.5, t.enemy), base: false });
    }
  }
  // by line (PLAN.md 20.3): a poor enemy only attacks at good odds; a better one first retakes
  // what it lost last turn; the best attacks twice, from two zones at two targets
  const willing = line ? theirs.filter((t) => t.odds >= ATTACK_ODDS[line]) : theirs;
  const counterOdds = line ? COUNTER_ODDS[line] : null;
  const counter = counterOdds === null ? [] : willing.filter((t) => retake.includes(t.to) && t.odds >= counterOdds);
  const enemy = best(counter.length ? counter : willing);
  const rest = enemy ? willing.filter((t) => t.from !== enemy.from && t.to !== enemy.to && t.from !== enemy.to && t.to !== enemy.from) : [];
  const second = line && ATTACKS[line] > 1 ? best(rest) : null;
  const away = enemy ? ours.filter((t) => t.to !== enemy.to && t.to !== enemy.from && t.from !== enemy.to) : ours;
  return { enemy, ours: best(away.length ? away : ours), ...(second ? { second } : {}) };
}

/** The war's plans for next turn, made (and their massing added) if it has none yet. */
export function ensurePlan(world: World, war: War, line?: 1 | 2 | 3): WarPlan {
  if (war.plan) return war.plan;
  const plan = planWar(zoneLayout(world), war.zones, line, war.retake, warCuts(world, war));
  for (const t of [plan.enemy, plan.second]) {
    if (!t) continue;
    const s = war.zones[t.from];
    s.enemy = Math.min(ZONE_MAX, s.enemy + MASS);
  }
  if (plan.ours) {
    const s = war.zones[plan.ours.from];
    s.us = Math.min(ZONE_MAX, s.us + MASS);
  }
  war.plan = plan;
  return plan;
}

/** Zones held, contested and the total, for the orders. */
export function warCount(war: War): { ours: number; contested: number; all: number } {
  return { ours: war.zones.filter((z) => z.owner === 'us').length, contested: war.zones.filter((z) => z.owner === 'contested').length, all: war.zones.length };
}

/** What the debrief says about the turn: the lists, and the war turn's news where there is any. */
export type WarNewsOf = Pick<Settlement, 'taken' | 'lost' | 'contested' | 'basesLost' | 'basesAttacked' | 'basesRetaken' | 'won' | 'collapsed'>
  & Partial<Pick<Settlement, 'spoiled' | 'surrendered' | 'interdicted' | 'wave' | 'nextWave' | 'elsewhere' | 'shaken' | 'regionLost' | 'thickened' | 'river' | 'mined' | 'cut' | 'engineers'>>;

/** One mission not flown, as it went: for the debrief (sentence case) and the war map (upper case). */
export function elsewhereLine(e: Elsewhere, name = e.name): string {
  if (e.kind === 'attack') return e.result === 'held' ? `Without air cover, {red:our attack on ${name} failed}.` : `Without air cover, our attack on {blue:${name}} still went in.`;
  if (e.kind === 'spoil') return e.result === 'held' ? `Their attack on {blue:${name}} went in unopposed, and was held.` : `Their attack on {red:${name}} went in unopposed.`;
  return `Their supply got through to {red:${name}}.`;
}

/** The debrief's lines on the zones. */
export function warNews(s: WarNewsOf): string[] {
  const list = (names: string[]) => (names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
  const out: string[] = [];
  if (s.won) return ['The enemy HQ has {green:fallen}. The region is won: we push on into {green:a new sector}.'];
  if (s.spoiled) out.push(`Their attack on {blue:${s.spoiled}} was {green:broken up}.`);
  // a cut river (PLAN.md 24.3): the planned attacks that had to cross it, and the pockets it made
  for (const r of s.river ?? []) {
    out.push(r.side === 'enemy' ? `Their attack across the river at {blue:${r.name}} went in at {green:half strength}.` : `Our attack across the river at {blue:${r.name}} went in at {red:half strength}.`);
  }
  for (const e of s.engineers ?? []) {
    if (e.kind === 'blown') out.push(`Falling back, {red:they blew the bridge at ${e.name}}.`);
    else if (e.kind === 'bridging') out.push(e.side === 'enemy' ? `{red:Enemy engineers are bridging the river at ${e.name}.}` : `Our engineers are bridging the river at {blue:${e.name}}.`);
    else if (e.kind === 'pontoon') out.push(e.side === 'enemy' ? `{red:Their pontoon at ${e.name} is open.}` : `{green:Our pontoon at ${e.name} is open.}`);
    else out.push(`The bridge at {blue:${e.name}} stands again.`);
  }
  for (const m of s.mined ?? []) {
    out.push(m.side === 'enemy' ? `Their attack on {blue:${m.name}} ran into {green:our minefield}.` : `Our attack on {blue:${m.name}} had to go round {red:our own minefield}.`);
  }
  for (const c of (s.cut ?? []).filter((x) => x.river)) out.push(c.side === 'enemy' ? `The river cuts {green:${c.name}} off from their rear.` : `The river cuts {red:${c.name}} off from our rear.`);
  for (const e of s.elsewhere ?? []) out.push(elsewhereLine(e));
  for (const n of s.shaken ?? []) out.push(`Left without cover, our troops at {red:${n}} are shaken.`);
  for (const p of s.surrendered ?? []) out.push(p.side === 'enemy' ? `Cut off, {green:${p.name}} has given up.` : `Cut off, {red:${p.name}} has given up.`);
  if (s.taken.length) out.push(`We have taken {green:${list(s.taken)}}.`);
  if (s.contested.length) out.push(`{blue:${list(s.contested)}} ${s.contested.length > 1 ? 'are' : 'is'} contested.`);
  if (s.lost.length) out.push(`The enemy has taken {red:${list(s.lost)}}.`);
  if (!out.length) out.push('The front has {blue:held} where it was.');
  if (s.interdicted) out.push(`Short of trucks, {green:${s.interdicted}} of their zones got no supply.`);
  if (s.wave?.strength) out.push(`{red:Fresh enemy formations} have come up${s.wave.zones.length ? ` at ${list(s.wave.zones)}` : ''}.`);
  if (s.wave?.held) out.push(`{green:Fresh enemy formations are held at the river} for a turn.`);
  if (s.nextWave === 1) out.push('G-2 expects {red:more of them} after the next mission.');
  if (s.thickened?.length) out.push(`Their {red:air defence is thickening} around ${list(s.thickened)}.`);
  for (const b of s.basesLost) out.push(`{red:${b}} is overrun.`);
  for (const b of s.basesAttacked) out.push(`{red:${b}} is under attack: no landing there.`);
  for (const b of s.basesRetaken) out.push(`{green:${b}} is ours again.`);
  if (s.regionLost) out.push('{red:The front has collapsed again. The sector is lost:} HQ gives it up and moves the war to a new one.');
  else if (s.collapsed) out.push('{red:The front has collapsed.} HQ has pulled the line back to the start. {red:Once more and the sector is lost.}');
  return out;
}

/** The orders' short form: "6/16 ZONES HELD". */
export function warTag(war: War): string {
  const n = warCount(war);
  return `${n.ours}/${n.all} ZONES HELD`;
}
