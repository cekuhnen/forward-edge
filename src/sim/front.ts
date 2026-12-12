// The dynamic front line: each pilot has a front in each region, a line running east to west
// across the sector. Our bases are south of it, the enemy north. A mission with both objectives
// pushes it 2 km north, one objective 1 km, none lets it slip 1 km south. Forward bases the line
// falls back past are overrun (no landing, no Vulcan) until it moves past them again. When the
// line reaches the far north the region is won: an Air Medal, and the front starts again.
//
// Training ignores it. Pure: no three.js, no DOM.

import type { World } from './terrain';

export interface Front {
  /** Kilometres north of the start line (negative: south of it). */
  km: number;
  /** Times this region has been won. */
  won: number;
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
  return { km: 0, won: 0 };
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

/** Put the front on the world: groups keep north of it, forward bases past it are overrun. Null for training. */
export function applyFront(world: World, km: number | null) {
  const line = km === null ? undefined : frontZ(world, km);
  world.front = line;
  for (const b of world.bases) {
    if (b.forward) b.friendly = line === undefined || held(b, line);
  }
}

export interface FrontMove {
  /** How far the line moved, km: north positive. */
  km: number;
  /** Forward bases lost and retaken by this move. */
  lost: string[];
  retaken: string[];
  /** The line reached the far north: the region is won and the front starts again. */
  broke: boolean;
}

/** Move the front after a mission. */
export function moveFront(f: Front, world: World, primary: boolean, secondary: boolean): FrontMove {
  const step = primary && secondary ? 2 : primary || secondary ? 1 : -1;
  const before = f.km;
  f.km = Math.max(FRONT_MIN, f.km + step);
  const was = (b: { z: number }, km: number) => held(b, frontZ(world, km));
  const forward = world.bases.filter((b) => b.forward);
  const lost = forward.filter((b) => was(b, before) && !was(b, f.km)).map((b) => b.name);
  const retaken = forward.filter((b) => !was(b, before) && was(b, f.km)).map((b) => b.name);
  const broke = f.km >= FRONT_WIN;
  if (broke) {
    f.km = 0;
    f.won++;
  }
  return { km: f.km === 0 && broke ? FRONT_WIN - before : f.km - before, lost, retaken, broke };
}

/** One line for the briefing: where the front stands. */
export function frontNews(f: Front): string {
  const km = Math.round(f.km);
  if (km === 0) return f.won ? 'A NEW OFFENSIVE. THE FRONT IS BACK ON THE START LINE' : 'THE FRONT IS ON THE START LINE';
  return km > 0 ? `THE FRONT IS ${km} KM NORTH OF THE START LINE. ${FRONT_WIN - km} KM TO BREAK THROUGH` : `THE ENEMY HAS PUSHED US ${-km} KM SOUTH OF THE START LINE`;
}

/** The briefing's short form: "FRONT +3 KM". */
export function frontTag(f: Front): string {
  const km = Math.round(f.km);
  return km === 0 ? 'FRONT: START LINE' : `FRONT ${km > 0 ? '+' : ''}${km} KM`;
}

/** The debrief's line on the move. */
export function moveNews(m: FrontMove): string[] {
  const out: string[] = [];
  if (m.broke) out.push('The enemy line has {green:broken}. The region is won.');
  else if (m.km > 0) out.push(`The front has moved {green:${m.km} km north}.`);
  else if (m.km < 0) out.push(`The front has slipped {red:${-m.km} km south}.`);
  for (const b of m.lost) out.push(`{red:${titleCase(b)} has been overrun.}`);
  for (const b of m.retaken) out.push(`{green:${titleCase(b)} is ours again.}`);
  return out;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
