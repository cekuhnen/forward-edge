// A small fixed palette in the spirit of a 32-colour Amiga screen. The land colours change
// with the region (applyRegionPalette); everything else is fixed.

import type { RegionId } from '../sim/region';

export const PAL = {
  black: '#000000',
  white: '#ffffff',
  sky: '#3f7fe8',
  grass: '#38a838',
  fieldA: '#4cc04c',
  fieldB: '#2e8c34',
  fieldC: '#8cb840',
  hill: '#d4a060',
  river: '#2050c8',
  road: '#8c8c8c',
  concrete: '#a0a0a0',
  building: '#c8c0b0',
  roof: '#806050',
  olive: '#5c6a30',
  // countryside
  grassDark: '#309830',
  grassLight: '#44b43c',
  wheat: '#d8c048',
  ploughed: '#8a6a3c',
  rape: '#c0d030',
  furrowDark: '#5c4828',
  furrowLight: '#b8d070',
  wallWhite: '#e8e4d8',
  roofRed: '#b04030',
  // cockpit
  frame: '#2a2a34',
  frameHi: '#5a5a68',
  panel: '#5c5c68',
  panelHi: '#7c7c8a',
  panelLo: '#3c3c46',
  face: '#101014',
  yellow: '#f0d020',
  amber: '#f08020',
  red: '#e02020',
  darkRed: '#801818',
  green: '#20c040',
  darkGreen: '#0c3c18',
  crt: '#062810',
  crtLine: '#30c050',
  blue: '#2848c0',
  lightBlue: '#80b0ff',
  grey: '#a0a0a8',
  darkGrey: '#404048',
  violet: '#c050e0',
  // land extras: dry wadi beds, woods, the map's woods
  wadi: '#d8bc80',
  wadiMap: '#a07c48',
  /** RUGGED: a river's banks, from the water up to the grass. */
  bank: '#6e5a3e',
  forestFloor: '#2c7a2c',
  treeA: '#1f6428',
  treeB: '#2a7430',
  treeC: '#195a24',
  forestMap: '#1e6a24',
  /** RUGGED: colours by height above the lowland, from the valley floor up to snow. */
  band1: '#3f9c36',
  band2: '#5a8c32',
  band3: '#7c8238',
  band4: '#8a6e44',
  band5: '#7e7468',
  band6: '#9a968e',
  snow: '#e6e8ee',
  rock: '#7a6a5a',
  /** The highest band on the map: snow in Europe, bare rock elsewhere. */
  mapPeak: '#ececec',
};

type Land = Partial<Record<keyof typeof PAL, string>>;

/** Western Europe as first painted. */
const EUROPE: Land = Object.fromEntries(Object.entries(PAL)) as Land;

/** Desert: sand and dust, green only along the river, sandstone villages, a pale sky. */
const DESERT: Land = {
  sky: '#86aee0',
  grass: '#d6b47a',
  bank: '#a8885a',
  grassDark: '#c8a468',
  grassLight: '#dcc088',
  fieldA: '#5aa838',
  fieldB: '#3e8a30',
  fieldC: '#8cae44',
  wheat: '#c8b048',
  ploughed: '#9c7448',
  rape: '#78a838',
  furrowDark: '#6a5230',
  furrowLight: '#a8c060',
  hill: '#c89058',
  road: '#9a8a70',
  building: '#d8c098',
  wallWhite: '#e6d6b0',
  roof: '#c8a878',
  roofRed: '#d0b080',
  olive: '#9a8a50',
  forestFloor: '#7a8a3c',
  treeA: '#3c7a30',
  treeB: '#4a8834',
  treeC: '#2e6a28',
  forestMap: '#3c7a30',
  band1: '#d0aa70',
  band2: '#c49a62',
  band3: '#b48654',
  band4: '#a07048',
  band5: '#8c6044',
  band6: '#b09078',
  snow: '#d8c8a8',
  rock: '#8a5a3c',
  mapPeak: '#6c4630',
};

/** Jungle: deep greens, bright flooded paddies, red-brown earth roads, thatch, a humid sky. */
const JUNGLE: Land = {
  sky: '#7aa4d4',
  grass: '#3a8c30',
  bank: '#7a5634',
  grassDark: '#2e7a28',
  grassLight: '#4a9c38',
  fieldA: '#78cc58',
  fieldB: '#5cb84c',
  fieldC: '#8cc8a0',
  wheat: '#a8c850',
  ploughed: '#7a6a40',
  rape: '#6cc070',
  furrowDark: '#4a8c6a',
  furrowLight: '#9cd8a0',
  hill: '#6a8c3c',
  road: '#a0643c',
  building: '#b89a6a',
  wallWhite: '#c8ac7c',
  roof: '#9a7a40',
  roofRed: '#8a6a34',
  olive: '#4a6a28',
  forestFloor: '#1e5a22',
  treeA: '#1a5a24',
  treeB: '#24702c',
  treeC: '#2e7a30',
  forestMap: '#1a5a24',
  band1: '#2e8030',
  band2: '#2a7430',
  band3: '#3a7034',
  band4: '#4a6a38',
  band5: '#5a6444',
  band6: '#6a6a5a',
  snow: '#7a7a6a',
  rock: '#6a5040',
  mapPeak: '#5a6a3c',
};

/** Highland: dark montane forest, green pasture and coffee, red earth, white walls, red tiles. */
const HIGHLAND: Land = {
  sky: '#88b0dc',
  grass: '#4a8a34',
  bank: '#5e4a34',
  grassDark: '#3c7a2c',
  grassLight: '#5c9a40',
  fieldA: '#6aa83c',
  fieldB: '#2e6a30',
  fieldC: '#9ab050',
  wheat: '#c0b050',
  ploughed: '#8a5a38',
  rape: '#7ab048',
  furrowDark: '#6a4a2c',
  furrowLight: '#a07850',
  hill: '#6a7a44',
  road: '#a06a44',
  building: '#e0d8c8',
  wallWhite: '#ece6d8',
  roof: '#b04a30',
  roofRed: '#c05434',
  olive: '#4a6a2c',
  forestFloor: '#1c4a24',
  treeA: '#1c4c26',
  treeB: '#24602c',
  treeC: '#2e6a34',
  forestMap: '#1c4c26',
  band1: '#3e7c32',
  band2: '#3a7036',
  band3: '#4a6a3a',
  band4: '#5a6448',
  band5: '#5e5a52',
  band6: '#4a4646',
  snow: '#3a3636',
  rock: '#4e4642',
  mapPeak: '#5a4a44',
};

const LANDS: Record<RegionId, Land> = { europe: EUROPE, mideast: DESERT, seasia: JUNGLE, camerica: HIGHLAND };

/** Repaint the land for a region. Build the world view after this; the maps follow at once. */
/**
 * Contrast of the infrared picture per region: the stretched brightness l (0 to 1, from linear
 * colour, so most ground sits between 0.2 and 0.45) becomes mid + (l - mid) * gain. Central
 * America's dark forest and dark rock sit close together, so its picture is spread out around
 * the dark end of its terrain: forest goes darker, open slopes and ridges brighter.
 */
const FLIR_TONES: Record<RegionId, [number, number]> = { europe: [0.5, 1], mideast: [0.5, 1], seasia: [0.5, 1], camerica: [0.27, 2.5] };

/** Shader uniforms (tiles.ts) and plain values (world.ts) for the current region's tone. */
export const FLIR_TONE = { mid: { value: 0.5 }, gain: { value: 1 } };

export function applyRegionPalette(id: RegionId) {
  Object.assign(PAL, LANDS[id]);
  [FLIR_TONE.mid.value, FLIR_TONE.gain.value] = FLIR_TONES[id];
}
