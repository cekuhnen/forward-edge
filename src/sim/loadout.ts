// Arming: what hangs on the wings, how much it weighs, and what that gives the stores panel.
//
// Four wing stations, numbered 1 to 4 from the left outboard to the right outboard as on the
// real aircraft, each take a Hellfire quad, a 19-rocket pod, a 7-rocket pod or a Starstreak
// launcher, each its own (PLAN.md section 29): the arming screen loads them in pairs unless told
// otherwise. The wingtips, both alike, take a Sidewinder each, or in the modern cockpit two
// Stingers or one Starstreak each.
// Calibration from the reference video: 20,231 lb with 1,200 rounds, 374 gallons, 30 chaff,
// 30 flares, 8 Hellfires, 38 rockets and 2 Sidewinders; two full 19-rocket pods are 1,040 lb.
// The other item weights are assumptions.

import type { Stores, Weapon } from './combat';
import { FUEL_LB_PER_GAL } from './flight';

/**
 * `hellfire`: four laser Hellfires (AGM-114K, the 114A in the 1989 cockpit). `longbow`: four
 * radar Hellfires (AGM-114L), fire and forget, modern cockpit only, scarce (PLAN.md section 30).
 * `starstreak`: a launcher of six Starstreaks (PLAN.md section 26, modern cockpit only).
 */
export type Pod = 'hellfire' | 'longbow' | 'rockets19' | 'rockets7' | 'starstreak' | 'empty';

/**
 * A rocket pod pair's warheads: all high explosive (M151), all flechette (M255A1), or the 19-tube
 * pod's zones split, 12 tubes of one and 7 of the other. The 7-tube pod has no zones: one or the other.
 */
export type RocketMix = 'he' | 'he12' | 'fl12' | 'fl';

/** What both wingtips carry: a Sidewinder, two Stingers or two Starstreaks each, or nothing. */
export type Tip = 'aim9' | 'stinger' | 'starstreak' | 'empty';

/** Four of a kind, one per wing station, 1 to 4 from left outboard to right outboard. */
export type Stations<T> = [T, T, T, T];

export interface Loadout {
  pylons: Stations<Pod>;
  /** The warheads in each station's rocket pod (ignored for Hellfires or nothing). */
  mixes: Stations<RocketMix>;
  tips: Tip;
  rounds: number;
  /** Gallons, both tanks. */
  fuel: number;
  chaff: number;
  flares: number;
}

export const POD_NAMES: Record<Pod, string> = { hellfire: '4 HELLFIRE', longbow: '4 LONGBOW', rockets19: '19 ROCKETS', rockets7: '7 ROCKETS', starstreak: '6 STARSTREAK', empty: 'EMPTY' };
export const PODS: Pod[] = ['hellfire', 'longbow', 'rockets19', 'rockets7', 'starstreak', 'empty'];
/** The pods without the Longbow and the Starstreak, for the 1989 cockpit. */
export const PODS_1989: Pod[] = PODS.filter((p) => p !== 'starstreak' && p !== 'longbow');
/** Either kind of Hellfire quad. */
export const isHellfirePod = (p: Pod) => p === 'hellfire' || p === 'longbow';
/** Starstreaks in one pylon's launcher, and on one wingtip. */
export const STARSTREAK_POD = 6;
/** Two a tip on a two-round launcher, like the Stingers. */
export const STARSTREAK_TIP = 2;
/** Stingers on one wingtip's launcher (two-round, as on the air-to-air Stinger installation). */
export const STINGER_TIP = 2;
export const TIP_NAMES: Record<Tip, string> = { aim9: 'AIM-9L', stinger: '4 STINGER', starstreak: '4 STARSTREAK', empty: 'EMPTY' };
/** What the wingtips take in each cockpit: the 1989 one only Sidewinders. */
export const TIPS: Tip[] = ['aim9', 'stinger', 'starstreak', 'empty'];
export const TIPS_1989: Tip[] = ['aim9', 'empty'];
/** The station on the other wing from station i: 1 and 4, 2 and 3. */
export const mirrorOf = (i: number) => 3 - i;
/** Which side a station is on, and whether it is the outboard or inboard one. */
export const SIDE_OF = (i: number): -1 | 1 => (i < 2 ? -1 : 1);
export const SLOT_OF = (i: number): 'outer' | 'inner' => (i === 0 || i === 3 ? 'outer' : 'inner');

/** One station's load, pounds. */
/** A Longbow is about 8 lb heavier than a laser Hellfire (49 kg against 45). */
const POD_LB: Record<Pod, number> = { hellfire: 470, longbow: 500, rockets19: 520, rockets7: 230, starstreak: 330, empty: 0 };
/** One wingtip's load, pounds: a Sidewinder on its rail, a two-round Stinger launcher, a two-round Starstreak launcher. */
const TIP_LB: Record<Tip, number> = { aim9: 190, stinger: 95, starstreak: 115, empty: 0 };
/** Missiles on one wingtip. */
const TIP_COUNT: Record<Tip, number> = { aim9: 1, stinger: STINGER_TIP, starstreak: STARSTREAK_TIP, empty: 0 };
const ROUND_LB = 0.75;
const CARTRIDGE_LB = 1;

export const MAX_ROUNDS = 1200;
export const MAX_FUEL = 374;
export const TANKS: [number, number] = [156, 218];
/** Each of chaff and flares; the default load stays 30, more costs weight. */
export const MAX_CARTRIDGES = 60;
/** Maximum take-off weight, Western Europe, temperate day. */
export const MAX_WEIGHT = 20890;

/** Warm air carries less: 40 lb off the maximum per degree above 50 F, so on a hot day
 * the full load no longer gets off the ground and something has to stay behind. */
export function maxWeight(tempF: number): number {
  return MAX_WEIGHT - Math.max(0, Math.round(tempF - 50)) * 40;
}

export const DEFAULT_LOADOUT: Readonly<Loadout> = {
  pylons: ['rockets19', 'hellfire', 'hellfire', 'rockets19'], mixes: ['he', 'he', 'he', 'he'], tips: 'aim9', rounds: 1200, fuel: 374, chaff: 30, flares: 30,
};

/** A copy that shares no arrays with the one it came from: change it freely. */
export function copyLoadout(l: Readonly<Loadout>, change: Partial<Loadout> = {}): Loadout {
  const c = { ...l, ...change };
  return { ...c, pylons: [...c.pylons] as Stations<Pod>, mixes: [...c.mixes] as Stations<RocketMix> };
}

/** The same load on both stations of each pair: outboard on 1 and 4, inboard on 2 and 3. */
export function paired(outer: Pod, inner: Pod, change: Partial<Loadout> = {}): Loadout {
  return copyLoadout(DEFAULT_LOADOUT, { pylons: [outer, inner, inner, outer], ...change });
}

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
  return l.pylons.reduce((a, p) => a + POD_LB[p], 0) + 2 * TIP_LB[l.tips] + l.rounds * ROUND_LB + (l.chaff + l.flares) * CARTRIDGE_LB;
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
  const sum = (f: (p: Pod, i: number) => number) => l.pylons.reduce((a, p, i) => a + f(p, i), 0);
  // the Stingers share the air-to-air store with the Sidewinders: the tips carry one or the other
  const tip = 2 * TIP_COUNT[l.tips];
  return {
    sidewinder: l.tips === 'aim9' || l.tips === 'stinger' ? tip : 0,
    starstreak: (l.tips === 'starstreak' ? tip : 0) + sum((p) => (p === 'starstreak' ? STARSTREAK_POD : 0)),
    rockets: sum((p) => (p === 'rockets19' ? 19 : p === 'rockets7' ? 7 : 0)),
    flechette: sum((p, i) => flechettesIn(p, l.mixes[i])),
    hellfire: sum((p) => (isHellfirePod(p) ? 4 : 0)),
    longbow: sum((p) => (p === 'longbow' ? 4 : 0)),
    cannon: l.rounds,
    chaff: l.chaff,
    flares: l.flares,
  };
}

// ---------------------------------------------------------------- the Kiowa Warrior (co-op)
//
// Two stations on a pylon either side of the cabin. The .50 calibre gun pod hangs on the left
// only; the 7-rocket pod (high explosive or flechette: the M260 has no zones to split, PLAN.md
// section 25), a pair of Hellfires or a pair of Stingers (air to air, the Sidewinder's job) on either. One tank. The Kiowa has little power to spare: on a hot day the full load
// stays on the ground. Weights are assumptions near the real ones.

export type KiowaPod = 'gun' | 'rockets7' | 'flechette7' | 'hellfire' | 'stinger' | 'empty';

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

/** What leaves from a wing: each missile kind, and the rockets by warhead. */
export type LaunchKey = 'hellfire' | 'longbow' | 'starstreak' | 'sidewinder' | 'he' | 'flechette';

/**
 * The weapons that hang on one wing only, and which (-1 left, 1 right): they leave from that side
 * instead of taking turns, and a rocket pair comes off the one pod.
 */
export function oneSided(l: AnyLoadout): Partial<Record<LaunchKey, -1 | 1>> {
  const at: [-1 | 1, LaunchKey][] = [];
  const pod = (side: -1 | 1, p: Pod | KiowaPod, mix: RocketMix = 'he') => {
    if (p === 'hellfire' || p === 'longbow' || p === 'starstreak') at.push([side, p]);
    else if (p === 'stinger') at.push([side, 'sidewinder']);
    else if (p === 'flechette7') at.push([side, 'flechette']);
    else if (p === 'rockets7' || p === 'rockets19') {
      const fl = flechettesIn(p, mix), tubes = p === 'rockets19' ? 19 : 7;
      if (fl > 0) at.push([side, 'flechette']);
      if (fl < tubes) at.push([side, 'he']);
    }
  };
  if (isKiowa(l)) {
    pod(-1, l.left);
    pod(1, l.right);
  } else {
    l.pylons.forEach((p, i) => pod(SIDE_OF(i), p, l.mixes[i]));
    if (l.tips !== 'empty') for (const side of [-1, 1] as const) at.push([side, l.tips === 'starstreak' ? 'starstreak' : 'sidewinder']);
  }
  const out: Partial<Record<LaunchKey, -1 | 1>> = {};
  for (const k of new Set(at.map(([, k]) => k))) {
    const sides = new Set(at.filter(([, kk]) => kk === k).map(([s]) => s));
    if (sides.size === 1) out[k] = [...sides][0];
  }
  return out;
}

/** The air-to-air missiles aboard are Stingers: always on the Kiowa, on the Apache's tips if chosen. */
export function stingersAboard(l: AnyLoadout): boolean {
  return isKiowa(l) ? true : l.tips === 'stinger';
}

export function isKiowa(l: AnyLoadout): l is KiowaLoadout {
  return (l as KiowaLoadout).frame === 'kiowa';
}

export const KIOWA_POD_NAMES: Record<KiowaPod, string> = { gun: '.50 CAL GUN', rockets7: '7 HE ROCKETS', flechette7: '7 FLECHETTES', hellfire: '2 HELLFIRE', stinger: '2 STINGER', empty: 'EMPTY' };
/** What each side can take: the gun on the left only. */
export const KIOWA_PODS: Record<'left' | 'right', KiowaPod[]> = {
  left: ['gun', 'rockets7', 'flechette7', 'hellfire', 'stinger', 'empty'],
  right: ['rockets7', 'flechette7', 'hellfire', 'stinger', 'empty'],
};
const KIOWA_POD_LB: Record<KiowaPod, number> = { gun: 110, rockets7: 230, flechette7: 230, hellfire: 240, stinger: 110, empty: 0 };
const ROUND50_LB = 0.27;
/** Empty Kiowa Warrior with its two crew. */
const KIOWA_EMPTY = 4100;
export const KIOWA_MAX_ROUNDS = 500;
export const KIOWA_MAX_FUEL = 112;
export const KIOWA_MAX_CARTRIDGES = 30;
const KIOWA_MAX_WEIGHT = 5500;

export const DEFAULT_KIOWA: KiowaLoadout = { frame: 'kiowa', left: 'gun', right: 'rockets7', rounds: 500, fuel: 112, chaff: 0, flares: 30 };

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
    rockets: n('rockets7', 7) + n('flechette7', 7),
    flechette: n('flechette7', 7),
    starstreak: 0,
    hellfire: n('hellfire', 2),
    longbow: 0,
    sidewinder: n('stinger', 2),
    chaff: l.chaff,
    flares: l.flares,
  };
}

// ---------------------------------------------------------------- what is left on each station

/** One station as the weapons page draws it: which side, what hangs there, and how much is left of it. */
export interface StationLoad {
  /** -1 left, 1 right. */
  side: -1 | 1;
  /** Apache: tip, outer or inner; Kiowa: its one station a side. */
  slot: 'tip' | 'outer' | 'inner' | 'station';
  kind: 'aim9' | 'stinger' | 'starstreak' | 'hellfire' | 'longbow' | 'rockets19' | 'rockets7' | 'flechette7' | 'gun' | 'empty';
  /** Left now, and when loaded. */
  count: number;
  full: number;
  /** The weapon it fires, for lighting the selected one; null when empty. */
  weapon: Weapon | null;
}

const WEAPON_OF: Record<StationLoad['kind'], Weapon | null> = {
  aim9: 'sidewinder', stinger: 'sidewinder', starstreak: 'starstreak', hellfire: 'hellfire', longbow: 'hellfire', rockets19: 'rockets', rockets7: 'rockets', flechette7: 'rockets', gun: 'cannon', empty: null,
};

/**
 * Every station, left to right, with what is left on it. The stores are pooled by weapon, so the
 * split is a fair guess: the stations fired from first (tips, then outboard, then inboard) empty
 * first, and the two sides of a pair share what is left, the left one taking the odd one.
 */
export function stationLoads(l: AnyLoadout, st: Stores): StationLoad[] {
  const at = (side: -1 | 1, slot: StationLoad['slot'], kind: StationLoad['kind'], full: number): StationLoad => ({ side, slot, kind, count: 0, full, weapon: WEAPON_OF[kind] });
  let stations: StationLoad[];
  /** Pairs in the order they are kept longest: what is left goes to them first. */
  let keep: StationLoad[][];
  /** What each station's kind draws on, and how many that pool holds. */
  let pools: [StationLoad['kind'][], number][];
  if (isKiowa(l)) {
    const kiowa = (p: KiowaPod): [StationLoad['kind'], number] =>
      p === 'gun' ? ['gun', l.rounds] : p === 'rockets7' || p === 'flechette7' ? [p, 7] : p === 'hellfire' ? ['hellfire', 2] : p === 'stinger' ? ['stinger', 2] : ['empty', 0];
    const left = at(-1, 'station', ...kiowa(l.left)), right = at(1, 'station', ...kiowa(l.right));
    stations = [left, right];
    keep = [[left, right]];
    pools = [[['gun'], st.cannon], [['rockets7'], st.rockets - st.flechette], [['flechette7'], st.flechette], [['hellfire'], st.hellfire], [['stinger'], st.sidewinder]];
  } else {
    const pod = (p: Pod): [StationLoad['kind'], number] =>
      isHellfirePod(p) ? [p, 4] : p === 'rockets19' ? ['rockets19', 19] : p === 'rockets7' ? ['rockets7', 7] : p === 'starstreak' ? ['starstreak', STARSTREAK_POD] : ['empty', 0];
    const tip: [StationLoad['kind'], number] = [l.tips, TIP_COUNT[l.tips]];
    const [lo, li, ri, ro] = l.pylons.map((p, i) => at(SIDE_OF(i), SLOT_OF(i), ...pod(p)));
    const lt = at(-1, 'tip', ...tip), rt = at(1, 'tip', ...tip);
    stations = [lt, lo, li, ri, ro, rt];
    keep = [[li, ri], [lo, ro], [lt, rt]];
    pools = [[['aim9', 'stinger'], st.sidewinder], [['starstreak'], st.starstreak], [['hellfire'], st.hellfire - st.longbow], [['longbow'], st.longbow], [['rockets19', 'rockets7'], st.rockets]];
  }
  for (const [kinds, total] of pools) {
    let n = total;
    for (const group of keep) {
      const on = group.filter((s) => kinds.includes(s.kind));
      const cap = on.reduce((a, s) => a + s.full, 0);
      let take = Math.min(cap, n);
      n -= take;
      // shared out a round at a time, so the two sides stay even
      while (take > 0) {
        for (const s of on) {
          if (take > 0 && s.count < s.full) {
            s.count++;
            take--;
          }
        }
      }
    }
  }
  return stations;
}

