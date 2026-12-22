// Our own painting for the opening: a dusk sky over a treeline, the AH-64A seen head-on with its
// chin gun, the title in heavy letters, Hellfires flying at the viewer and the fireball. Drawn
// flat, like the menu pictures: every gradient here paints as bands of solid colour with hard
// edges (flat() below), and the Apache's parts have thin dark outlines.
//
// The Apache is drawn in metres (y up, centre line at x = 0) under a transform, so it keeps the
// real aircraft's proportions: 14.6 m rotor, 5.2 m stub wings, 2 m wheel track. In that space
// circles come out round on screen, so the painting needs no aspect correction.

import { clamp, rng } from '../../sim/math';
import { H, PIXEL_ASPECT, W, type Gfx } from '../gfx';
import type { Stage } from './pixel';

/** Logical pixels per metre across. */
export const M = 40;
const TAU = Math.PI * 2;

/**
 * Hard colour stops: each colour holds as a flat band from halfway after the stop before it to
 * halfway to the next, so the gradient paints as solid bands with hard edges.
 */
function flat<G extends CanvasGradient>(gr: G, stops: [number, string][]): G {
  stops.forEach(([o, col], i) => {
    gr.addColorStop(i ? (stops[i - 1][0] + o) / 2 : 0, col);
    gr.addColorStop(i < stops.length - 1 ? (o + stops[i + 1][0]) / 2 : 1, col);
  });
  return gr;
}

const C = {
  body: '#3d4233',
  bodyHi: '#6f6d51',
  bodyLo: '#1b1e16',
  edge: '#0b0c09',
  rim: 'rgba(255,172,96,0.8)',
  glassTop: '#2c4c5a',
  glassBot: '#091318',
  glassSun: 'rgba(255,150,72,0.5)',
  metal: '#3a3d40',
  metalHi: '#8c9196',
  metalLo: '#141618',
  tire: '#151515',
  tireHi: '#3e3e3e',
  missile: '#6a7048',
  missileHi: '#b2b882',
  missileLo: '#30331f',
  pod: '#454c34',
  podHi: '#7a8460',
  tube: '#0b0c09',
};

/** Where the helicopter is and what it is doing, for one frame. */
export interface HeliPose {
  /** Logical x of the centre line. */
  x: number;
  /** Logical y of the bottom of the wheels. */
  ground: number;
  /** Rotor blade angle, radians. */
  rotor: number;
  /**
   * The chin gun: azimuth (right of straight ahead) and elevation (up), radians, and how far
   * the barrel is back in its recoil, metres.
   */
  gun: { az: number; el: number; recoil: number };
  /** Hellfires gone from the lower inner rail of the left and right launchers. */
  firedL: boolean;
  firedR: boolean;
}

/** A point on the helicopter, metres from the centre line and the ground, in logical pixels. */
export function heliPoint(p: HeliPose, mx: number, my: number): [number, number] {
  return [p.x + mx * M, p.ground - (my * M) / PIXEL_ASPECT];
}

/** The chin gun turns about this point under the nose (metres). */
export const GUN: [number, number] = [0, 0.7];
/** Along the gun from the pivot, metres: the receiver's back and front, the recoil collar's end, the flash suppressor and the muzzle. */
const RECEIVER: [number, number] = [-0.34, 0.2];
const COLLAR = 0.4;
const BRAKE = 1.28;
const MUZZLE = 1.46;

/** The gun's direction: x right, y up, z towards the viewer. */
function gunDir(p: HeliPose): [number, number, number] {
  const { az, el } = p.gun;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
}

/** A point `s` metres along the gun, recoil included, as metres on the picture. */
function alongGun(p: HeliPose, s: number): [number, number] {
  const d = gunDir(p);
  const k = s - p.gun.recoil;
  return [GUN[0] + d[0] * k, GUN[1] + d[1] * k];
}

/** The muzzle, logical pixels: where the flash is. */
export function muzzle(p: HeliPose): [number, number] {
  const [x, y] = alongGun(p, MUZZLE);
  return heliPoint(p, x, y);
}

/** Where spent cases drop out under the receiver, logical pixels. */
export function caseChute(p: HeliPose): [number, number] {
  const [x, y] = alongGun(p, 0);
  return heliPoint(p, x, y - 0.1);
}

/** Heights of the Hellfires' centres on each launcher, upper row and lower row, metres. */
const ROWS = [1.38, 1.06] as const;

/** The lower inner Hellfire of the left (-1) or right (+1) launcher, logical pixels. */
export function hellfireRail(p: HeliPose, side: -1 | 1): [number, number] {
  return heliPoint(p, side * 1.26, ROWS[1]);
}

// ---------------------------------------------------------------- the land and sky

/** The horizon behind the hills, logical y. */
const HORIZON = 168;
const SUN: [number, number] = [232, 160];

export function paintSky(g: Gfx) {
  const c = g.ctx;
  // dusk in flat bands, dark overhead to gold on the hills
  c.fillStyle = flat(c.createLinearGradient(0, 0, 0, HORIZON), [
    [0, '#1a0710'], [0.14, '#2e0a16'], [0.28, '#4e1220'], [0.42, '#7a1c20'], [0.55, '#a42c1c'],
    [0.67, '#c84820'], [0.78, '#e66a24'], [0.88, '#f68c38'], [1, '#ffb452'],
  ]);
  // a margin all round, for when the blast shakes the picture
  c.fillRect(-8, -8, W + 16, H + 16);
  // the low sun, mostly down behind the hills
  const [sx, sy] = SUN;
  // its glow as rings of paler sky
  c.fillStyle = flat(c.createRadialGradient(sx, sy, 0, sx, sy, 90), [
    [0, 'rgba(255,236,170,0.6)'], [0.3, 'rgba(255,200,110,0.3)'], [0.6, 'rgba(255,170,90,0.14)'], [1, 'rgba(255,140,60,0)'],
  ]);
  c.fillRect(0, 0, W, H);
  g.circle(sx, sy, 15, '#ffd890');
  g.circle(sx - 1.5, sy - 1, 12, '#fff0c4');
  // a few thin clouds, dark on top and lit from below by the sun
  for (const [x, y, w] of [[40, 52, 90], [190, 38, 120], [120, 84, 70], [250, 96, 60]]) {
    c.fillStyle = 'rgba(60,10,24,0.45)';
    c.beginPath();
    c.ellipse(x, y, w / 2, 1.8, 0, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,150,90,0.55)';
    c.beginPath();
    c.ellipse(x + w * 0.06, y + 1.1, w * 0.4, 0.7, 0, 0, TAU);
    c.fill();
  }
}

/** Ridge profiles, built once: x step 4, logical y. */
let ridges: { far: number[]; near: number[] } | null = null;

function ridgeLines() {
  if (ridges) return ridges;
  const r = rng(1986);
  const line = (base: number, amp: number) => {
    const out: number[] = [];
    let a = 0;
    let b = 0;
    for (let x = 0; x <= W + 4; x += 4) {
      a += (r() - 0.5) * 0.9;
      a *= 0.9;
      b = b * 0.8 + a * 0.2;
      out.push(base + b * amp + Math.sin(x * 0.021) * amp * 0.6);
    }
    return out;
  };
  ridges = { far: line(156, 6), near: line(166, 4) };
  return ridges;
}

function fillRidge(g: Gfx, ys: number[], color: string) {
  const c = g.ctx;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(-8, H + 8);
  c.lineTo(-8, ys[0]);
  ys.forEach((y, i) => c.lineTo(i * 4, y));
  c.lineTo(W + 8, ys[ys.length - 1]);
  c.lineTo(W + 8, H + 8);
  c.closePath();
  c.fill();
}

/** Hazy hills behind the helicopter. */
export function paintHills(g: Gfx) {
  const { far, near } = ridgeLines();
  fillRidge(g, far, '#8a3030');
  fillRidge(g, near, '#4a1418');
}

type Tree = { x: number; base: number; h: number; w: number; pine: boolean };
let trees: Tree[] | null = null;

/** The treeline in front of the helicopter: it rises from behind these. */
export function paintTrees(g: Gfx) {
  if (!trees) {
    const r = rng(7);
    trees = [];
    for (let x = -6; x < W + 8; x += 4 + r() * 6) {
      const pine = r() < 0.55;
      trees.push({ x, base: 186 + r() * 4, h: pine ? 14 + r() * 16 : 9 + r() * 8, w: pine ? 7 + r() * 5 : 6 + r() * 5, pine });
    }
  }
  const c = g.ctx;
  const dark = '#140a0a';
  for (const t of trees) {
    if (t.pine) {
      // a fir: three stacked tiers
      for (let k = 0; k < 3; k++) {
        const top = t.base - t.h + (k * t.h) / 4;
        const half = (t.w / 2) * (0.55 + k * 0.25);
        g.poly([[t.x, top], [t.x + half, top + t.h * 0.42], [t.x - half, top + t.h * 0.42]], dark);
      }
    } else {
      g.circle(t.x, t.base - t.h * 0.6, t.w * 0.6, dark);
      g.circle(t.x - t.w * 0.35, t.base - t.h * 0.35, t.w * 0.45, dark);
      g.circle(t.x + t.w * 0.4, t.base - t.h * 0.4, t.w * 0.45, dark);
    }
  }
  c.fillStyle = dark;
  c.fillRect(-8, 184, W + 16, H - 184 + 8);
}

// ---------------------------------------------------------------- the Apache, head-on

type Ctx = CanvasRenderingContext2D;

function vgrad(c: Ctx, bottom: number, top: number, stops: [number, string][]) {
  return flat(c.createLinearGradient(0, top, 0, bottom), stops);
}

function bodyGrad(c: Ctx, bottom: number, top: number) {
  return vgrad(c, bottom, top, [[0, C.bodyHi], [0.35, C.body], [1, C.bodyLo]]);
}

/** The width of the dark outline round the Apache's parts, metres. */
const LINE = 0.016;

function outline(c: Ctx, edge?: number) {
  if (!edge) return;
  c.strokeStyle = C.edge;
  c.lineWidth = edge;
  c.lineJoin = 'round';
  c.stroke();
}

function rrect(c: Ctx, x0: number, y0: number, x1: number, y1: number, r: number, fill: string | CanvasGradient, edge?: number) {
  c.beginPath();
  c.roundRect(Math.min(x0, x1), y0, Math.abs(x1 - x0), y1 - y0, r);
  c.fillStyle = fill;
  c.fill();
  outline(c, edge);
}

function poly(c: Ctx, pts: [number, number][], fill: string | CanvasGradient, edge?: number) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  outline(c, edge);
}

/** A closed shape through `pts`, each corner rounded by its own radius: [x, y, radius]. */
function rounded(c: Ctx, pts: [number, number, number][], fill: string | CanvasGradient, edge?: number) {
  const n = pts.length;
  c.beginPath();
  c.moveTo((pts[n - 1][0] + pts[0][0]) / 2, (pts[n - 1][1] + pts[0][1]) / 2);
  for (let i = 0; i < n; i++) {
    const [x, y, r] = pts[i];
    const [nx, ny] = pts[(i + 1) % n];
    c.arcTo(x, y, nx, ny, r);
  }
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  outline(c, edge);
}

function disc(c: Ctx, x: number, y: number, r: number, fill: string | CanvasGradient, edge?: number) {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fillStyle = fill;
  c.fill();
  outline(c, edge);
}

function stroke(c: Ctx, pts: [number, number][], color: string, width: number) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke();
}

function rotor(c: Ctx, angle: number) {
  const HUB = 3.88;
  const R = 7.3;
  c.fillStyle = 'rgba(28,18,16,0.2)';
  c.beginPath();
  c.ellipse(0, HUB, R, 0.09, 0, 0, TAU);
  c.fill();
  // four blades, each with two fading copies behind it for the blur of their turn
  // four broad blades, seen nearly edge-on so they taper from a thick root to a thin tip, each
  // with two fading copies behind it for the blur of their turn
  for (let k = 0; k < 4; k++) {
    for (let ghost = 2; ghost >= 0; ghost--) {
      const a = angle + (k * Math.PI) / 2 - ghost * 0.14;
      const tx = Math.cos(a) * R;
      const ty = HUB + Math.sin(a) * 0.09;
      const root = 0.06 * (0.4 + 0.6 * Math.abs(Math.cos(a)));
      poly(c, [[0, HUB - root], [tx, ty - 0.022], [tx, ty + 0.022], [0, HUB + root]], ghost ? `rgba(22,22,20,${0.32 / ghost})` : '#1a1b18');
    }
  }
  // mast, swashplate and hub, all dark metal; each blade's grip and pitch link turn with it,
  // so a blade pointing at us shows a short grip and one across shows a long one
  rrect(c, -0.08, 3.3, 0.08, 3.84, 0.02, vgrad(c, 3.3, 3.84, [[0, C.metal], [1, C.metalLo]]));
  rrect(c, -0.24, 3.52, 0.24, 3.6, 0.02, C.metalLo, LINE);
  stroke(c, [[-0.22, 3.595], [0.22, 3.595]], C.rim, 0.012);
  for (let k = 0; k < 4; k++) {
    const ux = Math.cos(angle + (k * Math.PI) / 2);
    stroke(c, [[ux * 0.2, 3.6], [ux * 0.26, 3.82]], '#55595c', 0.028);
  }
  for (let k = 0; k < 4; k++) {
    const a = angle + (k * Math.PI) / 2;
    const end: [number, number] = [Math.cos(a) * 0.78, HUB + Math.sin(a) * 0.01];
    stroke(c, [[0, HUB], end], C.edge, 0.13);
    stroke(c, [[0, HUB], end], C.metal, 0.1);
    stroke(c, [[0, HUB + 0.035], [end[0], end[1] + 0.035]], '#55595c', 0.02);
  }
  rrect(c, -0.26, 3.8, 0.26, 3.96, 0.05, vgrad(c, 3.8, 3.96, [[0, '#55595c'], [0.5, C.metal], [1, C.metalLo]]), LINE);
  rrect(c, -0.1, 3.94, 0.1, 4.03, 0.04, C.metalLo, LINE);
  stroke(c, [[-0.2, 3.955], [0.2, 3.955]], C.rim, 0.018);
}

/**
 * The tail, far behind: the top of the fin over the mast fairing, the gearbox on it and the tail
 * rotor on the fin's left (our right). The rotor turns in a plane we look along, so its blades
 * show edge-on as thin bars up and down from the hub, the two pairs set at an angle like scissors.
 */
function tail(c: Ctx, angle: number) {
  const HX = 0.7;
  const HY = 3.62;
  const R = 1.4;
  poly(c, [[-0.02, 2.9], [0.12, 2.9], [0.13, 3.74], [0.01, 3.74]], C.bodyLo, LINE);
  rrect(c, 0.04, 3.53, 0.46, 3.7, 0.05, vgrad(c, 3.53, 3.7, [[0, C.body], [1, C.bodyLo]]), LINE);
  stroke(c, [[0.08, 3.69], [0.42, 3.69]], 'rgba(255,172,96,0.45)', 0.012);
  // the blur of the whole turn, then the four blades; the lower half is lost behind the engine
  // and the tail boom
  c.save();
  c.beginPath();
  c.rect(HX - 0.1, 2.7, 0.2, 3);
  c.clip();
  stroke(c, [[HX, HY - R], [HX, HY + R]], 'rgba(22,22,20,0.22)', 0.05);
  for (const a of [angle, angle + 0.96, angle + Math.PI, angle + Math.PI + 0.96]) {
    stroke(c, [[HX, HY], [HX, HY + Math.sin(a) * R]], '#1a1b18', 0.045);
  }
  c.restore();
  rrect(c, 0.44, HY - 0.05, HX + 0.04, HY + 0.05, 0.02, C.metalLo, LINE);
  disc(c, HX, HY, 0.07, C.metal, LINE);
  disc(c, HX, HY, 0.03, C.metalLo);
}

/** The horizontal stabilator at the tail, 3.4 m across, seen past the body just under the engines. */
function stabilator(c: Ctx) {
  rrect(c, -1.7, 2.3, 1.7, 2.38, 0.03, C.bodyLo, LINE);
  stroke(c, [[-1.66, 2.375], [1.66, 2.375]], 'rgba(255,172,96,0.45)', 0.014);
}

function engines(c: Ctx) {
  // the fairing over the rotor drive, between the engines
  poly(c, [[-0.44, 2.95], [0.44, 2.95], [0.3, 3.4], [-0.3, 3.4]], bodyGrad(c, 2.95, 3.4), LINE);
  for (const s of [-1, 1]) {
    // the fairing that joins the nacelle to the body: its top slopes down from the nacelle to
    // the cockpit side, the face below it in shadow
    poly(c, [[s * 0.26, 3.02], [s * 0.5, 3.2], [s * 0.5, 2.46], [s * 0.26, 2.46]], vgrad(c, 2.46, 3.2, [[0, C.body], [1, C.bodyLo]]), LINE);
    stroke(c, [[s * 0.36, 3.1], [s * 0.49, 3.19]], C.rim, 0.018);
    // the nacelle, close against the body, its lower outer corner rounded off wide
    rounded(c, [[s * 0.5, 3.22, 0.1], [s * 1.2, 3.22, 0.16], [s * 1.2, 2.36, 0.4], [s * 0.5, 2.36, 0.1]], bodyGrad(c, 2.36, 3.22), LINE);
    // a short antenna on top
    stroke(c, [[s * 0.78, 3.22], [s * 0.78, 3.42]], C.metalLo, 0.025);
    disc(c, s * 0.78, 3.43, 0.028, C.metalLo);
    // the intake in the middle of the nacelle's face: a thick lip round a dark mouth, the cone
    // dead centre, and no blades to see, the particle separator hides them
    const x = s * 0.85;
    const y = 2.78;
    disc(c, x, y, 0.29, bodyGrad(c, y - 0.29, y + 0.29), LINE);
    disc(c, x, y, 0.215, '#050505', LINE);
    c.beginPath();
    c.arc(x, y, 0.16, 0, TAU);
    c.strokeStyle = '#17150f';
    c.lineWidth = 0.02;
    c.stroke();
    // the cone: mid grey all round so the whole of it shows against the dark, lit on top
    disc(c, x, y, 0.095, '#4b4f53', LINE);
    disc(c, x - s * 0.012, y + 0.022, 0.06, '#7d8287');
    disc(c, x, y, 0.025, C.metalLo);
    // the sunset catching the lip and the top of the cowling
    c.beginPath();
    c.arc(x, y, 0.29, 0.25 * Math.PI, 0.75 * Math.PI);
    c.strokeStyle = C.rim;
    c.lineWidth = 0.025;
    c.stroke();
    stroke(c, [[s * 0.6, 3.21], [s * 1.08, 3.21]], C.rim, 0.025);
  }
}

function fuselage(c: Ctx) {
  // the avionics bays: rounded shoulders low either side of the nose, under the wing roots,
  // running back along the body (their doors are on the sides, out of sight); then the body
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(s * 0.4, 0.9);
    c.lineTo(s * 0.8, 0.9);
    c.quadraticCurveTo(s * 1.0, 0.9, s * 1.0, 1.08);
    c.lineTo(s * 1.0, 1.26);
    c.quadraticCurveTo(s * 0.98, 1.66, s * 0.6, 1.72);
    c.lineTo(s * 0.4, 1.72);
    c.closePath();
    c.fillStyle = bodyGrad(c, 0.9, 1.72);
    c.fill();
    outline(c, LINE);
    c.beginPath();
    c.moveTo(s * 0.985, 1.3);
    c.quadraticCurveTo(s * 0.96, 1.64, s * 0.62, 1.7);
    c.strokeStyle = C.rim;
    c.lineWidth = 0.022;
    c.stroke();
    // one fastener on the front of each
    disc(c, s * 0.78, 1.14, 0.04, C.bodyLo);
    disc(c, s * 0.78, 1.14, 0.016, C.metalHi);
  }
  // the cockpit and nose: narrow at the canopy roof, widening steadily down to the gunner's
  // sill, then the nose rounding under into the chin
  rounded(c, [
    [-0.37, 3.32, 0.06], [0.37, 3.32, 0.06], [0.6, 1.98, 0.3], [0.57, 0.84, 0.26],
    [-0.57, 0.84, 0.26], [-0.6, 1.98, 0.3],
  ], bodyGrad(c, 0.84, 3.32), LINE);
  stroke(c, [[-0.3, 3.31], [0.3, 3.31]], C.rim, 0.02);
}

function wings(c: Ctx) {
  for (const s of [-1, 1]) {
    // from inside the body, behind the bay's shoulder, out to the tip
    poly(c, [[s * 0.5, 1.88], [s * 2.58, 1.91], [s * 2.58, 2.04], [s * 0.5, 2.1]], bodyGrad(c, 1.88, 2.1), LINE);
    stroke(c, [[s * 0.55, 2.095], [s * 2.56, 2.04]], C.rim, 0.02);
    // the tip cap and its position light: green on the aircraft's right (our left), red on its left
    rrect(c, s * 2.55, 1.9, s * 2.66, 2.06, 0.04, C.bodyLo, LINE);
    disc(c, s * 2.62, 1.98, 0.032, s < 0 ? '#5cd68a' : '#ff5a4a');
  }
}

/**
 * A store pylon under the wing at `x`, down to `bottom`: it flares into the underside of the
 * wing and is outlined down its sides only, so it reads as one piece with the wing above and
 * the store hung under it (drawn after, over its foot).
 */
function pylon(c: Ctx, x: number, bottom: number) {
  const left: [number, number][] = [[x - 0.12, 1.94], [x - 0.07, 1.82], [x - 0.055, bottom]];
  const right: [number, number][] = [[x + 0.12, 1.94], [x + 0.07, 1.82], [x + 0.055, bottom]];
  poly(c, [...left, ...right.reverse()], bodyGrad(c, bottom, 1.94));
  right.reverse();
  for (const side of [left, right]) stroke(c, side, C.edge, LINE);
}

/** A missile seen nose-on, `r` its body radius, at the origin of a round, y-down space. */
export function missileFace(c: Ctx, r: number, spin: number) {
  // the long tail wings, then the body, the small canards and the seeker dome
  for (let k = 0; k < 4; k++) {
    const a = spin + Math.PI / 4 + (k * Math.PI) / 2;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const w = r * 0.13;
    poly(c, [[ux * r * 0.8 - uy * w, uy * r * 0.8 + ux * w], [ux * r * 2.05 - uy * w * 0.6, uy * r * 2.05 + ux * w * 0.6], [ux * r * 2.05 + uy * w * 0.6, uy * r * 2.05 - ux * w * 0.6], [ux * r * 0.8 + uy * w, uy * r * 0.8 - ux * w]], C.missileLo);
  }
  // the body lit from the upper left: a hard-edged lit crescent, the rest in two tones
  disc(c, 0, 0, r, flat(c.createRadialGradient(-r * 0.4, -r * 0.4, r * 0.1, 0, 0, r), [[0, C.missileHi], [0.6, C.missile], [1, C.missileLo]]), r * 0.06);
  for (let k = 0; k < 4; k++) {
    const a = spin + Math.PI / 4 + (k * Math.PI) / 2;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const w = r * 0.1;
    poly(c, [[ux * r * 0.85 - uy * w, uy * r * 0.85 + ux * w], [ux * r * 1.45 - uy * w * 0.5, uy * r * 1.45 + ux * w * 0.5], [ux * r * 1.45 + uy * w * 0.5, uy * r * 1.45 - ux * w * 0.5], [ux * r * 0.85 + uy * w, uy * r * 0.85 - ux * w]], C.missile);
  }
  // the laser seeker: a faceted glass dome in a dark frame, pale in the evening light
  const facets = (rad: number) =>
    Array.from({ length: 8 }, (_, k): [number, number] => {
      const a = spin + Math.PI / 8 + (k * TAU) / 8;
      return [Math.cos(a) * rad, Math.sin(a) * rad];
    });
  poly(c, facets(r * 0.66), C.missileLo);
  const dome = facets(r * 0.56);
  poly(c, dome, flat(c.createRadialGradient(-r * 0.2, -r * 0.22, r * 0.05, 0, 0, r * 0.56), [[0, '#eef2ee'], [0.5, '#a9b6b6'], [1, '#5e6c70']]));
  for (let k = 0; k < 4; k++) stroke(c, [dome[k], dome[k + 4]], 'rgba(40,52,56,0.55)', r * 0.035);
  disc(c, 0, 0, r * 0.13, '#3a464a');
  disc(c, -r * 0.22, -r * 0.26, r * 0.1, '#ffffff');
}

function stores(c: Ctx, p: HeliPose) {
  for (const s of [-1, 1] as const) {
    // Hellfire launcher: a spine down from the pylon, two rails across it, and the missiles
    // hanging under the rails, two by two
    const x0 = s * 1.45;
    pylon(c, x0, 1.57);
    rrect(c, x0 - 0.05, 1.18, x0 + 0.05, 1.57, 0.02, vgrad(c, 1.18, 1.57, [[0, C.metal], [1, C.metalLo]]), LINE);
    rrect(c, x0 - 0.13, 1.53, x0 + 0.13, 1.62, 0.025, bodyGrad(c, 1.53, 1.62), LINE);
    for (const y of [ROWS[0], ROWS[1]]) rrect(c, x0 - 0.28, y + 0.09, x0 + 0.28, y + 0.15, 0.015, C.metal, LINE);
    for (const dx of [-0.19, 0.19]) {
      for (const y of ROWS) {
        const inner = Math.sign(dx) === -s && y === ROWS[1];
        if (inner && (s < 0 ? p.firedL : p.firedR)) continue;
        c.save();
        c.translate(x0 + dx, y);
        c.scale(1, -1);
        missileFace(c, 0.09, 0);
        c.restore();
      }
    }
    // rocket pod: nineteen tubes in a hexagon
    const px = s * 2.3;
    const py = 1.38;
    pylon(c, px, 1.58);
    disc(c, px, py, 0.22, vgrad(c, py - 0.22, py + 0.22, [[0, C.podHi], [1, C.pod]]), LINE);
    disc(c, px, py, 0.19, '#2a2f20');
    const rows = [3, 4, 5, 4, 3];
    rows.forEach((n, i) => {
      const y = py + (2 - i) * 0.068;
      for (let k = 0; k < n; k++) disc(c, px + (k - (n - 1) / 2) * 0.075, y, 0.026, C.tube);
    });
    stroke(c, [[px - 0.12, py + 0.2], [px + 0.12, py + 0.2]], C.rim, 0.02);
  }
}

function pane(c: Ctx, pts: [number, number][], top: number, bottom: number) {
  poly(c, pts, vgrad(c, bottom, top, [[0, C.glassTop], [1, C.glassBot]]));
  // the sunset reflected in the glass, as a slanted band
  c.save();
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
  c.clip();
  const h = top - bottom;
  poly(c, [[-1, bottom + h * 0.15], [1, bottom + h * 0.55], [1, bottom + h * 0.8], [-1, bottom + h * 0.4]], C.glassSun);
  c.restore();
}

function canopies(c: Ctx) {
  // the pilot sits behind and higher, so that windscreen shows over the gunner's. Each frame
  // follows the slope of the cockpit sides, wider at the foot; the flat front pane (no post down
  // the middle) sits between two posts, and past each post a side window angles back, seen as a
  // narrow slanted strip
  const station = (y0: number, y1: number, out0: number, out1: number, post0: number, post1: number) => {
    poly(c, [[-out0, y0], [out0, y0], [out1, y1], [-out1, y1]], C.edge);
    const i = 0.05;
    pane(c, [[-post0 + 0.02, y0 + i], [post0 - 0.02, y0 + i], [post1 - 0.02, y1 - i], [-post1 + 0.02, y1 - i]], y1 - i, y0 + i);
    for (const s of [-1, 1]) {
      poly(c, [[s * (post0 + 0.025), y0 + i], [s * (out0 - 0.045), y0 + i], [s * (out1 - 0.04), y1 - i], [s * (post1 + 0.025), y1 - i]],
        vgrad(c, y0 + i, y1 - i, [[0, '#1d3540'], [1, '#060d10']]));
    }
  };
  station(2.48, 3.2, 0.48, 0.35, 0.34, 0.24);
  station(1.97, 2.47, 0.56, 0.48, 0.4, 0.35);
  // the upper wire cutter: a short blade on the canopy roof, above the pilot's windscreen
  poly(c, [[-0.04, 3.19], [0.04, 3.19], [0.014, 3.42], [-0.014, 3.42]], C.metalLo, LINE);
  stroke(c, [[-0.35, 3.2], [0.35, 3.2]], C.rim, 0.022);
  stroke(c, [[-0.016, 3.22], [-0.006, 3.4]], C.rim, 0.012);
}

function sensors(c: Ctx) {
  const lens = (x: number, y: number, r: number) => {
    disc(c, x, y, r + 0.014, C.metalLo);
    disc(c, x, y, r, '#05080a');
    disc(c, x - r * 0.35, y + r * 0.35, r * 0.28, '#ffdcb4');
  };
  // the pilot's night vision turret on top of the nose: a drum with one window
  disc(c, 0, 1.86, 0.15, bodyGrad(c, 1.71, 2.01), LINE);
  rrect(c, -0.075, 1.8, 0.075, 1.92, 0.02, '#05080a');
  disc(c, -0.045, 1.885, 0.018, '#ffdcb4');
  // the gunner's target sight under it: a turret drum with a shroud on each side, and the two
  // shrouds are not alike
  rrect(c, -0.17, 1.12, 0.17, 1.66, 0.06, bodyGrad(c, 1.12, 1.66), LINE);
  rrect(c, -0.17, 1.36, 0.17, 1.42, 0.01, C.bodyLo);
  for (const s of [-1, 1]) rrect(c, s * 0.15, 1.14, s * 0.37, 1.64, 0.09, bodyGrad(c, 1.14, 1.64), LINE);
  // the night shroud (the aircraft's right, our left): one big round FLIR window
  lens(-0.26, 1.39, 0.075);
  // the day shroud: the telescope and TV window above, the laser and a small window below
  rrect(c, 0.19, 1.43, 0.33, 1.58, 0.02, C.metalLo);
  rrect(c, 0.205, 1.445, 0.315, 1.565, 0.015, '#05080a');
  disc(c, 0.23, 1.53, 0.016, '#ffdcb4');
  lens(0.22, 1.28, 0.035);
  rrect(c, 0.28, 1.22, 0.33, 1.34, 0.01, '#05080a');
  stroke(c, [[-0.32, 1.63], [0.32, 1.63]], C.rim, 0.02);
  // the lower wire cutter: a short dark blade under the nose, clear of the gun behind it
  poly(c, [[-0.03, 1.12], [0.03, 1.12], [0, 0.99]], C.metalLo, LINE);
  // the searchlight, low on the left of the nose
  disc(c, -0.44, 1.06, 0.06, C.metalLo, LINE);
  disc(c, -0.44, 1.06, 0.042, '#c9c2a8');
  disc(c, -0.455, 1.075, 0.014, '#ffffff');
}

/** A ring of radius `r` facing along the gun, `s` metres out: round end-on, a sliver side-on. */
function gunRing(c: Ctx, p: HeliPose, s: number, r: number, fill: string | CanvasGradient) {
  const d = gunDir(p);
  const [x, y] = alongGun(p, s);
  c.beginPath();
  c.ellipse(x, y, Math.max(0.002, r * Math.abs(d[2])), r, Math.atan2(d[1], d[0]), 0, TAU);
  c.fillStyle = fill;
  c.fill();
}

/** A length of the gun, `s0` to `s1` metres out, as a cylinder of radius `r` seen from in front. */
function gunTube(c: Ctx, p: HeliPose, s0: number, s1: number, r: number, color: string) {
  const a = alongGun(p, s0);
  const b = alongGun(p, s1);
  c.beginPath();
  c.moveTo(a[0], a[1]);
  c.lineTo(b[0], b[1]);
  c.strokeStyle = color;
  c.lineWidth = r * 2;
  c.lineCap = 'butt';
  c.stroke();
}

type V3 = [number, number, number];

/** The gun's own axes: f along the barrel, u across it, v up from its top (x right, y up, z to us). */
function gunAxes(p: HeliPose): { f: V3; u: V3; v: V3 } {
  const { az, el } = p.gun;
  return {
    f: gunDir(p),
    u: [Math.cos(az), 0, -Math.sin(az)],
    v: [-Math.sin(el) * Math.sin(az), Math.cos(el), -Math.sin(el) * Math.cos(az)],
  };
}

/** A point on the gun, `a` along it, `b` across and `h` up, as metres on the picture. */
function gunPoint(p: HeliPose, a: number, b: number, h: number, recoils = true): [number, number] {
  const { f, u, v } = gunAxes(p);
  const k = a - (recoils ? p.gun.recoil : 0);
  return [GUN[0] + f[0] * k + u[0] * b + v[0] * h, GUN[1] + f[1] * k + u[1] * b + v[1] * h];
}

/**
 * A box on the gun, `a0` to `a1` along it, `b0` to `b1` across and `h0` to `h1` up: only the
 * faces turned to us, each in its own shade.
 */
function gunBox(c: Ctx, p: HeliPose, a0: number, a1: number, b0: number, b1: number, h0: number, h1: number) {
  const { f, u, v } = gunAxes(p);
  const faces: [number, [number, number, number][], string][] = [
    [f[2], [[a1, b0, h0], [a1, b1, h0], [a1, b1, h1], [a1, b0, h1]], '#26292c'],
    [-f[2], [[a0, b0, h0], [a0, b1, h0], [a0, b1, h1], [a0, b0, h1]], '#26292c'],
    [u[2], [[a0, b1, h0], [a1, b1, h0], [a1, b1, h1], [a0, b1, h1]], C.metal],
    [-u[2], [[a0, b0, h0], [a1, b0, h0], [a1, b0, h1], [a0, b0, h1]], C.metal],
    [v[2], [[a0, b0, h1], [a1, b0, h1], [a1, b1, h1], [a0, b1, h1]], '#6a6f73'],
    [-v[2], [[a0, b0, h0], [a1, b0, h0], [a1, b1, h0], [a0, b1, h0]], C.metalLo],
  ];
  for (const [facing, pts, col] of faces) {
    if (facing > 1e-4) poly(c, pts.map(([a, b, hh]) => gunPoint(p, a, b, hh)), col, LINE);
  }
}

/** The M230's receiver: a long box with a ridge down each flank and a sloped nose. */
function receiver(c: Ctx, p: HeliPose) {
  const [a0, a1] = RECEIVER;
  const W = 0.065;
  const H = 0.08;
  gunBox(c, p, a0, a1 - 0.06, -W, W, -H, H);
  // the nose, stepped down to the barrel
  gunBox(c, p, a1 - 0.06, a1, -W * 0.8, W * 0.8, -H * 0.75, H * 0.55);
  const { u } = gunAxes(p);
  for (const side of [-1, 1]) {
    if (side * u[2] <= 1e-4) continue;
    stroke(c, [gunPoint(p, a0 + 0.03, side * W, 0.015), gunPoint(p, a1 - 0.08, side * W, 0.015)], '#55595c', 0.014);
    stroke(c, [gunPoint(p, a0 + 0.03, side * W, -0.035), gunPoint(p, a1 - 0.08, side * W, -0.035)], C.metalLo, 0.01);
  }
}

/**
 * The M230 chain gun in its turret under the chin, built in 3D and turned with the turret: the
 * turntable under the body, the yoke's two arms down to the trunnions, the long receiver with
 * the feeder on its side where the ammunition chute comes in, the recoil collar, the long thin
 * barrel and the slotted flash suppressor. Pointed at
 * us it is the square end of the receiver behind the muzzle; turned away, the barrel's length.
 */
function gun(c: Ctx, p: HeliPose) {
  const { f, u } = gunAxes(p);
  // the turntable under the fuselage
  c.beginPath();
  c.ellipse(GUN[0], GUN[1] + 0.1, 0.18, 0.04, 0, 0, TAU);
  c.fillStyle = C.metalLo;
  c.fill();
  rrect(c, -0.17, GUN[1] + 0.1, 0.17, GUN[1] + 0.17, 0.03, vgrad(c, GUN[1] + 0.1, GUN[1] + 0.17, [[0, '#6a6f73'], [1, C.metal]]), LINE);
  // the ammunition chute from the magazine, into the feeder on the receiver's left side
  const feed = gunPoint(p, -0.17, -0.125, 0.01);
  stroke(c, [[-0.3, 0.88], feed], '#202219', 0.06);
  const feeder = () => gunBox(c, p, -0.3, -0.06, -0.125, -0.065, -0.05, 0.055);
  // the yoke: an arm each side, from the turntable down to the trunnion
  const arm = (side: number) => {
    const t = gunPoint(p, 0, side * 0.1, 0, false);
    poly(c, [[t[0] - 0.035, GUN[1] + 0.12], [t[0] + 0.035, GUN[1] + 0.12], [t[0] + 0.025, t[1]], [t[0] - 0.025, t[1]]], C.metal, LINE);
    disc(c, t[0], t[1], 0.032, '#6a6f73', LINE);
  };
  const near = u[2] >= 0 ? 1 : -1;
  const barrel = () => {
    const towards = f[2] >= 0;
    const ring = (a: number, r: number, fill: string) => gunRing(c, p, a, r, fill);
    const suppressor = () => {
      gunTube(c, p, BRAKE, MUZZLE, 0.042, C.metal);
      for (const a of [1.33, 1.39]) gunTube(c, p, a, a + 0.025, 0.043, '#101113');
    };
    if (towards) {
      // seen from in front: the collar behind, then the barrel, the suppressor and the bore
      gunTube(c, p, RECEIVER[1], COLLAR, 0.045, C.metal);
      ring(COLLAR, 0.045, '#55595c');
      gunTube(c, p, COLLAR, BRAKE, 0.026, C.metalLo);
      stroke(c, [gunPoint(p, COLLAR, 0, 0.012), gunPoint(p, BRAKE, 0, 0.012)], '#55595c', 0.01);
      suppressor();
      ring(MUZZLE, 0.042, '#6a6f73');
      ring(MUZZLE, 0.018, '#000');
    } else {
      // seen from behind: the suppressor's back end, then the barrel and the collar
      ring(BRAKE, 0.042, C.metal);
      suppressor();
      gunTube(c, p, COLLAR, BRAKE, 0.026, C.metalLo);
      stroke(c, [gunPoint(p, COLLAR, 0, 0.012), gunPoint(p, BRAKE, 0, 0.012)], '#55595c', 0.01);
      gunTube(c, p, RECEIVER[1], COLLAR, 0.045, C.metal);
    }
  };
  // the far parts first: a barrel turned away goes behind everything, one turned to us in front
  if (f[2] < 0) barrel();
  arm(-near);
  // the feeder is on the receiver's left: behind it when that side is turned away
  if (u[2] > 0) feeder();
  receiver(c, p);
  if (u[2] <= 0) feeder();
  arm(near);
  if (f[2] >= 0) barrel();
}

function gear(c: Ctx) {
  for (const s of [-1, 1]) {
    const x = s * 1.02;
    // the trailing arm and its shock strut, down to the axle on the inboard side of the wheel
    stroke(c, [[s * 0.66, 1.0], [s * 0.87, 0.31]], C.metalLo, 0.075);
    stroke(c, [[s * 0.8, 1.0], [s * 0.89, 0.5]], C.metal, 0.045);
    stroke(c, [[s * 0.805, 0.96], [s * 0.885, 0.54]], '#55595c', 0.012);
    rrect(c, s * 0.85, 0.25, s * 0.94, 0.37, 0.02, C.metal, LINE);
    // the tyre head-on: flat across the tread top and bottom with rounded shoulders, the
    // sidewalls bulging a little at the axle
    c.beginPath();
    c.moveTo(x - 0.065, 0.6);
    c.lineTo(x + 0.065, 0.6);
    c.quadraticCurveTo(x + 0.1, 0.6, x + 0.105, 0.5);
    c.quadraticCurveTo(x + 0.122, 0.3, x + 0.105, 0.1);
    c.quadraticCurveTo(x + 0.1, 0, x + 0.065, 0);
    c.lineTo(x - 0.065, 0);
    c.quadraticCurveTo(x - 0.1, 0, x - 0.105, 0.1);
    c.quadraticCurveTo(x - 0.122, 0.3, x - 0.105, 0.5);
    c.quadraticCurveTo(x - 0.1, 0.6, x - 0.065, 0.6);
    c.closePath();
    c.fillStyle = vgrad(c, 0, 0.6, [[0, C.tireHi], [0.45, C.tire], [1, '#050505']]);
    c.fill();
    outline(c, LINE);
    // grooves across the tread, closer together where it curves away at the top and bottom
    for (let k = -4; k <= 4; k++) {
      const y = 0.3 + 0.28 * Math.sin((k * Math.PI) / 10);
      stroke(c, [[x - 0.075, y], [x + 0.075, y]], 'rgba(0,0,0,0.6)', 0.014);
    }
    // the sunset along the top of the tread
    stroke(c, [[x - 0.055, 0.592], [x + 0.055, 0.592]], C.rim, 0.014);
  }
}

/** Draw in metres round the helicopter's centre line and wheels at (x, ground). */
function inMetres(g: Gfx, x: number, ground: number, fn: (c: Ctx) => void) {
  const c = g.ctx;
  c.save();
  c.translate(x, ground);
  c.scale(M, -M / PIXEL_ASPECT);
  fn(c);
  c.restore();
}

/** Where its sprites are drawn: centred, wheels here. */
const BASE = { x: W / 2, ground: 158 };
/** Drawings of the main rotor through the quarter turn after which it looks the same again. */
const ROTOR_FRAMES = 8;
/** And of the tail rotor, through its half turn. */
const TAIL_FRAMES = 6;

function frame(angle: number, turn: number, n: number): number {
  return Math.floor((((angle % turn) + turn) % turn) / turn * n) % n;
}

/**
 * The whole helicopter for one frame, as sprites: the airframe is one drawing, the two rotors run
 * through a few, and all of them move together on whole pixels. Only the gun is drawn live.
 */
export function paintApache(s: Stage, p: HeliPose) {
  const at = { ...p, x: s.snap(p.x), ground: s.snap(p.ground) };
  const dx = at.x - BASE.x;
  const dy = at.ground - BASE.ground;
  const part = (key: string, x: number, y: number, w: number, h: number, fn: (c: Ctx) => void) =>
    s.sprite(`intro:${key}`, { x, y, w, h }, (g) => inMetres(g, BASE.x, BASE.ground, fn), dx, dy);

  const t = frame(p.rotor * 4.4, Math.PI, TAIL_FRAMES);
  part(`tail${t}`, 152, -14, 48, 84, (c) => tail(c, (t * Math.PI) / TAIL_FRAMES));
  const r = frame(p.rotor, Math.PI / 2, ROTOR_FRAMES);
  part(`rotor${r}`, -12, 18, W + 24, 34, (c) => rotor(c, (r * Math.PI) / 2 / ROTOR_FRAMES));
  part(`body${p.firedL ? 1 : 0}${p.firedR ? 1 : 0}`, 48, 38, 224, 124, (c) => {
    stabilator(c);
    engines(c);
    wings(c);
    fuselage(c);
    stores(c, p);
    canopies(c);
    sensors(c);
    gear(c);
  });
  inMetres(s.g, at.x, at.ground, (c) => gun(c, at));
}

// ---------------------------------------------------------------- the title

const TITLE = 'FORWARD EDGE';

/** Heavy capitals for the title only: two-cell strokes, so they read big and bold. */
const GLYPHS: Record<string, string[]> = {
  F: ['######', '######', '##....', '#####.', '##....', '##....', '##....'],
  O: ['.####.', '######', '##..##', '##..##', '##..##', '######', '.####.'],
  R: ['#####.', '######', '##..##', '#####.', '####..', '##.##.', '##..##'],
  W: ['##...##', '##...##', '##.#.##', '##.#.##', '#######', '###.###', '##...##'],
  A: ['.####.', '######', '##..##', '######', '######', '##..##', '##..##'],
  D: ['#####.', '######', '##..##', '##..##', '##..##', '######', '#####.'],
  E: ['######', '######', '##....', '#####.', '##....', '######', '######'],
  G: ['.#####', '######', '##....', '##.###', '##..##', '######', '.#####'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
};

export interface TitleLetter {
  /** Lit cells of the glyph, [column, row]. */
  cells: [number, number][];
  /** Glyph width in cells, and its left edge and centre in logical pixels. */
  w: number;
  /** Which word of the title it is in, from 0. */
  word: number;
  x: number;
  cx: number;
  cy: number;
}

let layout: { letters: TitleLetter[]; cell: number; top: number; rows: number } | null = null;

/** The title's letters (spaces left out), sized to fill the width of the screen. */
export function titleLayout() {
  if (layout) return layout;
  const glyphs = [...TITLE].map((ch) => GLYPHS[ch]);
  const gap = 1;
  const units = glyphs.reduce((s, gl) => s + gl[0].length + gap, 0) - gap;
  // on the half logical pixel, which is the art grid (pixel.ts), so every cell comes out the same
  const cell = Math.min(4, Math.floor((296 / units) * 2) / 2);
  const rows = 7;
  const top = 165;
  let x = Math.round(W - units * cell) / 2;
  const letters: TitleLetter[] = [];
  let word = 0;
  glyphs.forEach((gl, i) => {
    const w = gl[0].length;
    if (TITLE[i] === ' ') word++;
    else {
      const cells: [number, number][] = [];
      gl.forEach((line, row) => [...line].forEach((ch, col) => ch === '#' && cells.push([col, row])));
      letters.push({ cells, w, word, x, cx: x + (w * cell) / 2, cy: top + (rows * cell) / 2 });
    }
    x += (w + gap) * cell;
  });
  layout = { letters, cell, top, rows };
  return layout;
}

/**
 * The title in heavy yellow letters: `shown(i)` is how much of letter i is written, 0 to 1
 * from the left; `hot(i)` whitens a letter just hit; `glint` is the x of a shine passing over.
 */
export function paintTitle(g: Gfx, shown: (i: number) => number, hot: (i: number) => number, glint: number | null) {
  const c = g.ctx;
  const { letters, cell, top, rows } = titleLayout();
  // the face in three bands, pale gold on top to orange at the foot, on whole cells
  const face = flat(c.createLinearGradient(0, top, 0, top + rows * cell), [[0, '#ffe46a'], [0.5, '#ffc22c'], [1, '#f08a1a']]);
  const visible: { L: TitleLetter; cells: [number, number][] }[] = [];
  letters.forEach((L, i) => {
    const f = shown(i);
    if (f <= 0) return;
    visible.push({ L, cells: f >= 1 ? L.cells : L.cells.filter(([col]) => col < f * L.w) });
  });
  const each = (fn: (x: number, y: number, L: TitleLetter, cells: Set<string>, col: number, row: number) => void) => {
    for (const { L, cells } of visible) {
      const set = new Set(cells.map(([a, b]) => `${a},${b}`));
      for (const [col, row] of cells) fn(L.x + col * cell, top + row * cell, L, set, col, row);
    }
  };
  // all the cells as one shape, `d` wider on every side and moved by `by`, so no seams show
  const cells = (color: string | CanvasGradient, d = 0, by = 0) => {
    c.beginPath();
    each((x, y) => c.rect(x - d + by, y - d + by, cell + d * 2, cell + d * 2));
    c.fillStyle = color;
    c.fill();
  };
  cells('rgba(0,0,0,0.6)', 1, 1);
  cells('#1c0a04', 1);
  cells(face);
  // a lit line along the top edges and a shaded one along the feet
  const EDGE = 0.5;
  c.fillStyle = '#fff6c0';
  each((x, y, _L, set, col, row) => {
    if (!set.has(`${col},${row - 1}`)) c.fillRect(x, y, cell, EDGE);
  });
  c.fillStyle = '#a8500c';
  each((x, y, _L, set, col, row) => {
    if (!set.has(`${col},${row + 1}`)) c.fillRect(x, y + cell - EDGE, cell, EDGE);
  });
  letters.forEach((L, i) => {
    const h = hot(i);
    if (h <= 0 || shown(i) <= 0) return;
    c.fillStyle = `rgba(255,255,255,${h})`;
    for (const [col, row] of L.cells) if (col < shown(i) * L.w) c.fillRect(L.x + col * cell, top + row * cell, cell, cell);
  });
  if (glint === null) return;
  c.save();
  c.beginPath();
  each((x, y) => c.rect(x, y, cell, cell));
  c.clip();
  // the shine: two slanted white stripes, a broad one and a thin one behind it
  const h = rows * cell;
  c.fillStyle = 'rgba(255,255,255,0.85)';
  c.beginPath();
  c.moveTo(glint - 2, top + h);
  c.lineTo(glint + 4, top);
  c.lineTo(glint + 12, top);
  c.lineTo(glint + 6, top + h);
  c.moveTo(glint - 9, top + h);
  c.lineTo(glint - 3, top);
  c.lineTo(glint, top);
  c.lineTo(glint - 6, top + h);
  c.fill();
  c.restore();
}

// ---------------------------------------------------------------- fire

/** A ragged star of flame at the muzzle; `seed` picks its shape. */
export function paintMuzzleFlash(g: Gfx, x: number, y: number, size: number, seed: number) {
  const c = g.ctx;
  const r = rng(seed);
  c.fillStyle = flat(c.createRadialGradient(x, y, 0, x, y, size * 2.2), [[0, 'rgba(255,240,180,0.7)'], [0.5, 'rgba(255,180,80,0.35)'], [1, 'rgba(255,160,60,0)']]);
  c.fillRect(x - size * 2.5, y - size * 2.5, size * 5, size * 5);
  const pts: [number, number][] = [];
  const n = 7;
  const a0 = r() * TAU;
  for (let k = 0; k < n * 2; k++) {
    const a = a0 + (k * Math.PI) / n;
    const d = k % 2 ? size * (0.3 + r() * 0.2) : size * (0.8 + r() * 0.7);
    pts.push([x + Math.cos(a) * d, y + (Math.sin(a) * d) / PIXEL_ASPECT]);
  }
  g.poly(pts, '#ffb030');
  g.poly(pts.map(([px, py]) => [x + (px - x) * 0.62, y + (py - y) * 0.62] as [number, number]), '#ffe680');
  g.circle(x, y, size * 0.35, '#ffffff');
}

/** Sparks thrown off where a round strikes, `age` seconds after. */
export function paintSparks(g: Gfx, x: number, y: number, age: number, seed: number) {
  const life = 0.22;
  if (age < 0 || age > life) return;
  const r = rng(seed);
  const k = age / life;
  if (age < 0.05) g.circle(x, y, 4 - age * 40, 'rgba(255,255,220,0.9)');
  for (let i = 0; i < 9; i++) {
    const a = r() * TAU;
    const v = 18 + r() * 34;
    const d0 = v * age;
    const d1 = v * Math.max(0, age - 0.035);
    const fall = 60 * age * age;
    const col = k < 0.5 ? '#fff4b0' : '#ffa040';
    g.line(x + Math.cos(a) * d1, y + Math.sin(a) * d1 / PIXEL_ASPECT + fall * 0.6, x + Math.cos(a) * d0, y + Math.sin(a) * d0 / PIXEL_ASPECT + fall, col, 0.7);
  }
}

/** A spent case dropping from the gun, `age` seconds after its round, tumbling as it falls. */
export function paintCase(g: Gfx, x: number, y: number, age: number, seed: number) {
  if (age < 0 || age > 1) return;
  const r = rng(seed);
  const vx = (r() - 0.5) * 30;
  const px = x + vx * age;
  const py = y + 6 * age + 0.5 * ((9.8 * M) / PIXEL_ASPECT) * age * age;
  const flat = Math.floor(age * 24 + r() * 4) % 2 === 0;
  g.rect(px, py, flat ? 1.8 : 0.8, flat ? 0.7 : 1.5, '#e8b850');
}

/** A 30 mm round bursting on the title, `age` seconds after: a flash, sparks and a puff of smoke. */
export function paintImpact(g: Gfx, x: number, y: number, age: number, seed: number) {
  if (age < 0) return;
  if (age < 0.9) g.circle(x + age * 2, y - age * 9, 2 + age * 9, `rgba(70,56,48,${0.5 * (1 - age / 0.9)})`);
  if (age < 0.07) {
    const c = g.ctx;
    const rad = 7 * (1 - age / 0.07) + 2;
    c.fillStyle = flat(c.createRadialGradient(x, y, 0, x, y, rad), [[0, '#ffffe6'], [0.5, '#ffbe50'], [1, 'rgba(255,120,40,0)']]);
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  paintSparks(g, x, y, age, seed);
}

/** The flash and puff of a missile leaving its rail, `age` seconds after. */
export function paintLaunch(g: Gfx, x: number, y: number, age: number) {
  if (age < 0 || age > 1.2) return;
  const c = g.ctx;
  // white smoke that billows and thins
  for (let i = 0; i < 6; i++) {
    const a = i * 1.9;
    const d = age * (6 + i * 2);
    const rad = 3 + age * (10 + i * 3);
    g.circle(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.5 - age * 4, rad, `rgba(230,214,200,${0.35 * (1 - age / 1.2)})`);
  }
  if (age < 0.14) {
    const s = 14 * (1 - age / 0.14);
    c.fillStyle = flat(c.createRadialGradient(x, y, 0, x, y, s), [[0, '#ffffe6'], [0.4, '#ffc85a'], [1, 'rgba(255,120,40,0)']]);
    c.fillRect(x - s, y - s, s * 2, s * 2);
  }
}

/** How much a missile flying at the viewer has grown at `u` (0 at launch, 1 at the lens). */
const GROW = 24;
export function missileScale(u: number): number {
  return 1 / (1 - (1 - 1 / GROW) * clamp(u, 0, 1));
}

/** A Hellfire flying from `from` straight at the viewer, ending big at `to`, with its smoke. */
export function paintIncoming(g: Gfx, from: [number, number], to: [number, number], u: number, spin: number) {
  if (u < 0 || u >= 1) return;
  const c = g.ctx;
  const at = (k: number): [number, number, number] => {
    const s = missileScale(k);
    const f = (s - 1) / (GROW - 1);
    return [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f, s];
  };
  // the smoke behind it: older puffs are further away and smaller
  for (let i = 0; i < 18; i++) {
    const k = (u * i) / 18;
    const [x, y, s] = at(k);
    g.circle(x, y, 2.2 * s, `rgba(220,200,186,${0.18 + 0.2 * (i / 18)})`);
  }
  const [x, y, s] = at(u);
  const r = 3.6 * s;
  // the motor's glow round the edge of the body
  c.fillStyle = flat(c.createRadialGradient(x, y, r * 0.8, x, y, r * 1.9), [[0, 'rgba(255,230,160,0.9)'], [0.5, 'rgba(255,160,70,0.45)'], [1, 'rgba(255,140,50,0)']]);
  c.beginPath();
  c.ellipse(x, y, r * 1.9, (r * 1.9) / PIXEL_ASPECT, 0, 0, TAU);
  c.fill();
  c.save();
  c.translate(x, y);
  c.scale(1, 1 / PIXEL_ASPECT);
  missileFace(c, r, spin);
  c.restore();
}

/** The fireball where a Hellfire meets the viewer, `age` seconds after; it soon fills the screen. */
export function paintBlast(g: Gfx, x: number, y: number, age: number, seed: number) {
  if (age < 0) return;
  const c = g.ctx;
  const r = rng(seed);
  // lobes of flame boiling outwards and up; the oldest have cooled to red and smoke
  const puffs: { x: number; y: number; rad: number; heat: number }[] = [];
  for (let i = 0; i < 60; i++) {
    const delay = r() * 0.35;
    const a = r() * TAU;
    const dist = 10 + r() * 165;
    const size = 28 + r() * 80;
    const rise = 8 + r() * 22;
    const t = age - delay;
    if (t < 0) continue;
    const grow = 1 - Math.exp(-t / 0.2);
    puffs.push({ x: x + Math.cos(a) * dist * grow, y: y + (Math.sin(a) * dist * grow) / PIXEL_ASPECT - t * rise, rad: 5 + size * grow, heat: (t / 0.6) * (0.6 + (dist / 165) * 0.8) });
  }
  puffs.sort((a, b) => b.heat - a.heat);
  for (const p of puffs) {
    const [core, mid, rim] = p.heat < 0.12 ? ['#ffffff', '#fff4c4', '#ffc850']
      : p.heat < 0.3 ? ['#fff2b0', '#ffb232', '#c85412']
        : p.heat < 0.55 ? ['#ffc04c', '#e86a1a', '#88280c']
          : p.heat < 0.85 ? ['#e8601c', '#a8320e', '#4a140a']
            : ['#7a2c14', '#4a1c10', '#1e0c08'];
    // a lobe in three flat tones: the rim, the body, the hot core up towards the light
    const lobe = (dx: number, dy: number, k: number, col: string) => {
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(p.x + dx * p.rad, p.y + (dy * p.rad) / PIXEL_ASPECT, p.rad * k, (p.rad * k) / PIXEL_ASPECT, 0, 0, TAU);
      c.fill();
    };
    lobe(0, 0, 1, rim);
    lobe(-0.08, -0.1, 0.78, mid);
    lobe(-0.16, -0.2, 0.42, core);
  }
  // burning fragments flung out
  const f = rng(seed + 1);
  if (age < 0.7) {
    for (let i = 0; i < 22; i++) {
      const a = f() * TAU;
      const v = 160 + f() * 260;
      const d0 = v * age;
      const d1 = v * Math.max(0, age - 0.06);
      g.line(x + Math.cos(a) * d1, y + (Math.sin(a) * d1) / PIXEL_ASPECT, x + Math.cos(a) * d0, y + (Math.sin(a) * d0) / PIXEL_ASPECT, '#fff0a8', 1.3);
    }
  }
  // the first instant: a hard white flash
  if (age < 0.12) {
    const k = age / 0.12;
    const rad = 30 + k * 110;
    c.fillStyle = flat(c.createRadialGradient(x, y, 0, x, y, rad), [[0, `rgba(255,255,255,${1 - k * 0.5})`], [0.6, `rgba(255,255,240,${0.5 - k * 0.25})`], [1, 'rgba(255,255,240,0)']]);
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}
