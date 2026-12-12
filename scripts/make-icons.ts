// Draws the home screen icons (iPad, Android, browser tab) in the game's own pixel font and
// writes them to public/icons as PNG files. Run with: node scripts/make-icons.ts
// (Node 23 or later runs TypeScript as it is.) The PNGs are committed, so this only needs
// running again when the icon changes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { FONTS } from '../src/ui/font.ts';

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const SKY = hex('#2030c0'), SKY_HI = hex('#5870f0'), HILL = hex('#2a7a30'), HILL_DARK = hex('#1c5422');
const GROUND = hex('#5a4a2a'), YELLOW = hex('#f8e030'), SHADOW = hex('#000000'), ROTOR = hex('#101018');

/** The icon on a square grid of g logical pixels. */
function design(g: number): RGB[][] {
  const px: RGB[][] = Array.from({ length: g }, () => Array.from({ length: g }, () => SKY));
  const set = (x: number, y: number, c: RGB) => {
    if (x >= 0 && y >= 0 && x < g && y < g) px[y][x] = c;
  };
  // sky: lighter towards the horizon, in dithered bands like the title screen
  const horizon = Math.round(g * 0.74);
  for (let y = 0; y < horizon; y++) {
    const t = y / horizon;
    for (let x = 0; x < g; x++) set(x, y, t > 0.55 && (x + y) % 2 === 0 ? SKY_HI : t > 0.8 ? SKY_HI : SKY);
  }
  // hills and the ground
  for (let x = 0; x < g; x++) {
    const hill = Math.round(horizon - 3 - 3 * Math.sin((x / g) * Math.PI * 2.2 + 0.6) - 2 * Math.sin((x / g) * Math.PI * 5));
    for (let y = hill; y < g; y++) set(x, y, y < horizon + 2 ? ((x + y) % 2 ? HILL : HILL_DARK) : y < horizon + 4 ? HILL_DARK : GROUND);
  }
  // the words, bold, with a drop shadow
  const word = (s: string, y: number) => {
    const f = FONTS.bold;
    const w = [...s].reduce((n, ch) => n + f.glyphs[ch].w + f.gap, -f.gap);
    let x = Math.round((g - w) / 2);
    for (const ch of s) {
      const gl = f.glyphs[ch];
      gl.rows.forEach((row, ry) => {
        for (let bx = 0; bx < gl.w; bx++) {
          if (row & (1 << (gl.w - 1 - bx))) {
            set(x + bx + 1, y + ry + 1, SHADOW);
            set(x + bx, y + ry, YELLOW);
          }
        }
      });
      x += gl.w + f.gap;
    }
  };
  const mid = Math.round(g * 0.27);
  word('LOW', mid - 9);
  word('LEVEL', mid + 1);
  // a helicopter low over the hills: body, tail and rotor
  const hx = Math.round(g * 0.62), hy = mid + 12;
  for (let x = -3; x <= 3; x++) for (let y = 0; y <= 2; y++) set(hx + x, hy + y, ROTOR);
  for (let x = 4; x <= 9; x++) set(hx + x, hy + 1, ROTOR);
  set(hx + 9, hy, ROTOR);
  for (let x = -6; x <= 6; x++) set(hx + x, hy - 2, ROTOR);
  set(hx, hy - 1, ROTOR);
  return px;
}

/** A PNG of the design, n pixels square (nearest pixel, so it stays sharp). */
function png(px: RGB[][], n: number): Buffer {
  const scale = n / px.length;
  const raw = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) {
    const o = y * (n * 3 + 1);
    raw[o] = 0;
    for (let x = 0; x < n; x++) raw.set(px[Math.floor(y / scale)][Math.floor(x / scale)], o + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n, 0);
  head.writeUInt32BE(n, 4);
  head[8] = 8; // bits per channel
  head[9] = 2; // RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// size in pixels -> the grid it is drawn on (whole pixels where it divides evenly)
const SIZES: [number, number][] = [[180, 45], [192, 48], [512, 48], [32, 32]];
mkdirSync('public/icons', { recursive: true });
for (const [size, grid] of SIZES) {
  writeFileSync(`public/icons/icon-${size}.png`, png(design(grid), size));
}
console.log('icons written');
