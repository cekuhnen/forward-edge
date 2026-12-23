// Our own drawing of the AH-64A seen from below, for the arming and damage screens, with what hangs
// on each wing station, and small weapon icons. Drawn in "square" units (equal on screen
// across and down) and squashed into logical pixels, which are 1.2x taller than wide.

import { MAX_CARTRIDGES, MAX_FUEL, MAX_ROUNDS, SIDE_OF, SLOT_OF, type Pod, type Stations, type Tip } from '../../sim/loadout';
import { PIXEL_ASPECT, type Gfx } from '../gfx';
import type { Box } from '../widgets';
import { pixelArt } from './pixel';

/** A wing station, 0 to 3 (stations 1 to 4, left outboard to right outboard), or both wingtips. */
export type Station = 0 | 1 | 2 | 3 | 'tips';

const C = {
  body: '#8c8c96',
  bodyHi: '#b4b4be',
  bodyLo: '#55555f',
  line: '#3a3a42',
  glass: '#283a5c',
  glassHi: '#5878a8',
  blade: 'rgba(196,196,206,0.5)',
  bladeEdge: 'rgba(230,230,240,0.8)',
  hellfire: '#7c8448',
  hellfireHi: '#a8b070',
  pod: '#566650',
  podHi: '#8a9a7a',
  winder: '#dcdcd4',
  pick: '#f8e030',
  belly: '#7a7a84',
  bay: '#24242a',
  tank: '#f08c94',
  tankHi: '#ffc4c8',
  tire: '#1c1c20',
};

/** Station x positions (square units from the centre line) and the wing's centre y. */
const STATION_X = { inner: 20, outer: 34, tips: 49 };
const WING_Y = 90;

export interface AirframeView {
  /** Centre line, logical x. */
  cx: number;
  /** Nose, logical y. */
  top: number;
  /** Logical pixels per square unit across. */
  s: number;
}

function P(v: AirframeView, x: number, y: number): [number, number] {
  return [v.cx + x * v.s, v.top + (y * v.s) / PIXEL_ASPECT];
}

function shape(g: Gfx, v: AirframeView, pts: [number, number][], fill: string, edge?: string) {
  const p = pts.map(([x, y]) => P(v, x, y));
  g.poly(p, fill);
  if (edge) g.polyline([...p, p[0]], edge, 0.6);
}

/** The same shape on both sides of the centre line. */
function pair(g: Gfx, v: AirframeView, pts: [number, number][], fill: string, edge?: string) {
  shape(g, v, pts, fill, edge);
  shape(g, v, pts.map(([x, y]) => [-x, y]), fill, edge);
}

function rect(g: Gfx, v: AirframeView, x: number, y: number, w: number, h: number, fill: string, edge?: string) {
  shape(g, v, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], fill, edge);
}

/** A missile seen from above: body, pointed nose, small tail fins. */
function missile(g: Gfx, v: AirframeView, x: number, y0: number, len: number, w: number, fill: string, hi: string) {
  const h = w / 2;
  shape(g, v, [[x, y0], [x + h, y0 + w * 1.4], [x + h, y0 + len], [x - h, y0 + len], [x - h, y0 + w * 1.4]], fill, C.line);
  shape(g, v, [[x - h, y0 + len - 4], [x - h - 1.6, y0 + len], [x - h, y0 + len]], fill);
  shape(g, v, [[x + h, y0 + len - 4], [x + h + 1.6, y0 + len], [x + h, y0 + len]], fill);
  rect(g, v, x - h * 0.3, y0 + w * 1.6, h * 0.6, len - w * 2.4, hi);
}

function store(g: Gfx, v: AirframeView, x: number, p: Pod | 'winder' | 'streak' | 'stingers') {
  if (p === 'empty') {
    rect(g, v, x - 2, WING_Y - 3, 4, 6, C.bodyLo, C.line);
    return;
  }
  if (p === 'winder') {
    missile(g, v, x, WING_Y - 16, 32, 2.6, C.winder, '#ffffff');
    // canards
    shape(g, v, [[x - 1.3, WING_Y - 9], [x - 3.2, WING_Y - 7], [x + 3.2, WING_Y - 7], [x + 1.3, WING_Y - 9]], C.winder);
    return;
  }
  // two Starstreaks side by side on their wingtip launcher: a little longer than the Stingers
  if (p === 'streak') {
    rect(g, v, x - 3, WING_Y - 3, 6, 6, C.bodyLo, C.line);
    for (const dx of [-1.6, 1.6]) missile(g, v, x + dx, WING_Y - 12, 24, 1.6, C.winder, '#ffffff');
    return;
  }
  // two Stingers side by side on their launcher: smaller than the Sidewinder
  if (p === 'stingers') {
    rect(g, v, x - 3, WING_Y - 3, 6, 6, C.bodyLo, C.line);
    for (const dx of [-1.5, 1.5]) missile(g, v, x + dx, WING_Y - 11, 22, 1.5, C.winder, '#ffffff');
    return;
  }
  // the Starstreak launcher: six tubes, two rows of three
  if (p === 'starstreak') {
    rect(g, v, x - 6, WING_Y - 4, 12, 7, C.bodyLo, C.line);
    for (const dx of [-3.4, 0, 3.4]) missile(g, v, x + dx, WING_Y - 12, 23, 1.6, C.winder, '#ffffff');
    return;
  }
  if (p === 'hellfire' || p === 'longbow') {
    rect(g, v, x - 6, WING_Y - 4, 12, 7, C.bodyLo, C.line); // launcher rails
    // the Longbow a little longer, with the dark radome of its radar seeker on the nose
    const len = p === 'longbow' ? 29 : 27;
    for (const dx of [-3, 3]) {
      missile(g, v, x + dx, WING_Y - 13 - (len - 27), len, 3.2, C.hellfire, C.hellfireHi);
      if (p === 'longbow') shape(g, v, [[x + dx, WING_Y - 15], [x + dx + 1.6, WING_Y - 11], [x + dx - 1.6, WING_Y - 11]], C.line);
    }
    return;
  }
  const w = p === 'rockets19' ? 9 : 6;
  const y0 = WING_Y - (p === 'rockets19' ? 12 : 9);
  const len = p === 'rockets19' ? 25 : 19;
  // pod: a cylinder with a rounded front and a flat back
  shape(g, v, [[x - w / 2 + 1.5, y0], [x + w / 2 - 1.5, y0], [x + w / 2, y0 + 2], [x + w / 2, y0 + len], [x - w / 2, y0 + len], [x - w / 2, y0 + 2]], C.pod, C.line);
  rect(g, v, x - w / 2 + 1.2, y0 + 3, 1.4, len - 5, C.podHi);
  rect(g, v, x - w / 2, y0 + len * 0.55, w, 1, C.line);
}

/** Click boxes: one per wing station (0 to 3), and the two wingtips. */
export interface StationBoxes {
  pylons: Box[];
  tips: Box[];
}

const TIP_ART: Record<Tip, 'winder' | 'stingers' | 'streak' | 'empty'> = { aim9: 'winder', stinger: 'stingers', starstreak: 'streak', empty: 'empty' };

/**
 * Hang the stores on the wings; returns the click boxes. Seen from below, the left wing (stations
 * 1 and 2) is on our right. `pick`: the stations to frame.
 */
/** The frame round the picked station shows two thirds of the time. */
function blinkOn(clock: number): boolean {
  return Math.floor(clock * 3) % 3 !== 0;
}

function stores(g: Gfx, v: AirframeView, load: AirframeLoad | null, pick: Station[], clock: number): StationBoxes {
  const out: StationBoxes = { pylons: [], tips: [] };
  const blink = blinkOn(clock);
  const hang = (x: number, half: number, what: Parameters<typeof store>[3] | null, picked: boolean): Box => {
    if (what) store(g, v, x, what);
    const [bx, by] = P(v, x - half, WING_Y - 17);
    const [ex, ey] = P(v, x + half, WING_Y + 17);
    const b = { x: Math.floor(bx), y: Math.floor(by), w: Math.ceil(ex - bx), h: Math.ceil(ey - by) };
    if (picked && blink) g.frame(b.x - 1, b.y - 1, b.w + 2, b.h + 2, C.pick);
    return b;
  };
  for (let i = 0; i < 4; i++) {
    // from below the left wing is on our right
    const x = -SIDE_OF(i) * STATION_X[SLOT_OF(i)];
    out.pylons.push(hang(x, 6.5, load ? load.pylons[i] : null, pick.includes(i as Station)));
  }
  for (const side of [-1, 1]) out.tips.push(hang(side * STATION_X.tips, 3.5, load ? TIP_ART[load.tips] : null, pick.includes('tips')));
  return out;
}

export interface AirframeLoad {
  pylons: Stations<Pod>;
  tips: Tip;
}

/** The four blades, see-through; the hub is hidden behind the body from below. */
function rotor(g: Gfx, v: AirframeView) {
  const [hx, hy] = P(v, 0, 76);
  for (const deg of [45, 135, 225, 315]) {
    const a = (deg * Math.PI) / 180;
    const dx = Math.sin(a), dy = -Math.cos(a);
    const px = -dy, py = dx; // across the blade
    const len = 100, w = 3.6;
    const q = (t: number, k: number): [number, number] => [hx + (dx * t + px * k) * v.s, hy + ((dy * t + py * k) * v.s) / PIXEL_ASPECT];
    const pts = [q(5, -w), q(len, -w), q(len + 2, 0), q(len, w), q(5, w)];
    g.poly(pts, C.blade);
    g.polyline([...pts, pts[0]], C.bladeEdge, 0.5);
  }
}

/** A bay in the belly showing how full it is: pink from the aft end up, 0..1. */
function tank(g: Gfx, v: AirframeView, x: number, y: number, w: number, h: number, full: number) {
  rect(g, v, x, y, w, h, C.bay, C.line);
  const k = Math.max(0, Math.min(1, full));
  if (k <= 0) return;
  const fh = (h - 1) * k;
  rect(g, v, x + 0.5, y + h - 0.5 - fh, w - 1, fh, C.tank);
  rect(g, v, x + 0.5, y + h - 0.5 - fh, w - 1, Math.min(1, fh), C.tankHi);
}

/** What the belly bays hold: rounds, gallons and cartridges. */
export interface BayLevels {
  rounds: number;
  fuel: number;
  chaff: number;
  flares: number;
}

/**
 * Draw the helicopter from below, as the armourer sees it: the gun under the nose, the wheels,
 * the ammo bay, two fuel cells and the chaff and flare dispensers cut away to show how full they are. Seen from below,
 * port is on our right. Without a load the wings are drawn bare.
 * Returns station click boxes.
 */
export function drawAirframeUnder(g: Gfx, v: AirframeView, bays: BayLevels, load: AirframeLoad | null, pick: Station[] = [], clock = 0, area?: Box): StationBoxes {
  if (!area) return paintAirframeUnder(g, v, bays, load, pick, clock);
  // in hard pixels like the other menu pictures; baked again when what it shows changes
  const key = `airframe:${JSON.stringify([v, bays, load, pick, pick.length ? blinkOn(clock) : 0])}`;
  return pixelArt(g, area, key, (g) => paintAirframeUnder(g, v, bays, load, pick, clock));
}

function paintAirframeUnder(g: Gfx, v: AirframeView, bays: BayLevels, load: AirframeLoad | null, pick: Station[], clock: number): StationBoxes {
  // the rotor is above the aircraft, so behind everything from here
  rotor(g, v);

  // --- tail: wide stabilator at the very end, the fin edge on, the tail rotor on the
  // aircraft's left, which is our right from below; the tail wheel under the fin
  pair(g, v, [[1, 189], [23, 191], [23, 199], [1, 200]], C.belly, C.line); // stabilator
  shape(g, v, [[-4.5, 130], [4.5, 130], [2.4, 198], [1.6, 206], [-1.6, 206], [-2.4, 198]], C.belly, C.line); // boom
  rect(g, v, -0.6, 140, 1.2, 46, C.bodyLo); // spine strake
  rect(g, v, 3.2, 186, 1.4, 22, C.bodyHi, C.line); // tail rotor, edge on
  rect(g, v, -1, 180, 2, 6, C.line); // tail wheel strut
  rect(g, v, -2.8, 184, 5.6, 9, C.tire, C.line);
  rect(g, v, -0.8, 185.5, 1.6, 6, C.bodyLo);

  // --- engine nacelles high on the sides; the Black Hole exhausts splay outward at the back
  pair(g, v, [[11, 68], [17, 69], [20, 76], [20, 114], [17, 121], [11, 121]], C.body, C.line);
  pair(g, v, [[17, 114], [21, 117], [26, 128], [22, 131], [16, 121]], C.bodyLo, C.line);
  pair(g, v, [[22.5, 125], [25, 128.5], [22.5, 130], [20.5, 127]], '#1c1c22');

  // --- stub wings across the middle
  pair(g, v, [[10, 84], [46, 86], [46, 95], [10, 98]], C.body, C.line);
  pair(g, v, [[12, 92], [46, 92.5], [46, 93.5], [12, 94]], C.bodyLo);

  // --- main gear: trailing legs from the cockpit sponsons, wheels outboard
  pair(g, v, [[12, 44], [17, 47], [17, 51], [12, 50]], C.bodyLo, C.line);
  pair(g, v, [[15, 44], [21, 44], [21, 62], [15, 62]], C.tire, C.line);
  pair(g, v, [[17, 47], [19, 47], [19, 59], [17, 59]], C.bodyLo); // hub

  // --- fuselage: narrow nose, then the boxy avionics sponsons along the cockpits, then
  // the aft body tapering into the boom
  const hull: [number, number][] = [
    [5, 6], [7, 12], [7.5, 24], [9, 28], [13, 32], [13.5, 40], [13.5, 76], [12, 84],
    [11.5, 104], [10, 116], [7, 126], [5, 132],
  ];
  shape(g, v, [...hull, ...hull.slice().reverse().map(([x, y]): [number, number] => [-x, y])], C.belly, C.line);
  // sponson bays as separate panels, and a keel line down the middle
  pair(g, v, [[8.5, 30], [13, 33], [13, 76], [8.5, 80]], C.body, C.line);
  pair(g, v, [[9.5, 40], [12, 40], [12, 41], [9.5, 41]], C.line);
  pair(g, v, [[9.5, 60], [12, 60], [12, 61], [9.5, 61]], C.line);
  rect(g, v, -0.4, 8, 0.8, 120, C.bodyLo);

  // --- ammo magazine, the two fuel cells, the decoy dispensers: cut away to show the load
  tank(g, v, -5.5, 36, 11, 14, bays.rounds / MAX_ROUNDS);
  const fuel = bays.fuel / MAX_FUEL;
  tank(g, v, -6.5, 55, 13, 25, fuel);
  tank(g, v, -6.5, 100, 13, 22, fuel);
  rect(g, v, -11, 124, 22, 2.5, C.bodyLo, C.line); // dispenser mounting
  tank(g, v, -11, 126, 6, 11, bays.chaff / MAX_CARTRIDGES); // chaff, our left
  tank(g, v, 5, 126, 6, 11, bays.flares / MAX_CARTRIDGES); // flares, our right
  rect(g, v, -1, 30, 2, 6, C.bodyLo, C.line); // ammo chute to the gun

  // --- the TADS sight turret: a wide drum across the nose with a sensor window each side
  shape(g, v, [[-4, -1], [4, -1], [7, 2], [7, 9], [5, 11], [-5, 11], [-7, 9], [-7, 2]], C.bodyLo, C.line);
  rect(g, v, -6.5, 3, 2.5, 5, C.glass, C.line);
  rect(g, v, 4, 3, 2.5, 5, C.glass, C.line);
  rect(g, v, 4.5, 3.5, 1, 2, C.glassHi);

  // --- the M230 chain gun on its turret under the front cockpit, barrel forward
  rect(g, v, -1.6, 9, 3.2, 21, C.line);
  rect(g, v, -0.7, 10, 1.4, 19, C.bodyHi);
  rect(g, v, -2.3, 7, 4.6, 4, C.bodyLo, C.line); // muzzle
  const [gx, gy] = P(v, 0, 30);
  g.circle(gx, gy, 5.5 * v.s, C.body, C.line, 0.6);
  g.circle(gx, gy, 2.6 * v.s, C.bodyLo);

  return stores(g, v, load, pick, clock);
}

export type WeaponIcon = 'hellfire' | 'rockets7' | 'rockets19' | 'sidewinder' | 'starstreak' | 'stinger';

/** A weapon as a small upright picture, filling the box (logical pixels). */
export function drawWeaponIcon(g: Gfx, b: Box, w: WeaponIcon, dim = false) {
  pixelArt(g, b, `weapon:${w}:${dim}`, (g) => paintWeaponIcon(g, b, w, dim));
}

function paintWeaponIcon(g: Gfx, b: Box, w: WeaponIcon, dim: boolean) {
  const col = dim ? '#606878' : '#e0e0e8';
  const hi = dim ? '#808898' : '#ffffff';
  const lo = dim ? '#404858' : '#9090a0';
  const cx = b.x + b.w / 2;
  const top = b.y + 2, bot = b.y + b.h - 2;
  const upright = (x: number, hw: number, t: number, bt: number, fins: boolean) => {
    g.poly([[x, t], [x + hw, t + hw * 2], [x + hw, bt], [x - hw, bt], [x - hw, t + hw * 2]], col);
    g.rect(x - hw, t + hw * 2, Math.max(0.6, hw * 0.6), bt - t - hw * 2, hi);
    if (fins) {
      g.poly([[x - hw, bt - 3], [x - hw - 2, bt], [x - hw, bt]], col);
      g.poly([[x + hw, bt - 3], [x + hw + 2, bt], [x + hw, bt]], col);
    }
  };
  if (w === 'hellfire') {
    upright(cx - 3, 1.6, top, bot, true);
    upright(cx + 3, 1.6, top, bot, true);
    g.rect(cx - 6, bot - 6, 12, 1, lo);
  } else if (w === 'starstreak') {
    // a slim missile with its three darts fanned out of the nose
    upright(cx, 1.1, top + 3, bot, true);
    for (const dx of [-2.4, 0, 2.4]) g.poly([[cx + dx, top], [cx + dx + 0.8, top + 2.5], [cx + dx - 0.8, top + 2.5]], hi);
  } else if (w === 'stinger') {
    // a pair of small missiles, shorter than the Sidewinder, on one launcher
    upright(cx - 2.5, 1, top + 3, bot, true);
    upright(cx + 2.5, 1, top + 3, bot, true);
    g.rect(cx - 5, bot - 5, 10, 1, lo);
  } else if (w === 'sidewinder') {
    upright(cx, 1.4, top, bot, true);
    g.poly([[cx - 1.4, top + 5], [cx - 3.4, top + 7], [cx + 3.4, top + 7], [cx + 1.4, top + 5]], col);
  } else {
    const n = w === 'rockets19' ? 4 : 3;
    const pw = w === 'rockets19' ? 13 : 10;
    // rocket noses poking out of the pod
    for (let i = 0; i < n; i++) {
      const x = cx - pw / 2 + 2 + (i * (pw - 4)) / (n - 1);
      g.poly([[x, top], [x + 1.2, top + 3], [x - 1.2, top + 3]], hi);
    }
    g.rect(cx - pw / 2, top + 3, pw, bot - top - 3, col);
    g.rect(cx - pw / 2, top + 3, pw, 1, lo);
    g.rect(cx - pw / 2 + 1, top + 5, 1.5, bot - top - 7, hi);
    g.rect(cx - pw / 2, (top + bot) / 2 + 2, pw, 1, lo);
  }
}
