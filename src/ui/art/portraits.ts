// Small portraits for the three styles of flying: a soldier in a woodland patrol cap and
// aviator glasses, a pilot with the helmet visor up, and one with the visor down and the
// Apache's sight in front of his eye. Our own drawings.

import type { Style } from '../../sim/scoring';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { artImage, PORTRAIT_IMAGES } from './images';
import { lin, line, oval, rad, scene, shape, type Ctx } from './paint';

const INK = '#16140f';
const SKIN_HI = '#f6caa2', SKIN = '#e0a476', SKIN_LO = '#a8683e';

export function drawPortrait(g: Gfx, b: Box, style: Style) {
  const painting = artImage(PORTRAIT_IMAGES[style]);
  if (painting) {
    g.ctx.drawImage(painting, b.x, b.y, b.w, b.h);
    return;
  }
  // the bust stands on the bottom of the box; the drawing is 100 wide and about 112 tall
  scene(g, b, (c, h) => paintPortrait(c, 50, h, Math.min(1, h / 112), style), false);
}

/** The bust with the middle of its base at (x, y), `k` times its 100 x 112 size. */
export function paintPortrait(c: Ctx, x: number, y: number, k: number, style: Style) {
  c.save();
  c.translate(x, y);
  c.scale(k, k);
  torso(c, style);
  // the head sits low on the shoulders: no long neck
  c.translate(0, 8);
  head(c, style);
  if (style === 'regular') cap(c);
  else helmet(c, style === 'hazardous');
  c.restore();
}

/** Woodland camouflage blobs over whatever path is clipped. */
function woodland(c: Ctx, x0: number, y0: number, w: number, hh: number, seed: number) {
  const cols = ['#2f3b1f', '#6e5a37', '#15170f', '#3e5128'];
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 26; i++) {
    oval(c, x0 + rnd() * w, y0 + rnd() * hh, 3 + rnd() * 6, 1.6 + rnd() * 3, cols[i % 4], undefined, 1, rnd() * 3);
  }
}

function torso(c: Ctx, style: Style) {
  const regular = style === 'regular';
  const suit = regular
    ? lin(c, -40, -30, 40, 0, [[0, '#6b7c48'], [1, '#43522c']])
    : lin(c, -40, -30, 40, 0, [[0, '#7c8460'], [1, '#4b5236']]);
  const body = new Path2D('M -50 0 C -49 -16 -40 -26 -20 -29 L 20 -29 C 40 -26 49 -16 50 0 Z');
  shape(c, body, suit);
  if (regular) {
    c.save();
    c.clip(body);
    woodland(c, -50, -30, 100, 30, 7);
    c.restore();
  }
  // shade the far side
  shape(c, body, lin(c, -50, 0, 50, 0, [[0, 'rgba(255,255,255,0.06)'], [0.6, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.3)']]));
  shape(c, body, undefined, INK, 1);
  // neck, open collar and T-shirt
  shape(c, 'M -9 -42 L 9 -42 L 10.5 -27 L -10.5 -27 Z', lin(c, 0, -42, 0, -27, [[0, '#8a5230'], [0.5, SKIN_LO], [1, SKIN]]));
  shape(c, 'M -11 -29 L 0 -14 L 11 -29 Z', regular ? '#3c4527' : '#5a5236');
  const collar = regular ? '#56663a' : '#8c946e';
  shape(c, 'M -22 -29 L -11 -30 L -1 -15 L -13 -17 Z', collar, INK, 0.8);
  shape(c, 'M 22 -29 L 11 -30 L 1 -15 L 13 -17 Z', collar, INK, 0.8);
  if (regular) {
    // US ARMY tape and a name tape, black on olive
    shape(c, 'M -30 -14 L -14 -14 L -14 -9 L -30 -9 Z', '#24281a');
    shape(c, 'M 14 -14 L 30 -14 L 30 -9 L 14 -9 Z', '#24281a');
  } else {
    // leather name tag, wings above it
    shape(c, 'M 15 -18 L 31 -18 L 31 -10 L 15 -10 Z', '#4a3420', INK, 0.6);
    line(c, [[17, -15], [29, -15]], '#c8b080', 0.8);
    line(c, [[17, -12.5], [26, -12.5]], '#c8b080', 0.8);
    line(c, [[15, -21.5], [31, -21.5]], '#d0d4d8', 1.4);
    // zip of the flight suit
    line(c, [[0, -15], [0, 0]], 'rgba(20,20,10,0.6)', 1);
  }
}

function head(c: Ctx, style: Style) {
  // ears
  for (const sx of [-1, 1]) oval(c, sx * 20, -72, 4, 6.5, SKIN, INK, 0.7);
  // face
  shape(c, 'M -20 -82 C -20 -97 -11 -101 0 -101 C 11 -101 20 -97 20 -82 C 20 -66 15 -52 0 -48 C -15 -52 -20 -66 -20 -82 Z',
    rad(c, -2, -76, 30, [[0, SKIN_HI], [0.55, SKIN], [1, SKIN_LO]], -6, -84), INK, 0.9);
  // shadow under the cheekbones and the jaw
  shape(c, 'M -17 -66 C -14 -56 -8 -51 0 -50 C 8 -51 14 -56 17 -66 C 12 -58 6 -55 0 -55 C -6 -55 -12 -58 -17 -66 Z', 'rgba(140,70,30,0.35)');
  // nose and mouth
  line(c, [[1.5, -77], [3.5, -66], [0, -64.5]], 'rgba(120,60,30,0.75)', 1.2);
  shape(c, 'M -6.5 -58.5 Q 0 -56.5 6.5 -58.5 Q 0 -55 -6.5 -58.5 Z', '#9a4a3a', '#7a3426', 0.8);
  if (style === 'hazardous') return; // the visor covers the eyes
  if (style === 'regular') return aviators(c);
  // eyes, level and steady
  for (const sx of [-1, 1]) {
    oval(c, sx * 8, -75, 3.8, 2.2, '#f6f0e6');
    oval(c, sx * 8 + 0.4, -75, 1.9, 1.9, '#3a2a18');
    oval(c, sx * 8 + 0.9, -75.6, 0.6, 0.6, '#ffffff');
    line(c, [[sx * 3.5, -79.5], [sx * 8, -81], [sx * 13, -80]], '#4a3018', 1.8);
    line(c, [[sx * 4.5, -72.6], [sx * 11.5, -72.6]], 'rgba(120,60,30,0.4)', 0.7);
  }
}

function aviators(c: Ctx) {
  const glass = lin(c, 0, -80, 0, -68, [[0, '#4a5878'], [0.45, '#1a1d28'], [1, '#2c3244']]);
  for (const sx of [-1, 1]) {
    c.save();
    c.scale(sx, 1);
    shape(c, 'M 2.5 -80 L 17 -80 Q 18.5 -78 17 -73 Q 15 -67.5 9 -67.5 Q 3.5 -68 2.5 -74 Z', glass, '#c8b070', 0.9);
    line(c, [[5, -78.5], [10, -78.5]], 'rgba(255,255,255,0.7)', 0.9);
    line(c, [[17, -79], [20.5, -78]], '#c8b070', 0.9);
    c.restore();
  }
  line(c, [[-2.5, -78.5], [0, -79.5], [2.5, -78.5]], '#c8b070', 0.9);
}

/** Woodland patrol cap with a short bill. */
function cap(c: Ctx) {
  // hair at the temples
  shape(c, 'M -20 -84 L -17 -91 L -15 -84 Z', '#3a2616');
  shape(c, 'M 20 -84 L 17 -91 L 15 -84 Z', '#3a2616');
  const crown = new Path2D('M -21 -87 L -22 -109 Q 0 -113 22 -109 L 21 -87 Q 0 -91 -21 -87 Z');
  shape(c, crown, '#56683a');
  c.save();
  c.clip(crown);
  woodland(c, -24, -114, 48, 28, 12);
  shape(c, crown, lin(c, -22, 0, 22, 0, [[0, 'rgba(255,255,255,0.1)'], [1, 'rgba(0,0,0,0.3)']]));
  c.restore();
  shape(c, crown, undefined, INK, 1);
  // the bill and its shadow on the forehead
  shape(c, 'M -18 -86 Q 0 -83 18 -86 L 16 -83 Q 0 -80 -16 -83 Z', 'rgba(90,40,20,0.35)');
  shape(c, 'M -24 -89 Q 0 -94 24 -89 L 22 -85 Q 0 -88 -22 -85 Z', '#3c4a26', INK, 0.9);
}

/** Olive flight helmet; the visor up over the brow or down over the eyes. */
function helmet(c: Ctx, down: boolean) {
  const drab = rad(c, 0, -88, 40, [[0, '#a4aa86'], [0.5, '#6d7352'], [1, '#3c4030']], -10, -104);
  // shell round the head and over the ears, open at the face
  shape(c, 'M -28 -58 C -30 -76 -29 -98 -20 -107 C -12 -114 12 -114 20 -107 C 29 -98 30 -76 28 -58 L 21 -56 L 20 -84 C 15 -93 -15 -93 -20 -84 L -21 -56 Z',
    drab, INK, 1);
  // ear cups
  for (const sx of [-1, 1]) oval(c, sx * 24.5, -68, 5, 9, lin(c, 0, -77, 0, -59, [[0, '#7c8262'], [1, '#3a3e2c']]), INK, 0.8);
  // chin strap
  line(c, [[-22, -60], [-12, -51], [0, -48.5], [12, -51], [22, -60]], '#2a2a22', 1.2);
  if (down) {
    // dark visor over the eyes with the sky in it
    shape(c, 'M -22 -95 Q 0 -101 22 -95 L 21 -70 Q 12 -63 0 -64 Q -12 -63 -21 -70 Z',
      lin(c, 0, -100, 0, -64, [[0, '#4c5a80'], [0.35, '#141826'], [0.8, '#0c0e16'], [1, '#2a3450']]), INK, 1);
    shape(c, 'M -16 -93 L -9 -93 L -17 -70 L -20 -71 Z', 'rgba(170,200,255,0.28)');
    line(c, [[-18, -95.5], [18, -95.5]], '#2c2f24', 3.5);
    // the sight's monocle in front of the right eye, on its arm from the helmet
    line(c, [[-24, -82], [-14, -78]], '#1a1a1a', 2.4);
    oval(c, -10.5, -76.5, 5, 5, lin(c, 0, -81, 0, -72, [[0, '#4a4a4a'], [1, '#101010']]), '#000000', 0.8);
    oval(c, -10.5, -76.5, 2.6, 2.6, rad(c, -10.5, -76.5, 2.6, [[0, '#9cff9c'], [1, '#105020']]));
    // a red stripe down the crown
    line(c, [[0, -112], [0, -100]], '#c82018', 3);
  } else {
    // visor housing over the brow, the dark visor showing at its lower edge
    shape(c, 'M -22 -94 Q 0 -104 22 -94 L 21 -88 Q 0 -96 -21 -88 Z', '#141826', INK, 0.8);
    shape(c, 'M -22 -97 Q 0 -108 22 -97 L 22 -94 Q 0 -104 -22 -94 Z', '#5c6248', INK, 0.8);
    line(c, [[-12, -96.5], [-4, -98.5]], 'rgba(170,200,255,0.5)', 0.9);
  }
  // boom microphone from the left ear cup to the mouth
  line(c, [[22, -63], [16, -56], [8, -56]], '#1a1a1a', 1.4);
  oval(c, 6, -56.5, 3, 2.4, '#101010');
}
