// Small portraits for the three styles of flying: a soldier in a woodland patrol cap and
// aviator glasses, a pilot with the helmet visor up, and one with the visor down and the
// Apache's sight in front of his eye. Flat colours, the light from the upper left, shadows
// as hard-edged shapes. Our own drawings.

import type { Style } from '../../sim/scoring';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { artImage, PORTRAIT_IMAGES } from './images';
import { pixelArt, shows } from './pixel';
import { box, ellipse, INK, line, oval, path, scene, shape, within, type Ctx, type Tones } from './paint';

const SKIN: Tones = { hi: '#f8c8a0', mid: '#e8a878', lo: '#c07a4c' };
const LIPS = '#a8503c';
const HELMET: Tones = { hi: '#959b70', mid: '#6f7552', lo: '#4a4f36' };

export function drawPortrait(g: Gfx, b: Box, style: Style) {
  const painting = artImage(PORTRAIT_IMAGES[style]);
  if (painting) {
    g.ctx.drawImage(painting, b.x, b.y, b.w, b.h);
    return;
  }
  // the bust stands on the bottom of the box; the drawing is 100 wide and about 112 tall
  pixelArt(g, b, `portrait:${style}`, (g) => scene(g, b, (c, h) => paintPortrait(c, 50, h, Math.min(1, h / 112), style), false), 2);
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
  const cols = ['#2f3b1f', '#7a6038', '#15170f', '#465a2c'];
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 26; i++) {
    oval(c, x0 + rnd() * w, y0 + rnd() * hh, 3 + rnd() * 6, 1.6 + rnd() * 3, cols[i % 4], undefined, 1, rnd() * 3);
  }
}

function torso(c: Ctx, style: Style) {
  const regular = style === 'regular';
  const suit: Tones = regular ? { hi: '#7e9052', mid: '#617240', lo: '#3e4a28' } : { hi: '#8e9670', mid: '#6e7654', lo: '#4a5038' };
  const body = path('M -50 0 C -49 -16 -40 -26 -20 -29 L 20 -29 C 40 -26 49 -16 50 0 Z');
  shape(c, body, suit.mid);
  within(c, body, () => {
    if (regular) woodland(c, -50, -30, 100, 30, 7);
    // the light on the near shoulder, the far side in shade
    shape(c, 'M -50 0 C -49 -16 -40 -26 -20 -29 L -18 -29 C -34 -24 -42 -14 -42 0 Z', regular ? 'rgba(255,255,255,0.14)' : suit.hi);
    shape(c, 'M 50 0 C 49 -16 40 -26 20 -29 L 26 -29 C 30 -18 30 -8 28 0 Z', regular ? 'rgba(0,0,0,0.3)' : suit.lo);
  });
  shape(c, body, undefined, INK, 1);
  // neck in the shade of the jaw, open collar and T-shirt
  shape(c, 'M -9 -42 L 9 -42 L 10.5 -27 L -10.5 -27 Z', SKIN.mid);
  shape(c, 'M -9 -42 L 9 -42 L 9.5 -34 Q 0 -30 -9.5 -34 Z', SKIN.lo);
  shape(c, 'M -11 -29 L 0 -14 L 11 -29 Z', regular ? '#3c4527' : '#4e4a30');
  const collar = regular ? '#56663a' : suit.hi;
  shape(c, 'M -22 -29 L -11 -30 L -1 -15 L -13 -17 Z', collar, INK, 0.8);
  shape(c, 'M 22 -29 L 11 -30 L 1 -15 L 13 -17 Z', regular ? '#3e4a28' : suit.lo, INK, 0.8);
  if (regular) {
    // US ARMY tape and a name tape, black on olive, the letters as stitched dashes
    for (const x0 of [-30, 14]) {
      shape(c, [[x0, -14], [x0 + 16, -14], [x0 + 16, -9], [x0, -9]], '#24281a');
      for (let x = x0 + 2.5; x < x0 + 14; x += 2.8) line(c, [[x, -11.5], [x + 1.4, -11.5]], '#8a8a60', 1);
    }
  } else {
    // leather name tag, silver wings above it, the zip of the flight suit
    shape(c, 'M 15 -18 L 31 -18 L 31 -10 L 15 -10 Z', '#4a3420', INK, 0.6);
    line(c, [[17, -15], [29, -15]], '#c8b080', 0.8);
    line(c, [[17, -12.5], [26, -12.5]], '#c8b080', 0.8);
    shape(c, 'M 15 -21 L 21 -23 L 23 -22 L 25 -23 L 31 -21 L 23 -20.4 Z', '#d8dce0', INK, 0.4);
    line(c, [[0, -15], [0, 0]], suit.lo, 1.2);
    for (const side of [-1, 1]) line(c, [[side * 34, -12], [side * 40, -2]], suit.lo, 0.8);
  }
}

function head(c: Ctx, style: Style) {
  // ears, the far one shaded
  oval(c, -20, -72, 4, 6.5, SKIN.mid, INK, 0.7);
  oval(c, 20, -72, 4, 6.5, SKIN.lo, INK, 0.7);
  oval(c, -20.6, -72, 1.6, 3.4, SKIN.lo);
  // face: lit on the left, a hard shadow down the right cheek and under the jaw
  const face = path('M -20 -82 C -20 -97 -11 -101 0 -101 C 11 -101 20 -97 20 -82 C 20 -66 15 -52 0 -48 C -15 -52 -20 -66 -20 -82 Z');
  shape(c, face, SKIN.mid);
  within(c, face, () => {
    shape(c, 'M 9 -101 C 12 -90 12 -78 9 -68 C 7 -60 4 -54 -2 -48 L 24 -48 L 24 -101 Z', SKIN.lo);
    shape(c, 'M -17 -66 C -14 -56 -8 -51 0 -50 C 8 -51 14 -56 17 -66 L 17 -46 L -17 -46 Z', SKIN.lo);
    // the light on the brow
    shape(c, 'M -16 -88 C -14 -94 -8 -96 -2 -96 C -8 -93 -12 -90 -13 -86 Z', SKIN.hi);
  });
  shape(c, face, undefined, INK, 0.9);
  // nose: its shadow to the right, the lit ridge; then the mouth
  shape(c, [[2, -78], [5, -66], [0.5, -64.5], [1.5, -66.5]], SKIN.lo);
  line(c, [[0.4, -77], [1, -67]], SKIN.hi, 0.9);
  shape(c, 'M -6.5 -58.5 Q 0 -56.5 6.5 -58.5 Q 0 -55 -6.5 -58.5 Z', LIPS, '#7a3426', 0.8);
  line(c, [[-3, -55], [3, -55]], SKIN.hi, 0.7);
  if (style === 'hazardous') return; // the visor covers the eyes
  if (style === 'regular') return aviators(c);
  // eyes, level and steady
  const small = !shows(c, 0.8);
  for (const sx of [-1, 1]) {
    if (small) {
      // a few whole pixels each: the white, the iris in it, a clear row, the brow above
      box(c, sx * 8 - 3.8, -76.4, 7.6, 3.4, '#f6f0e6');
      box(c, sx * 8 - 1.4, -76.4, 2.8, 3.4, '#3a2a18');
      line(c, [[sx * 3.8, -80.4], [sx * 12.6, -80.4]], '#5e3c20', 1.6);
      continue;
    }
    oval(c, sx * 8, -75, 3.8, 2.2, '#f6f0e6');
    oval(c, sx * 8 + 0.4, -75, 1.9, 1.9, '#3a2a18');
    oval(c, sx * 8 + 0.9, -75.6, 0.6, 0.6, '#ffffff');
    line(c, [[sx * 4.2, -76.8], [sx * 11.8, -76.8]], INK, 0.6);
    line(c, [[sx * 3.5, -79.5], [sx * 8, -81], [sx * 13, -80]], '#4a3018', 1.8);
    line(c, [[sx * 4.5, -72.4], [sx * 11.5, -72.4]], SKIN.lo, 0.7);
  }
}

function aviators(c: Ctx) {
  for (const sx of [-1, 1]) {
    c.save();
    c.scale(sx, 1);
    const lens = path('M 2.5 -80 L 17 -80 Q 18.5 -78 17 -73 Q 15 -67.5 9 -67.5 Q 3.5 -68 2.5 -74 Z');
    shape(c, lens, '#1c202c');
    // the sky in the top of the lens, a sharp glint
    within(c, lens, () => box(c, 0, -81, 20, 5, '#46557a'));
    line(c, [[5, -78.6], [9.5, -78.6]], '#d8e4f8', 0.9);
    shape(c, lens, undefined, '#d0b878', 0.9);
    line(c, [[17, -79], [20.5, -78]], '#d0b878', 0.9);
    c.restore();
  }
  line(c, [[-2.5, -78.5], [0, -79.5], [2.5, -78.5]], '#d0b878', 0.9);
}

/** Woodland patrol cap with a short bill. */
function cap(c: Ctx) {
  // hair at the temples
  shape(c, 'M -20 -84 L -17 -91 L -15 -84 Z', '#3a2616');
  shape(c, 'M 20 -84 L 17 -91 L 15 -84 Z', '#3a2616');
  const crown = path('M -21 -87 L -22 -109 Q 0 -113 22 -109 L 21 -87 Q 0 -91 -21 -87 Z');
  shape(c, crown, '#56683a');
  within(c, crown, () => {
    woodland(c, -24, -114, 48, 28, 12);
    shape(c, [[12, -114], [24, -114], [24, -86], [12, -86]], 'rgba(0,0,0,0.28)');
    shape(c, [[-24, -114], [-14, -114], [-14, -86], [-24, -86]], 'rgba(255,255,255,0.12)');
  });
  shape(c, crown, undefined, INK, 1);
  // the bill and its shadow on the forehead
  shape(c, 'M -18 -86 Q 0 -83 18 -86 L 16 -82 Q 0 -79 -16 -82 Z', SKIN.lo);
  shape(c, 'M -24 -89 Q 0 -94 24 -89 L 22 -85 Q 0 -88 -22 -85 Z', '#3c4a26', INK, 0.9);
  line(c, [[-20, -88.4], [0, -91.6], [10, -91]], '#5c6e3c', 0.7);
}

/** Olive flight helmet; the visor up over the brow or down over the eyes. */
function helmet(c: Ctx, down: boolean) {
  // shell round the head and over the ears, open at the face: lit crown, shaded far side
  const shell = path('M -28 -58 C -30 -76 -29 -98 -20 -107 C -12 -114 12 -114 20 -107 C 29 -98 30 -76 28 -58 L 21 -56 L 20 -84 C 15 -93 -15 -93 -20 -84 L -21 -56 Z');
  shape(c, shell, HELMET.mid);
  within(c, shell, () => {
    oval(c, -8, -104, 13, 7, HELMET.hi, undefined, 1, -0.3);
    shape(c, 'M 14 -116 C 26 -104 30 -80 30 -54 L 22 -54 C 22 -76 20 -96 10 -114 Z', HELMET.lo);
  });
  shape(c, shell, undefined, INK, 1);
  // ear cups, the far one in shade, a seam round each
  for (const sx of [-1, 1]) {
    const cup = ellipse(sx * 24.5, -68, 5, 9);
    shape(c, cup, sx < 0 ? HELMET.mid : HELMET.lo);
    within(c, cup, () => box(c, sx * 24.5 - 6, -64, 12, 6, sx < 0 ? HELMET.lo : '#363a28'));
    shape(c, cup, undefined, INK, 0.8);
    oval(c, sx * 24.5, -68, 2.6, 5.4, undefined, 'rgba(0,0,0,0.35)', 0.5);
  }
  // chin strap and its buckle
  line(c, [[-22, -60], [-12, -51], [0, -48.5], [12, -51], [22, -60]], '#2a2a22', 1.2);
  box(c, 10, -53, 3, 2.4, '#b8bcc0', 0.4);
  if (down) {
    // dark visor over the eyes, the sky reflected across its top, a streak of light
    const visor = path('M -22 -95 Q 0 -101 22 -95 L 21 -70 Q 12 -63 0 -64 Q -12 -63 -21 -70 Z');
    shape(c, visor, '#12151e');
    within(c, visor, () => {
      shape(c, [[-24, -102], [24, -102], [24, -88], [-24, -84]], '#3c4a6e');
      shape(c, [[-24, -88], [24, -92], [24, -86], [-24, -81]], '#262f48');
      shape(c, [[-16, -100], [-10, -100], [-18, -66], [-21, -66]], 'rgba(190,215,255,0.32)');
    });
    shape(c, visor, undefined, INK, 1);
    line(c, [[-18, -95.5], [18, -95.5]], '#2c2f24', 3.5);
    // the sight's monocle in front of the right eye, on its arm from the helmet, the symbols lit green
    line(c, [[-24, -82], [-14, -78]], '#1a1a1a', 2.4);
    oval(c, -10.5, -76.5, 5, 5, '#2a2a2a', INK, 0.8);
    oval(c, -11.2, -77.2, 4, 4, '#4a4a4a');
    oval(c, -10.5, -76.5, 2.8, 2.8, '#0e3a16');
    oval(c, -10.5, -76.5, 1.6, 1.6, '#7cf07c');
    oval(c, -11, -77, 0.6, 0.6, '#e0ffe0');
    // a red stripe down the crown
    line(c, [[0, -112], [0, -100]], '#c82018', 3);
    line(c, [[-0.8, -111], [-0.8, -101]], '#f05040', 0.8);
  } else {
    // visor housing over the brow, the dark visor showing at its lower edge
    shape(c, 'M -22 -94 Q 0 -104 22 -94 L 21 -88 Q 0 -96 -21 -88 Z', '#141826', INK, 0.8);
    shape(c, 'M -22 -97 Q 0 -108 22 -97 L 22 -94 Q 0 -104 -22 -94 Z', '#5c6248', INK, 0.8);
    line(c, [[-12, -96.6], [-4, -98.6]], '#8a9ac0', 0.9);
    // the knob that runs the visor
    oval(c, 0, -104.5, 2, 1.4, '#2a2a22', INK, 0.4);
  }
  // boom microphone from the left ear cup to the mouth
  line(c, [[22, -63], [16, -56], [8, -56]], '#1a1a1a', 1.4);
  oval(c, 6, -56.5, 3, 2.4, '#101010');
  oval(c, 5.2, -57.2, 1, 0.7, '#4a4a4a');
}
