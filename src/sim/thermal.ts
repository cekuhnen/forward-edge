// The gunner's thermal scan (PLAN.md 40.2): the quiet way to find targets.
//
// The gunner turns the thermal sight once across 90 degrees ahead, left to right in SCAN_TIME,
// out to THERMAL_RANGE (as far as the TADS locks). It finds what is warm: vehicles (a running
// one always, a parked one less surely the further off it is), helicopters, and men close in.
// Not bunkers: earth is as cold as the ground round it. Woods hide half of what stands in them.
//
// It sends nothing out, so nobody hears it. The price is time in the open: the sight is in the
// nose, so it needs the pilot's own line of sight all the while the look passes over (c.los),
// three times as long as the radar's peek with the dome (radar.ts). The sight cannot scan and
// hold a target at once: locking one ends the scan, and it will not start over a Hellfire or
// Starstreak that needs the lock.
//
// What it finds is spotted (spotting.ts) and stays on the THERMAL page for CONTACT_LIFE, to be
// picked and stored as the radar's contacts are. A Longbow still wants a radar contact.

import type { Combat } from './combat';
import { eyePos, unitCentre } from './combat';
import type { Heli } from './flight';
import { inForest } from './heightfield';
import { clamp } from './math';
import { CONTACT_LIFE, contactKind, HALF, offAxis, type Contact, type ContactKind } from './radar';
import { SYS } from './damage';
import { spot } from './spotting';
import { woodsOf, type World } from './terrain';
import type { Unit } from './units';

/** The sight tells a warm vehicle from the ground this far off, metres. */
export const THERMAL_RANGE = 6000;
/** Men on foot, and observation posts, only this far. */
export const MEN_RANGE = 2500;
/** Seconds for one look across the wedge. */
export const SCAN_TIME = 8;
/** Chance to find a parked vehicle: near (inside SURE_RANGE), falling to this at the full range. */
export const PARKED_NEAR = 0.9;
export const PARKED_FAR = 0.5;
const SURE_RANGE = 3000;
export const MEN_CHANCE = 0.6;
/** Warm things stand out more against cold ground by night. */
const NIGHT_GAIN = 1.15;
/** Moved more than this since the scan began: its engine runs. */
const MOVED = 1.5;

export interface Thermal {
  /** When the scan under way began; null with none. */
  scanAt: number | null;
  /** The nose's heading when it began. */
  axis: number;
  /** Where the look was last step, off the axis, radians. */
  beam: number;
  passed: Set<number>;
  start: Map<number, [number, number]>;
  contacts: Map<number, Contact>;
}

export function createThermal(): Thermal {
  return { scanAt: null, axis: 0, beam: -HALF, passed: new Set(), start: new Map(), contacts: new Map() };
}

/** What the sight makes of a unit, or null for cold earth. */
export function warmKind(u: Unit): ContactKind | null {
  if (u.post || u.kind === 'infantry') return 'men';
  return contactKind(u);
}

/** A missile of ours that flies to the lock: the sight must stay on it. */
function lockNeeded(c: Combat): boolean {
  return c.lock !== null && c.missiles.some((m) => !m.by && m.target === c.lock && ((m.kind === 'hellfire' && m.laser && (m.code ?? 'own') === 'own') || (m.kind === 'starstreak' && !m.lost)));
}

/** Start a scan (letting go of the lock), or stop the one under way. Returns what to say, or null. */
export function startScan(c: Combat, h: Heli): string | null {
  const t = c.thermal;
  if (t.scanAt !== null) {
    t.scanAt = null;
    return 'SCAN STOPPED';
  }
  if (c.damage.systems[SYS.optics] === 2) return 'TADS FAILED';
  if (lockNeeded(c)) return 'NO SCAN: GUIDING A MISSILE';
  c.lock = null;
  t.scanAt = c.time;
  t.axis = h.heading;
  t.beam = -HALF;
  t.passed.clear();
  t.start.clear();
  for (const u of c.units) if (u.alive && u.enemy) t.start.set(u.id, [u.x, u.z]);
  return null;
}

/** The look's angle off the axis now, or null with no scan under way. */
export function scanAngle(c: Combat): number | null {
  const t = c.thermal;
  return t.scanAt === null ? null : -HALF + 2 * HALF * Math.min(1, (c.time - t.scanAt) / SCAN_TIME);
}

/** Move the look on and test what it passes over. Returns what to say when the scan ends, or null. */
export function stepThermal(c: Combat, h: Heli, world: World): string | null {
  const t = c.thermal;
  for (const [id, k] of t.contacts) if (!c.units[id]?.alive || c.time - k.at > CONTACT_LIFE) t.contacts.delete(id);
  const now = scanAngle(c);
  if (now === null) return null;
  const optics = c.damage.systems[SYS.optics];
  if (optics === 2 || c.lock !== null) {
    t.scanAt = null;
    return optics === 2 ? 'TADS FAILED' : 'SCAN STOPPED';
  }
  const was = t.beam;
  t.beam = now;
  const eye = eyePos(h);
  const woods = woodsOf(world);
  for (const u of c.units) {
    if (!u.alive || !u.enemy || t.passed.has(u.id)) continue;
    // where it bears from you now: you may drift during the scan
    const a = offAxis(t.axis, eye, u.x, u.z);
    if (a < was || a > now) continue;
    t.passed.add(u.id);
    const kind = warmKind(u);
    const d = Math.hypot(u.x - eye[0], u.z - eye[2]);
    if (!kind || d > (kind === 'men' ? MEN_RANGE : THERMAL_RANGE) || !c.los[u.id]) continue;
    const s = t.start.get(u.id);
    const running = kind === 'air' ? u.air?.mode !== 'wait' : kind !== 'men' && !!s && Math.hypot(u.x - s[0], u.z - s[1]) > MOVED;
    let chance = kind === 'men' ? MEN_CHANCE
      : running ? 1 : PARKED_NEAR + (PARKED_FAR - PARKED_NEAR) * clamp((d - SURE_RANGE) / (THERMAL_RANGE - SURE_RANGE), 0, 1);
    if (c.night) chance *= NIGHT_GAIN;
    if (!running && woods && inForest(woods, u.x, u.z)) chance /= 2;
    if (optics === 1) chance /= 2;
    if (chance < 1 && c.rand() >= chance) continue;
    t.contacts.set(u.id, { id: u.id, kind, p: unitCentre(u), at: c.time, moving: running });
    spot(c, u.id);
  }
  if (now < HALF) return null;
  t.scanAt = null;
  const n = t.contacts.size;
  return n ? `THERMAL: ${n} CONTACT${n === 1 ? '' : 'S'}` : 'THERMAL: NOTHING WARM';
}
