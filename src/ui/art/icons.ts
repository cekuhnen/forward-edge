// Pictures for the choice lists: what next after a mission, and what to do on the ground.
// Each is a small painted scene filling its tile (about 28 x 20 logical pixels). Our own drawings.

import type { Style } from '../../sim/scoring';
import type { Gfx } from '../gfx';
import type { Box } from '../widgets';
import { drawDutyPatch } from './badges';
import { paintPortrait } from './portraits';
import { at, box, lin, line, oval, rad, scene, shadowed, shape, type Ctx, type Pt } from './paint';

export type Icon = 'fly' | 'style' | 'transfer' | 'leave' | 'inspect' | 'takeoff' | 'rearm' | 'refuel' | 'repair' | 'walk';

const INK = '#141710';

export function drawIcon(g: Gfx, b: Box, icon: Icon, dim = false) {
  if (icon === 'style') return drawStyleTile(g, b, 'volunteer', dim);
  if (icon === 'transfer') transfer(g, b);
  else scene(g, b, (c, h) => PAINT[icon](c, h));
  // a crisp edge round the tile
  g.frame(b.x, b.y, b.w, b.h, 'rgba(0,0,0,0.6)', 0.4);
  if (dim) {
    g.ctx.globalAlpha = 0.62;
    g.rect(b.x, b.y, b.w, b.h, '#ffffff');
    g.ctx.globalAlpha = 1;
  }
}

/** Backdrop behind each style's portrait: field green, sky blue, and fire for the hazardous. */
const BACKDROP: Record<Style, [string, string]> = {
  regular: ['#c4d49c', '#46562c'],
  volunteer: ['#a4c0dc', '#2e4466'],
  hazardous: ['#f09060', '#3a1210'],
};

/** A style's portrait as a picture tile, for the choice lists. */
export function drawStyleTile(g: Gfx, b: Box, st: Style, dim = false) {
  scene(g, b, (c, h) => {
    const [hi, lo] = BACKDROP[st];
    box(c, 0, 0, 100, h, rad(c, 50, h * 0.38, Math.max(70, h * 0.7), [[0, hi], [1, lo]]));
    paintPortrait(c, 50, h + 2, Math.min(1.15, h / 106), st);
  });
  g.frame(b.x, b.y, b.w, b.h, 'rgba(0,0,0,0.6)', 0.4);
  if (dim) {
    g.ctx.globalAlpha = 0.62;
    g.rect(b.x, b.y, b.w, b.h, '#ffffff');
    g.ctx.globalAlpha = 1;
  }
}

const PAINT: Record<Exclude<Icon, 'transfer' | 'style'>, (c: Ctx, h: number) => void> = {
  fly, leave, inspect, takeoff, rearm, refuel, repair, walk,
};

// ------------------------------------------------------------------ pieces

function sky(c: Ctx, h: number, stops: [number, string][]) {
  box(c, 0, 0, 100, h, lin(c, 0, 0, 0, h, stops));
}

function cloud(c: Ctx, x: number, y: number, s: number) {
  const f = 'rgba(255,255,255,0.85)';
  oval(c, x, y, s, s * 0.45, f);
  oval(c, x - s * 0.55, y + s * 0.12, s * 0.6, s * 0.32, f);
  oval(c, x + s * 0.2, y - s * 0.25, s * 0.55, s * 0.4, f);
  oval(c, x + s * 0.7, y + s * 0.1, s * 0.5, s * 0.3, f);
}

/** Ground in front of a horizon line `y`, with a few trees along it. */
function ground(c: Ctx, h: number, y: number, top: string, bottom: string, trees: string | null) {
  shape(c, [[0, y + 2], [30, y - 1], [62, y + 1], [100, y - 2], [100, h], [0, h]], lin(c, 0, y - 2, 0, h, [[0, top], [1, bottom]]));
  if (!trees) return;
  for (const [x, s] of [[5, 1], [10, 1.4], [15, 0.9], [44, 1.2], [50, 0.8], [79, 1.3], [85, 1], [94, 1.5]]) {
    oval(c, x, y - 2.5 * s, 2.4 * s, 3.4 * s, trees);
  }
}

function hills(c: Ctx, y: number, color: string) {
  shape(c, [[0, y], [12, y - 7], [26, y - 3], [44, y - 10], [62, y - 4], [80, y - 9], [100, y - 5], [100, y + 6], [0, y + 6]], color);
}

/**
 * The AH-64 side on, nose to the right, centred on its rotor mast: about 80 units long at
 * k = 1. `dark` draws it as a silhouette against a bright sky.
 */
function apache(c: Ctx, x: number, y: number, k: number, tilt: number, dark?: string) {
  at(c, x, y, tilt, k, () => {
    const body = dark ?? lin(c, 0, -12, 0, 8, [[0, '#737b55'], [0.45, '#4b5337'], [1, '#262b1b']]);
    const deep = dark ?? '#30361f';
    const edge = dark ? undefined : INK;
    // tail rotor disc, tail boom, fin and stabilator
    oval(c, -45, -9, 6.5, 6.5, dark ? 'rgba(20,20,20,0.35)' : 'rgba(40,44,36,0.3)');
    shape(c, [[-12, -5], [-44, -2.5], [-46, 1.5], [-12, 3]], body, edge, 0.6);
    shape(c, [[-37, -1.5], [-43, -15], [-48, -15], [-47.5, 1]], body, edge, 0.6);
    shape(c, [[-50, 0.8], [-38, 0.8], [-38, 2.8], [-50.5, 2.8]], deep, edge, 0.5);
    line(c, [[-45, -15], [-45, -3]], dark ?? 'rgba(20,20,20,0.5)', 0.7);
    // tail wheel and main gear
    line(c, [[-41, 2], [-42, 5]], dark ?? INK, 1);
    oval(c, -42, 5.6, 1.6, 1.6, dark ?? '#111111');
    line(c, [[3, 5], [7, 10]], dark ?? INK, 1.6);
    oval(c, 7, 11, 2.8, 2.8, dark ?? '#121212');
    if (!dark) oval(c, 7, 11, 1, 1, '#5a5a5a');
    // fuselage and the engine nacelle
    shape(c, [[-14, -5], [-9, -9], [6, -10], [10, -9], [17, -7.5], [26, -3], [30, 1], [28.5, 5], [22, 7], [-6, 7], [-14, 3]], body, edge, 0.7);
    if (!dark) {
      oval(c, -1, -5, 9, 3.6, lin(c, 0, -9, 0, -1, [[0, '#848c62'], [1, '#3a4029']]), INK, 0.5);
      oval(c, -9.5, -5, 1.6, 2.6, '#0e0f0b');
    }
    // tandem canopies, the gunner low in front
    const glass = dark ?? lin(c, 0, -14, 0, -4, [[0, '#d8f0fa'], [0.4, '#6aa6c4'], [1, '#1d3a4a']]);
    shape(c, [[7, -9.6], [10, -13.5], [15.5, -13.5], [17.5, -8]], glass, edge, 0.6);
    shape(c, [[17.5, -8], [19.5, -10.5], [23, -10], [27, -3.5], [18.5, -5.5]], glass, edge, 0.6);
    if (!dark) line(c, [[10.8, -12.6], [14, -12.6]], 'rgba(255,255,255,0.75)', 0.7);
    // stub wing with a Hellfire rack under it
    shape(c, [[-6, 0], [9, -0.5], [9, 1.8], [-6, 2]], deep, edge, 0.5);
    box(c, -3, 2, 9, 1.6, deep);
    for (const yy of [3.4, 5.4]) {
      box(c, -6, yy, 15, 1.7, dark ?? '#626a4a', 0.8);
      if (!dark) box(c, 7.6, yy, 1.6, 1.7, '#22262a', 0.6);
    }
    // the sight turret on the nose and the chin gun
    oval(c, 28, 3.5, 3.6, 3.6, dark ?? lin(c, 0, 0, 0, 7, [[0, '#7a7e84'], [1, '#2a2c30']]), edge, 0.5);
    if (!dark) oval(c, 30.4, 3.5, 1.1, 1.6, '#30365a');
    line(c, [[16, 8], [25, 8.9]], dark ?? '#1a1a1a', 1.3);
    // mast, hub and the blur of the main rotor
    box(c, -1.6, -15.5, 3.2, 6, dark ?? '#2a2e20');
    oval(c, 0, -16, 45, 2.4, dark ? 'rgba(20,20,20,0.4)' : 'rgba(25,28,22,0.3)');
    line(c, [[-45, -16], [45, -16]], dark ?? 'rgba(20,22,18,0.6)', 0.8);
    oval(c, 0, -16, 3.2, 1.6, dark ?? '#1d2016');
  });
}

/** An AGM-114 lying nose to the right, 54 units long at k = 1, centred on (x, y). */
function hellfire(c: Ctx, x: number, y: number, k: number, rot = 0) {
  at(c, x, y, rot, k, () => {
    c.translate(-26, 0);
    const fin = '#454e2c';
    shape(c, [[1, -3], [6, -3], [9.5, -8.5], [4, -8.5]], fin, INK, 0.4);
    shape(c, [[1, 3], [6, 3], [9.5, 8.5], [4, 8.5]], fin, INK, 0.4);
    box(c, -1.6, -2.6, 2, 5.2, '#141414');
    const skin = lin(c, 0, -3.5, 0, 3.5, [[0, '#9aa66c'], [0.3, '#727e4a'], [1, '#2c331c']]);
    box(c, 0, -3.5, 45, 7, skin);
    shape(c, 'M 45 -3.5 C 50 -3.5 53 -1.8 53 0 C 53 1.8 50 3.5 45 3.5 Z', skin);
    // seeker dome
    shape(c, 'M 49.5 -2.6 C 52 -2.2 53.2 -1 53.2 0 C 53.2 1 52 2.2 49.5 2.6 Z', rad(c, 51.5, -1, 3.5, [[0, '#b8d0e0'], [0.5, '#304050'], [1, '#101820']]));
    // live-round bands: yellow for the warhead, brown for the motor
    box(c, 37, -3.5, 1.8, 7, '#e8b820');
    box(c, 15, -3.5, 1.8, 7, '#8a5a2a');
    // canards and the outline
    shape(c, [[39, -3.5], [42, -3.5], [43, -6.2], [40.5, -6.2]], fin, INK, 0.4);
    shape(c, [[39, 3.5], [42, 3.5], [43, 6.2], [40.5, 6.2]], fin, INK, 0.4);
    shape(c, 'M 0 -3.5 L 45 -3.5 C 50 -3.5 53 -1.8 53 0 C 53 1.8 50 3.5 45 3.5 L 0 3.5 Z', undefined, INK, 0.5);
  });
}

// ------------------------------------------------------------------ after a mission

function fly(c: Ctx, h: number) {
  sky(c, h, [[0, '#2a64bc'], [0.55, '#86c0ea'], [0.78, '#dcf0f8']]);
  cloud(c, 16, h * 0.2, 9);
  cloud(c, 84, h * 0.12, 6);
  hills(c, h * 0.74, '#86a4b6');
  ground(c, h, h * 0.8, '#66843f', '#30441c', '#2c4020');
  apache(c, 52, h * 0.42, 1.04, 0.12);
}

/** A fan of duty patches on olive cloth, as on a sleeve. */
function transfer(g: Gfx, b: Box) {
  scene(g, b, (c, h) => {
    box(c, 0, 0, 100, h, lin(c, 0, 0, 100, h, [[0, '#6a7148'], [1, '#3a4026']]));
    for (let y = 1; y < h; y += 2.5) line(c, [[0, y], [100, y]], 'rgba(0,0,0,0.1)', 0.5);
    for (let x = 1; x < 100; x += 2.5) line(c, [[x, 0], [x, h]], 'rgba(255,255,255,0.05)', 0.5);
  });
  const p = (u: number, v: number) => ({ x: b.x + u * b.w, y: b.y + v * b.h });
  g.clip(b.x, b.y, b.w, b.h, () => {
    // each patch casts its own shadow on the cloth
    drawDutyPatch(g, { ...p(0.01, 0.14), w: b.w * 0.4, h: b.h * 0.76 }, 'mideast');
    drawDutyPatch(g, { ...p(0.59, 0.14), w: b.w * 0.4, h: b.h * 0.76 }, 'camerica');
    drawDutyPatch(g, { ...p(0.29, 0.08), w: b.w * 0.42, h: b.h * 0.84 }, 'seasia');
  });
}

function leave(c: Ctx, h: number) {
  const sea = h * 0.56;
  sky(c, sea, [[0, '#3a5cb4'], [0.55, '#e88a6a'], [1, '#ffd890']]);
  oval(c, 70, sea, 30, 16, rad(c, 70, sea, 30, [[0, 'rgba(255,240,180,0.7)'], [1, 'rgba(255,200,120,0)']]));
  c.save();
  c.beginPath();
  c.rect(0, 0, 100, sea);
  c.clip();
  oval(c, 70, sea, 10, 10, rad(c, 70, sea - 3, 10, [[0, '#fffbe0'], [0.6, '#ffe070'], [1, '#ffb040']]));
  c.restore();
  box(c, 0, sea, 100, h - sea, lin(c, 0, sea, 0, h, [[0, '#2f6cbc'], [1, '#183e88']]));
  // sun on the water
  for (const [w, y] of [[16, 2], [11, 5], [7, 8.5], [4, 12]]) line(c, [[70 - w / 2, sea + y], [70 + w / 2, sea + y]], 'rgba(255,220,140,0.8)', 1.2);
  // sand, the surf along it
  const shore: Pt[] = [[0, h * 0.74], [30, h * 0.77], [62, h * 0.84], [100, h * 0.82], [100, h], [0, h]];
  shape(c, shore, lin(c, 0, h * 0.74, 0, h, [[0, '#f6e0a4'], [1, '#d4ac64']]));
  line(c, [[0, h * 0.74], [30, h * 0.77], [62, h * 0.84], [100, h * 0.82]], 'rgba(255,255,255,0.85)', 1.5);
  // the palm: a leaning trunk and its fronds
  const base: Pt = [22, h * 0.95], crown: Pt = [36, h * 0.3];
  shape(c, `M ${base[0] - 3.4} ${base[1]} Q ${base[0] + 2} ${h * 0.6} ${crown[0] - 1.6} ${crown[1]} L ${crown[0] + 1.6} ${crown[1] + 1} Q ${base[0] + 6} ${h * 0.6} ${base[0] + 3} ${base[1]} Z`,
    lin(c, 18, 0, 30, 0, [[0, '#9a6a34'], [1, '#5a3a18']]));
  for (let i = 1; i < 9; i++) {
    const t = i / 9;
    // along the middle of the trunk's curve
    const q = (a: number, m: number, e: number) => (1 - t) * (1 - t) * a + 2 * t * (1 - t) * m + t * t * e;
    const x = q(base[0], base[0] + 4, crown[0]), y = q(base[1], h * 0.6, crown[1]);
    line(c, [[x - 1.2, y], [x + 1.8, y - 0.8]], 'rgba(50,30,10,0.5)', 0.6);
  }
  const frond = (ang: number, len: number, droop: number) => {
    const ex = crown[0] + Math.cos(ang) * len, ey = crown[1] + Math.sin(ang) * len + droop;
    const mx = crown[0] + Math.cos(ang) * len * 0.5, my = crown[1] + Math.sin(ang) * len * 0.5 - 3;
    const nx = -Math.sin(ang) * 3.2, ny = Math.cos(ang) * 3.2;
    shape(c, `M ${crown[0]} ${crown[1]} Q ${mx + nx} ${my + ny} ${ex} ${ey} Q ${mx - nx} ${my - ny} ${crown[0]} ${crown[1]} Z`,
      lin(c, crown[0], crown[1] - 4, ex, ey, [[0, '#2f8a2a'], [1, '#14501a']]));
    line(c, [[crown[0], crown[1]], [mx, my], [ex, ey]], 'rgba(10,50,10,0.7)', 0.6);
  };
  for (const [a, l, d] of [[-2.8, 22, 9], [-2.2, 20, 2], [-1.6, 14, -2], [-0.9, 20, 3], [-0.3, 23, 9], [0.4, 18, 10], [2.5, 16, 10]]) frond(a, l, d);
  for (const [dx, dy] of [[-1.5, 2], [1.5, 2.4], [0, 3.6]]) oval(c, crown[0] + dx, crown[1] + dy, 1.8, 1.8, '#4a2e12');
  // a striped beach umbrella stuck in the sand
  const ux = 76, uy = h * 0.66;
  oval(c, ux + 6, h * 0.95, 13, 2.4, 'rgba(120,80,30,0.35)');
  line(c, [[ux, uy], [ux + 3, h * 0.95]], '#f4f4f0', 1.4);
  const canopy = new Path2D(`M ${ux - 17} ${uy + 4} Q ${ux - 14} ${uy - 9} ${ux} ${uy - 10} Q ${ux + 14} ${uy - 9} ${ux + 17} ${uy + 4} Z`);
  shape(c, canopy, '#f4f4f0');
  c.save();
  c.clip(canopy);
  for (const x of [-17, -6, 5]) shape(c, [[ux, uy - 10], [ux + x, uy + 5], [ux + x + 5.5, uy + 5]], '#e03424');
  shape(c, canopy, lin(c, 0, uy - 10, 0, uy + 4, [[0, 'rgba(255,255,255,0.2)'], [1, 'rgba(0,0,0,0.25)']]));
  c.restore();
  shape(c, canopy, undefined, INK, 0.5);
}

// ------------------------------------------------------------------ on the ground

/** Inspect: a torch on the side of the aircraft at night, finding a bullet hole. */
function inspect(c: Ctx, h: number) {
  box(c, 0, 0, 100, h, lin(c, 0, 0, 0, h, [[0, '#262c1e'], [1, '#101309']]));
  // panel lines and rivets of the skin
  const seams: [Pt, Pt][] = [[[0, h * 0.3], [100, h * 0.26]], [[0, h * 0.68], [100, h * 0.64]], [[40, 0], [42, h]], [[82, 0], [83, h]]];
  for (const [a, b2] of seams) {
    line(c, [a, b2], '#080a05', 1);
    for (let t = 0.03; t < 1; t += 0.06) oval(c, a[0] + (b2[0] - a[0]) * t + 2, a[1] + (b2[1] - a[1]) * t + 2, 0.6, 0.6, '#353c28');
  }
  const sx = 64, sy = h * 0.42, tx = 14, ty = h * 0.86;
  const ang = Math.atan2(sy - ty, sx - tx);
  const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
  const tip: Pt = [tx + ux * 14, ty + uy * 14];
  // the beam, then the lit patch of skin
  shape(c, [[tip[0] + nx * 4, tip[1] + ny * 4], [sx + nx * 21, sy + ny * 21], [sx - nx * 21, sy - ny * 21], [tip[0] - nx * 4, tip[1] - ny * 4]],
    lin(c, tip[0], tip[1], sx, sy, [[0, 'rgba(255,244,190,0.5)'], [1, 'rgba(255,240,170,0.12)']]));
  oval(c, sx, sy, 24, 19, rad(c, sx, sy, 24, [[0, 'rgba(255,238,170,0.85)'], [0.5, 'rgba(220,200,120,0.5)'], [1, 'rgba(200,180,100,0)']]));
  // the hole: torn metal round a dark centre
  shape(c, [[sx - 5, sy - 3], [sx - 1, sy - 6], [sx + 2, sy - 3.5], [sx + 6, sy - 4], [sx + 4.5, sy], [sx + 6, sy + 4], [sx + 1, sy + 3.5], [sx - 2, sy + 6], [sx - 3, sy + 2], [sx - 6.5, sy + 1.5]],
    '#e0dcc4', '#6a6650', 0.5);
  oval(c, sx, sy, 3.2, 2.8, '#0a0a08');
  for (const a of [0.3, 1.5, 2.6, 3.9, 5.1]) line(c, [[sx + Math.cos(a) * 6.5, sy + Math.sin(a) * 6], [sx + Math.cos(a) * 10, sy + Math.sin(a) * 9]], 'rgba(40,36,20,0.6)', 0.7);
  // the torch
  at(c, tx, ty, ang, 1, () => {
    const metal = lin(c, 0, -4.5, 0, 4.5, [[0, '#6a6e78'], [0.3, '#2c2e34'], [1, '#0c0c10']]);
    box(c, -26, -4, 28, 8, metal, 1.5);
    for (let x = -20; x < -6; x += 2.5) line(c, [[x, -4], [x, 4]], 'rgba(0,0,0,0.6)', 0.8);
    shape(c, [[2, -4.2], [12, -7.5], [14, -7.5], [14, 7.5], [12, 7.5], [2, 4.2]], lin(c, 0, -7.5, 0, 7.5, [[0, '#8a8e98'], [0.35, '#3c3e46'], [1, '#101014']]), '#000000', 0.5);
    oval(c, 14, 0, 1.6, 7.2, '#fffad8');
    line(c, [[-22, -2.6], [0, -2.6]], 'rgba(255,255,255,0.35)', 0.8);
  });
}

/** Take off: lifting off the pad, rotor wash kicking up the dust. */
function takeoff(c: Ctx, h: number) {
  sky(c, h, [[0, '#2f6cc0'], [0.6, '#9ccbeb'], [0.72, '#e0f0f6']]);
  cloud(c, 82, h * 0.18, 7);
  hills(c, h * 0.7, '#8aa8b8');
  ground(c, h, h * 0.74, '#7a8a48', '#4a5a28', '#34481f');
  const py = h * 0.86;
  oval(c, 50, py, 40, 9, lin(c, 0, py - 9, 0, py + 9, [[0, '#7c7e7a'], [1, '#4a4c48']]));
  oval(c, 50, py, 30, 6.6, undefined, '#f0d040', 1.4);
  // the H, flattened by the view
  for (const x of [43, 57]) line(c, [[x, py - 4], [x, py + 4]], '#f4f4f0', 2.2);
  line(c, [[43, py], [57, py]], '#f4f4f0', 2.2);
  oval(c, 50, py + 0.5, 22, 3.4, 'rgba(0,0,0,0.35)');
  // dust
  for (const [x, y, r] of [[14, py - 3, 7], [22, py - 6, 5], [84, py - 2, 8], [76, py - 6, 5], [8, py - 8, 4], [92, py - 9, 4]]) {
    oval(c, x, y, r, r * 0.6, 'rgba(226,206,160,0.55)');
  }
  apache(c, 54, h * 0.42, 0.9, -0.03);
}

/** Hot rearm: two Hellfires on a loading trolley. */
function rearm(c: Ctx, h: number) {
  box(c, 0, 0, 100, h, lin(c, 0, 0, 0, h, [[0, '#33405a'], [0.62, '#5a6478'], [0.63, '#6c6e6c'], [1, '#3c3e3c']]));
  // concrete joints
  line(c, [[0, h * 0.8], [100, h * 0.78]], 'rgba(0,0,0,0.3)', 0.7);
  line(c, [[30, h * 0.63], [18, h]], 'rgba(0,0,0,0.3)', 0.7);
  line(c, [[76, h * 0.63], [88, h]], 'rgba(0,0,0,0.3)', 0.7);
  const deck = h * 0.7;
  shadowed(c, 1, 1.5, 2, 'rgba(0,0,0,0.5)', () => {
    // the trolley: a yellow frame on four wheels
    const yel = lin(c, 0, deck - 2, 0, deck + 3, [[0, '#ffe070'], [0.4, '#e0a820'], [1, '#8a5c08']]);
    box(c, 8, deck - 2, 84, 5, yel, 1);
    line(c, [[8, deck], [-2, deck - 8]], '#c89010', 2.2);
    for (const x of [20, 50, 80]) {
      box(c, x - 4, deck - 12, 2.2, 10, '#c89018');
      box(c, x + 2, deck - 12, 2.2, 10, '#c89018');
    }
    for (const x of [18, 82]) {
      oval(c, x, deck + 7, 4.6, 4.6, '#141414');
      oval(c, x, deck + 7, 1.8, 1.8, '#8a8a8a');
    }
    hellfire(c, 51, deck - 13.5, 1.45);
    hellfire(c, 49, deck - 26, 1.45);
  });
}

/** Rearm and refuel: the fuel nozzle, a drop of fuel, and a Hellfire waiting. */
function refuel(c: Ctx, h: number) {
  box(c, 0, 0, 100, h, lin(c, 0, 0, 0, h, [[0, '#1c2a58'], [1, '#0c1430']]));
  // hazard stripes along the bottom
  c.save();
  c.beginPath();
  c.rect(0, h - 7, 100, 7);
  c.clip();
  box(c, 0, h - 7, 100, 7, '#f0c020');
  for (let x = -10; x < 110; x += 8) shape(c, [[x, h], [x + 4, h], [x + 11, h - 7], [x + 7, h - 7]], '#141414');
  c.restore();
  hellfire(c, 66, h * 0.74, 1.05, -0.08);
  const ox = 22, oy = h * 0.36;
  shadowed(c, 1, 1.4, 2, 'rgba(0,0,0,0.6)', () => {
    // the hose coming in from the corner
    for (const [col, w, d] of [['#0a0a0a', 7, 0], ['rgba(255,255,255,0.18)', 1.2, -2]] as const) {
      c.beginPath();
      c.moveTo(-4 - d, h + 4);
      c.quadraticCurveTo(2 - d, oy + 4 + d, ox - 6, oy + 1 + d);
      c.strokeStyle = col;
      c.lineWidth = w;
      c.stroke();
    }
    at(c, ox, oy, 0.22, 1.35, () => {
      const alu = lin(c, 0, -6, 0, 3, [[0, '#f0f2f4'], [0.45, '#a4acb4'], [1, '#5a6068']]);
      box(c, -7, -4.5, 6, 8, '#2a2a2a', 1);
      // spout, angled down at the end
      line(c, [[20, -2.4], [33, -2.4], [40, 2]], '#5a6068', 3.6);
      line(c, [[20, -3.4], [33, -3.4], [39.6, 0.8]], '#d8dce0', 1.2);
      box(c, -2, -6, 25, 8, alu, 2);
      line(c, [[1, -4.4], [19, -4.4]], 'rgba(255,255,255,0.8)', 0.8);
      // grip, lever and guard
      shape(c, [[1, 2], [10, 2], [8.5, 13], [2.5, 13]], lin(c, 0, 0, 10, 0, [[0, '#3a3a3a'], [1, '#101010']]), '#000000', 0.5);
      shape(c, [[11.5, 2], [21, 2], [19.5, 6.5], [12, 5.5]], '#c42a18', '#000000', 0.5);
      line(c, [[10, 3], [12, 9.5], [22, 9], [22.5, 2]], '#6a7078', 1.2);
    });
  });
  // the drop at the end of the spout
  const dx = ox + 50, dy = oy + 13;
  shape(c, `M ${dx} ${dy - 5} C ${dx + 1} ${dy - 2} ${dx + 3.4} ${dy} ${dx + 3.4} ${dy + 2.2} C ${dx + 3.4} ${dy + 4.4} ${dx + 1.8} ${dy + 5.6} ${dx} ${dy + 5.6} C ${dx - 1.8} ${dy + 5.6} ${dx - 3.4} ${dy + 4.4} ${dx - 3.4} ${dy + 2.2} C ${dx - 3.4} ${dy} ${dx - 1} ${dy - 2} ${dx} ${dy - 5} Z`,
    rad(c, dx - 1, dy + 1.5, 5, [[0, '#fff0a0'], [0.5, '#f0b028'], [1, '#b06808']]));
  oval(c, dx - 1.2, dy + 1.4, 0.8, 1.3, 'rgba(255,255,255,0.85)');
}

/** Repair: spanner and screwdriver crossed over a pegboard. */
function repair(c: Ctx, h: number) {
  box(c, 0, 0, 100, h, rad(c, 50, h * 0.45, 70, [[0, '#3c5488'], [1, '#141e3c']]));
  for (let y = 5; y < h; y += 9) for (let x = 5 + ((y / 9) % 2) * 4.5; x < 100; x += 9) oval(c, x, y, 1.1, 1.1, '#0c1428');
  const cy = h * 0.5;
  shadowed(c, 1.4, 2, 2.5, 'rgba(0,0,0,0.6)', () => {
    at(c, 50, cy, 0.62, 1, () => screwdriver(c));
    at(c, 50, cy, -0.62, 1, () => spanner(c));
  });
}

function spanner(c: Ctx) {
  const steel = lin(c, 0, -9, 0, 9, [[0, '#f4f6f8'], [0.4, '#b0b8c0'], [1, '#4c545c']]);
  const edge = '#20242a';
  shape(c, 'M -30 -3.4 L 30 -3.4 L 30 3.4 L -30 3.4 Z', lin(c, 0, -3.4, 0, 3.4, [[0, '#f0f2f4'], [0.5, '#a4acb4'], [1, '#50585e']]), edge, 0.6);
  line(c, [[-24, 0], [24, 0]], 'rgba(0,0,0,0.25)', 1.4);
  // ring end
  const ring = new Path2D();
  ring.ellipse(-35, 0, 9.5, 9.5, 0, 0, Math.PI * 2);
  for (let i = 0; i <= 6; i++) {
    const a = (i * Math.PI) / 3;
    const px = -35 + Math.cos(a) * 4.6, py = Math.sin(a) * 4.6;
    if (i) ring.lineTo(px, py);
    else ring.moveTo(px, py);
  }
  c.fillStyle = steel;
  c.fill(ring, 'evenodd');
  c.strokeStyle = edge;
  c.lineWidth = 0.6;
  c.stroke(ring);
  // open end
  const s = Math.asin(3.6 / 9.5);
  const jaw = new Path2D();
  jaw.moveTo(35 + 9.5 * Math.cos(s), 3.6);
  jaw.arc(35, 0, 9.5, s, Math.PI * 2 - s);
  jaw.lineTo(31, -3.6);
  jaw.lineTo(29.5, 0);
  jaw.lineTo(31, 3.6);
  jaw.closePath();
  shape(c, jaw, steel, edge, 0.6);
}

function screwdriver(c: Ctx) {
  // blade and shaft
  shape(c, [[-6, -1.8], [30, -1.8], [36, -0.8], [36, 0.8], [30, 1.8], [-6, 1.8]], lin(c, 0, -1.8, 0, 1.8, [[0, '#f0f2f4'], [0.5, '#9aa2aa'], [1, '#4a5258']]), '#20242a', 0.5);
  box(c, -9, -3.6, 4, 7.2, lin(c, 0, -3.6, 0, 3.6, [[0, '#e0e4e8'], [1, '#5a6066']]), 0.8);
  // the handle, red with grooves
  const red = lin(c, 0, -5.5, 0, 5.5, [[0, '#ff8a60'], [0.35, '#e03a18'], [1, '#701408']]);
  box(c, -38, -5.5, 30, 11, red, 4);
  for (const y of [-2.6, 0, 2.6]) line(c, [[-34, y], [-12, y]], 'rgba(80,10,0,0.55)', 0.8);
  line(c, [[-35, -3.8], [-12, -3.8]], 'rgba(255,220,200,0.6)', 0.9);
  box(c, -38, -5.5, 3, 11, '#2a2a2a', 1.5);
}

/** Leave the aircraft: walking away at sunset, helmet in hand, the Apache parked behind. */
function walk(c: Ctx, h: number) {
  const hz = h * 0.68;
  sky(c, hz, [[0, '#26305e'], [0.45, '#a8506e'], [0.8, '#f08a48'], [1, '#ffc868']]);
  oval(c, 74, hz, 9, 9, rad(c, 74, hz - 2, 9, [[0, '#fff6c8'], [1, '#ffb040']]));
  box(c, 0, hz, 100, h - hz, lin(c, 0, hz, 0, h, [[0, '#3a3424'], [1, '#14120a']]));
  apache(c, 72, hz - 7.5, 0.62, 0, '#16140e');
  // the pilot's long shadow towards us
  shape(c, [[30, h * 0.93], [48, h * 0.93], [16, h], [0, h]], 'rgba(0,0,0,0.45)');
  at(c, 38, h * 0.94, 0, Math.min(1, h / 80), () => {
    const suit = lin(c, -10, 0, 10, 0, [[0, '#2c3220'], [0.7, '#4c5636'], [1, '#c8884a']]);
    // legs mid-stride, boots
    shape(c, [[-6, -28], [-0.5, -28], [-3, -2], [-8, -2]], suit);
    shape(c, [[0.5, -28], [6, -28], [10, -3], [5, -2]], suit);
    box(c, -9, -3, 6.5, 3, '#141210', 1);
    box(c, 4.5, -4, 6.5, 3, '#141210', 1);
    // body, arms, helmet in the left hand
    shape(c, 'M -9 -52 Q 0 -55 9 -52 L 8 -27 L -8 -27 Z', suit);
    shape(c, [[-9, -51], [-12.5, -48], [-14, -33], [-11, -33], [-9, -44]], suit);
    shape(c, [[9, -51], [12, -48], [14, -35], [11, -35], [9.5, -44]], suit);
    oval(c, -13, -28, 6, 6.2, lin(c, -18, 0, -7, 0, [[0, '#3a4030'], [1, '#7a8060']]));
    oval(c, -13.5, -26.5, 4.2, 2.4, '#10121a');
    // head from behind: neck, short hair
    box(c, -2.5, -57, 5, 5, '#a06a44');
    oval(c, 0, -60.5, 5.2, 5.8, lin(c, -5, 0, 5, 0, [[0, '#2a1c10'], [0.75, '#4a3220'], [1, '#a0683a']]));
    // the setting sun on his right side
    line(c, [[9.6, -51], [8.6, -28], [10, -4]], 'rgba(255,170,90,0.7)', 0.8);
  });
}
