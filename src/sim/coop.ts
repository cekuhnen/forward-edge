// Co-op: two players, two computers, one battle (PLAN.md section 15).
//
// Each player flies their own helicopter on their own computer and judges their own weapons'
// hits. The HOST runs the enemy: where the units are, what they see and whom they shoot at.
// Enemy fire aimed at the guest is not flown on the host: it goes to the guest's computer as
// an EnemyFire, and the guest plays it against its own helicopter (its own chaff, flares,
// jammers and damage), as if its own enemy had fired. The guest's hits on units go to the
// host, which applies them; deaths on the host go back to the guest.
//
// This file only holds the shared state on the Combat; the network is in src/net/.
//
// Pure simulation: no three.js, no DOM.

import type { Blast, CombatEvent, CombatSound, Missile, Round, Shell } from './combat';
import type { FrameId } from './airframe';
import type { Seeker } from './units';
import type { Vec3 } from './vec';
import type { SpanDrop, SpanHit } from './bridges';

/** What the enemy needs to know of a helicopter to see it and aim at it. */
export interface Body {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  pitch: number;
  roll: number;
  agl: number;
  crashed: boolean;
  /** Which helicopter (airframe.ts); the Apache when left out. */
  frame?: FrameId;
}

/** The other player's helicopter, as their computer last told us. */
export interface Mate {
  name: string;
  h: Body;
  /** Main rotor turning, 0 to 1 (for the model). */
  rotor: number;
  /** Line of sight from it to each unit (host: the enemy needs it to see the mate). */
  los: boolean[];
  losNext: number;
  radarJam: boolean;
  irJam: boolean;
  /** Our clock: chaff clouds hide it from radar until then; it fired its gun last at. */
  chaffUntil: number;
  firedAt: number;
  /** State of its aft avionics bay (the jammers), 0 to 2. */
  aft: number;
  /** The unit its laser is on (a Kiowa lasing for your Hellfires), or null. */
  laser: number | null;
  /** Seconds since its last report; it vanishes if this grows too long. */
  age: number;
}

/** Enemy fire at the other player, played on their computer against their helicopter. */
export type EnemyFire =
  | { k: 'round'; from: Vec3; sigma: number; harm?: number; dark?: boolean; mg?: boolean; aimV?: Vec3 }
  | { k: 'shell'; from: Vec3; aimV: Vec3; err: number }
  | { k: 'missile'; from: Vec3; seeker: Seeker }
  | { k: 'aaa'; from: Vec3; what: string }
  | { k: 'sound'; sound: CombatSound; p: Vec3 }
  | { k: 'alert'; text: string }
  | { k: 'post'; x: number; z: number }
  /** Our fix on a post that transmitted (postfix.ts): unit id, circle centre and radius. */
  | { k: 'fix'; id: number; x: number; z: number; r: number }
  /** A shell of the battery bursting (artillery.ts); `call`: the ranging shell, said on the radio; `air`: an air burst (19.3). */
  | { k: 'arty'; p: Vec3; call?: boolean; air?: boolean }
  /** A mortar bomb of ours bursting (mortars.ts), sound and all. */
  | { k: 'mortar'; p: Vec3 }
  /** The Hind answered the guest's missile `id` (section 23): it took a flare, here, or the break threw its aim off by `grow` metres more. */
  | { k: 'aam'; id: number; lure?: Vec3; grow?: number }
  /** A Hokum's laser is on the guest (PLAN.md section 33), and a Vikhr from Hokum `firer` leaving its tube at the guest: it flies on the guest's computer. */
  | { k: 'lase'; from: Vec3 }
  | { k: 'vikhr'; firer: number; from: Vec3 };

/**
 * Guest to host: one of the guest's air-to-air missiles leaving the rail at a Hind, so the Hind can
 * see it coming (section 23); `streak`: a Starstreak, which the Hind can only duck (section 32).
 */
export interface MateLaunch {
  id: number;
  target: number;
  from: Vec3;
  stinger?: 1;
  streak?: 1;
}

/** Host: a missile the guest fired at a Hind, as the host knows it: when it heard of it, and the Hind's answer so far. */
export interface MateAam extends MateLaunch {
  at: number;
  judged?: boolean;
  reactAt?: number;
  /** It took a flare: nothing more to answer. */
  gone?: boolean;
}

/** A hit by the guest's weapons on a unit: unit id, weapon, share of a full hit. */
/**
 * A guest's hit on a unit: id, weapon, share of its harm, and an effect on its own instead of harm:
 * 1 a round through a bunker's slit (pinUnit), 2 rounds on a tank's sights (wearSights).
 */
export type MateHit = [number, 'round' | 'rocket' | 'hellfire' | 'sidewinder' | 'flechette' | 'starstreak', number, (1 | 2)?];

export interface Coop {
  role: 'host' | 'guest';
  /** The other helicopter (two players: at most one). */
  mates: Mate[];
  /** Host: enemy fire to send to the guest. */
  fire: EnemyFire[];
  /** Guest: hits to send to the host. */
  hits: MateHit[];
  /** Guest: our air-to-air launches to send to the host, and the last number given one. */
  launches: MateLaunch[];
  launchNo: number;
  /** Host: the guest's air-to-air missiles in flight. */
  aams: MateAam[];
  /** Host: units that died this step, to send to the guest. */
  deaths: number[];
  /** Guest: our warheads' wear on bridge spans, to send to the host (bridges.ts). */
  spanHits: SpanHit[];
  /** Host: spans that fell, to send to the guest. */
  spanDrops: SpanDrop[];
  /** What the other computer is showing: its pilot's weapons and the enemy fire at them. */
  ghosts: Ghosts;
  /** Our weapon sounds this frame, for the other player to hear. */
  heard: CombatEvent[];
  /**
   * Guest: the host's guns firing now (unit id to 1 a long stream, 2 a burst, 3 both), and when each
   * big gun last fired a shell (our time): for the muzzle flashes only, as the host runs the enemy.
   */
  guns: Map<number, number>;
  gunShotAt: Map<number, number>;
}

/**
 * The other player's shots, missiles and bursts, and the enemy fire at them: drawn only. Each
 * computer judges the hits of what it flies itself (its own weapons, the fire aimed at it).
 */
export interface Ghosts {
  rounds: Round[];
  enemyRounds: Round[];
  shells: Shell[];
  missiles: Missile[];
  enemyMissiles: { p: Vec3; v: Vec3 }[];
  blasts: Blast[];
  /** Seconds since the last picture of the flying things. */
  age: number;
}

export function emptyGhosts(): Ghosts {
  return { rounds: [], enemyRounds: [], shells: [], missiles: [], enemyMissiles: [], blasts: [], age: 0 };
}

export function createCoop(role: 'host' | 'guest'): Coop {
  return { role, mates: [], fire: [], hits: [], launches: [], launchNo: 0, aams: [], deaths: [], spanHits: [], spanDrops: [], ghosts: emptyGhosts(), heard: [], guns: new Map(), gunShotAt: new Map() };
}

export function newMate(name: string, units: number): Mate {
  return {
    name,
    h: { x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, pitch: 0, roll: 0, agl: 0, crashed: false },
    rotor: 0,
    los: new Array(units).fill(false),
    losNext: 0,
    radarJam: false,
    irJam: false,
    chaffUntil: -99,
    firedAt: -99,
    aft: 0,
    laser: null,
    // nothing heard yet
    age: 99,
  };
}

/** A mate not heard from for this long is out of the battle (not yet flying, or the link is slow). */
export const MATE_TIMEOUT = 3;
