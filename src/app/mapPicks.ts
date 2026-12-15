// The target picks on the sector map. Nothing is locked there: each pick jumps the INS cross
// onto something the map shows, and pressed again steps on to the next, so K calls fire there
// and the INS steers there. As the keyboard's / , [ ] in flight:
//   /  AHEAD   the nearest to the cross, then the next nearest from where the run began
//   ,  L-R     across the map, west to east
//   [  ENEMY   the enemy's: objectives not yet done, known positions, DF fixes, reported air
//   ]  OURS    our own: our troops and guns, the ground team, the wingman or mate, our own ship
// ENEMY and OURS start nearest the helicopter. A press starts a new run from the first in its
// order; pressed again within a few seconds (game.ts) it steps on from where the cross is.

export type MapSide = 'enemy' | 'ours';

export interface MapPoint {
  x: number;
  z: number;
  side: MapSide;
  /** What it is, for the note when the cross lands on it. */
  label: string;
}

export type MapPickCode = 'Slash' | 'Comma' | 'BracketLeft' | 'BracketRight';
export const MAP_PICK_CODES: readonly MapPickCode[] = ['Slash', 'Comma', 'BracketLeft', 'BracketRight'];

/** Metres: the cross counts as on a point this close to it. */
const ON = 60;
/** Metres: things of a side closer than this are one spot on the map (a grid square is 2.4 km). */
const SAME_SPOT = 300;

const dist = (a: { x: number; z: number }, x: number, z: number) => Math.hypot(a.x - x, a.z - z);

/** One point for things of a side on the same spot (an objective and the enemy group that is it): the first one's name. */
function merged(points: MapPoint[]): MapPoint[] {
  const out: MapPoint[] = [];
  for (const p of points) if (!out.some((q) => q.side === p.side && dist(q, p.x, p.z) <= SAME_SPOT)) out.push(p);
  return out;
}

/** The order a pick walks the points in. */
export function mapPickOrder(code: MapPickCode, all: MapPoint[], cross: [number, number], heli: [number, number]): MapPoint[] {
  const points = merged(all);
  const by = (x: number, z: number) => (a: MapPoint, b: MapPoint) => dist(a, x, z) - dist(b, x, z);
  switch (code) {
    case 'Slash':
      return [...points].sort(by(...cross));
    case 'Comma':
      return [...points].sort((a, b) => a.x - b.x || a.z - b.z);
    case 'BracketLeft':
      return points.filter((p) => p.side === 'enemy').sort(by(...heli));
    case 'BracketRight':
      return points.filter((p) => p.side === 'ours').sort(by(...heli));
  }
}

/** A new run's first stop: the first in the order, or the second when the cross is on the first already. */
export function firstOnMap(order: MapPoint[], cross: [number, number]): MapPoint | null {
  if (order.length === 0) return null;
  return order.length > 1 && dist(order[0], ...cross) <= ON ? order[1] : order[0];
}

/** Pressed again: the next point in the order after the one the cross is on, or the first when it is on none. */
export function stepOnMap(order: MapPoint[], cross: [number, number]): MapPoint | null {
  if (order.length === 0) return null;
  const at = order.findIndex((p) => dist(p, ...cross) <= ON);
  return order[(at + 1) % order.length];
}

/** What a pick says when there is nothing for it on the map. */
export const MAP_PICK_NONE: Record<MapPickCode, string> = {
  Slash: 'NOTHING ON THE MAP',
  Comma: 'NOTHING ON THE MAP',
  BracketLeft: 'NO ENEMY ON THE MAP',
  BracketRight: 'NONE OF OURS ON THE MAP',
};
