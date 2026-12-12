// The helicopters you can fly: the AH-64A Apache and, in co-op, the OH-58D Kiowa Warrior
// (PLAN.md section 15). The flight model (flight.ts) reads its numbers from here.
//
// The Kiowa is a light scout: one engine, a third of the Apache's weight, slower flat out
// (about 120 kt against 160), but quicker to roll, pitch and turn, and much nimbler in the
// hover. Its sight sits in a ball on top of the mast, so it looks over a crest from lower
// down, and it is small: enemy eyes pick it up later. Tuning values are assumptions.
//
// Pure simulation: no three.js, no DOM.

import { DEG } from './math';

export type FrameId = 'apache' | 'kiowa';

export interface Airframe {
  id: FrameId;
  /** "AH-64A", "OH-58D". */
  name: string;
  /** Long name for the screens. */
  title: string;
  /** Maximum take-off weight, pounds: sets the rotor's thrust. */
  maxWeightLb: number;
  /** One engine: keys 1 and 2 both start and stop it, and losing it is losing all power. */
  engines: 1 | 2;
  /** Fuel tanks, gallons, full. */
  tanks: [number, number];
  /** Fuel burn against the Apache's two engines. */
  burn: number;
  /** Cyclic rates, degrees a second at full stick: realistic, then easy. */
  pitchRate: [number, number];
  rollRate: [number, number];
  /** Easy: turn rate at full bank, and the bank the stick holds. */
  easyTurn: number;
  easyBank: number;
  /** Tail rotor: turn rate per step of pedal. */
  pedalStep: number;
  /** Air drag along the body: sets the top speed. */
  drag: number;
  /** Retreating blade stall comes this many times sooner (realistic). */
  stallScale: number;
  /** Your eye (or the sight) above the skids, metres. */
  eye: number;
  /** How far enemy eyes pick it up, against the Apache. */
  seen: number;
}

export const APACHE: Airframe = {
  id: 'apache',
  name: 'AH-64A',
  title: 'AH-64A APACHE',
  maxWeightLb: 20890,
  engines: 2,
  tanks: [156, 218],
  burn: 1,
  pitchRate: [20, 14],
  rollRate: [45, 30],
  easyTurn: 24 * DEG,
  easyBank: 30 * DEG,
  pedalStep: 6 * DEG,
  drag: 5,
  stallScale: 1,
  eye: 2.4,
  seen: 1,
};

export const KIOWA: Airframe = {
  id: 'kiowa',
  name: 'OH-58D',
  title: 'OH-58D KIOWA WARRIOR',
  maxWeightLb: 5500,
  engines: 1,
  tanks: [56, 56],
  burn: 0.35,
  pitchRate: [27, 19],
  rollRate: [65, 42],
  easyTurn: 34 * DEG,
  easyBank: 35 * DEG,
  pedalStep: 9 * DEG,
  drag: 9,
  stallScale: 1.35,
  eye: 3.6,
  seen: 0.7,
};

export const FRAMES: Record<FrameId, Airframe> = { apache: APACHE, kiowa: KIOWA };

export function frameOf(id: FrameId | undefined): Airframe {
  return FRAMES[id ?? 'apache'];
}
