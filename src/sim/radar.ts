// The mast radar's ground sweep (PLAN.md 22.4): modern Apache, Realistic flight only.
//
// Shift+R sweeps the beam once across a 90 degree wedge ahead, left to right in SWEEP_TIME,
// out to RANGE. Each unit the beam passes over is tested once: the radar sees metal, so
//   - vehicles (tanks, APCs, trucks, ZSU, SA-9): always if moving, STILL_CHANCE if still,
//     half that again for a still one in the woods
//   - the towed S-60 gun: GUN_CHANCE
//   - helicopters in the air: always; parked, as a still vehicle
//   - not infantry, bunkers or observation posts: they are found by eye, camera or report
// Line of sight is needed (hills block it), but from the dome on the mast, MAST_UP above the
// pilot's eye (PLAN.md 40.1): with only the dome over a crest it sees and you are not seen.
// mastView says
// when that is so for the ground at the INS cross (the HUD's RDR PEEK). What it finds is spotted
// (spotting.ts) and stays on the radar page for CONTACT_LIFE seconds where it was seen.
//
// It costs you: the beam is a transmitter. Enemy radar units and observation posts it passes
// over in sight know where you are for HEARD seconds, as with the jammer left on (enemy.ts).

import type { Combat } from './combat';
import { eyePos, lineOfSight, MAX_STORED, tabOrder, unitCentre } from './combat';
import type { Heli } from './flight';
import { DEG } from './math';
import { inForest } from './heightfield';
import { terrainHeight, woodsOf, type World } from './terrain';
import { threatOf, type Unit, type UnitKind } from './units';
import { spot } from './spotting';
import type { Vec3 } from './vec';

/** The beam reaches this far, metres. */
export const RANGE = 8000;
/** The radar dome sits this far above the pilot's eye, metres (4.9 m above the wheels). */
export const MAST_UP = 2.5;
/** Half the wedge, either side of the nose. */
export const HALF = 45 * DEG;
/** Seconds for the beam to cross the wedge. */
export const SWEEP_TIME = 2.5;
/** A contact stays on the page this long. */
export const CONTACT_LIFE = 30;
/** The enemy radar units the beam passed over know where you are this long. */
export const HEARD = 20;
/** Chance to find a still vehicle (halved in the woods), and the towed gun. */
export const STILL_CHANCE = 0.7;
export const GUN_CHANCE = 0.5;
/** Moved more than this during the sweep: a moving target, metres. */
const MOVED = 1.5;

/** How the page draws a contact. */
export type ContactKind = 'tracked' | 'wheeled' | 'ad' | 'air' | 'men';

export interface Contact {
  id: number;
  kind: ContactKind;
  /** Where the beam found it. */
  p: Vec3;
  /** When. */
  at: number;
  moving: boolean;
}

export interface Radar {
  /** When the sweep under way began; null with none. */
  sweepAt: number | null;
  /** The nose's heading when it began: the wedge stays where it was pointed. */
  axis: number;
  /** Where the eye was when it began. */
  from: Vec3;
  /** Where the beam was last step, off the axis, radians (left negative). */
  beam: number;
  /** Units the beam has already passed over this sweep, and where each was at the start. */
  passed: Set<number>;
  start: Map<number, [number, number]>;
  contacts: Map<number, Contact>;
  /** Enemy radar units and posts that heard the beam, until when. */
  heard: Map<number, number>;
}

export function createRadar(): Radar {
  return { sweepAt: null, axis: 0, from: [0, 0, 0], beam: -HALF, passed: new Set(), start: new Map(), contacts: new Map(), heard: new Map() };
}

/** What the radar makes of a unit, or null if it gives the radar nothing (soldiers, earthworks). */
export function contactKind(u: Unit): ContactKind | null {
  if (u.post) return null;
  switch (u.kind) {
    case 'tank': case 'bmp': return 'tracked';
    case 'btr': case 'truck': return 'wheeled';
    case 'zsu': case 'sa9': case 's60': return 'ad';
    case 'hind': case 'hip': case 'hokum': return 'air';
    default: return null;
  }
}

/** Where the radar looks from: the dome on the mast. */
export function mastPos(h: Heli): Vec3 {
  const e = eyePos(h);
  return [e[0], e[1] + MAST_UP, e[2]];
}

/** Off the nose (heading `axis`) toward a point, radians, right positive. */
export function offAxis(axis: number, from: Vec3, x: number, z: number): number {
  const dx = x - from[0], dz = z - from[2];
  const ahead = dx * Math.sin(axis) - dz * Math.cos(axis);
  const right = dx * Math.cos(axis) + dz * Math.sin(axis);
  return Math.atan2(right, ahead);
}

/** Its own radar or direction finding hears the beam. */
function listens(c: Combat, u: Unit): boolean {
  // a Hokum's warning receiver hears the beam too (hokum.ts)
  return !!u.post || u.kind === 'hokum' || threatOf(u.kind as UnitKind, c.line)?.track === 'radar';
}

/** Start a sweep; false while one is under way. */
export function startSweep(c: Combat, h: Heli): boolean {
  const r = c.radar;
  if (r.sweepAt !== null) return false;
  r.sweepAt = c.time;
  r.axis = h.heading;
  r.from = mastPos(h);
  r.beam = -HALF;
  r.passed.clear();
  r.start.clear();
  for (const u of c.units) if (u.alive && u.enemy) r.start.set(u.id, [u.x, u.z]);
  return true;
}

/** The beam's angle off the axis now, or null with no sweep under way. */
export function beamAngle(c: Combat): number | null {
  const r = c.radar;
  return r.sweepAt === null ? null : -HALF + (2 * HALF * Math.min(1, (c.time - r.sweepAt) / SWEEP_TIME));
}

/** Move the beam on and test what it passes over. True on the step the sweep ends. */
export function stepRadar(c: Combat, h: Heli, world: World): boolean {
  const r = c.radar;
  // the dead drop off the page, and the old fade out
  for (const [id, k] of r.contacts) if (!c.units[id]?.alive || c.time - k.at > CONTACT_LIFE) r.contacts.delete(id);
  for (const [id, until] of r.heard) if (until <= c.time || !c.units[id]?.alive) r.heard.delete(id);
  const now = beamAngle(c);
  if (now === null) return false;
  const was = r.beam;
  r.beam = now;
  const woods = woodsOf(world);
  const mast = mastPos(h);
  for (const u of c.units) {
    if (!u.alive || !u.enemy || r.passed.has(u.id)) continue;
    const a = offAxis(r.axis, r.from, u.x, u.z);
    // the beam passed over it this step
    if (a < was || a > now) continue;
    r.passed.add(u.id);
    if (Math.hypot(u.x - r.from[0], u.z - r.from[2]) > RANGE || !lineOfSight(world, mast, unitCentre(u))) continue;
    // the beam is heard by those that listen for it, found or not
    if (listens(c, u)) r.heard.set(u.id, c.time + HEARD);
    const kind = contactKind(u);
    if (!kind) continue;
    const s = r.start.get(u.id);
    // a parked helicopter is still metal on the ground; one in the air always shows
    const flying = kind === 'air' && u.air?.mode !== 'wait';
    const moving = flying || (!!s && Math.hypot(u.x - s[0], u.z - s[1]) > MOVED);
    let chance = moving ? 1 : u.kind === 's60' ? GUN_CHANCE : STILL_CHANCE;
    if (!moving && woods && inForest(woods, u.x, u.z)) chance /= 2;
    if (chance < 1 && c.rand() >= chance) continue;
    r.contacts.set(u.id, { id: u.id, kind, p: unitCentre(u), at: c.time, moving });
    spot(c, u.id);
  }
  if (now < HALF) return false;
  r.sweepAt = null;
  return true;
}

/** The ground looked at round a point for the peek cue: this far out from it, metres. */
const LOOK_ROUND = [[0, 0], [140, 0], [-140, 0], [0, 140], [0, -140], [175, 175], [175, -175], [-175, 175], [-175, -175]];
/**
 * This share of it in view of the dome: it sees over the crest. Measured on rugged ground with an enemy
 * group at the cross: at 'peek' the dome sees some of it 84 % of the time, and none of it sees the body 91 %.
 */
export const VIEW_CLEAR = 0.6;

/** How much of the ground round (x, z), a vehicle's height above it, a point sees: 0 to 1. */
export function groundInView(world: World, from: Vec3, x: number, z: number): number {
  let seen = 0;
  for (const [dx, dz] of LOOK_ROUND) {
    const px = x + dx, pz = z + dz;
    if (lineOfSight(world, from, [px, terrainHeight(world, px, pz) + 2.5, pz])) seen++;
  }
  return seen / LOOK_ROUND.length;
}

/**
 * Behind a crest, looking toward a place (the INS cross): 'blocked', the dome does not see the
 * ground there; 'peek', the dome sees it and the body is still mostly hidden from it, the
 * moment to sweep; 'open', you see it and it sees you. Null out of the radar's reach or wedge.
 * Only the land counts, so it says nothing about where the enemy is.
 */
export type MastView = 'blocked' | 'peek' | 'open';
export function mastView(world: World, h: Heli, x: number, z: number): MastView | null {
  const mast = mastPos(h);
  if (Math.hypot(x - mast[0], z - mast[2]) > RANGE || Math.abs(offAxis(h.heading, mast, x, z)) > HALF) return null;
  const dome = groundInView(world, mast, x, z);
  if (dome < VIEW_CLEAR) return 'blocked';
  return groundInView(world, eyePos(h), x, z) <= dome / 2 ? 'peek' : 'open';
}

/** Which sensor found them: the page on the centre screen says which contacts a pick or T means. */
export type ScanSource = 'radar' | 'thermal';

/**
 * T on the radar or thermal page with nothing locked: the most dangerous contacts (Tab's order)
 * go into the empty store slots, where they were seen. Returns what to say.
 */
export function storeContacts(c: Combat, h: Heli, from: ScanSource = 'radar'): string {
  const contacts = c[from].contacts, name = from.toUpperCase();
  const ids = [...contacts.keys()].filter((id) => c.units[id].alive && !c.stored.some((e) => e.id === id));
  if (!contacts.size) return `NO ${name} CONTACTS`;
  if (c.stored.length >= MAX_STORED) return 'STORE FULL';
  if (!ids.length) return `${name} CONTACTS ALREADY STORED`;
  const take = tabOrder(c, h, ids).slice(0, MAX_STORED - c.stored.length);
  for (const id of take) c.stored.push({ id, p: [...contacts.get(id)!.p] as Vec3 });
  return take.length === 1 ? `TARGET ${c.stored.length} STORED` : `TARGETS ${c.stored.length - take.length + 1}-${c.stored.length} STORED`;
}

/**
 * One contact picked on the page (a click or tap) that TADS can't lock (past its reach, behind a
 * hill, outside the gimbal or the camera dead): stored on its own, where it was seen.
 */
export function storeContact(c: Combat, id: number, from: ScanSource = 'radar'): string {
  const k = c[from].contacts.get(id);
  if (!k || !c.units[id]?.alive) return 'CONTACT LOST';
  const i = c.stored.findIndex((e) => e.id === id);
  if (i >= 0) return `TARGET ${i + 1} ALREADY STORED`;
  if (c.stored.length >= MAX_STORED) return 'STORE FULL';
  c.stored.push({ id, p: [...k.p] as Vec3 });
  return `TARGET ${c.stored.length} STORED`;
}

/** Enemy units that heard the beam and still know where you are. */
export function heardBeam(c: Combat): number[] {
  const out: number[] = [];
  for (const [id, until] of c.radar.heard) if (until > c.time) out.push(id);
  return out;
}
