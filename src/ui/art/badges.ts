// Duty assignment patches, drawn by us after the public US insignia: Air Education and Training
// Command for training, then the shoulder sleeve insignia of the 1st Cavalry, 82nd Airborne,
// 101st Airborne and 3rd Armored Divisions. Flat cloth with a stitched (merrowed) edge and a hard
// shadow, like the boxes on the screens. Each is designed 100 x 125 units and fills the box it is
// given, kept at its shape.

import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { at, box, INK, line, oval, path, scene, shape, starPts, within, type Ctx, type Pt } from './paint';

export type Duty = 'training' | 'seasia' | 'camerica' | 'mideast' | 'europe';

const K = '#141414', WH = '#f8f6ee', R = '#d81e2a';
const GOLD = '#f6c818', GOLD_LO = '#c89410';
/** The dark green edge the Army's patches are stitched with. */
const GREEN_EDGE = '#24402c';

/** `onCloth` darkens the shadow, for patches laid on the olive sleeve. */
export function drawDutyPatch(g: Gfx, b: Box, d: Duty, onCloth = false) {
  scene(g, b, (c, h) => {
    const k = Math.min(1, h / 125);
    c.translate(50, h / 2);
    c.scale(k, k);
    c.translate(-50, -62.5);
    shadow = onCloth ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.22)';
    PATCH[d](c);
  }, false);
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

/** Letters set round a circle centred at (cx, cy), upright to it, centred on the angle `mid`. */
function arcText(c: Ctx, text: string, cx: number, cy: number, r: number, mid: number, font: string, color: string, below = false) {
  c.save();
  c.font = font;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const widths = [...text].map((ch) => c.measureText(ch).width);
  const total = widths.reduce((a, w) => a + w, 0);
  // along the top of a circle the letters run clockwise; along the bottom, anticlockwise
  const dir = below ? -1 : 1;
  let a = mid - (dir * total) / 2 / r;
  [...text].forEach((ch, i) => {
    const step = widths[i] / r;
    const m = a + (dir * step) / 2;
    c.save();
    c.translate(cx + Math.cos(m) * r, cy + Math.sin(m) * r);
    c.rotate(m + (below ? -Math.PI / 2 : Math.PI / 2));
    c.fillText(ch, 0, 0);
    c.restore();
    a += dir * step;
  });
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

/** 1st Cavalry Division: yellow shield, the black bend, the black horse's head above it. */
function firstCav(c: Ctx) {
  const shield = path('M 8 14 Q 50 4 92 14 C 96 50 90 90 50 122 C 10 90 4 50 8 14 Z');
  cloth(c, shield, '#f8c40c', GREEN_EDGE, () => {
    shape(c, [[-5, 9], [105, 73], [105, 92], [-5, 28]], K);
    // the head above the bend, looking down to the left: ears, the long face, the neck cut off
    shape(c, 'M 60 20 L 61 12.5 L 64 17.4 L 66.6 12 L 67.6 18.4 C 73 19 79 21.4 84 26 C 88.4 30.4 90.6 38 90.6 50 L 82 53.6 C 79 49 74.6 43.4 70.4 39.6 C 69.4 41.4 67.4 42.6 64.6 42.6 C 62.4 42.6 60.8 41.6 59.6 40.6 L 55.8 41.4 C 53.6 41.8 51.4 40.6 51.4 38.4 C 51.4 36.8 52 35.4 52.8 34.2 L 57.8 24.4 C 58.4 22.6 59 21.2 60 20 Z', K);
    // the eye, the nostril, the mouth, and the line of the cheek in yellow
    shape(c, [[59.6, 25.4], [63.2, 23.6], [62.6, 26.2]], '#f8c40c');
    oval(c, 54.2, 36, 0.8, 1, '#f8c40c');
    line(c, [[52.4, 39.4], [56, 39.8]], '#f8c40c', 0.5);
    line(c, [[60.4, 32], [62.4, 36], [66.4, 37.4]], '#f8c40c', 0.45);
  });
}

// ------------------------------------------------------------------ 82nd Airborne

/** 82nd Airborne: the blue AIRBORNE tab over a red square, a white ring round a blue disc, white AA. */
function airborne82(c: Ctx) {
  arcTab(c, '#1c2c8c', '#101c64', WH);
  const sq = new Path2D();
  sq.roundRect(9, 36, 82, 86, 3);
  cloth(c, sq, R, '#981420', () => {
    oval(c, 50, 79, 35, 35, WH);
    oval(c, 50, 79, 31.5, 31.5, '#1c2c8c');
    // the two A's, side by side and overlapping at the middle, a blue gap round each
    const A = (x: number) => {
      const p = new Path2D(`M ${x - 12} 100 L ${x - 3} 60 C ${x - 2} 56 ${x + 2} 56 ${x + 3} 60 L ${x + 12} 100 L ${x + 6} 100 L ${x + 4} 90 L ${x - 4} 90 L ${x - 6} 100 Z M ${x - 2.6} 83.6 L ${x + 2.6} 83.6 L ${x} 70 Z`);
      c.save();
      c.fillStyle = '#1c2c8c';
      c.strokeStyle = '#1c2c8c';
      c.lineWidth = 2.4;
      c.stroke(p);
      c.fillStyle = WH;
      c.fill(p, 'evenodd');
      c.restore();
    };
    A(40.5);
    A(59.5);
  });
}

// ------------------------------------------------------------------ 101st Airborne

/** 101st Airborne: one white-edged piece, the black AIRBORNE tab over the black shield and the eagle. */
function airborne101(c: Ctx) {
  const outer = path('M 6 13 Q 50 -2 94 13 L 93 72 C 93 94 70 107 54 114 L 50 122 L 46 114 C 30 107 7 94 7 72 Z');
  cloth(c, outer, '#f2f2ee', '#d8d8d4', () => {
    // the tab, gold lettering inside a fine white line
    const tab = new Path2D();
    tab.arc(50, 92, 84, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    tab.arc(50, 92, 67, -Math.PI / 2 + 0.5, -Math.PI / 2 - 0.5, true);
    tab.closePath();
    shape(c, tab, K);
    const inner = new Path2D();
    inner.arc(50, 92, 81.4, -Math.PI / 2 - 0.47, -Math.PI / 2 + 0.47);
    inner.arc(50, 92, 69.6, -Math.PI / 2 + 0.47, -Math.PI / 2 - 0.47, true);
    inner.closePath();
    shape(c, inner, undefined, '#f2f2ee', 0.5);
    arcText(c, 'AIRBORNE', 50, 92, 75.4, -Math.PI / 2, 'bold 11px Arial, Helvetica, sans-serif', '#f0b820');
    // the shield, and the eagle's head on it looking left
    const shield = path('M 12 32 Q 50 25 88 32 L 88 72 C 88 91 68 102 52.6 109.6 L 50 115 L 47.4 109.6 C 32 102 12 91 12 72 Z');
    shape(c, shield, K);
    within(c, shield, () => {
      const head = path('M 40 53 C 44 45 54 41 63 42 C 72 43 80 50 83 60 C 86 70 85 80 90 90 L 84 88 L 86 96 L 79 92 L 80 100 L 73 95 L 72 103 L 66 97 L 63 104 C 60 95 56 82 50 74 L 44 70 Z');
      shape(c, head, '#f6f6f2');
      // grey in the feathers down the back of the neck
      within(c, head, () => {
        for (const [x, y] of [[78, 70], [74, 80], [70, 90]]) shape(c, [[x, y], [x + 10, y + 6], [x + 4, y + 7]], '#c8c8c4');
      });
      // the hooked beak open on the red tongue, the gold in two tones
      shape(c, 'M 30 66 C 34 64 40 65 46 66 L 47 71 C 40 72.4 34 70.6 30 66 Z', GOLD, '#7a5808', 0.5);
      shape(c, 'M 30.4 64.6 C 35 62.4 41 63 45.6 64.6 C 41 66.4 35 66.6 30.4 64.6 Z', '#d8202c');
      shape(c, 'M 42 50 C 34 48 26 52 23 59 C 22 63 24 66.4 27 64.4 C 30 61.4 34 60.4 38 61 L 44.4 62.4 Z', GOLD, '#7a5808', 0.5);
      shape(c, 'M 26 57 C 30 52 36 50.4 41 51 L 41.6 53 C 36 52.6 31 54.4 26 57 Z', '#ffe066');
      // the eye under a hard brow
      shape(c, [[48.4, 51.6], [56.4, 50.6], [54, 53.6], [49.4, 53.4]], K);
      oval(c, 53, 52.4, 0.8, 0.8, '#f6f6f2');
    });
  }, 3.6);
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
