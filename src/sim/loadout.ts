// Arming: what hangs on the wings, how much it weighs, and what that gives the stores panel.
//
// Four inner wing stations take Hellfire quads, 19-rocket pods or 7-rocket pods, loaded in
// mirrored pairs (inboard pair, outboard pair). Wingtips take Sidewinders only.
// Calibration from the reference video: 20,231 lb with 1,200 rounds, 374 gallons, 30 chaff,
// 30 flares, 8 Hellfires, 38 rockets and 2 Sidewinders; two full 19-rocket pods are 1,040 lb.
// The other item weights are assumptions.

import type { Stores } from './combat';
import { FUEL_LB_PER_GAL } from './flight';

export type Pod = 'hellfire' | 'rockets19' | 'rockets7' | 'empty';

/**
 * A rocket pod pair's warheads: all high explosive (M151), all flechette (M255A1), or the 19-tube
 * pod's zones split, 12 tubes of one and 7 of the other. The 7-tube pod has no zones: one or the other.
 */
export type RocketMix = 'he' | 'he12' | 'fl12' | 'fl';

export interface Loadout {
  inner: Pod;
  outer: Pod;
  /** The warheads in each pair's rocket pods (ignored for Hellfires or nothing). */
  innerMix: RocketMix;
  outerMix: RocketMix;
  sidewinders: boolean;
  rounds: number;
  /** Gallons, both tanks. */
  fuel: number;
  chaff: number;
  flares: number;
}

export const POD_NAMES: Record<Pod, string> = { hellfire: '4 HELLFIRE', rockets19: '19 ROCKETS', rockets7: '7 ROCKETS', empty: 'EMPTY' };
export const PODS: Pod[] = ['hellfire', 'rockets19', 'rockets7', 'empty'];

/** One station's load, pounds. */
const POD_LB: Record<Pod, number> = { hellfire: 470, rockets19: 520, rockets7: 230, empty: 0 };
const SIDEWINDER_LB = 190;
const ROUND_LB = 0.75;
const CARTRIDGE_LB = 1;

export const MAX_ROUNDS = 1200;
export const MAX_FUEL = 374;
export const TANKS: [number, number] = [156, 218];
export const MAX_CARTRIDGES = 30;
/** Maximum take-off weight, Western Europe, temperate day. */
export const MAX_WEIGHT = 20890;

/** Warm air carries less: 40 lb off the maximum per degree above 50 F, so on a hot day
 * the full load no longer gets off the ground and something has to stay behind. */
export function maxWeight(tempF: number): number {
  return MAX_WEIGHT - Math.max(0, Math.round(tempF - 50)) * 40;
}

export const DEFAULT_LOADOUT: Loadout = { inner: 'hellfire', outer: 'rockets19', innerMix: 'he', outerMix: 'he', sidewinders: true, rounds: 1200, fuel: 374, chaff: 30, flares: 30 };

/** The warhead mixes a pod can take, in the order the arming screen steps through them. */
export function mixesFor(p: Pod): RocketMix[] {
  return p === 'rockets19' ? ['he', 'he12', 'fl12', 'fl'] : p === 'rockets7' ? ['he', 'fl'] : ['he'];
}

/** A mix the pod can take: a split asked of a 7-tube pod goes to its main warhead. */
export function fitMix(p: Pod, m: RocketMix): RocketMix {
  if (mixesFor(p).includes(m)) return m;
  return m === 'fl12' || m === 'fl' ? (p === 'rockets7' ? 'fl' : 'he') : 'he';
}

/** Flechette rockets in one pod. */
export function flechettesIn(p: Pod, m: RocketMix): number {
  const tubes = p === 'rockets19' ? 19 : p === 'rockets7' ? 7 : 0;
  const mix = fitMix(p, m);
  return mix === 'fl' ? tubes : mix === 'fl12' ? 12 : mix === 'he12' ? 7 : 0;
}

/** How the arming screen names a pod's mix: "19 HE", "12 HE 7 FLE", "7 FLE". */
export function mixName(p: Pod, m: RocketMix): string {
  const tubes = p === 'rockets19' ? 19 : p === 'rockets7' ? 7 : 0;
  const fl = flechettesIn(p, m), he = tubes - fl;
  if (!tubes) return '';
  if (!fl) return `${he} HE`;
  if (!he) return `${fl} FLE`;
  return fitMix(p, m) === 'he12' ? `${he} HE ${fl} FLE` : `${fl} FLE ${he} HE`;
}

function storesWeight(l: Loadout): number {
  return 2 * (POD_LB[l.inner] + POD_LB[l.outer]) + (l.sidewinders ? 2 * SIDEWINDER_LB : 0) + l.rounds * ROUND_LB + (l.chaff + l.flares) * CARTRIDGE_LB;
}

/** Empty airframe with crew, calibrated so the video's loadout weighs 20,231 lb. */
export const EMPTY_WEIGHT = 20231 - storesWeight(DEFAULT_LOADOUT) - DEFAULT_LOADOUT.fuel * FUEL_LB_PER_GAL;

export function loadoutWeight(l: AnyLoadout): number {
  return Math.round(dryWeight(l) + l.fuel * FUEL_LB_PER_GAL);
}

/** Everything except fuel, for the flight model. */
export function dryWeight(l: AnyLoadout): number {
  if (isKiowa(l)) return KIOWA_EMPTY + kiowaStoresWeight(l);
  return EMPTY_WEIGHT + storesWeight(l);
}

/** Fuel split between the forward and aft tank, filling both in proportion. */
export function fuelTanks(l: AnyLoadout): [number, number] {
  if (isKiowa(l)) return [l.fuel / 2, l.fuel / 2];
  const k = l.fuel / MAX_FUEL;
  return [TANKS[0] * k, TANKS[1] * k];
}

export function storesFor(l: AnyLoadout): Stores {
  if (isKiowa(l)) return kiowaStores(l);
  const count = (p: Pod, what: 'hellfire' | 'rockets') =>
    what === 'hellfire' ? (p === 'hellfire' ? 4 : 0) : p === 'rockets19' ? 19 : p === 'rockets7' ? 7 : 0;
  return {
    sidewinder: l.sidewinders ? 2 : 0,
    rockets: 2 * (count(l.inner, 'rockets') + count(l.outer, 'rockets')),
    flechette: 2 * (flechettesIn(l.inner, l.innerMix) + flechettesIn(l.outer, l.outerMix)),
    hellfire: 2 * (count(l.inner, 'hellfire') + count(l.outer, 'hellfire')),
    cannon: l.rounds,
    chaff: l.chaff,
    flares: l.flares,
  };
}

// ---------------------------------------------------------------- the Kiowa Warrior (co-op)
//
// Two stations on a pylon either side of the cabin. The .50 calibre gun pod hangs on the left
// only; the 7-rocket pod, a pair of Hellfires or a pair of Stingers (air to air, the Sidewinder's
// job) on either. One tank. The Kiowa has little power to spare: on a hot day the full load
// stays on the ground. Weights are assumptions near the real ones.

export type KiowaPod = 'gun' | 'rockets7' | 'hellfire' | 'stinger' | 'empty';

export interface KiowaLoadout {
  frame: 'kiowa';
  left: KiowaPod;
  right: KiowaPod;
  /** .50 calibre rounds (with the gun pod). */
  rounds: number;
  fuel: number;
  chaff: number;
  flares: number;
}

export type AnyLoadout = Loadout | KiowaLoadout;

export function isKiowa(l: AnyLoadout): l is KiowaLoadout {
  return (l as KiowaLoadout).frame === 'kiowa';
}

export const KIOWA_POD_NAMES: Record<KiowaPod, string> = { gun: '.50 CAL GUN', rockets7: '7 ROCKETS', hellfire: '2 HELLFIRE', stinger: '2 STINGER', empty: 'EMPTY' };
/** What each side can take: the gun on the left only. */
export const KIOWA_PODS: Record<'left' | 'right', KiowaPod[]> = {
  left: ['gun', 'rockets7', 'hellfire', 'stinger', 'empty'],
  right: ['rockets7', 'hellfire', 'stinger', 'empty'],
};
const KIOWA_POD_LB: Record<KiowaPod, number> = { gun: 110, rockets7: 230, hellfire: 240, stinger: 110, empty: 0 };
const ROUND50_LB = 0.27;
/** Empty Kiowa Warrior with its two crew. */
const KIOWA_EMPTY = 4100;
export const KIOWA_MAX_ROUNDS = 500;
export const KIOWA_MAX_FUEL = 112;
export const KIOWA_MAX_CARTRIDGES = 15;
const KIOWA_MAX_WEIGHT = 5500;

export const DEFAULT_KIOWA: KiowaLoadout = { frame: 'kiowa', left: 'gun', right: 'rockets7', rounds: 500, fuel: 112, chaff: 0, flares: 15 };

/** The Kiowa's limit: 11 lb off per degree above 50 F. */
export function kiowaMaxWeight(tempF: number): number {
  return KIOWA_MAX_WEIGHT - Math.max(0, Math.round(tempF - 50)) * 11;
}

/** The limit for this load's helicopter. */
export function maxWeightFor(l: AnyLoadout, tempF: number): number {
  return isKiowa(l) ? kiowaMaxWeight(tempF) : maxWeight(tempF);
}

function kiowaStoresWeight(l: KiowaLoadout): number {
  const gun = l.left === 'gun' || l.right === 'gun';
  return KIOWA_POD_LB[l.left] + KIOWA_POD_LB[l.right] + (gun ? l.rounds * ROUND50_LB : 0) + (l.chaff + l.flares) * CARTRIDGE_LB;
}

function kiowaStores(l: KiowaLoadout): Stores {
  const n = (p: KiowaPod, k: number) => (l.left === p ? k : 0) + (l.right === p ? k : 0);
  return {
    cannon: l.left === 'gun' || l.right === 'gun' ? l.rounds : 0,
    rockets: n('rockets7', 7),
    flechette: 0,
    hellfire: n('hellfire', 2),
    sidewinder: n('stinger', 2),
    chaff: l.chaff,
    flares: l.flares,
  };
}
