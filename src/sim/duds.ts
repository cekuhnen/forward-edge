// DPICM duds (PLAN.md 39.3): the real price of cluster shells. A few percent of the grenades
// don't go off and lie in the grass for years; the ground they fell on is a hazard to everyone.
//
// - Each ICM mission (the effect, not the HE ranging round) leaves a dud field where it fell: a
//   circle DUD_RADIUS across the aim. The flight's new ones are on `Redleg.duds`; the debrief
//   adds them to the sector's war (`War.duds`, with the war turn they fell in), and they stay on
//   the sector map for the rest of that war (a new sector starts clean).
// - In flight: the ground team never takes a position inside one (team.ts); landing inside one
//   (a forward rearm, a pickup) sets one off under you with DUD_LAND_CHANCE: the tail rotor or the
//   aft fuel tank damaged.
// - In the war turn: an attack into a zone with a dud field DUD_TURNS turns old or less goes in at
//   DUD_ATTACK of its strength, whoever makes it, our side too (war.ts settleWar).
// - No score docked: the cost lives in the war.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { SYS, SYSTEMS } from './damage';
import { terrainHeight, type World, type XZ } from './terrain';

/** A dud field in the war: where, how wide, and the war turn it fell in. */
export interface DudField {
  x: number;
  z: number;
  r: number;
  turn: number;
}

/** A field's radius, metres. */
export const DUD_RADIUS = 60;
/** War turns a field slows attacks into its zone, counting the turn it fell in. */
export const DUD_TURNS = 3;
/** An attack into such a zone goes in at this share of its strength. */
export const DUD_ATTACK = 0.85;
/** Landing inside a field: the chance one goes off under you. */
export const DUD_LAND_CHANCE = 0.3;

/** Every dud field on the ground this flight: the war's, and the ones this flight's ICM left. */
export function dudFields(c: Combat, world: World): { x: number; z: number; r: number }[] {
  return [...(world.war?.duds ?? []), ...c.redleg.duds.map(([x, z]) => ({ x, z, r: DUD_RADIUS }))];
}

/** An ICM mission's effect is coming down on `at`: its dud field, once a mission. */
export function noteDuds(c: Combat, at: XZ) {
  if (c.redleg.duds.some(([x, z]) => Math.hypot(x - at[0], z - at[1]) < DUD_RADIUS / 2)) return;
  c.redleg.duds.push([at[0], at[1]]);
}

/** Inside a field (the war's, or one left this flight)? */
export function inDuds(fields: { x: number; z: number; r: number }[], x: number, z: number, margin = 0): boolean {
  return fields.some((f) => Math.hypot(f.x - x, f.z - z) < f.r + margin);
}

/** You touched down at (x, z): inside a field, a dud may go off under you. True if one did. */
export function dudLanding(c: Combat, world: World, x: number, z: number): boolean {
  if (!inDuds(dudFields(c, world), x, z) || c.rand() >= DUD_LAND_CHANCE) return false;
  const i = c.rand() < 0.6 ? SYS.tailRotor : SYS.aftFuel;
  c.damage.systems[i] = Math.max(c.damage.systems[i], 1) as 0 | 1 | 2;
  c.damage.hits++;
  c.hitAt = c.time;
  c.alert = `DUD! ${SYSTEMS[i]} DAMAGED`;
  c.alertAt = c.time;
  const y = terrainHeight(world, x, z);
  c.events.push({ sound: 'explosion', p: [x, y, z] });
  c.blasts.push({ kind: 'hedp', p: [x, y + 0.3, z], age: 0, life: 0.4 });
  return true;
}

/** The fields still slowing attacks this war turn (`turn`: turns settled before this one). */
export function liveDuds(duds: DudField[] | undefined, turn: number): DudField[] {
  return (duds ?? []).filter((d) => turn - d.turn < DUD_TURNS);
}

/** The flight's new fields, as the war keeps them, fallen in war turn `turn`. */
export function dudsForWar(fresh: XZ[] | undefined, turn: number): DudField[] {
  return (fresh ?? []).map(([x, z]) => ({ x, z, r: DUD_RADIUS, turn }));
}
