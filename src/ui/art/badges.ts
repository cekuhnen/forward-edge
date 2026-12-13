// Duty assignment patches, drawn by us from the real US Army shoulder sleeve insignia,
// simplified: cloth with a stitched (merrowed) edge, a little shading and a soft shadow.
// Each is designed 100 x 125 units and fills the box it is given, kept at its shape.

import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { box, lin, line, oval, scene, shadowed, shape, type Ctx, type Fill } from './paint';

export type Duty = 'training' | 'seasia' | 'camerica' | 'mideast' | 'europe';

const K = '#141414', WH = '#f8f6ee', Y = '#f6cc1c', R = '#d42028', B = '#1c3aa8', GOLD = '#e8a820';

export function drawDutyPatch(g: Gfx, b: Box, d: Duty) {
  scene(g, b, (c, h) => {
    const k = Math.min(1, h / 125);
    c.translate(50, h / 2);
    c.scale(k, k);
    c.translate(-50, -62.5);
    PATCH[d](c);
  }, false);
}

/**
 * One piece of cloth: the shadow under it, the fill, whatever `art` paints inside it,
 * light from the top left, and the stitched edge.
 */
function cloth(c: Ctx, outline: Path2D, fill: Fill, edge: string, art?: () => void) {
  shadowed(c, 1.5, 2.5, 3, 'rgba(0,0,0,0.35)', () => shape(c, outline, fill));
  c.save();
  c.clip(outline);
  art?.();
  shape(c, outline, lin(c, 0, 0, 100, 125, [[0, 'rgba(255,255,255,0.22)'], [0.5, 'rgba(255,255,255,0)'], [1, 'rgba(0,0,0,0.25)']]));
  c.restore();
  // the merrowed edge: a thick roll of thread with its twist showing
  shape(c, outline, undefined, edge, 5);
  c.save();
  c.setLineDash([1.6, 1.2]);
  shape(c, outline, undefined, 'rgba(255,255,255,0.28)', 1.4);
  c.restore();
}

/** The AIRBORNE tab worn over the airborne divisions' patches. */
function tab(c: Ctx, fill: string, text: string) {
  const p = new Path2D();
  p.roundRect(8, 3, 84, 19, 9);
  cloth(c, p, fill, fill === K ? '#2a2a2a' : '#10226a');
  c.fillStyle = text;
  c.font = 'bold 12px Arial, Helvetica, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('AIRBORNE', 50, 13, 72);
}

/** Army aviation training: blue shield, gold border, winged rotor. Ours, after the branch insignia. */
function training(c: Ctx) {
  const shield = new Path2D('M 10 8 L 90 8 L 90 64 Q 90 100 50 121 Q 10 100 10 64 Z');
  cloth(c, shield, lin(c, 0, 8, 0, 121, [[0, '#2e4ec8'], [1, '#142470']]), GOLD, () => {
    const gold = lin(c, 0, 30, 0, 80, [[0, '#ffe070'], [1, '#c88410']]);
    for (const sx of [1, -1]) {
      c.save();
      c.translate(50, 0);
      c.scale(sx, 1);
      shape(c, 'M 0 58 C -12 50 -28 42 -38 44 C -32 50 -26 54 -22 57 C -28 57 -32 59 -34 62 C -26 63 -20 63 -16 64 C -20 66 -22 68 -22 70 C -14 69 -6 68 0 68 Z', gold, '#7a5008', 0.8);
      line(c, [[-30, 49], [-14, 56]], 'rgba(120,80,8,0.7)', 0.8);
      line(c, [[-26, 61], [-10, 62]], 'rgba(120,80,8,0.7)', 0.8);
      c.restore();
    }
    box(c, 48, 34, 4, 26, gold);
    box(c, 20, 31, 60, 5, gold, 2.5);
    oval(c, 50, 33.5, 5, 5, gold, '#7a5008', 0.8);
    // a star under the wings
    const pts: [number, number][] = [];
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? 3.4 : 8;
      pts.push([50 + Math.cos(a) * r, 86 + Math.sin(a) * r]);
    }
    shape(c, pts, gold);
  });
}

/** 1st Cavalry Division: yellow shield, black diagonal, black horse's head. */
function firstCav(c: Ctx) {
  const shield = new Path2D('M 8 14 Q 50 2 92 14 Q 97 72 50 122 Q 3 72 8 14 Z');
  cloth(c, shield, lin(c, 0, 0, 0, 125, [[0, '#ffdc40'], [1, Y]]), K, () => {
    shape(c, [[-4, 22], [14, 4], [106, 104], [88, 122]], K);
    // the horse's head, upper right, looking left
    shape(c, 'M 69 13 L 72 4 L 75 12 L 78 6 L 79 14 C 87 18 91 28 89 40 L 87 57 L 73 58 C 72 51 68 47 64 47 C 60 47 58 51 53 53 L 47 53 C 43 52 42 46 45 42 C 51 34 59 23 66 16 Z', K);
    oval(c, 68, 24, 2, 1.5, Y);
    oval(c, 47, 46, 1.2, 1.4, Y);
    line(c, [[80, 18], [84, 30], [83, 44]], 'rgba(255,220,64,0.35)', 0.8);
  });
}

/** 82nd Airborne: AIRBORNE tab over a red square with a white ring, blue disc and white AA. */
function airborne82(c: Ctx) {
  tab(c, B, WH);
  const sq = new Path2D();
  sq.roundRect(8, 28, 84, 93, 4);
  cloth(c, sq, lin(c, 0, 28, 0, 121, [[0, '#e83038'], [1, '#b01820']]), '#901018', () => {
    oval(c, 50, 74.5, 35, 35, WH);
    oval(c, 50, 74.5, 29.5, 29.5, lin(c, 0, 45, 0, 104, [[0, '#2a4cc8'], [1, '#14287a']]));
    for (const dx of [0, 20]) {
      line(c, [[31 + dx, 91], [40 + dx, 59], [49 + dx, 91]], WH, 5);
      line(c, [[34.5 + dx, 81], [45.5 + dx, 81]], WH, 4);
    }
  });
}

/** 101st Airborne: AIRBORNE tab over a black shield with a white eagle's head. */
function airborne101(c: Ctx) {
  tab(c, K, '#f0c020');
  const shield = new Path2D('M 10 29 Q 30 24 50 28 Q 70 24 90 29 L 90 80 Q 90 106 50 122 Q 10 106 10 80 Z');
  cloth(c, shield, lin(c, 0, 28, 0, 122, [[0, '#303030'], [1, '#0c0c0c']]), '#3a3a3a', () => {
    // the head, looking left, the neck running down to the right
    shape(c, 'M 41 47 C 45 37 62 33 72 39 C 80 45 81 60 77 74 L 86 104 L 60 98 C 58 86 56 74 52 66 L 44 63 Z', lin(c, 0, 35, 0, 100, [[0, '#ffffff'], [1, '#d8d8d0']]));
    for (const [y, w] of [[76, 10], [84, 14], [92, 16]]) line(c, [[66, y], [66 + w * 0.6, y - 4]], 'rgba(0,0,0,0.25)', 1);
    // hooked yellow beak, red tongue, the eye
    shape(c, 'M 45 46 C 36 45 27 49 24 55 C 23 59 26 62 30 60 L 30 64 L 45 62 Z', lin(c, 0, 45, 0, 64, [[0, '#ffd840'], [1, '#d89810']]), '#7a5008', 0.7);
    shape(c, [[31, 58.5], [43, 57.5], [33, 61.5]], R);
    oval(c, 53, 48, 2.2, 2.2, K);
  });
}

/** 3rd Armored Division: yellow, blue and red triangle; the number, track, cannon and lightning. */
function armored3(c: Ctx) {
  const tri = new Path2D('M 50 5 L 97 120 L 3 120 Z');
  cloth(c, tri, Y, K, () => {
    shape(c, [[50, 66], [100, 66], [100, 125], [50, 125]], lin(c, 0, 66, 0, 125, [[0, '#e02a30'], [1, '#a81820']]));
    shape(c, [[0, 66], [50, 66], [50, 125], [0, 125]], lin(c, 0, 66, 0, 125, [[0, '#2444b8'], [1, '#162a80']]));
    c.fillStyle = K;
    c.font = 'bold 17px Arial, Helvetica, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('3', 50, 31);
    // the cannon pointing up, the track across the middle
    box(c, 47.5, 44, 5, 22, K);
    box(c, 22, 62, 56, 13, K, 6.5);
    for (const x of [30, 40, 50, 60, 70]) oval(c, x, 68.5, 3, 3, '#5a5a5a');
    // the lightning bolt, red edged in black
    const bolt: [number, number][] = [[34, 48], [56, 64], [47, 68], [68, 92]];
    line(c, bolt, K, 6);
    line(c, bolt, '#f03a30', 3);
  });
}

const PATCH: Record<Duty, (c: Ctx) => void> = {
  training, seasia: firstCav, camerica: airborne82, mideast: airborne101, europe: armored3,
};
