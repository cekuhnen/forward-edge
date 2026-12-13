// Duty assignment patches, drawn by us from the real US Army shoulder sleeve insignia,
// simplified: flat cloth with a stitched (merrowed) edge and a hard shadow, like the boxes on
// the screens. Each is designed 100 x 125 units and fills the box it is given, kept at its shape.

import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { box, INK, line, oval, path, scene, shape, starPts, within, type Ctx, type Tones } from './paint';

export type Duty = 'training' | 'seasia' | 'camerica' | 'mideast' | 'europe';

const K = '#141414', WH = '#f8f6ee', Y = '#f6cc1c', R = '#d42028', B = '#1c3aa8';
const GOLD: Tones = { hi: '#ffe070', mid: '#eab020', lo: '#b07a08' };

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
function cloth(c: Ctx, outline: Path2D, fill: string, edge: string, art?: () => void) {
  // the shadow takes in the thick edge too
  c.save();
  c.translate(2.5, 3.5);
  shape(c, outline, shadow, shadow, 6.4);
  c.restore();
  shape(c, outline, fill);
  if (art) within(c, outline, art);
  shape(c, outline, undefined, INK, 6.4);
  shape(c, outline, undefined, edge, 4.6);
  c.save();
  c.setLineDash([1.6, 1.2]);
  shape(c, outline, undefined, 'rgba(255,255,255,0.3)', 1.4);
  c.restore();
}

/** The AIRBORNE tab worn over the airborne divisions' patches. */
function tab(c: Ctx, fill: string, text: string) {
  const p = new Path2D();
  p.roundRect(8, 3, 84, 19, 9);
  cloth(c, p, fill, fill === K ? '#2e2e2e' : '#10226a');
  c.fillStyle = text;
  c.font = 'bold 12px Arial, Helvetica, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('AIRBORNE', 50, 13, 72);
}

/** Army aviation training: blue shield, gold border, winged rotor. Ours, after the branch insignia. */
function training(c: Ctx) {
  const shield = path('M 10 8 L 90 8 L 90 64 Q 90 100 50 121 Q 10 100 10 64 Z');
  cloth(c, shield, '#2240b8', GOLD.mid, () => {
    // a darker field below the wings
    box(c, 0, 72, 100, 60, '#1a3296');
    for (const sx of [1, -1]) {
      c.save();
      c.translate(50, 0);
      c.scale(sx, 1);
      const wing = path('M 0 58 C -12 50 -28 42 -38 44 C -32 50 -26 54 -22 57 C -28 57 -32 59 -34 62 C -26 63 -20 63 -16 64 C -20 66 -22 68 -22 70 C -14 69 -6 68 0 68 Z');
      shape(c, wing, GOLD.mid);
      // the upper row of feathers in the light, the lowest in shade
      within(c, wing, () => {
        shape(c, [[0, 40], [-40, 40], [-40, 50], [-14, 57], [0, 58]], GOLD.hi);
        shape(c, [[0, 64], [-24, 63], [-24, 72], [0, 72]], GOLD.lo);
      });
      shape(c, wing, undefined, '#6a4404', 0.8);
      line(c, [[-30, 49], [-14, 56]], '#8a5c08', 0.8);
      line(c, [[-26, 61], [-10, 62]], '#8a5c08', 0.8);
      c.restore();
    }
    // the rotor: mast, blade and hub
    box(c, 48, 34, 4, 26, GOLD.mid, 0, '#6a4404', 0.6);
    box(c, 50, 34, 2, 26, GOLD.lo);
    box(c, 20, 31, 60, 5, GOLD.mid, 2.5, '#6a4404', 0.6);
    box(c, 22, 31.6, 56, 1.6, GOLD.hi, 1);
    oval(c, 50, 33.5, 5, 5, GOLD.hi, '#6a4404', 0.8);
    oval(c, 51, 34.5, 2.4, 2.4, GOLD.lo);
    // a star under the wings, each point lit on one side
    const pts = starPts(50, 88, 8, 3.4);
    shape(c, pts, GOLD.hi);
    within(c, pts, () => shape(c, [[50, 88], [60, 70], [70, 110], [40, 110]], GOLD.lo));
    shape(c, pts, undefined, '#6a4404', 0.6);
  });
}

/** 1st Cavalry Division: yellow shield, black diagonal, black horse's head. */
function firstCav(c: Ctx) {
  const shield = path('M 8 14 Q 50 2 92 14 Q 97 72 50 122 Q 3 72 8 14 Z');
  cloth(c, shield, Y, K, () => {
    shape(c, [[-4, 22], [14, 4], [106, 104], [88, 122]], K);
    // the horse's head, upper right, looking left
    shape(c, 'M 69 13 L 72 4 L 75 12 L 78 6 L 79 14 C 87 18 91 28 89 40 L 87 57 L 73 58 C 72 51 68 47 64 47 C 60 47 58 51 53 53 L 47 53 C 43 52 42 46 45 42 C 51 34 59 23 66 16 Z', K);
    // eye, nostril, the line of the cheek and the mane
    oval(c, 68, 24, 2.2, 1.6, Y);
    oval(c, 68.6, 24.2, 0.9, 0.9, K);
    oval(c, 47, 46, 1.2, 1.4, Y);
    line(c, [[58, 38], [66, 34], [72, 36]], '#5a4a10', 1);
    for (const [y, d] of [[20, 0], [28, 1], [36, 1.5], [44, 1.5]]) line(c, [[82 + d, y], [86 + d, y + 5]], '#5a4a10', 1);
  });
}

/** 82nd Airborne: AIRBORNE tab over a red square with a white ring, blue disc and white AA. */
function airborne82(c: Ctx) {
  tab(c, B, WH);
  const sq = new Path2D();
  sq.roundRect(8, 28, 84, 93, 4);
  cloth(c, sq, R, '#901018', () => {
    oval(c, 50, 74.5, 35, 35, WH);
    oval(c, 50, 74.5, 29.5, 29.5, B);
    oval(c, 50, 74.5, 29.5, 29.5, undefined, '#10226a', 1.2);
    for (const dx of [0, 20]) {
      line(c, [[31 + dx, 91], [40 + dx, 59], [49 + dx, 91]], WH, 5);
      line(c, [[34.5 + dx, 81], [45.5 + dx, 81]], WH, 4);
    }
  });
}

/** 101st Airborne: AIRBORNE tab over a black shield with a white eagle's head. */
function airborne101(c: Ctx) {
  tab(c, K, '#f0c020');
  const shield = path('M 10 29 Q 30 24 50 28 Q 70 24 90 29 L 90 80 Q 90 106 50 122 Q 10 106 10 80 Z');
  cloth(c, shield, '#1c1c1c', '#3a3a3a', () => {
    // the head, looking left, the neck running down to the right, feathers shaded grey behind
    const eagle = path('M 41 47 C 45 37 62 33 72 39 C 80 45 81 60 77 74 L 86 104 L 60 98 C 58 86 56 74 52 66 L 44 63 Z');
    shape(c, eagle, WH);
    within(c, eagle, () => {
      shape(c, [[70, 30], [90, 30], [96, 110], [76, 110], [74, 70]], '#c8c8c0');
      for (const [y, w] of [[76, 10], [84, 14], [92, 16]]) shape(c, [[62, y + 2], [62 + w * 0.7, y - 4], [62 + w * 0.7, y - 2], [62, y + 4]], '#a8a8a0');
    });
    // hooked yellow beak with its shaded underside, red tongue, the eye
    const beak = path('M 45 46 C 36 45 27 49 24 55 C 23 59 26 62 30 60 L 30 64 L 45 62 Z');
    shape(c, beak, '#f8d030');
    within(c, beak, () => shape(c, [[20, 58], [48, 56], [48, 66], [20, 66]], '#d89010'));
    shape(c, beak, undefined, '#6a4404', 0.7);
    shape(c, [[31, 58.5], [43, 57.5], [33, 61.5]], R);
    oval(c, 53, 48, 2.4, 2.4, K);
    oval(c, 52.4, 47.4, 0.7, 0.7, WH);
  });
}

/** 3rd Armored Division: yellow, blue and red triangle; the number, track, cannon and lightning. */
function armored3(c: Ctx) {
  const tri = path('M 50 5 L 97 120 L 3 120 Z');
  cloth(c, tri, Y, K, () => {
    box(c, 50, 66, 50, 59, R);
    box(c, 0, 66, 50, 59, B);
    c.fillStyle = K;
    c.font = 'bold 17px Arial, Helvetica, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('3', 50, 31);
    // the cannon pointing up, the track across the middle with its road wheels
    box(c, 47.5, 44, 5, 22, K);
    box(c, 22, 62, 56, 13, K, 6.5);
    for (const x of [30, 40, 50, 60, 70]) {
      oval(c, x, 68.5, 3, 3, '#6a6a6a');
      oval(c, x - 0.6, 67.9, 1, 1, '#a8a8a8');
    }
    // the lightning bolt, red edged in black
    const bolt: [number, number][] = [[34, 48], [56, 64], [47, 68], [68, 92]];
    line(c, bolt, K, 6);
    line(c, bolt, '#f03a30', 3);
  });
}

const PATCH: Record<Duty, (c: Ctx) => void> = {
  training, seasia: firstCav, camerica: airborne82, mideast: airborne101, europe: armored3,
};
