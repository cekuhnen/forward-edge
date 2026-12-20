// TAKE THE BRIDGE INTACT (PLAN.md 24.5): our attack crosses a river by the last bridge standing on
// that link, so the ground attack (troops.ts, 17.4) goes for the bridge itself: our column's
// objective is the far bank, just past the bridge's end.
//
// - Enemy sappers (a BTR and two engineer trucks) wait at the far end with the charges ready.
// - When our column is within ROLL_AT of the bridge, the enemy decides whether to blow it, as it
//   does falling back in the war (24.4 `BLOW_CHANCE` by line). If it does, the charges go off
//   CHARGE_TIME later unless both trucks are destroyed by then. Trucks destroyed before the roll:
//   nothing blows it.
// - A bridge down in front of the column (theirs or your own Hellfires) stops it at the near
//   bank: the attack fails. Down behind the lead, those still on the near bank are left there,
//   and the objective needs half of the column across.
// - Taken intact, the bridge stands in the war: our supply crosses it at once (24.3).
//
// Pure simulation: no three.js, no DOM.

import { bridgeDown, dropSpan } from './bridges';
import { spanFalls, type Combat } from './combat';
import { pointAt } from './drive';
import { theirEnd } from './mission';
import { CHARGE_TIME, sappersBridge } from './sappers';
import { spanCount, type World } from './terrain';
import type { Column } from './troops';
import type { UnitGroup, UnitKind } from './units';
import { BLOW_CHANCE, zoneAt, type WarMap } from './war';

/** The sappers at the far end: the trucks carry the charges. */
export const SEIZE_SAPPERS: UnitKind[] = ['btr', 'truck', 'truck'];
/** The enemy decides whether to blow the bridge when our column's lead is this near it, metres. */
export const ROLL_AT = 2000;
/** The column's objective: this far past the bridge's far end, metres. */
export const SEIZE_BEYOND = 150;
/** It waits for you longer than an ordinary attack does before moving out, seconds (troops.ts SET_OFF_LATE). */
export const SEIZE_LATE = 300;

/** The plan's part (troops.ts GroundPlan.seize): which bridge, the sappers' group, and the roll. */
export interface SeizePlan {
  bridge: number;
  /** THE BRIDGE NEAR BERGHEIM. */
  name: string;
  group: UnitGroup;
  /** Drawn with the orders: under the line's BLOW_CHANCE, they blow it. */
  roll: number;
}

/**
 * `waiting` for our column to come near; `clear` they won't blow it; `charging` the charges are
 * set; `stopped` the trucks were destroyed first; `blown` it went up.
 */
export type SeizeState = 'waiting' | 'clear' | 'charging' | 'stopped' | 'blown';

/** In flight, on our column (troops.ts Column.seize). */
export interface Seize {
  bridge: number;
  name: string;
  group: number;
  /** The sappers' unit ids. */
  ids: number[];
  roll: number;
  state: SeizeState;
  /** Seconds to the charges going off, while charging. */
  charge: number;
  /** Metres along the column's path of the bridge's near and far ends. */
  near: number;
  far: number;
  /** The bridge fell: column indices left on the near bank, if the lead was across. */
  held: Set<number> | null;
}

/**
 * The bridge our planned attack would take intact: the only one standing on the river link it
 * crosses (sappers.ts `sappersBridge`), its far end in the zone attacked and its near end there
 * too (a RIVER CROSSING zone sits on the river) or in our ground. -1: none.
 */
export function takeBridge(world: World, map: WarMap | undefined = world.war): number {
  const ours = map?.plan?.ours;
  const i = sappersBridge(world, map);
  if (!map || !ours || i < 0) return -1;
  const b = world.bridges![i];
  const s = theirEnd(world, i);
  const end = (k: number): [number, number] => [b.x + b.ux * s * k, b.z + b.uz * s * k];
  const near = zoneAt(map.layout, ...end(-b.half - 20)), far = zoneAt(map.layout, ...end(b.half + SEIZE_BEYOND));
  return far === ours.to && (near === ours.to || map.zones[near]?.owner === 'us') ? i : -1;
}

const say = (c: Combat, s: string) => c.troops.radio.push(s);

/** The engineer trucks are all destroyed. */
export const sappersDown = (c: Combat, z: Seize) => z.ids.every((id) => c.units[id].kind !== 'truck' || !c.units[id].alive);

/** The bridge is down: in front of the lead, the attack stops; behind it, the rest wait on the near bank. */
function cut(c: Combat, v: Column, z: Seize) {
  z.held = new Set();
  if (v.s < z.far) {
    v.state = 'failed';
    say(c, `${v.callsign}: THE BRIDGE IS DOWN. WE CAN'T CROSS`);
    return;
  }
  v.ids.forEach((_, i) => {
    if (v.s - i * v.gap < z.far) z.held!.add(i);
  });
  if (z.held.size) say(c, `${v.callsign}: BRIDGE DOWN BEHIND US. ${z.held.size} LEFT ON THE NEAR BANK`);
}

/** The charges go off: the middle span falls, with whatever is on it. */
function blow(c: Combat, world: World, z: Seize) {
  z.state = 'blown';
  const b = world.bridges![z.bridge];
  const span = Math.floor(spanCount(b) / 2);
  if (dropSpan(world, z.bridge, span)) spanFalls(c, world, { bridge: z.bridge, span });
}

/**
 * The bridge's part of the column's step (troops.ts stepColumn), before it moves: the roll, the
 * charges, and a bridge down. May set the column `failed`.
 */
export function stepSeize(c: Combat, world: World, v: Column, dt: number) {
  const z = v.seize;
  if (!z || v.state === 'failed' || v.state === 'arrived') return;
  const b = world.bridges![z.bridge];
  if (!z.held && bridgeDown(b)) {
    cut(c, v, z);
    return;
  }
  if (z.state === 'charging') {
    if (sappersDown(c, z)) {
      z.state = 'stopped';
      say(c, `${v.callsign}: SAPPERS DOWN. THE BRIDGE STANDS`);
      return;
    }
    z.charge -= dt;
    if (z.charge > 0) return;
    blow(c, world, z);
    say(c, `${v.callsign}: THEY BLEW THE BRIDGE`);
    cut(c, v, z);
    return;
  }
  if (z.state !== 'waiting' || v.state === 'wait') return;
  const lead = pointAt(v.path, v.s);
  if (Math.hypot(lead.x - b.x, lead.z - b.z) > ROLL_AT) return;
  if (sappersDown(c, z)) {
    z.state = 'stopped';
    say(c, `${v.callsign}: NOBODY LEFT TO BLOW THE BRIDGE. GOING FOR IT`);
  } else if (z.roll < BLOW_CHANCE[c.line]) {
    z.state = 'charging';
    z.charge = CHARGE_TIME;
    say(c, `${v.callsign}: THEY'RE WIRING THE BRIDGE. HIT THE TRUCKS AT THE FAR END`);
  } else {
    z.state = 'clear';
    say(c, `${v.callsign}: THEY'RE NOT BLOWING IT. PUSHING ON`);
  }
}

/** On arrival: half of the column across, if the bridge fell behind the lead. */
export function enoughAcross(c: Combat, v: Column): boolean {
  const held = v.seize?.held;
  if (!held?.size) return true;
  const across = v.ids.filter((id, i) => c.units[id].alive && !held.has(i)).length;
  return across >= Math.ceil(v.ids.length / 2);
}
