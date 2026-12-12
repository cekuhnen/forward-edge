// The flight recorder, for the replay map after the debrief: where you flew (a point a
// second, with height and speed) and the moments that mattered (spotted, fired, hit, kills,
// landings). Kept for the last flight only, not saved.
//
// Pure data: no three.js, no DOM.

export interface TrackPoint {
  /** Seconds since the flight began. */
  t: number;
  x: number;
  z: number;
  /** Metres above the ground. */
  agl: number;
  kt: number;
}

export type MarkKind = 'spotted' | 'fired' | 'hit' | 'kill' | 'landed' | 'liftoff' | 'objective';

export interface Mark {
  t: number;
  x: number;
  z: number;
  kind: MarkKind;
  /** What the side panel and the banner say, e.g. "HELLFIRE" or "T-74 TANK". */
  label: string;
}

export interface FlightLog {
  track: TrackPoint[];
  marks: Mark[];
}

/** Seconds between track points. */
export const SAMPLE_EVERY = 1;
/** Marks of one kind closer together than this are one mark (a long cannon burst). */
const MERGE = { fired: 3, spotted: 0, hit: 1, kill: 0, landed: 0, liftoff: 0, objective: 0 } as const;

export function createLog(): FlightLog {
  return { track: [], marks: [] };
}

/** Add a track point if a second has passed since the last one. */
export function sample(log: FlightLog, p: TrackPoint) {
  const last = log.track[log.track.length - 1];
  if (!last || p.t - last.t >= SAMPLE_EVERY) log.track.push(p);
}

/** Add a moment; a repeat of the same kind and label within its merge time is dropped. */
export function mark(log: FlightLog, m: Mark) {
  const gap = MERGE[m.kind];
  if (gap > 0) {
    for (let i = log.marks.length - 1; i >= 0; i--) {
      const o = log.marks[i];
      if (m.t - o.t > gap) break;
      if (o.kind === m.kind && o.label === m.label) return;
    }
  }
  log.marks.push(m);
}

/** Height bands for the track colour: low, middle, high. */
export type Band = 'low' | 'mid' | 'high';

/** Low is under 100 ft (hidden by the ground), high is over 300 ft (seen from far off). */
export function heightBand(agl: number): Band {
  return agl < 30 ? 'low' : agl < 90 ? 'mid' : 'high';
}

/** Where the helicopter was at time t, between track points. */
export function positionAt(log: FlightLog, t: number): { x: number; z: number; heading: number } | null {
  const tr = log.track;
  if (!tr.length) return null;
  if (t <= tr[0].t) return { x: tr[0].x, z: tr[0].z, heading: 0 };
  for (let i = 1; i < tr.length; i++) {
    const a = tr[i - 1], b = tr[i];
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, heading: Math.atan2(b.x - a.x, -(b.z - a.z)) };
    }
  }
  const a = tr[tr.length - 2] ?? tr[tr.length - 1], b = tr[tr.length - 1];
  return { x: b.x, z: b.z, heading: Math.atan2(b.x - a.x, -(b.z - a.z)) };
}

/** Length of the flight on record, seconds. */
export function logEnd(log: FlightLog): number {
  const lt = log.track[log.track.length - 1]?.t ?? 0;
  const lm = log.marks[log.marks.length - 1]?.t ?? 0;
  return Math.max(lt, lm);
}
