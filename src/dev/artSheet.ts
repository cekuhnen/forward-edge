// Dev page (art.html): every menu picture at the size the game shows it, to check them by eye.
// ?s=4 sets how many screen pixels a logical pixel is across (it is 1.2 times that tall).
// ?px=2 sets the art's pixels per logical pixel (0: smooth vector, 1: the 320 x 200 grid).

import type { Medal } from '../sim/career';
import type { Style } from '../sim/scoring';
import { Gfx, PIXEL_ASPECT } from '../ui/gfx';
import { drawDutyPatch, type Duty } from '../ui/art/badges';
import { drawIcon, drawStyleTile, type Icon } from '../ui/art/icons';
import { drawInsignia, drawMedal, drawRibbon } from '../ui/art/medals';
import { drawPortrait } from '../ui/art/portraits';
import { setArtPixels } from '../ui/art/pixel';

const params = new URLSearchParams(location.search);
const s = Number(params.get('s') ?? 4);
setArtPixels(Number(params.get('px') ?? 2));
const LW = 400, LH = 400;
const canvas = document.createElement('canvas');
canvas.width = LW * s;
canvas.height = LH * s * PIXEL_ASPECT;
canvas.style.width = `${(LW * s) / devicePixelRatio}px`;
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d')!;
ctx.setTransform(s, 0, 0, s * PIXEL_ASPECT, 0, 0);
const g = new Gfx(ctx);

g.rect(0, 0, LW, LH, '#ffffff');
const label = (t: string, x: number, y: number) => {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `${3 * s}px monospace`;
  ctx.fillStyle = '#555';
  ctx.fillText(t, x * s, y * s * PIXEL_ASPECT);
  ctx.restore();
};

// on the ground: 30 x 18, as the landed screen shows them
const ground: Icon[] = ['inspect', 'takeoff', 'rearm', 'refuel', 'repair', 'walk'];
label('landed screen 30 x 18 (last one faded)', 4, 5);
ground.forEach((ic, i) => drawIcon(g, { x: 4 + i * 36, y: 8, w: 30, h: 18 }, ic));
drawIcon(g, { x: 4 + 6 * 36, y: 8, w: 30, h: 18 }, 'rearm', true);
drawIcon(g, { x: 4 + 7 * 36, y: 8, w: 30, h: 18 }, 'refuel', true);

// what next: 44 x 33
label('what next 44 x 33', 4, 32);
(['fly', 'style', 'transfer', 'leave'] as Icon[]).forEach((ic, i) => drawIcon(g, { x: 4 + i * 50, y: 35, w: 44, h: 33 }, ic));
label('arming 72 x 34', 210, 32);
drawIcon(g, { x: 210, y: 35, w: 72, h: 34 }, 'takeoff');

// styles: tiles 34 x 40, portraits 28 x 32
const styles: Style[] = ['regular', 'volunteer', 'hazardous'];
label('style tiles 34 x 40, portraits 28 x 32', 4, 74);
styles.forEach((st, i) => drawStyleTile(g, { x: 4 + i * 40, y: 77, w: 34, h: 40 }, st));
styles.forEach((st, i) => drawPortrait(g, { x: 130 + i * 34, y: 77, w: 28, h: 32 }, st));

// patches: 26 x 27 in the list, 30 x 32 on the summary
const duties: Duty[] = ['training', 'seasia', 'camerica', 'mideast', 'europe'];
label('patches 26 x 27, then 30 x 32', 4, 123);
duties.forEach((d, i) => drawDutyPatch(g, { x: 4 + i * 32, y: 126, w: 26, h: 27 }, d));
duties.forEach((d, i) => drawDutyPatch(g, { x: 170 + i * 36, y: 126, w: 30, h: 32 }, d));
// and large, to check their detail
label('patches large, 64 x 66', 4, 330);
duties.forEach((d, i) => drawDutyPatch(g, { x: 4 + i * 74, y: 333, w: 64, h: 66 }, d));

// medals in the record's case: 24 x 66 on dark
const medals: Medal[] = ['nds', 'acm', 'am', 'bsm', 'ph', 'ss', 'dsc', 'moh', 'ecm', 'mecm', 'seacm', 'cacm'];
label('medals 24 x 66, insignia, ribbons; ceremony 22 x 37; debrief 28 x 50', 4, 165);
g.rect(2, 168, LW - 4, 156, '#101010');
medals.forEach((m, i) => drawMedal(g, { x: 6 + i * 32, y: 171, w: 24, h: 66 }, m));
for (let r = 0; r < 8; r++) {
  g.rect(6 + r * 26, 242, 24, 16, '#c8c8d0');
  drawInsignia(g, { x: 7 + r * 26, y: 243, w: 22, h: 14 }, r);
}
medals.forEach((m, i) => drawRibbon(g, { x: 6 + i * 22, y: 263, w: 18, h: 7 }, m));
(['moh', 'dsc', 'ss', 'am'] as Medal[]).forEach((m, i) => drawMedal(g, { x: 6 + i * 30, y: 275, w: 22, h: 37 }, m));
(['bsm', 'ph', 'mecm'] as Medal[]).forEach((m, i) => drawMedal(g, { x: 140 + i * 40, y: 272, w: 28, h: 50 }, m));
