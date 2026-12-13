// Pictures for the choice lists: what next after a mission, and what to do on the ground.
// Each is a small flat scene filling its tile (about 30 x 18 logical pixels and up): solid
// colours, hard-edged shading, thin dark outlines. The ground crew's jobs sit on the blue tile
// of the screens. Our own drawings.

import type { Style } from '../../sim/scoring';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { drawDutyPatch } from './badges';
import { paintPortrait } from './portraits';
import { at, bands, box, drop, ellipse, INK, line, oval, path, scene, shape, within, type Ctx, type Pt, type Tones } from './paint';

export type Icon = 'fly' | 'style' | 'transfer' | 'leave' | 'inspect' | 'takeoff' | 'rearm' | 'refuel' | 'repair' | 'walk';

/** The blue of the screens' values and titles, as the tile behind the ground crew's jobs. */
const TILE: Tones = { hi: '#2a48c8', mid: '#1830a8', lo: '#0e1e78' };
const OLIVE: Tones = { hi: '#848f5c', mid: '#5f6941', lo: '#3b4228' };
const GLASS: Tones = { hi: '#d4f0fc', mid: '#6cb4dc', lo: '#28597a' };
const STEEL: Tones = { hi: '#f0f2f4', mid: '#b4bcc4', lo: '#69727c' };
const WHITE = '#f4f4f0';

export function drawIcon(g: Gfx, b: Box, icon: Icon, dim = false) {
  if (icon === 'style') return drawStyleTile(g, b, 'volunteer', dim);
  if (icon === 'transfer') transfer(g, b);
  else scene(g, b, (c, h) => PAINT[icon](c, h));
  finish(g, b, dim);
}

/** A crisp edge round the tile, and the wash over it when the choice cannot be taken. */
function finish(g: Gfx, b: Box, dim: boolean) {
  g.frame(b.x, b.y, b.w, b.h, INK, 0.4);
  if (dim) {
    g.ctx.globalAlpha = 0.62;
    g.rect(b.x, b.y, b.w, b.h, '#ffffff');
    g.ctx.globalAlpha = 1;
  }
}

/** Backdrop behind each style's portrait, and the disc of lighter colour behind the head. */
const BACKDROP: Record<Style, [string, string]> = {
  regular: ['#7c9a52', '#98b46a'],
  volunteer: ['#4c74b0', '#6a92cc'],
  hazardous: ['#b84a30', '#d8664a'],
};

/** A style's portrait as a picture tile, for the choice lists. */
export function drawStyleTile(g: Gfx, b: Box, st: Style, dim = false) {
  scene(g, b, (c, h) => {
    const [back, disc] = BACKDROP[st];
    box(c, 0, 0, 100, h, back);
    const k = Math.min(1.15, h / 106);
    oval(c, 50, h + 2 - 78 * k, 46 * k, 46 * k, disc);
    paintPortrait(c, 50, h + 2, k, st);
  });
  finish(g, b, dim);
}

const PAINT: Record<Exclude<Icon, 'transfer' | 'style'>, (c: Ctx, h: number) => void> = {
  fly, leave, inspect, takeoff, rearm, refuel, repair, walk,
};

// ------------------------------------------------------------------ pieces

/** A blue day sky, darker overhead, in flat bands down to the haze on the horizon. */
function daySky(c: Ctx, h: number) {
  bands(c, 100, h, [[0, '#2a70d0'], [0.2, '#3a8ae4'], [0.4, '#4ca2f0'], [0.58, '#80c0f4'], [0.68, '#b8dcf8']]);
}

/** A cloud: white puffs over their own grey-blue underside. */
function cloud(c: Ctx, x: number, y: number, s: number) {
  const puffs = new Path2D();
  for (const [dx, dy, rx, ry] of [[0, 0, 1, 0.45], [-0.55, 0.12, 0.6, 0.32], [0.2, -0.25, 0.55, 0.4], [0.7, 0.1, 0.5, 0.3]]) {
    puffs.addPath(ellipse(x + dx * s, y + dy * s, rx * s, ry * s));
  }
  shape(c, puffs, '#c4daee');
  within(c, puffs, () => drop(c, puffs, -s * 0.06, -s * 0.16, WHITE));
}

/** A rounded tree: trunk, a shaded crown and the lit side of it. */
function tree(c: Ctx, x: number, y: number, s: number) {
  box(c, x - 0.5 * s, y - 1.5 * s, 1 * s, 1.5 * s, '#4a3218');
  const crown = ellipse(x, y - 4 * s, 2.6 * s, 3.4 * s);
  shape(c, crown, '#24461c');
  within(c, crown, () => oval(c, x - 0.9 * s, y - 4.9 * s, 2.3 * s, 3 * s, '#386a28'));
}

/** Two ranges of hills in the distance, paler further off. */
function hills(c: Ctx, y: number) {
  shape(c, [[0, y], [12, y - 7], [26, y - 3], [44, y - 10], [62, y - 4], [80, y - 9], [100, y - 5], [100, y + 6], [0, y + 6]], '#90b4cc');
  shape(c, [[0, y + 3], [18, y - 2], [34, y + 1], [56, y - 4], [74, y + 1], [90, y - 2], [100, y], [100, y + 8], [0, y + 8]], '#74a0bc');
}

/** Fields in front of a horizon line `y`: a sunlit band and a shaded one nearer, trees along the top. */
function fields(c: Ctx, h: number, y: number, light: string, dark: string, trees = true) {
  const land: Pt[] = [[0, y + 2], [30, y - 1], [62, y + 1], [100, y - 2], [100, h], [0, h]];
  shape(c, land, light);
  within(c, land, () => {
    shape(c, [[0, y + (h - y) * 0.45], [40, y + (h - y) * 0.36], [100, y + (h - y) * 0.5], [100, h], [0, h]], dark);
    // a track across the fields
    line(c, [[8, h], [36, y + (h - y) * 0.3], [70, y + 1]], 'rgba(230,214,160,0.6)', 1.4);
  });
  if (!trees) return;
  for (const [x, s] of [[5, 1], [10, 1.4], [15, 0.9], [44, 1.2], [50, 0.8], [79, 1.3], [85, 1], [94, 1.5]]) tree(c, x, y + 0.5, s);
}

/**
 * The AH-64 side on, nose to the right, centred on its rotor mast: about 80 units long at
 * k = 1. `sil` draws it as a flat silhouette in that colour, against a bright sky.
 */
function apache(c: Ctx, x: number, y: number, k: number, tilt: number, sil?: string) {
  at(c, x, y, tilt, k, () => {
    const o: Tones = sil ? { hi: sil, mid: sil, lo: sil } : OLIVE;
    const e = sil ? undefined : INK;
    const w = 0.6;
    // tail rotor, seen edge on: its disc and one blade
    oval(c, -45, -9, 6.5, 6.5, sil ? 'rgba(0,0,0,0.25)' : 'rgba(30,34,24,0.25)');
    if (!sil) line(c, [[-45, -15.5], [-45, -2.5]], '#262a1c', 1);
    // tail boom, shaded below
    const boom: Pt[] = [[-12, -5], [-44, -2.5], [-46, 1.5], [-12, 3]];
    shape(c, boom, o.mid);
    within(c, boom, () => box(c, -50, 0.4, 40, 5, o.lo));
    shape(c, boom, undefined, e, w);
    // fin, its trailing half in shade, and the stabilator
    const fin: Pt[] = [[-37, -1.5], [-43, -15], [-48, -15], [-47.5, 1]];
    shape(c, fin, o.mid);
    within(c, fin, () => shape(c, [[-44.5, -15], [-48, -15], [-47.5, 1], [-43.5, 1]], o.lo));
    shape(c, fin, undefined, e, w);
    shape(c, [[-50, 0.8], [-38, 0.8], [-38, 2.8], [-50.5, 2.8]], o.lo, e, 0.5);
    // tail wheel and main gear
    line(c, [[-41, 2], [-42, 5]], sil ?? INK, 1);
    oval(c, -42, 5.6, 1.6, 1.6, sil ?? '#1a1a1a');
    line(c, [[3, 5], [7, 10]], sil ?? INK, 1.6);
    oval(c, 7, 11, 2.8, 2.8, sil ?? '#1a1a1a');
    if (!sil) oval(c, 7, 11, 1.1, 1.1, '#7a7a7a');
    // fuselage: sunlit spine, olive sides, shaded belly
    const hull: Pt[] = [[-14, -5], [-9, -9], [6, -10], [10, -9], [17, -7.5], [26, -3], [30, 1], [28.5, 5], [22, 7], [-6, 7], [-14, 3]];
    shape(c, hull, o.mid);
    within(c, hull, () => {
      shape(c, [[-16, 2], [32, 1.5], [32, 10], [-16, 10]], o.lo);
      shape(c, [[-16, -3.8], [-9, -7.6], [6, -8.6], [10, -7.6], [18, -6], [18, -12], [-16, -12]], o.hi);
    });
    shape(c, hull, undefined, e, 0.7);
    if (!sil) {
      // panel lines, the cockpit door and the avionics bay
      line(c, [[-4, -8.8], [-4.5, 6.6]], 'rgba(20,20,20,0.45)', 0.4);
      line(c, [[17, -5], [20, 1], [20, 6]], 'rgba(20,20,20,0.45)', 0.4);
      shape(c, [[-12, -2], [-7, -2], [-7, 2], [-12, 2]], undefined, 'rgba(20,20,20,0.45)', 0.4);
      // the engine nacelle on the shoulder and its exhaust
      const nac = ellipse(-1, -5, 9, 3.6);
      shape(c, nac, o.hi);
      within(c, nac, () => box(c, -11, -4.6, 20, 5, o.mid));
      shape(c, nac, undefined, INK, 0.5);
      oval(c, -9.5, -5, 1.6, 2.6, '#16170f');
      line(c, [[-5, -7.6], [4, -7.6]], 'rgba(255,255,255,0.35)', 0.5);
    }
    // tandem canopies, the gunner low in front: sky in the top, shadow low down, a frame between
    const back: Pt[] = [[7, -9.6], [10, -13.5], [15.5, -13.5], [17.5, -8]];
    const front: Pt[] = [[17.5, -8], [19.5, -10.5], [23, -10], [27, -3.5], [18.5, -5.5]];
    for (const pane of [back, front]) {
      shape(c, pane, sil ?? GLASS.mid);
      if (!sil) within(c, pane, () => shape(c, [[0, -7.5], [30, -6.5], [30, 0], [0, 0]], GLASS.lo));
      shape(c, pane, undefined, e, 0.6);
    }
    if (!sil) {
      line(c, [[10.6, -12.8], [13.4, -12.8]], GLASS.hi, 0.8);
      line(c, [[20, -9.7], [21.8, -9.6]], GLASS.hi, 0.7);
      line(c, [[12.6, -13.5], [12.6, -9.2]], INK, 0.5);
    }
    // stub wing, pylon and two Hellfires on the rail
    shape(c, [[-6, 0], [9, -0.5], [9, 1.8], [-6, 2]], o.lo, e, 0.5);
    box(c, -3, 2, 9, 1.6, o.lo);
    for (const yy of [3.4, 5.4]) {
      box(c, -6, yy, 15, 1.7, sil ?? '#7e8a58', 0.8);
      if (!sil) {
        box(c, -6, yy + 1, 15, 0.7, '#525a36');
        box(c, 7.6, yy, 1.6, 1.7, '#22262a', 0.6);
      }
    }
    // the sight turret on the nose, its window, and the chin gun under the cockpit
    const turret = ellipse(28, 3.5, 3.6, 3.6);
    shape(c, turret, sil ?? '#9a9ea6');
    if (!sil) within(c, turret, () => box(c, 24, 4, 8, 4, '#5a5e66'));
    shape(c, turret, undefined, e, 0.5);
    if (!sil) {
      box(c, 29.4, 1.6, 2.2, 3.4, '#283458', 0.5);
      line(c, [[29.9, 2.2], [30.8, 2.2]], GLASS.hi, 0.5);
    }
    box(c, 14.5, 6.4, 3, 2.6, sil ?? '#2a2a2a', 0.8);
    line(c, [[16, 8], [25, 8.9]], sil ?? '#1a1a1a', 1.3);
    // mast, hub and the main rotor: its disc and the blades
    box(c, -1.6, -15.5, 3.2, 6, sil ?? '#2a2e20');
    oval(c, 0, -16, 45, 2.4, sil ? 'rgba(0,0,0,0.3)' : 'rgba(25,28,22,0.25)');
    line(c, [[-45, -16], [45, -16]], sil ?? '#262a1e', 0.8);
    line(c, [[-30, -16.6], [30, -15.4]], sil ?? '#3a3e30', 1.1);
    oval(c, 0, -16, 3.2, 1.6, sil ?? '#1d2016');
  });
}

/** An AGM-114 lying nose to the right, 54 units long at k = 1, centred on (x, y). */
function hellfire(c: Ctx, x: number, y: number, k: number, rot = 0) {
  at(c, x, y, rot, k, () => {
    c.translate(-26, 0);
    const fin = '#4a532e';
    shape(c, [[1, -3], [6, -3], [9.5, -8.5], [4, -8.5]], fin, INK, 0.5);
    shape(c, [[1, 3], [6, 3], [9.5, 8.5], [4, 8.5]], fin, INK, 0.5);
    box(c, -1.6, -2.6, 2, 5.2, '#1a1a1a');
    const body = path('M 0 -3.5 L 45 -3.5 C 50 -3.5 53 -1.8 53 0 C 53 1.8 50 3.5 45 3.5 L 0 3.5 Z');
    shape(c, body, '#76824c');
    within(c, body, () => {
      box(c, 0, -3.5, 54, 1.7, '#9ea86e');
      box(c, 0, 1.4, 54, 2.1, '#4e5832');
      // live-round bands: yellow for the warhead, brown for the motor
      box(c, 37, -3.5, 1.8, 7, '#e8b820');
      box(c, 15, -3.5, 1.8, 7, '#8a5a2a');
    });
    // seeker dome, a glint on it
    shape(c, 'M 49.5 -2.6 C 52 -2.2 53.2 -1 53.2 0 C 53.2 1 52 2.2 49.5 2.6 Z', '#24303c');
    line(c, [[50.6, -1.4], [51.8, -0.6]], '#a8c8e0', 0.6);
    // canards and the outline
    shape(c, [[39, -3.5], [42, -3.5], [43, -6.2], [40.5, -6.2]], fin, INK, 0.5);
    shape(c, [[39, 3.5], [42, 3.5], [43, 6.2], [40.5, 6.2]], fin, INK, 0.5);
    shape(c, body, undefined, INK, 0.6);
  });
}

// ------------------------------------------------------------------ after a mission

function fly(c: Ctx, h: number) {
  daySky(c, h);
  cloud(c, 16, h * 0.2, 9);
  cloud(c, 84, h * 0.12, 6);
  hills(c, h * 0.74);
  fields(c, h, h * 0.8, '#6a9a3c', '#4c7a2c');
  // its shadow on the ground far below
  oval(c, 46, h * 0.94, 20, 1.6, 'rgba(20,40,10,0.35)');
  apache(c, 52, h * 0.42, 1.04, 0.12);
}

/** A fan of duty patches on olive cloth, as on a sleeve. */
function transfer(g: Gfx, b: Box) {
  scene(g, b, (c, h) => {
    box(c, 0, 0, 100, h, '#5c6440');
    // the weave of the cloth
    for (let y = 1; y < h; y += 2.5) line(c, [[0, y], [100, y]], 'rgba(0,0,0,0.12)', 0.5);
    for (let x = 1; x < 100; x += 2.5) line(c, [[x, 0], [x, h]], 'rgba(255,255,255,0.06)', 0.5);
    // a seam down the sleeve
    line(c, [[0, h * 0.94], [100, h * 0.9]], '#3e4428', 1.2);
    line(c, [[0, h * 0.92], [100, h * 0.88]], 'rgba(255,255,255,0.12)', 0.4);
  });
  const p = (u: number, v: number) => ({ x: b.x + u * b.w, y: b.y + v * b.h });
  g.clip(b.x, b.y, b.w, b.h, () => {
    drawDutyPatch(g, { ...p(0.01, 0.14), w: b.w * 0.4, h: b.h * 0.76 }, 'mideast', true);
    drawDutyPatch(g, { ...p(0.59, 0.14), w: b.w * 0.4, h: b.h * 0.76 }, 'camerica', true);
    drawDutyPatch(g, { ...p(0.29, 0.08), w: b.w * 0.42, h: b.h * 0.84 }, 'seasia', true);
  });
}

/** Extended R&R: a palm on the beach at sunset, a striped umbrella in the sand. */
function leave(c: Ctx, h: number) {
  const sea = h * 0.56;
  bands(c, 100, sea, [[0, '#3a4ca8'], [0.25, '#6a5cb0'], [0.45, '#c8648a'], [0.62, '#ec8a5e'], [0.8, '#f8b060'], [0.92, '#ffd488']]);
  // the sun half down into the sea, cut by bands of cloud
  within(c, [[0, 0], [100, 0], [100, sea], [0, sea]], () => {
    oval(c, 70, sea, 14, 14, '#ffc860');
    oval(c, 70, sea, 10, 10, '#fff2b0');
  });
  for (const [x, y, w] of [[54, sea - 6, 22], [72, sea - 3, 18]]) box(c, x, y, w, 1.2, '#f0985a', 0.6);
  // the sea, deeper towards us, the sun's path across it
  box(c, 0, sea, 100, h - sea, '#2a62b8');
  box(c, 0, sea + (h - sea) * 0.35, 100, h, '#1e4c98');
  for (const [w, y] of [[18, 1.5], [12, 4.5], [8, 8], [4.5, 11.5]]) line(c, [[70 - w / 2, sea + y], [70 + w / 2, sea + y]], '#ffd88a', 1.2);
  // sand, its shaded hollow, and the surf along it
  const shore: Pt[] = [[0, h * 0.74], [30, h * 0.77], [62, h * 0.84], [100, h * 0.82], [100, h], [0, h]];
  shape(c, shore, '#f2d48c');
  within(c, shore, () => shape(c, [[0, h * 0.9], [40, h * 0.94], [100, h * 0.9], [100, h], [0, h]], '#d8b46a'));
  line(c, [[0, h * 0.74], [30, h * 0.77], [62, h * 0.84], [100, h * 0.82]], WHITE, 1.5);
  // the palm: a leaning trunk in rings of two browns
  const base: Pt = [22, h * 0.95], crown: Pt = [36, h * 0.3];
  const trunk = path(`M ${base[0] - 3.4} ${base[1]} Q ${base[0] + 2} ${h * 0.6} ${crown[0] - 1.6} ${crown[1]} L ${crown[0] + 1.6} ${crown[1] + 1} Q ${base[0] + 6} ${h * 0.6} ${base[0] + 3} ${base[1]} Z`);
  shape(c, trunk, '#8a5a2c');
  within(c, trunk, () => {
    for (let i = 1; i < 10; i++) {
      const t = i / 10;
      const q = (a: number, m: number, e: number) => (1 - t) * (1 - t) * a + 2 * t * (1 - t) * m + t * t * e;
      const x = q(base[0], base[0] + 4, crown[0]), y = q(base[1], h * 0.6, crown[1]);
      shape(c, [[x - 5, y + 1.2], [x + 5, y - 0.6], [x + 5, y + 0.6], [x - 5, y + 2.4]], '#5e3a18');
    }
    // the sun lights its right side
    shape(c, [[base[0] + 3, base[1]], [crown[0] + 1.6, crown[1]], [crown[0] + 4, crown[1]], [base[0] + 6, base[1]]], 'rgba(255,190,110,0.5)');
  });
  shape(c, trunk, undefined, INK, 0.5);
  // fronds: each split down its rib into a lit half and a shaded half
  const frond = (ang: number, len: number, droop: number) => {
    const ex = crown[0] + Math.cos(ang) * len, ey = crown[1] + Math.sin(ang) * len + droop;
    const mx = crown[0] + Math.cos(ang) * len * 0.5, my = crown[1] + Math.sin(ang) * len * 0.5 - 3;
    const nx = -Math.sin(ang) * 3.4, ny = Math.cos(ang) * 3.4;
    const [cx, cy] = crown;
    shape(c, `M ${cx} ${cy} Q ${mx + nx} ${my + ny} ${ex} ${ey} Q ${mx} ${my} ${cx} ${cy} Z`, '#1e5a1e');
    shape(c, `M ${cx} ${cy} Q ${mx} ${my} ${ex} ${ey} Q ${mx - nx} ${my - ny} ${cx} ${cy} Z`, '#3a8a2c');
    shape(c, `M ${cx} ${cy} Q ${mx + nx} ${my + ny} ${ex} ${ey} Q ${mx - nx} ${my - ny} ${cx} ${cy} Z`, undefined, '#10300e', 0.5);
  };
  for (const [a, l, d] of [[-2.8, 22, 9], [-2.2, 20, 2], [-1.6, 14, -2], [-0.9, 20, 3], [-0.3, 23, 9], [0.4, 18, 10], [2.5, 16, 10]]) frond(a, l, d);
  for (const [dx, dy] of [[-1.5, 2], [1.5, 2.4], [0, 3.6]]) {
    oval(c, crown[0] + dx, crown[1] + dy, 1.8, 1.8, '#4a2e12', INK, 0.3);
    oval(c, crown[0] + dx - 0.5, crown[1] + dy - 0.5, 0.6, 0.6, '#8a5a2c');
  }
  // a striped beach umbrella stuck in the sand, and its shadow
  const ux = 76, uy = h * 0.66;
  shape(c, [[ux - 8, h * 0.95], [ux + 18, h * 0.93], [ux + 20, h * 0.97], [ux - 6, h * 0.99]], '#c49a50');
  line(c, [[ux, uy], [ux + 3, h * 0.95]], WHITE, 1.4);
  const canopy = path(`M ${ux - 17} ${uy + 4} Q ${ux - 14} ${uy - 9} ${ux} ${uy - 10} Q ${ux + 14} ${uy - 9} ${ux + 17} ${uy + 4} Z`);
  shape(c, canopy, WHITE);
  within(c, canopy, () => {
    for (const x of [-17, -6, 5]) shape(c, [[ux, uy - 10], [ux + x, uy + 5], [ux + x + 5.5, uy + 5]], '#e03424');
    // the side away from the sun in shade
    shape(c, [[ux, uy - 10], [ux - 20, uy + 5], [ux - 20, uy - 12]], 'rgba(60,20,40,0.25)');
  });
  shape(c, canopy, undefined, INK, 0.5);
  oval(c, ux, uy - 10, 1, 1, WHITE, INK, 0.3);
}

// ------------------------------------------------------------------ on the ground

/** Inspect: a torch on the side of the aircraft at night, finding a bullet hole. */
function inspect(c: Ctx, h: number) {
  // the skin in the dark: panels in two olive tones, seams and rivets
  const panels = (light: boolean) => {
    const a = light ? '#a8ae78' : '#30361f', b = light ? '#959c66' : '#272c19';
    box(c, 0, 0, 100, h, a);
    shape(c, [[41, h * 0.29], [82.5, h * 0.27], [83, h * 0.65], [41.6, h * 0.66]], b);
    shape(c, [[0, 0], [40, 0], [40.6, h * 0.3], [0, h * 0.3]], b);
    shape(c, [[82, 0], [100, 0], [100, h * 0.26], [82.4, h * 0.27]], b);
    const seams: [Pt, Pt][] = [[[0, h * 0.3], [100, h * 0.26]], [[0, h * 0.68], [100, h * 0.64]], [[40, 0], [42, h]], [[82, 0], [83, h]]];
    for (const [p, q] of seams) {
      line(c, [p, q], light ? '#5a6038' : '#0c0e08', 1);
      for (let t = 0.03; t < 1; t += 0.06) oval(c, p[0] + (q[0] - p[0]) * t + 2, p[1] + (q[1] - p[1]) * t + 2, 0.7, 0.7, light ? '#d8dcb0' : '#3e4630');
    }
  };
  panels(false);
  const sx = 64, sy = h * 0.42, tx = 14, ty = h * 0.86;
  const ang = Math.atan2(sy - ty, sx - tx);
  const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
  const tip: Pt = [tx + ux * 14, ty + uy * 14];
  // the beam, then the lit patch of skin with the same panels in daylight colours
  shape(c, [[tip[0] + nx * 4, tip[1] + ny * 4], [sx + nx * 20, sy + ny * 20], [sx - nx * 20, sy - ny * 20], [tip[0] - nx * 4, tip[1] - ny * 4]], 'rgba(255,240,170,0.22)');
  within(c, ellipse(sx, sy, 22, 18), () => panels(true));
  oval(c, sx, sy, 22, 18, undefined, 'rgba(255,240,170,0.5)', 1);
  // the hole: metal torn outwards round a dark centre, scorch round it
  oval(c, sx, sy, 9, 8, '#6a6a48');
  const torn: Pt[] = [[sx - 5, sy - 3], [sx - 1, sy - 6], [sx + 2, sy - 3.5], [sx + 6, sy - 4], [sx + 4.5, sy], [sx + 6, sy + 4], [sx + 1, sy + 3.5], [sx - 2, sy + 6], [sx - 3, sy + 2], [sx - 6.5, sy + 1.5]];
  shape(c, torn, '#e8e4cc');
  within(c, torn, () => shape(c, [[sx - 8, sy + 1], [sx + 8, sy - 1], [sx + 8, sy + 8], [sx - 8, sy + 8]], '#b8b49a'));
  shape(c, torn, undefined, '#4a4a34', 0.5);
  oval(c, sx, sy, 3.2, 2.8, '#0a0a08');
  for (const a of [0.3, 1.5, 2.6, 3.9, 5.1]) line(c, [[sx + Math.cos(a) * 7, sy + Math.sin(a) * 6.4], [sx + Math.cos(a) * 10.5, sy + Math.sin(a) * 9.5]], '#4a4a34', 0.7);
  // the torch: ribbed grip, a flared head, the lens alight
  at(c, tx, ty, ang, 1, () => {
    box(c, -26, -4, 28, 8, '#2c2e34', 1.5);
    box(c, -26, -4, 28, 2.4, '#4a4e58', 1);
    box(c, -26, 2, 28, 2, '#16171b', 1);
    for (let x = -20; x < -6; x += 2.5) line(c, [[x, -4], [x, 4]], '#101014', 0.8);
    box(c, -3, -5, 3, 2, '#c42a18', 0.5);
    const head: Pt[] = [[2, -4.2], [12, -7.5], [14, -7.5], [14, 7.5], [12, 7.5], [2, 4.2]];
    shape(c, head, '#5a5e68');
    within(c, head, () => {
      box(c, 0, -8, 16, 4.6, '#8a8e98');
      box(c, 0, 3, 16, 5, '#2c2e34');
    });
    shape(c, head, undefined, INK, 0.5);
    box(c, -26, -4, 28, 8, undefined, 1.5, INK, 0.5);
    oval(c, 14, 0, 1.6, 7.2, '#fffad8', INK, 0.4);
  });
}

/** Take off: lifting off the pad, rotor wash kicking up the dust. */
function takeoff(c: Ctx, h: number) {
  daySky(c, h);
  cloud(c, 82, h * 0.18, 7);
  hills(c, h * 0.7);
  fields(c, h, h * 0.74, '#7e8c48', '#5e6c32');
  const py = h * 0.86;
  // the pad: concrete with its near rim in shade, the yellow ring and the white H
  const pad = ellipse(50, py, 40, 9);
  shape(c, pad, '#8e908a');
  within(c, pad, () => oval(c, 50, py + 3.5, 40, 8, '#6e706a'));
  shape(c, pad, undefined, '#4a4c46', 0.6);
  oval(c, 50, py, 30, 6.6, undefined, '#f0d040', 1.4);
  oval(c, 50, py + 0.5, 22, 3.4, '#5c5e58');
  for (const x of [43, 57]) line(c, [[x, py - 4], [x, py + 4]], WHITE, 2.2);
  line(c, [[43, py], [57, py]], WHITE, 2.2);
  // dust thrown out by the rotor wash
  for (const [x, y, r] of [[14, py - 3, 7], [22, py - 6, 5], [84, py - 2, 8], [76, py - 6, 5], [8, py - 8, 4], [92, py - 9, 4]]) {
    const puff = ellipse(x, y, r, r * 0.6);
    shape(c, puff, '#c8b480');
    within(c, puff, () => oval(c, x - r * 0.2, y - r * 0.2, r, r * 0.55, '#e6d6aa'));
  }
  apache(c, 54, h * 0.42, 0.9, -0.03);
}

/** The blue tile behind the ground crew's jobs, with a floor along the bottom from `floor` down. */
function tile(c: Ctx, h: number, floor?: number) {
  box(c, 0, 0, 100, h, TILE.mid);
  if (floor !== undefined) {
    box(c, 0, floor, 100, h - floor, TILE.lo);
    line(c, [[0, floor], [100, floor]], TILE.hi, 0.8);
  }
}

/** Hot rearm: two Hellfires on a loading trolley. */
function rearm(c: Ctx, h: number) {
  const deck = h * 0.7;
  tile(c, h, h * 0.82);
  // the trolley's shadow on the floor
  shape(c, [[10, h * 0.86], [96, h * 0.86], [92, h * 0.94], [14, h * 0.94]], '#0a1450');
  // the trolley: a yellow frame with its handle, cradles, and four wheels
  const yel: Tones = { hi: '#ffe070', mid: '#e8b020', lo: '#9a6a08' };
  line(c, [[8, deck], [-2, deck - 8]], yel.lo, 2.6);
  line(c, [[8, deck], [-2, deck - 8]], yel.mid, 1.4);
  box(c, 8, deck - 2, 84, 5, yel.mid, 1, INK, 0.5);
  box(c, 8.5, deck - 1.6, 83, 1.4, yel.hi);
  box(c, 8.5, deck + 1.4, 83, 1.4, yel.lo);
  for (const x of [20, 50, 80]) {
    for (const dx of [-4, 2]) {
      box(c, x + dx, deck - 12, 2.2, 10, yel.mid, 0, INK, 0.4);
      box(c, x + dx + 1.4, deck - 12, 0.8, 10, yel.lo);
    }
  }
  for (const x of [18, 82]) {
    oval(c, x, deck + 7, 4.6, 4.6, '#1a1a1a', INK, 0.5);
    oval(c, x, deck + 7, 2, 2, '#9a9a9a');
    oval(c, x - 0.5, deck + 6.5, 0.8, 0.8, '#d8d8d8');
  }
  hellfire(c, 51, deck - 13.5, 1.45);
  hellfire(c, 49, deck - 26, 1.45);
}

/** Rearm and refuel: the fuel nozzle, a drop of fuel, and a Hellfire waiting. */
function refuel(c: Ctx, h: number) {
  tile(c, h);
  // hazard stripes along the bottom
  within(c, [[0, h - 7], [100, h - 7], [100, h], [0, h]], () => {
    box(c, 0, h - 7, 100, 7, '#f0c020');
    for (let x = -10; x < 110; x += 8) shape(c, [[x, h], [x + 4, h], [x + 11, h - 7], [x + 7, h - 7]], '#141414');
  });
  line(c, [[0, h - 7], [100, h - 7]], INK, 0.6);
  // the Hellfire waiting, its shadow on the tile
  at(c, 3, 3, 0, 1, () => hellfireShadow(c, 66, h * 0.74, 1.05, -0.08));
  hellfire(c, 66, h * 0.74, 1.05, -0.08);
  const ox = 22, oy = h * 0.36;
  // the hose in from the corner: rubber, a shadow under it, a shine along it
  const hose = (col: string, w: number, d: number, sx = 0, sy = 0) => {
    c.beginPath();
    c.moveTo(-4 - d + sx, h + 4 + sy);
    c.quadraticCurveTo(2 - d + sx, oy + 4 + d + sy, ox - 6 + sx, oy + 1 + d + sy);
    c.strokeStyle = col;
    c.lineWidth = w;
    c.stroke();
  };
  hose(TILE.lo, 7, 0, 2, 2.5);
  hose(INK, 7, 0);
  hose('#3a3a3a', 1.4, -2);
  at(c, ox, oy, 0.22, 1.35, () => {
    // its shadow, then the nozzle: hose collar, aluminium barrel, spout bent down at the end
    at(c, 1.6, 2, 0, 1, () => {
      box(c, -2, -6, 25, 8, TILE.lo, 2);
      line(c, [[20, -2.4], [33, -2.4], [40, 2]], TILE.lo, 3.6);
      shape(c, [[1, 2], [10, 2], [8.5, 13], [2.5, 13]], TILE.lo);
    });
    box(c, -7, -4.5, 6, 8, '#2a2a2a', 1, INK, 0.4);
    line(c, [[20, -2.4], [33, -2.4], [40, 2]], STEEL.lo, 3.6);
    line(c, [[20, -3.4], [33, -3.4], [39.6, 0.8]], STEEL.hi, 1.2);
    box(c, -2, -6, 25, 8, STEEL.mid, 2, INK, 0.5);
    box(c, -1, -5.2, 23, 2, STEEL.hi, 1);
    box(c, -1, -0.6, 23, 2, STEEL.lo, 1);
    // grip, the red lever and the guard
    const grip: Pt[] = [[1, 2], [10, 2], [8.5, 13], [2.5, 13]];
    shape(c, grip, '#2a2a2a');
    within(c, grip, () => shape(c, [[6, 0], [12, 0], [12, 14], [5, 14]], '#121212'));
    shape(c, grip, undefined, INK, 0.5);
    shape(c, [[11.5, 2], [21, 2], [19.5, 6.5], [12, 5.5]], '#d03020', INK, 0.5);
    line(c, [[12.5, 2.8], [19.6, 2.8]], '#f07060', 0.6);
    line(c, [[10, 3], [12, 9.5], [22, 9], [22.5, 2]], STEEL.lo, 1.2);
  });
  // the drop at the end of the spout: amber, a darker side, a white glint
  const dx = ox + 50, dy = oy + 13;
  const drip = path(`M ${dx} ${dy - 5} C ${dx + 1} ${dy - 2} ${dx + 3.4} ${dy} ${dx + 3.4} ${dy + 2.2} C ${dx + 3.4} ${dy + 4.4} ${dx + 1.8} ${dy + 5.6} ${dx} ${dy + 5.6} C ${dx - 1.8} ${dy + 5.6} ${dx - 3.4} ${dy + 4.4} ${dx - 3.4} ${dy + 2.2} C ${dx - 3.4} ${dy} ${dx - 1} ${dy - 2} ${dx} ${dy - 5} Z`);
  shape(c, drip, '#f0b028');
  within(c, drip, () => oval(c, dx + 2.4, dy + 3.4, 3.2, 3.8, '#c07810'));
  shape(c, drip, undefined, INK, 0.4);
  oval(c, dx - 1.2, dy + 1.4, 0.8, 1.3, '#fff8d8');
}

/** The Hellfire's outline only, flat in the tile's shadow colour. */
function hellfireShadow(c: Ctx, x: number, y: number, k: number, rot: number) {
  at(c, x, y, rot, k, () => {
    c.translate(-26, 0);
    shape(c, 'M 0 -3.5 L 45 -3.5 C 50 -3.5 53 -1.8 53 0 C 53 1.8 50 3.5 45 3.5 L 0 3.5 Z', TILE.lo);
    shape(c, [[1, 3], [6, 3], [9.5, 8.5], [4, 8.5]], TILE.lo);
  });
}

/** Repair: spanner and screwdriver crossed over a pegboard. */
function repair(c: Ctx, h: number) {
  tile(c, h);
  for (let y = 5; y < h; y += 9) for (let x = 5 + ((y / 9) % 2) * 4.5; x < 100; x += 9) oval(c, x, y, 1.1, 1.1, TILE.lo);
  const cy = h * 0.5;
  // hard shadows on the board first, then the tools
  at(c, 52.5, cy + 3, 0.62, 1, () => screwdriver(c, TILE.lo));
  at(c, 52.5, cy + 3, -0.62, 1, () => spanner(c, TILE.lo));
  at(c, 50, cy, 0.62, 1, () => screwdriver(c));
  at(c, 50, cy, -0.62, 1, () => spanner(c));
}

function spanner(c: Ctx, sil?: string) {
  const fill = sil ?? STEEL.mid, e = sil ? undefined : '#20242a';
  // the shank: lit top, shaded bottom, a groove along it
  shape(c, [[-30, -3.4], [30, -3.4], [30, 3.4], [-30, 3.4]], fill, e, 0.6);
  if (!sil) {
    box(c, -29.6, -3, 59.2, 1.6, STEEL.hi);
    box(c, -29.6, 1.4, 59.2, 1.6, STEEL.lo);
    line(c, [[-22, 0], [22, 0]], '#8a929a', 1.2);
  }
  // the ring end, round a hexagon
  const ring = ellipse(-35, 0, 9.5, 9.5);
  const hex = new Path2D();
  for (let i = 0; i <= 6; i++) {
    const a = (i * Math.PI) / 3;
    const px = -35 + Math.cos(a) * 4.6, py = Math.sin(a) * 4.6;
    if (i) hex.lineTo(px, py);
    else hex.moveTo(px, py);
  }
  const ringEnd = new Path2D();
  ringEnd.addPath(ring);
  ringEnd.addPath(hex);
  c.fillStyle = fill;
  c.fill(ringEnd, 'evenodd');
  if (!sil) {
    c.save();
    c.clip(ringEnd, 'evenodd');
    shape(c, [[-46, -12], [-24, -12], [-46, 4]], STEEL.hi);
    shape(c, [[-24, 12], [-46, 12], [-24, -4]], STEEL.lo);
    c.restore();
  }
  if (e) {
    c.strokeStyle = e;
    c.lineWidth = 0.6;
    c.stroke(ringEnd);
  }
  // the open end
  const s = Math.asin(3.6 / 9.5);
  const jaw = new Path2D();
  jaw.moveTo(35 + 9.5 * Math.cos(s), 3.6);
  jaw.arc(35, 0, 9.5, s, Math.PI * 2 - s);
  jaw.lineTo(31, -3.6);
  jaw.lineTo(29.5, 0);
  jaw.lineTo(31, 3.6);
  jaw.closePath();
  shape(c, jaw, fill);
  if (!sil) {
    within(c, jaw, () => {
      shape(c, [[24, -12], [46, -12], [24, 2]], STEEL.hi);
      shape(c, [[46, 12], [24, 12], [46, -2]], STEEL.lo);
    });
  }
  shape(c, jaw, undefined, e, 0.6);
}

function screwdriver(c: Ctx, sil?: string) {
  // blade and shaft, the ferrule
  const shaft: Pt[] = [[-6, -1.8], [30, -1.8], [36, -0.8], [36, 0.8], [30, 1.8], [-6, 1.8]];
  shape(c, shaft, sil ?? STEEL.mid);
  if (!sil) {
    within(c, shaft, () => {
      box(c, -6, -1.8, 42, 1.1, STEEL.hi);
      box(c, -6, 0.8, 42, 1.1, STEEL.lo);
    });
    shape(c, shaft, undefined, '#20242a', 0.5);
  }
  box(c, -9, -3.6, 4, 7.2, sil ?? STEEL.mid, 0.8, sil ? undefined : '#20242a', 0.4);
  // the handle, red with grooves, a black end cap
  box(c, -38, -5.5, 30, 11, sil ?? '#d8361a', 4);
  if (!sil) {
    box(c, -36, -4.6, 26, 2.4, '#ff7a54', 1.2);
    box(c, -36, 2, 26, 2.6, '#8a1c0a', 1.2);
    for (const y of [-1.6, 0.6]) line(c, [[-34, y], [-12, y]], '#a0240c', 0.7);
    box(c, -38, -5.5, 30, 11, undefined, 4, '#3a0a04', 0.5);
    box(c, -38, -5.5, 3, 11, '#2a2a2a', 1.5);
  }
}

/** Leave the aircraft: walking away at sunset, helmet in hand, the Apache parked behind. */
function walk(c: Ctx, h: number) {
  const hz = h * 0.68;
  bands(c, 100, hz, [[0, '#262e60'], [0.22, '#4a3c7a'], [0.42, '#9a4a74'], [0.6, '#d8645a'], [0.76, '#f0904a'], [0.9, '#ffc464']]);
  within(c, [[0, 0], [100, 0], [100, hz], [0, hz]], () => {
    oval(c, 74, hz, 12, 12, '#ffb848');
    oval(c, 74, hz, 9, 9, '#fff0b8');
  });
  // the field going dark towards us
  box(c, 0, hz, 100, h - hz, '#3a3424');
  box(c, 0, hz + (h - hz) * 0.4, 100, h, '#26221a');
  line(c, [[0, hz], [100, hz]], '#f0904a', 0.6);
  apache(c, 72, hz - 7.5, 0.62, 0, '#16140e');
  // the pilot's long shadow towards us
  shape(c, [[30, h * 0.93], [48, h * 0.93], [16, h], [0, h]], '#16140c');
  at(c, 38, h * 0.94, 0, Math.min(1, h / 80), () => {
    const suit = '#3e4630', dark = '#262b1c', rim = '#e0905a';
    // legs mid-stride, boots
    const legL: Pt[] = [[-6, -28], [-0.5, -28], [-3, -2], [-8, -2]];
    const legR: Pt[] = [[0.5, -28], [6, -28], [10, -3], [5, -2]];
    shape(c, legL, dark);
    shape(c, legR, suit);
    within(c, legR, () => shape(c, [[5, -28], [8, -28], [12, -3], [8, -3]], rim));
    box(c, -9, -3, 6.5, 3, '#0e0c0a', 1);
    box(c, 4.5, -4, 6.5, 3, '#0e0c0a', 1);
    // body and arms, the sun rimming his right side
    const body = path('M -9 -52 Q 0 -55 9 -52 L 8 -27 L -8 -27 Z');
    shape(c, body, suit);
    within(c, body, () => {
      shape(c, [[5.5, -56], [12, -56], [12, -25], [5, -25]], rim);
      // the belt and the shadow of the arm across the back
      box(c, -9, -30, 18, 2, dark);
      shape(c, [[-9, -50], [-5, -50], [-6, -33], [-9, -33]], dark);
    });
    shape(c, [[-9, -51], [-12.5, -48], [-14, -33], [-11, -33], [-9, -44]], dark);
    const armR: Pt[] = [[9, -51], [12, -48], [14, -35], [11, -35], [9.5, -44]];
    shape(c, armR, suit);
    within(c, armR, () => shape(c, [[12, -50], [16, -50], [16, -34], [13, -34]], rim));
    // the helmet in his left hand: shell, visor, the lit edge
    const helm = ellipse(-13, -28, 6, 6.2);
    shape(c, helm, '#4c5436');
    within(c, helm, () => oval(c, -10.5, -30, 6, 6.2, '#6c7650'));
    shape(c, helm, undefined, INK, 0.4);
    oval(c, -13.5, -26.5, 4.2, 2.4, '#10121a');
    // head from behind: neck, short hair, the ear lit
    box(c, -2.5, -57, 5, 5, '#8a5434');
    box(c, 1.5, -57, 1.4, 5, '#e09060');
    const head = ellipse(0, -60.5, 5.2, 5.8);
    shape(c, head, '#2a1c10');
    within(c, head, () => oval(c, 3.4, -60, 3.2, 6, '#7a4a24'));
  });
}
