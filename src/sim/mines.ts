// FASCAM: the M109s' scatterable mines (PLAN.md 39.4, 39.5).
//
// The M718/M741 RAAMS shells (about 1980) each scatter nine anti-tank mines over the ground below,
// with ADAM anti-personnel mines among them; the field blows itself up after a set time. The long
// setting (48 hours) is fired here: the field lasts the rest of the flight and into the war turn
// after it (war.ts settleWar, `Battle.mines`), then it is gone. Mines are how artillery makes a
// moving column stand still: section 36's rule that shellfire is for what stands still.
//
// - **Calling:** MINES set (Semicolon with the map up), then K or Shift+K onto the lock, a stored
//   target or the INS cross. No ranging round: the battery fires on the grid as given, with the
//   call's aim error, so a map grid can put the field beside the road rather than on it. Costs
//   MINE_COST of the battery's missions; MINE_MISSIONS a flight. Not the mortars (no US mortar had
//   mines in 1989), not in Southeast Asia (1966) or with the airborne.
// - **The field:** a circle FIELD_RADIUS across the aim, on world.mines (traffic.ts reads it) for
//   the rest of the flight. The mines are too small to see from the cockpit; the maps show it.
// - **Strikes:** an enemy vehicle that moves inside a field may set one off, MINE_CHANCE for each
//   10 m it drives there (infantry ADAM_CHANCE): a tank is immobilized, anything lighter destroyed,
//   a squad lost. The first strike halts the group MINE_HALT; then it breaches at half the chance.
// - **Columns on a road** treat a field on their path like a bridge that is down (traffic.ts): the
//   enemy's lead drives MINE_IN into it before it knows, the rest bunch up behind, and they turn back
//   after TURN_BACK. Our own columns know the grid and hold short of it. Our troops never strike.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { IMMOBILE_HP, killUnit, note } from './combat';
import { MATE_TIMEOUT } from './coop';
import { gauss } from './math';
import { AIM_ERROR, fireTarget, ground, gunReach, guns, missionsLeft, nearOurs, REST, SHOT_AFTER, shotCall } from './redleg';
import { REGION, type RegionId } from './region';
import { gridRef, type World } from './terrain';
import { armorOf, type Unit } from './units';
import type { Vec3 } from './vec';

/** A minefield on the ground: where, how wide, its grid as called, and when it was laid. */
export interface Minefield {
  x: number;
  z: number;
  r: number;
  grid: string;
  laidAt: number;
}

/** A FASCAM mission on its way: SHOT at `next`, the mines down at `due`. */
export interface Fascam {
  aim: Vec3;
  target: number | null;
  shot: boolean;
  next: number;
  due: number;
}

export interface Mines {
  /** MINES missions left this flight. */
  left: number;
  fascam: Fascam | null;
  /** Where each enemy ground unit stood last step, to see how far it drove in a field. */
  last: Map<number, { x: number; z: number }>;
  /** Groups halted by a strike until this time, by group id; once in it, the group has breached. */
  halt: Map<number, number>;
}

export const createMines = (): Mines => ({ left: MINE_MISSIONS, fascam: null, last: new Map(), halt: new Map() });

/** MINES missions a flight, and what one costs of the battery's missions (as a barrage). */
export const MINE_MISSIONS = 1;
export const MINE_COST = 2;
/** Regions whose guns have them. */
export const MINE_REGIONS: ReadonlySet<RegionId> = new Set(['europe', 'mideast']);
/** The field's radius, metres. */
export const FIELD_RADIUS = 100;
/** Seconds from SHOT until the mines are down. */
export const FASCAM_FLIGHT = 20;
/** Chance of a strike for each 10 m driven inside a field: vehicles, infantry on foot. */
export const MINE_CHANCE = 0.25;
export const ADAM_CHANCE = 0.1;
/** A group stops this long after its first strike, seconds; then it breaches at BREACH times the chance. */
export const MINE_HALT = 60;
export const BREACH = 0.5;
/** Farther than this in one step is not driving (placed, or a pass of time), metres. */
const JUMP = 40;

const say = (c: Combat, s: string) => c.troops.radio.push(`REDLEG: ${s}`);

/** Can the guns here fire mines at all? */
export function hasMines(): boolean {
  return MINE_REGIONS.has(REGION.id);
}

/** The minefields down this flight. */
export const minefields = (world: World): Minefield[] => world.mines ?? [];

/** Is this unit's group halted by a strike now (it stays where it is)? */
export function mineHeld(c: Combat, u: Unit): boolean {
  return u.enemy && (c.redleg.mines.halt.get(u.group) ?? -1) > c.time;
}

/** K or Shift+K with MINES set: a FASCAM mission onto the target. False if the guns cannot. */
export function callFascam(c: Combat, world: World, mapIns: [number, number] | null): boolean {
  const r = c.redleg, mi = r.mines;
  const unable = (why: string) => (say(c, why), false);
  const g = guns(c);
  if (!g.length) return unable('NO GUNS IN REACH');
  if (r.mission || r.copperhead.shell || mi.fascam) return unable('MISSION IN PROGRESS');
  const left = missionsLeft(c);
  if (left < MINE_COST) return unable(left > 0 ? 'ONE MISSION LEFT, NO FASCAM' : 'OUT OF MISSIONS');
  if (c.time < r.readyAt) return unable(`GUNS RELAYING, ${Math.ceil(r.readyAt - c.time)} SECONDS`);
  const t = fireTarget(c, mapIns, world);
  if (!t) return unable('NO TARGET. LOCK, STORE OR MARK ONE');
  if (Math.hypot(t.aim[0] - g[0].x, t.aim[2] - g[0].z) > gunReach()) return unable('OUT OF RANGE');
  if (nearOurs(c, t.aim)) return unable('DANGER CLOSE, UNABLE');
  mi.left--;
  r.shell = 'he';
  r.missions = left - MINE_COST;
  if (!r.free) c.help.barrage++;
  // no ranging round: the field lands where the grid puts it
  const err = t.source === 'fix' ? AIM_ERROR.fix / 2 : AIM_ERROR[t.source];
  const aim = ground(world, t.aim[0] + gauss(c.rand) * err, t.aim[2] + gauss(c.rand) * err);
  mi.fascam = { aim, target: t.source === 'fix' ? null : t.target, shot: false, next: c.time + SHOT_AFTER, due: c.time + SHOT_AFTER + FASCAM_FLIGHT };
  say(c, `FASCAM, GRID ${gridRef(aim[0], aim[2])}, OUT`);
  return true;
}

/** The FASCAM mission on its way, then each enemy unit's drive through the fields. */
export function stepMines(c: Combat, world: World) {
  const r = c.redleg, mi = r.mines;
  const f = mi.fascam;
  if (f) {
    if (!f.shot && c.time >= f.next) {
      f.shot = true;
      say(c, shotCall(c, f.target));
    }
    if (c.time >= f.due) {
      const grid = gridRef(f.aim[0], f.aim[2]);
      (world.mines ??= []).push({ x: f.aim[0], z: f.aim[2], r: FIELD_RADIUS, grid, laidAt: c.time });
      // the shells open in the air with a pop, no blast; the mines are too small to see
      for (let k = 0; k < 6; k++) {
        const a = c.rand() * Math.PI * 2, d = Math.sqrt(c.rand()) * FIELD_RADIUS;
        c.blasts.push({ kind: 'dust', p: [f.aim[0] + Math.sin(a) * d, f.aim[1] + 25 + c.rand() * 15, f.aim[2] + Math.cos(a) * d], age: 0, life: 1.2 });
      }
      say(c, `MINEFIELD LAID, GRID ${grid}, SELF-DESTRUCT 48 HOURS`);
      mi.fascam = null;
      r.readyAt = c.time + REST;
    }
  }
  const fields = minefields(world);
  if (!fields.length) return;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air) continue;
    const was = mi.last.get(u.id);
    mi.last.set(u.id, { x: u.x, z: u.z });
    if (!was) continue;
    const d = Math.hypot(u.x - was.x, u.z - was.z);
    if (d <= 0 || d > JUMP) continue;
    const mx = (u.x + was.x) / 2, mz = (u.z + was.z) / 2;
    const field = fields.find((m) => Math.hypot(mx - m.x, mz - m.z) < m.r);
    if (!field) continue;
    const foot = u.kind === 'infantry';
    const breached = mi.halt.has(u.group) ? BREACH : 1;
    if (c.rand() < (foot ? ADAM_CHANCE : MINE_CHANCE) * (d / 10) * breached) strike(c, u);
  }
}

/** A mine goes off under `u`: a tank loses its tracks, anything lighter is destroyed; its group halts. */
function strike(c: Combat, u: Unit) {
  const p: Vec3 = [u.x, u.y, u.z];
  c.blasts.push({ kind: 'hedp', p: [u.x, u.y + 0.5, u.z], age: 0, life: 0.5 });
  c.blasts.push({ kind: 'dust', p: [u.x, u.y + 1.5, u.z], age: 0, life: 2.5 });
  c.events.push({ sound: 'explosion', p });
  const co = c.coop;
  if (co?.role === 'host' && co.mates.some((m) => m.age < MATE_TIMEOUT)) co.fire.push({ k: 'mortar', p });
  if (armorOf(u.kind) === 'heavy') {
    if (!u.immobile) {
      u.immobile = true;
      u.hp = Math.min(u.hp, IMMOBILE_HP);
      if (c.lock === u.id) note(c, u.blind ? 'TARGET OUT OF ACTION' : 'TARGET IMMOBILIZED');
    }
  } else killUnit(c, u, 'arty');
  const mi = c.redleg.mines;
  if (!mi.halt.has(u.group)) mi.halt.set(u.group, c.time + MINE_HALT);
}
