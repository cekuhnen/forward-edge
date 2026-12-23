// Duty assignment patches, drawn by us after the public US insignia: Air Education and Training
// Command for training, then the shoulder sleeve insignia of the 1st Cavalry, 82nd Airborne,
// 101st Airborne and 3rd Armored Divisions. Flat cloth with a stitched (merrowed) edge and a hard
// shadow, like the boxes on the screens. Each is designed 100 x 125 units and fills the box it is
// given, kept at its shape.

import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { pixelArt, shows } from './pixel';
import { arcText, at, box, ellipse, INK, line, oval, path, scene, shape, starPts, within, type Ctx, type Pt } from './paint';

export type Duty = 'training' | 'seasia' | 'camerica' | 'mideast' | 'europe';

const K = '#141414', WH = '#f8f6ee', R = '#d81e2a';
const GOLD = '#f6c818', GOLD_LO = '#c89410';
/** The dark green edge the Army's patches are stitched with. */
const GREEN_EDGE = '#24402c';

/** `onCloth` darkens the shadow, for patches laid on the olive sleeve. */
export function drawDutyPatch(g: Gfx, b: Box, d: Duty, onCloth = false) {
  pixelArt(g, b, `patch:${d}:${onCloth}`, (g) => scene(g, b, (c, h) => {
    const k = Math.min(1, h / 125);
    c.translate(50, h / 2);
    c.scale(k, k);
    c.translate(-50, -62.5);
    shadow = onCloth ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.22)';
    PATCH[d](c);
  }, false), 2);
}

let shadow = 'rgba(0,0,0,0.22)';

/**
 * One piece of cloth: its hard shadow, the fill, whatever `art` embroiders inside it, and the
 * stitched edge: a thick roll of thread, its twist showing, a dark line round the outside.
 */
function cloth(c: Ctx, outline: Path2D, fill: string, edge: string, art?: () => void, width = 4.6) {
  // the shadow takes in the thick edge too
  c.save();
  c.translate(2.5, 3.5);
  shape(c, outline, shadow, shadow, width + 1.8);
  c.restore();
  shape(c, outline, fill);
  if (art) within(c, outline, art);
  shape(c, outline, undefined, INK, width + 1.8);
  shape(c, outline, undefined, edge, width);
  c.save();
  c.setLineDash([1.6, 1.2]);
  shape(c, outline, undefined, 'rgba(255,255,255,0.3)', 1.4);
  c.restore();
}

/** The arched AIRBORNE tab: a band between two arcs about (50, 92), the word set along it. */
function arcTab(c: Ctx, fill: string, edge: string, text: string) {
  const cx = 50, cy = 92, a0 = -Math.PI / 2 - 0.52, a1 = -Math.PI / 2 + 0.52;
  const p = new Path2D();
  p.arc(cx, cy, 84, a0, a1);
  p.arc(cx, cy, 66, a1, a0, true);
  p.closePath();
  cloth(c, p, fill, edge, undefined, 3.6);
  arcText(c, 'AIRBORNE', cx, cy, 74.6, -Math.PI / 2, 'bold 11.5px Arial, Helvetica, sans-serif', text);
}

// ------------------------------------------------------------------ training

/** Air Education and Training Command: gold-edged blue shield, the winged torch and star, the scroll. */
function training(c: Ctx) {
  const BLUE = '#14208c';
  // a little smaller than the rest, so the scroll's rolled ends stay inside the patch's box
  c.translate(3.5, 5);
  c.scale(0.93, 0.93);
  const shield = path('M 22 8 L 78 8 L 89 19 C 86 40 82 58 83 68 C 80 80 66 88 50 95 C 34 88 20 80 17 68 C 18 58 14 40 11 19 Z');
  cloth(c, shield, BLUE, GOLD, () => {
    // wings either side of the torch, three blue lines parting their tiers of feathers
    for (const sx of [1, -1]) {
      c.save();
      c.translate(50, 0);
      c.scale(sx, 1);
      c.translate(-50, 0);
      shape(c, 'M 54 43 L 77 43 C 79 43 79.5 44.5 78 46 L 75.5 47.8 C 76.5 48.5 76 50 74.5 50.5 L 71.5 51.6 C 72.5 52.5 72 54 70 54.4 L 67 55.2 C 68 56 67.4 57 66 57.2 L 54 57 Z', GOLD, '#8a6408', 0.4);
      for (const [y, x1] of [[47.6, 75], [51.3, 71.6], [54.7, 67.6]]) line(c, [[57, y], [x1, y]], BLUE, 0.9);
      line(c, [[57, 43.8], [76, 43.8]], '#fff0a0', 0.5);
      c.restore();
    }
    // the white star behind the torch, its thickness showing grey on the shaded side
    const star = starPts(51, 56, 13.5, 5.6, 5, -1.12);
    at(c, -1, 1.2, 0, 1, () => shape(c, star, '#a8a8b0'));
    shape(c, star, '#f8f8f8');
    // the torch: handle and cup with red flutes, the bands round its top, the foot
    const flutes = (pts: [Pt, Pt][]) => pts.forEach(([p, q]) => line(c, [p, q], '#c81c2c', 0.35));
    box(c, 47.4, 54.5, 5.8, 18, GOLD, 0, '#8a6408', 0.4);
    shape(c, [[42.8, 41.2], [57.8, 41.2], [53.2, 55], [47.4, 55]], GOLD, '#8a6408', 0.4);
    flutes([[[48.4, 72], [48.4, 55]], [[49.7, 72], [49.7, 55]], [[51, 72], [51, 55]], [[52.3, 72], [52.3, 55]]]);
    flutes([[[48.4, 55], [45.6, 43]], [[49.7, 55], [48.8, 43]], [[51, 55], [51.8, 43]], [[52.3, 55], [55, 43]]]);
    box(c, 41.4, 35.8, 17.6, 2, GOLD, 0.5, '#8a6408', 0.4);
    box(c, 42.4, 38.6, 15.6, 1.4, GOLD, 0.4);
    box(c, 47, 72.4, 6.6, 1.8, GOLD, 0.4, '#8a6408', 0.4);
    shape(c, 'M 48 74.8 L 52.6 74.8 L 52.6 77.4 C 52.6 79.2 48 79.2 48 77.4 Z', GOLD, '#8a6408', 0.4);
    line(c, [[48.4, 41.6], [48.4, 54.6]], '#fff0a0', 0.5);
    // the flame, with blue licks of fire along its foot
    shape(c, 'M 45 20.6 C 50 21.6 57 25.8 57.4 31 C 57.7 34 57 35.8 57 35.8 L 43.4 35.8 C 43 33 43.4 30 45.4 28 C 47 26.4 46.8 23 45 20.6 Z', '#c41c34', '#7a0c1c', 0.4);
    line(c, [[43.8, 35.4], [45, 33], [46.3, 35], [47.6, 32.8], [48.9, 35], [50.2, 32.6], [51.5, 35], [52.8, 32.8], [54, 35], [55.3, 33], [56.5, 35.2]], BLUE, 0.55);
    shape(c, 'M 47 22.8 C 50 24 54 27 54.8 31 C 52 28 50 25.6 47 22.8 Z', '#e04858');
  });
  // the scroll under the shield, its ends rolled back up behind it
  for (const sx of [-1, 1]) {
    c.save();
    c.translate(50, 0);
    c.scale(sx, 1);
    c.translate(-50, 0);
    const end = path('M 90.6 78 L 92.6 63 C 93 59 96.4 56.4 98.6 58 C 100.4 59.4 99.6 62.4 97.6 63 L 99.4 82 Z');
    at(c, 2.5 * sx, 3.5, 0, 1, () => shape(c, end, shadow));
    shape(c, end, '#d8d8de', INK, 2.4);
    shape(c, end, undefined, GOLD, 1.4);
    oval(c, 96.8, 60.6, 1.2, 1.5, GOLD_LO);
    c.restore();
  }
  const band = new Path2D();
  const a0 = (28 * Math.PI) / 180, a1 = (152 * Math.PI) / 180;
  band.arc(50, 56, 56, a0, a1);
  band.arc(50, 56, 46, a1, a0, true);
  band.closePath();
  at(c, 2.5, 3.5, 0, 1, () => shape(c, band, shadow));
  shape(c, band, WH, INK, 2.4);
  shape(c, band, undefined, GOLD, 1.4);
  arcText(c, 'AIR EDUCATION & TRAINING COMMAND', 50, 56, 51, Math.PI / 2, 'bold 5.6px Georgia, "Times New Roman", serif', '#14208c', true);
}

// ------------------------------------------------------------------ 1st Cavalry

/**
 * 1st Cavalry Division, traced from the insignia: the yellow shield, the black bend, and above it
 * the horse's head in plain silhouette, ears up and the neck cut off square.
 */
const CAV_SHIELD = path(
  'M 4.5 22.5 L 5.9 12.9 L 8.0 10.2 L 13.1 7.3 L 18.0 5.4 L 33.4 2.4 L 55.7 2.0 L 69.2 3.5 L 78.6 5.4 ' +
  'L 84.7 7.3 L 90.8 10.2 L 93.0 12.2 L 94.5 17.8 L 95.6 25.8 L 95.6 37.8 L 93.3 51.8 L 87.7 69.9 ' +
  'L 81.4 83.6 L 72.0 99.0 L 64.8 108.1 L 58.4 114.5 L 51.1 119.2 L 48.5 119.6 L 42.7 116.3 L 33.7 107.3 ' +
  'L 25.4 95.6 L 16.1 78.2 L 9.7 61.6 L 6.3 48.4 L 4.4 35.6 Z');
const CAV_HORSE = path(
  'M 49.7 31.9 L 50.3 30.5 L 51.4 29.0 L 58.0 21.0 L 58.3 18.2 L 58.9 17.0 L 61.3 14.1 L 60.6 8.8 ' +
  'L 61.1 8.7 L 62.3 10.0 L 63.1 10.2 L 62.9 7.4 L 66.0 9.4 L 68.7 11.9 L 76.4 14.8 L 82.9 18.5 ' +
  'L 89.3 23.0 L 92.2 26.1 L 92.0 27.0 L 77.4 40.3 L 74.9 31.8 L 73.9 29.8 L 72.6 28.8 L 70.4 30.3 ' +
  'L 69.2 30.7 L 66.6 30.7 L 62.3 32.8 L 60.4 33.9 L 58.4 36.1 L 56.4 37.1 L 55.7 37.1 L 53.9 36.2 ' +
  'L 53.1 35.1 L 50.6 34.2 L 50.0 33.3 Z');

function firstCav(c: Ctx) {
  cloth(c, CAV_SHIELD, '#f8c40c', GREEN_EDGE, () => {
    // the bend, top left to bottom right, its two edges parallel
    shape(c, [[-5, -16.8], [105, 89], [105, 120.5], [-5, 14.6]], K);
    shape(c, CAV_HORSE, K);
  }, 3.6);
}

// ------------------------------------------------------------------ 82nd Airborne

/** 82nd Airborne: the blue AIRBORNE tab over a red square, a white ring round a blue disc, white AA. */
function airborne82(c: Ctx) {
  arcTab(c, '#1c2c8c', '#101c64', WH);
  const sq = new Path2D();
  sq.roundRect(9, 36, 82, 86, 3);
  cloth(c, sq, R, '#981420', () => {
    oval(c, 50, 79, 35, 35, '#1c2c8c');
    // the two A's back to back, as on the insignia: each a straight stem either side of the
    // middle, an arch round the inside of the disc from the stem's top, and a bar across; the arch's
    // leg cut off level above the bottom, the stem running down to the arch's circle
    const cx = 50, cy = 79, ro = 31.3, ri = 26.8;
    const outer = ellipse(cx, cy, ro, ro);
    for (const sx of [1, -1]) {
      at(c, cx, 0, 0, 1, () => {
        c.scale(sx, 1);
        c.translate(-cx, 0);
        within(c, outer, () => {
          within(c, [[52.2, 0], [100, 0], [100, 95.3], [52.2, 95.3]], () => {
            const ring = new Path2D();
            ring.arc(cx, cy, ro, 0, Math.PI * 2);
            ring.arc(cx, cy, ri, 0, Math.PI * 2, true);
            shape(c, ring, WH);
          });
          box(c, 52.2, 46, 4.2, 66, WH);
          box(c, 52.2, 76.7, 30, 5, WH);
        });
      });
    }
  });
}

// ------------------------------------------------------------------ 101st Airborne

// Traced from the insignia: the white piece is the tab and the shield together, the tab the wider of
// the two, pinched in where it meets the shield; the shield squared off on top and drawn in to a
// small point.
const E101_OUTER = path(
  'M 7.5 12.1 L 8.3 10.5 L 9.5 9.6 L 15.8 6.5 L 21.4 4.5 L 31.2 2.1 L 44.5 0.5 L 59.4 0.7 L 71.8 2.7 ' +
  'L 84.2 6.5 L 88.1 8.3 L 91.7 10.5 L 92.6 12.3 L 92.6 37.2 L 87.2 45.7 L 85.8 48.5 L 84.9 52.1 ' +
  'L 84.5 91.9 L 83.4 97.4 L 81.5 102.2 L 78.6 106.2 L 75.8 108.5 L 70.6 110.9 L 56.4 114.2 L 54.0 116.5 ' +
  'L 53.2 119.4 L 52.3 120.7 L 51.2 121.3 L 49.0 121.5 L 46.9 120.1 L 45.4 116.1 L 43.2 114.2 L 26.9 110.2 ' +
  'L 22.8 107.7 L 19.4 104.2 L 16.4 98.0 L 14.9 89.9 L 14.9 53.6 L 14.5 51.1 L 13.6 48.1 L 8.7 40.2 ' +
  'L 7.4 37.0 Z');
const E101_TAB = path(
  'M 11.1 12.7 L 18.5 9.2 L 26.2 6.7 L 34.1 5.0 L 42.4 4.0 L 54.3 3.8 L 60.0 4.2 L 67.1 5.2 L 75.9 7.3 ' +
  'L 84.4 10.4 L 88.9 12.7 L 89.0 36.2 L 88.8 36.3 L 77.5 31.4 L 70.2 29.3 L 62.2 28.0 L 48.6 27.4 ' +
  'L 37.8 28.0 L 30.0 29.3 L 21.1 32.0 L 11.2 36.3 L 11.0 35.8 Z');
const E101_TAB_IN = path(
  'M 15.2 14.7 L 18.6 13.2 L 25.3 11.1 L 33.5 9.1 L 40.2 8.1 L 44.9 7.8 L 55.1 7.8 L 62.9 8.5 L 69.4 9.7 ' +
  'L 78.1 12.0 L 84.8 14.6 L 85.1 16.6 L 85.0 30.1 L 84.4 30.2 L 74.2 26.7 L 66.1 25.0 L 55.1 24.0 ' +
  'L 45.1 24.0 L 36.9 24.6 L 29.8 25.8 L 22.5 27.7 L 15.3 30.2 Z');
const E101_SHIELD = path(
  'M 12.1 38.6 L 87.5 38.6 L 83.1 45.7 L 82.1 48.1 L 81.2 52.7 L 81.2 88.6 L 80.6 93.3 L 79.3 98.2 ' +
  'L 77.9 101.0 L 76.6 102.8 L 74.7 104.8 L 72.4 106.3 L 69.1 107.6 L 58.2 109.7 L 54.2 111.2 L 51.8 113.3 ' +
  'L 50.5 115.5 L 49.8 117.7 L 48.7 114.7 L 47.8 113.3 L 45.4 111.2 L 42.0 109.9 L 33.5 108.4 L 28.9 107.1 ' +
  'L 24.9 104.8 L 23.0 102.8 L 20.3 98.2 L 19.2 94.2 L 18.6 90.7 L 18.2 51.3 L 16.7 46.1 L 15.2 43.2 ' +
  'Z');
/** The eagle's head looking left with its beak raised, screaming, the neck feathers ragged. */
const E101_HEAD = path(
  'M 33.8 49.2 L 34.7 48.0 L 37.2 46.7 L 38.8 46.7 L 38.7 46.4 L 40.2 46.2 L 44.9 46.2 L 49.6 46.8 ' +
  'L 52.1 47.4 L 52.8 47.6 L 52.7 47.9 L 53.6 47.9 L 56.6 49.3 L 57.0 49.8 L 59.6 51.4 L 60.6 52.8 ' +
  'L 61.9 53.7 L 64.2 57.1 L 65.0 58.9 L 65.0 59.5 L 65.4 59.7 L 66.6 62.5 L 67.0 62.7 L 69.3 66.7 ' +
  'L 73.7 70.6 L 77.6 71.8 L 77.7 73.3 L 77.3 74.5 L 76.4 76.0 L 75.5 76.9 L 73.2 78.2 L 71.0 78.9 ' +
  'L 70.1 78.9 L 69.7 79.4 L 69.7 81.5 L 70.0 81.3 L 70.2 83.3 L 69.9 86.6 L 69.0 87.2 L 68.0 87.0 ' +
  'L 64.6 85.1 L 64.0 85.3 L 65.1 89.9 L 65.1 92.3 L 64.6 93.7 L 63.1 93.7 L 61.6 92.9 L 61.2 92.2 ' +
  'L 59.7 91.7 L 59.6 95.0 L 59.3 95.2 L 59.4 97.0 L 59.1 98.0 L 57.0 97.5 L 55.2 95.6 L 54.8 95.9 ' +
  'L 54.5 97.6 L 53.2 100.8 L 51.1 103.6 L 50.2 103.2 L 48.2 100.0 L 44.2 103.1 L 42.5 103.7 L 41.6 103.2 ' +
  'L 41.8 95.6 L 42.0 93.3 L 42.2 93.7 L 42.4 93.5 L 42.4 90.3 L 43.2 86.6 L 43.4 86.6 L 43.4 86.0 ' +
  'L 43.6 86.0 L 44.7 81.9 L 45.0 81.9 L 44.3 75.4 L 44.9 73.9 L 48.6 70.9 L 49.1 70.0 L 49.2 68.6 ' +
  'L 48.9 67.5 L 47.7 65.7 L 46.7 65.2 L 46.5 64.7 L 45.3 64.0 L 42.7 61.5 L 42.4 60.5 L 42.0 60.4 ' +
  'L 40.3 57.5 L 37.0 50.9 L 34.0 49.6 Z');
const E101_BEAK = path(
  'M 21.4 57.1 L 22.7 54.2 L 25.8 51.4 L 29.6 50.3 L 32.9 50.3 L 35.2 51.0 L 36.7 52.4 L 42.4 62.4 ' +
  'L 46.6 66.0 L 47.6 67.2 L 48.2 68.6 L 48.1 70.2 L 46.9 71.2 L 45.3 71.9 L 43.6 73.7 L 42.4 72.3 ' +
  'L 39.5 70.8 L 36.3 70.1 L 32.4 69.9 L 30.3 69.2 L 28.5 68.3 L 26.3 66.5 L 25.7 65.4 L 25.8 63.8 ' +
  'L 29.3 66.7 L 32.0 67.2 L 34.9 67.2 L 37.8 68.0 L 40.2 68.0 L 41.1 67.3 L 41.4 66.0 L 40.7 64.7 ' +
  'L 39.5 63.6 L 36.4 62.4 L 34.4 61.2 L 28.3 56.5 L 26.5 56.2 L 21.7 57.7 L 21.4 57.5 Z');
const E101_TONGUE = path(
  'M 27.4 60.6 L 28.2 60.6 L 29.7 61.8 L 32.9 63.1 L 37.6 64.4 L 39.1 64.5 L 40.2 65.3 L 40.3 66.3 ' +
  'L 39.4 67.0 L 37.4 67.0 L 32.8 65.5 L 28.5 62.6 L 27.3 61.0 Z');
const E101_EYE = path(
  'M 41.7 50.8 L 43.7 51.5 L 47.5 52.2 L 49.7 53.6 L 52.2 54.3 L 50.9 54.5 L 50.1 55.3 L 50.1 56.5 ' +
  'L 50.7 57.6 L 46.9 55.9 L 41.7 54.7 L 42.7 54.0 L 42.9 53.4 L 42.8 52.4 Z');
const E101_EYE_IN = path(
  'M 43.2 52.5 L 43.6 52.0 L 44.4 52.0 L 45.0 52.8 L 45.0 53.9 L 46.4 54.9 L 47.9 54.1 L 47.9 53.8 ' +
  'L 48.6 53.3 L 49.3 53.8 L 49.3 54.5 L 47.8 55.6 L 45.5 55.3 L 43.6 53.8 Z');
/** AIRBORNE, each letter upright, their feet along the arch of the tab. */
const E101_LETTERS: [string, number, number][] = [
  ['A', 23.3, 26], ['I', 29.4, 23.4], ['R', 35.9, 22.7], ['B', 43.8, 21.3],
  ['O', 52, 20.9], ['R', 61, 22.1], ['N', 69, 23.6], ['E', 77.2, 26],
];

/** 101st Airborne: one white piece, the black AIRBORNE tab over the black shield and the eagle. */
function airborne101(c: Ctx) {
  const WHITE = '#f2f2ee';
  at(c, 2.5, 3.5, 0, 1, () => shape(c, E101_OUTER, shadow, shadow, 1.6));
  shape(c, E101_OUTER, WHITE);
  within(c, E101_OUTER, () => {
    // the tab: gold lettering inside a fine white line
    shape(c, E101_TAB, K);
    shape(c, E101_TAB_IN, K, WHITE, 1.1);
    shape(c, E101_TAB_IN, K);
    c.fillStyle = '#f0b820';
    c.font = 'bold 15.6px Arial, Helvetica, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    if (!shows(c, 2.2)) {
      // too small for letters: a block of gold for each
      for (const [, x, y] of E101_LETTERS) box(c, x - 2, y - 9, 4, 8, '#f0b820');
    } else for (const [ch, x, y] of E101_LETTERS) at(c, x, y, 0, 1, () => {
      c.scale(0.62, 1);
      c.fillText(ch, 0, 0);
    });
    shape(c, E101_SHIELD, K);
    within(c, E101_SHIELD, () => {
      // a hair of stroke on each piece closes the seams between them
      shape(c, E101_HEAD, WHITE, WHITE, 0.5);
      shape(c, E101_BEAK, GOLD, GOLD, 0.4);
      shape(c, E101_TONGUE, '#d8202c');
      shape(c, E101_EYE, K);
      shape(c, E101_EYE_IN, WHITE);
    });
  });
  // the merrowed edge: a light roll of thread just inside a dark line
  within(c, E101_OUTER, () => shape(c, E101_OUTER, undefined, '#dcdcd6', 2.4));
  shape(c, E101_OUTER, undefined, INK, 0.9);
}

// ------------------------------------------------------------------ 3rd Armored

/**
 * 3rd Armored Division: the armored triangle in yellow, blue and red with the track, cannon and
 * lightning, the number at the top, and the SPEARHEAD tab under it.
 */
function armored3(c: Ctx) {
  const tri = path('M 50 6 L 97 95 L 3 95 Z');
  cloth(c, tri, '#f8b414', GREEN_EDGE, () => {
    shape(c, [[0, 52.6], [26.1, 54.6], [50, 69.4], [50, 100], [0, 100]], '#3a2cb4');
    shape(c, [[100, 52.6], [73.9, 54.6], [50, 69.4], [50, 100], [100, 100]], '#e0121c');
    // the number
    c.fillStyle = K;
    c.font = 'bold 17px Arial, Helvetica, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('3', 50, 39.5);
    // the track: links in outline round two spoked wheels
    const link = (x: number, y: number, rot: number) => at(c, x, y, rot, 1, () => box(c, -3.2, -1.1, 6.4, 2.2, undefined, 1.1, K, 0.6));
    for (const x of [38.2, 45.9, 52.9, 62.5]) link(x, 56.3, 0);
    for (const x of [38.2, 45.9, 54, 62.5]) link(x, 73.4, 0);
    link(27.2, 65.3, Math.PI / 2);
    link(72.7, 65.3, Math.PI / 2);
    link(30.5, 58.7, -0.52);
    link(69.4, 58.7, 0.52);
    link(30.5, 71.9, 0.52);
    link(69.4, 71.9, -0.52);
    for (const wx of [34.9, 65.2]) {
      oval(c, wx, 65.3, 5.7, 5.7, undefined, K, 0.6);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        line(c, [[wx + Math.cos(a) * 1.4, 65.3 + Math.sin(a) * 1.4], [wx + Math.cos(a) * 5.7, 65.3 + Math.sin(a) * 5.7]], K, 0.4);
      }
      oval(c, wx, 65.3, 1.4, 1.4, undefined, K, 0.5);
    }
    // the cannon across it, its muzzle down to the right
    shape(c, [[32.4, 53.8], [66.6, 66.6], [65.4, 70.4], [31.4, 57.2]], K);
    oval(c, 66, 68.6, 1.9, 1.9, K);
    // the lightning bolt
    shape(c, [[31.6, 78.1], [43.7, 60], [44.8, 64.9], [57, 48.8], [57.7, 52.1], [63.6, 44.7], [65, 48], [55.8, 59.1], [54.7, 57.1], [43.7, 70.7], [42.6, 67]], '#e0121c', '#7a0810', 0.35);
  });
  const tab = new Path2D();
  tab.rect(3, 98, 94, 15);
  cloth(c, tab, '#f4b424', GREEN_EDGE, undefined, 3.6);
  c.fillStyle = K;
  c.font = 'bold 9px Arial, Helvetica, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('S P E A R H E A D', 50, 106, 80);
}

const PATCH: Record<Duty, (c: Ctx) => void> = {
  training, seasia: firstCav, camerica: airborne82, mideast: airborne101, europe: armored3,
};
