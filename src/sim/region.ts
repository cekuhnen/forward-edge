// Regions: where the war is fought. Each has its own country (colours and what grows there),
// enemy, climate and unit. The current region is a module setting, like the sector size:
// set it before generating the world, the units and the mission.
//
// Middle East (ours, after the manual's outline): desert with dry wadis, one river with a green
// irrigated belt along it, flat-roofed villages, armour and modern air defence, some Hinds,
// hot days that cut what the helicopter can lift.
//
// Southeast Asia: jungle over the lowland and up the slopes, rice paddies along the rivers,
// mist and haze most days. The enemy is light and hidden: infantry, bunkers and gun pits under
// the trees, 23 and 57 mm guns (the 57s aimed by eye in the 3rd line), no helicopters.
//
// Central America: rough volcanic highlands, more and higher ranges, woods on the slopes and
// farms in the valleys, red-tiled villages. Guerrillas in camps and on the trails, few vehicles,
// but their shoulder-fired missiles are newer and better than elsewhere.

import type { EnemyLine } from './mission';
import type { UnitKind } from './units';

export type RegionId = 'europe' | 'mideast' | 'seasia' | 'camerica';
/**
 * What grows: farmland and woods, desert with a watered belt, jungle with paddies along the
 * rivers, or highland forest with farms anywhere in the valleys.
 */
export type Land = 'temperate' | 'desert' | 'jungle' | 'highland';

/** How mountainous: noise level above which ranges rise (lower is more), and peak height (m). */
export interface Relief {
  ranges: number;
  peak: number;
}
export const NORMAL_RELIEF: Relief = { ranges: 0.43, peak: 640 };

export interface Theme {
  label: string;
  kinds: UnitKind[];
}

/** A model drawn in place of the standard one for a unit kind. */
export type Variant = 't62' | 'bmp1' | 'btr152' | 'zpu4' | 'zu23' | 'logBunker' | 'sandbagBunker' | 'pickup';

/** How a unit kind is fielded in a region, where it differs from the standard. */
export interface Kit {
  name?: string;
  /** Its job, for the intelligence briefing. */
  role?: string;
  model?: Variant;
  /** A towed gun with no radar: it aims by eye. */
  optical?: boolean;
}

export interface RegionInfo {
  id: RegionId;
  /** As on the orders, e.g. "WESTERN EUROPE". */
  name: string;
  /** "the Middle East", for sentences. */
  place: string;
  unit: string;
  /** Temperature range by day, degrees F (night is 8 F cooler). */
  temp: [number, number];
  land: Land;
  /** Chance of each weather on a real-weather day: clear, hazy, mist, gusty (adding to 1). */
  skies: [number, number, number, number];
  /** Enemy lines whose 57 mm guns have no radar and aim by eye. */
  opticalGuns: EnemyLine[];
  /** Infantry carry the newer shoulder-fired missile: better seeker, longer reach, more rounds. */
  newMissiles?: boolean;
  relief?: Relief;
  /** Enemy groups, cycled through to fill the sector. */
  themes: Theme[];
  /** Hinds per six groups. */
  hinds: number;
  /** The enemy's equipment where it differs from the standard (Western Europe's). */
  kit: Partial<Record<UnitKind, Kit>>;
  /** Vehicle paint, main and dark, where not olive drab. */
  paint?: [string, string];
}

export const REGIONS: Record<RegionId, RegionInfo> = {
  europe: {
    id: 'europe', name: 'WESTERN EUROPE', place: 'Western Europe', unit: '3RD ARMORED DIVISION',
    temp: [38, 78], land: 'temperate', hinds: 2, skies: [0.4, 0.25, 0.15, 0.2], opticalGuns: [], kit: {},
    themes: [
      { label: 'ARMOR', kinds: ['tank', 'tank', 'tank', 'bmp', 'bmp'] },
      { label: 'AIR DEFENSE', kinds: ['zsu', 's60', 'sa9', 'truck', 'btr'] },
      { label: 'INFANTRY', kinds: ['infantry', 'infantry', 'bunker', 'truck', 'truck'] },
      { label: 'ARMOR', kinds: ['tank', 'tank', 'btr', 'btr', 'zsu'] },
      { label: 'SUPPLY', kinds: ['truck', 'truck', 'truck', 'btr', 'infantry'] },
      { label: 'BUNKERS', kinds: ['bunker', 'bunker', 'infantry', 'sa9', 's60'] },
    ],
  },
  mideast: {
    id: 'mideast', name: 'MIDDLE EAST', place: 'the Middle East', unit: '101ST AIRBORNE DIVISION',
    temp: [70, 108], land: 'desert', hinds: 1, skies: [0.55, 0.25, 0.05, 0.15], opticalGuns: [],
    // older export armour in desert paint
    paint: ['#9a8656', '#6c5c3a'],
    kit: {
      tank: { name: 'T-62 TANK', model: 't62' },
      bmp: { name: 'BMP-1 APC', model: 'bmp1' },
      btr: { name: 'BTR-60 APC' },
      bunker: { name: 'SANDBAG BUNKER', model: 'sandbagBunker' },
    },
    // armour in the open, with its air defence riding along
    themes: [
      { label: 'ARMOR', kinds: ['tank', 'tank', 'tank', 'bmp', 'zsu'] },
      { label: 'AIR DEFENSE', kinds: ['zsu', 'sa9', 'sa9', 'truck', 'btr'] },
      { label: 'ARMOR', kinds: ['tank', 'tank', 'bmp', 'bmp', 'sa9'] },
      { label: 'SUPPLY', kinds: ['truck', 'truck', 'truck', 'zsu', 'btr'] },
      { label: 'ARMOR', kinds: ['tank', 'tank', 'tank', 'btr', 's60'] },
      { label: 'INFANTRY', kinds: ['infantry', 'bunker', 'bmp', 'truck', 'zsu'] },
    ],
  },
  seasia: {
    id: 'seasia', name: 'SOUTHEAST ASIA', place: 'Southeast Asia', unit: '1ST CAVALRY DIVISION',
    temp: [78, 96], land: 'jungle', hinds: 0, skies: [0.25, 0.3, 0.35, 0.1], opticalGuns: [3],
    // towed guns in pits, log bunkers, old trucks and six-wheeled carriers
    paint: ['#4a5a30', '#33401f'],
    kit: {
      zsu: { name: 'ZPU-4 14.5MM', role: 'TOWED AA GUN', model: 'zpu4', optical: true },
      btr: { name: 'BTR-152 APC', role: 'OPEN-TOP CARRIER', model: 'btr152' },
      truck: { name: 'ZIL-157 TRUCK' },
      bunker: { name: 'LOG BUNKER', model: 'logBunker' },
    },
    // camps and positions, not columns of armour
    themes: [
      { label: 'INFANTRY', kinds: ['infantry', 'infantry', 'infantry', 'bunker', 'truck'] },
      { label: 'AIR DEFENSE', kinds: ['s60', 's60', 'zsu', 'infantry', 'truck'] },
      { label: 'BUNKERS', kinds: ['bunker', 'bunker', 'bunker', 'infantry', 's60'] },
      { label: 'SUPPLY', kinds: ['truck', 'truck', 'truck', 'infantry', 'zsu'] },
      { label: 'INFANTRY', kinds: ['infantry', 'infantry', 'bunker', 'btr', 's60'] },
      { label: 'BUNKERS', kinds: ['bunker', 'bunker', 'infantry', 'infantry', 'zsu'] },
    ],
  },
  camerica: {
    id: 'camerica', name: 'CENTRAL AMERICA', place: 'Central America', unit: '82ND AIRBORNE DIVISION',
    temp: [66, 92], land: 'highland', hinds: 1, skies: [0.35, 0.3, 0.25, 0.1], opticalGuns: [2, 3],
    newMissiles: true, relief: { ranges: 0.36, peak: 780 },
    // guerrillas with pickups, a twin 23 on a towed mount, and export Hinds
    kit: {
      infantry: { name: 'GUERRILLAS', role: 'GUERRILLA BAND, SAM TEAMS' },
      zsu: { name: 'ZU-23-2 23MM', role: 'TOWED AA GUN', model: 'zu23', optical: true },
      btr: { name: 'BTR-60 APC' },
      truck: { name: 'PICKUP TRUCK', model: 'pickup' },
      bunker: { name: 'SANDBAG BUNKER', model: 'sandbagBunker' },
      hind: { name: 'MI-25 HIND' },
    },
    // guerrilla bands and their camps, a few trucks and captured guns
    themes: [
      { label: 'INFANTRY', kinds: ['infantry', 'infantry', 'infantry', 'truck', 'zsu'] },
      { label: 'BUNKERS', kinds: ['bunker', 'bunker', 'infantry', 'infantry', 'truck'] },
      { label: 'AIR DEFENSE', kinds: ['infantry', 'infantry', 'zsu', 's60', 'truck'] },
      { label: 'SUPPLY', kinds: ['truck', 'truck', 'truck', 'infantry', 'infantry'] },
      { label: 'INFANTRY', kinds: ['infantry', 'infantry', 'bunker', 'btr', 'zsu'] },
      { label: 'BUNKERS', kinds: ['bunker', 'bunker', 'bunker', 'infantry', 's60'] },
    ],
  },
};

export let REGION: RegionInfo = REGIONS.europe;

export function setRegion(id: RegionId) {
  REGION = REGIONS[id];
}

/**
 * Each region's first sector; missions vary the enemy, not the ground. Winning a region moves the
 * pilot's war on to the next sector there (Front.sector), a new map. Training flies over Europe's first.
 */
const WORLD_SEEDS: Record<RegionId, number> = { europe: 1986, mideast: 1991, seasia: 1966, camerica: 1983 };

/** The map seed of a region's nth sector (0: the first, as it always was). */
export function sectorSeed(id: RegionId, n: number): number {
  return WORLD_SEEDS[id] + n * 1009;
}
