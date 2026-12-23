// The dynamic front line: each pilot has a front in each region, a line running east to west
// across the sector. Our bases are south of it, the enemy north. A mission with both objectives
// pushes it 2 km north, one objective 1 km, none lets it slip 1 km south. Forward bases the line
// falls back past are overrun (no landing, no Vulcan) until it moves past them again. When the
// line reaches the far north the region is won: an Air Medal, and the front starts again on a
// new sector of the region (a new map: App.ensureWorld).
//
// Attrition (PLAN.md 17.2): the enemy has a strength, 0 to 100. What was destroyed in a mission
// takes points off it (air defence counts most: it shields everything else) and pushes the line
// a little more; our own losses (the ground team, the scout, the wingman, our vehicles) let it
// slip. Between missions the enemy regrows, less for every three trucks destroyed (supply). A
// weak enemy fields fewer groups; a strong one an extra air defence group and an extra Hind.
//
// Training ignores it. Pure: no three.js, no DOM.

import type { World } from './terrain';
import type { Neighbour } from './theater';
import type { UnitKind } from './units';

export interface Front {
  /** Kilometres north of the start line (negative: south of it). */
  km: number;
  /** Times this region has been won. */
  won: number;
  /** Which of the region's maps the war is on: one more for each region won. Missing in older saves: the first (0). */
  sector?: number;
  /** The enemy's strength, 0 to 100. Missing in saves before 17.2: START_STRENGTH. */
  strength?: number;
  /** The brigades either side of ours (theater.ts, PLAN.md 21.2): west to east, ours left out. Missing in older saves: made level with our line on first use. */
  theater?: Neighbour[];
}

/** A new front's enemy strength, and its bounds. */
export const START_STRENGTH = 70;
export const MAX_STRENGTH = 100;
/** Strength points each destroyed unit is worth; kinds not listed count 1. */
export const KILL_VALUE: Partial<Record<UnitKind, number>> = {
  sa9: 4, hind: 5, hokum: 6, hip: 2, tank: 3, zsu: 3, bmp: 2, bunker: 2, s60: 2, btr: 1.5, truck: 1, infantry: 1, vulcan: 0,
};
/** Our losses, and what each is worth. */
export type OurLoss = 'team' | 'scout' | 'wingman' | 'own' | 'base' | 'apache';
/** base: a forward base a Hind raid put out of action (raid.ts); own: our units hit by our fire; apache: yours, lost (PLAN.md 20.5). */
export const LOSS_VALUE: Record<OurLoss, number> = { team: 3, scout: 4, wingman: 6, own: 2, base: 5, apache: 8 };
/** Every this many points destroyed pushes the line 0.5 km north; every LOSS_STEP of our losses, 0.5 km south. */
export const KILL_STEP = 10;
export const LOSS_STEP = 5;
/** One mission moves the line at most this far either way, km. */
export const MAX_STEP = 3;
/**
 * The enemy regrows this much between missions, less 1 for every TRUCKS_PER_POINT trucks destroyed.
 * Its overall strength loses WEAR for each point destroyed: a sector's army is far more than one
 * sortie sees.
 */
export const REGROW = 4;
export const WEAR = 0.4;
export const TRUCKS_PER_POINT = 3;
/** Above this the enemy fields an extra air defence group and an extra Hind. */
export const STRONG = 80;

/** What a mission did to the war: everything the enemy lost (by anyone), and our losses. */
export interface Attrition {
  destroyed: UnitKind[];
  losses: OurLoss[];
}

/** The start line runs this far south of the northernmost forward base, metres. */
export const START_BEHIND = 1000;
/** Furthest the line slips south, km: home base is never in reach. */
export const FRONT_MIN = -3;
/** The line this far north wins the region, km. */
export const FRONT_WIN = 8;
/** Enemy groups keep this far north of the line, metres. */
export const NO_MANS_LAND = 400;
/** A forward base stays ours up to this far north of the line (it sits at the front), metres. */
export const BASE_AHEAD = 2500;

export function newFront(): Front {
  return { km: 0, won: 0, strength: START_STRENGTH };
}

/** The enemy's strength on a front (older saves have none: the start). */
export function frontStrength(f: Front): number {
  return f.strength ?? START_STRENGTH;
}

/** Points destroyed. */
export function destroyedValue(kinds: UnitKind[]): number {
  return kinds.reduce((a, k) => a + (KILL_VALUE[k] ?? 1), 0);
}

/** Points of our losses. */
export function lossValue(losses: OurLoss[]): number {
  return losses.reduce((a, l) => a + LOSS_VALUE[l], 0);
}

/** How far enemy losses push the line north and ours let it slip south, km, each in steps of 0.5. */
export function attritionParts(a: Attrition): { gained: number; cost: number } {
  return { gained: Math.floor(destroyedValue(a.destroyed) / KILL_STEP) * 0.5, cost: Math.floor(lossValue(a.losses) / LOSS_STEP) * 0.5 };
}

/** How far kills and losses move the line together, km (north positive). */
export function attritionKm(a: Attrition): number {
  const { gained, cost } = attritionParts(a);
  return gained - cost;
}

/** The share of the usual enemy groups a front of this strength fields: half at 0, all from the start strength up. */
export function groupShare(strength: number): number {
  return Math.min(1, 0.5 + (0.5 * strength) / START_STRENGTH);
}

/** Where the line is, as a world z (z grows to the south). */
export function frontZ(world: World, km: number): number {
  const fwd = world.bases.filter((b) => b.forward).map((b) => b.z);
  const start = (fwd.length ? Math.min(...fwd) : world.home.z - 8000) + START_BEHIND;
  return start - km * 1000;
}

/** A forward base is ours with the line here. */
function held(b: { z: number }, line: number): boolean {
  return b.z > line - BASE_AHEAD;
}

/** Put the front on the world: groups keep north of it, forward bases past it are overrun, and the enemy fields what its strength allows. Null for training. */
export function applyFront(world: World, km: number | null, strength: number | null = null) {
  const line = km === null ? undefined : frontZ(world, km);
  world.front = line;
  world.enemyStrength = km === null || strength === null ? undefined : strength;
  for (const b of world.bases) {
    if (b.forward) b.friendly = line === undefined || held(b, line);
  }
}

export interface FrontMove {
  /** How far the line moved, km: north positive. */
  km: number;
  /** Of that, the objectives' part and the part kills and losses made (before the MAX_STEP cap). */
  objectives: number;
  attrition: number;
  /** The attrition's two parts: north for enemy losses, south for ours (km, both positive). */
  gained: number;
  cost: number;
  /** The enemy's strength after the mission and the regrowth, and the change. */
  strength: number;
  strengthChange: number;
  /** Forward bases lost and retaken by this move. */
  lost: string[];
  retaken: string[];
  /** The line reached the far north: the region is won and the front starts again, on a new sector. */
  broke: boolean;
}

/** The enemy loses what was destroyed, then regrows, less for its lost supply. Returns its strength before. */
export function wearDown(f: Front, war: Attrition): number {
  const s0 = frontStrength(f);
  const trucks = war.destroyed.filter((k) => k === 'truck').length;
  const regrow = Math.max(0, REGROW - Math.floor(trucks / TRUCKS_PER_POINT));
  const s1 = Math.max(0, Math.min(MAX_STRENGTH, s0 - WEAR * destroyedValue(war.destroyed) + regrow));
  f.strength = Math.round(s1 * 10) / 10;
  return s0;
}

/** The debrief's line on the enemy's strength and its change. */
export function strengthNews(strength: number, change: number): string {
  const s = Math.round(strength), d = Math.round(change);
  return `Enemy strength is {${d < 0 ? 'green' : d > 0 ? 'red' : 'blue'}:${s}}${d ? ` (${d < 0 ? 'down' : 'up'} ${Math.abs(d)})` : ''}.`;
}

/** Move the front after a mission: by the objectives, and by what was destroyed and lost. */
export function moveFront(f: Front, world: World, primary: boolean, secondary: boolean, war: Attrition = { destroyed: [], losses: [] }): FrontMove {
  const step = primary && secondary ? 2 : primary || secondary ? 1 : -1;
  const { gained, cost } = attritionParts(war);
  const attrition = gained - cost;
  const before = f.km;
  f.km = Math.max(FRONT_MIN, f.km + Math.max(-MAX_STEP, Math.min(MAX_STEP, step + attrition)));
  const s0 = wearDown(f, war);
  const was = (b: { z: number }, km: number) => held(b, frontZ(world, km));
  const forward = world.bases.filter((b) => b.forward);
  const lost = forward.filter((b) => was(b, before) && !was(b, f.km)).map((b) => b.name);
  const retaken = forward.filter((b) => !was(b, before) && was(b, f.km)).map((b) => b.name);
  const broke = f.km >= FRONT_WIN;
  if (broke) {
    f.km = 0;
    f.won++;
    f.strength = START_STRENGTH;
  }
  const km = f.km === 0 && broke ? FRONT_WIN - before : f.km - before;
  return { km, objectives: step, attrition, gained, cost, strength: frontStrength(f), strengthChange: broke ? 0 : Math.round((frontStrength(f) - s0) * 10) / 10, lost, retaken, broke };
}

/** One line for the briefing: where the front stands. */
export function frontNews(f: Front): string {
  const km = Math.round(f.km);
  if (km === 0) return f.won ? 'A NEW SECTOR. THE FRONT IS ON ITS START LINE' : 'THE FRONT IS ON THE START LINE';
  return km > 0 ? `THE FRONT IS ${km} KM NORTH OF THE START LINE. ${FRONT_WIN - km} KM TO BREAK THROUGH` : `THE ENEMY HAS PUSHED US ${-km} KM SOUTH OF THE START LINE`;
}

/** The briefing's short form: "FRONT +3 KM" (to the half km). */
export function frontTag(f: Front): string {
  const km = Math.round(f.km * 2) / 2;
  return km === 0 ? 'FRONT: START LINE' : `FRONT ${km > 0 ? '+' : ''}${km} KM`;
}

/** The debrief's line on the move. */
export function moveNews(m: FrontMove): string[] {
  const out: string[] = [];
  if (m.broke) out.push('The enemy line has {green:broken}. The region is won: we push on into {green:a new sector}.');
  else if (m.km > 0) out.push(`The front has moved {green:${m.km} km north}.`);
  else if (m.km < 0) out.push(`The front has slipped {red:${-m.km} km south}.`);
  else out.push('The front has {blue:held} where it was.');
  if (!m.broke && (m.gained || m.cost)) {
    const parts = [m.gained ? `enemy losses {green:+${m.gained} km}` : '', m.cost ? `our losses {red:-${m.cost} km}` : ''].filter(Boolean);
    out.push(`Of that, ${parts.join(', ')}.`);
  }
  if (!m.broke) out.push(strengthNews(m.strength, m.strengthChange));
  for (const b of m.lost) out.push(`{red:${titleCase(b)} has been overrun.}`);
  for (const b of m.retaken) out.push(`{green:${titleCase(b)} is ours again.}`);
  return out;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
