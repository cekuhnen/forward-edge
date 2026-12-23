// Models of the units on the battlefield, nose towards -z, ground at y = 0, in metres and after
// the real vehicles: running gear and tracks, hull plates, hatches, lights, stowage, guns with
// their jackets and muzzle brakes. Each is built once per region from small shapes merged into
// a few meshes (one per colour, plus the parts that turn: turret, gun cradle, rotors), then
// copied for every unit.

import * as THREE from 'three';
import { REGION, type Variant } from '../sim/region';
import type { UnitKind } from '../sim/units';
import {
  ball, band, block, box, cyl, dome, hullOf, inset, lathe, loft, paint, Parts, place, poly, rod, section, slab,
  type G, type P2,
} from './shapes';

export const WRECK = '#2b2824';

const OLIVE_DRAB = '#56602e';
const OLIVE_DRAB_DARK = '#3c4422';
const SAND = '#8a7f5c';
const SAND_DARK = '#776d4e';
const CANVAS = '#7a7556';
const TRACK = '#2c2b27';
const RUBBER = '#1f1f1d';
const STEEL = '#2a2b28';
const GLASS = '#1a2633';
const LENS = '#3a5470';
const LAMP = '#d8d4b0';
const HOLE = '#121210';
const EARTH = '#5a4a30';
const TURF = '#4a5230';
const LOG = '#4a3a26';
const LOG_END = '#8a7050';
const BRUSH = '#3a5228';
const CONCRETE = '#8c8a7c';
const CONCRETE_DARK = '#6c6a5e';
const MISSILE = '#c8c8b8';

/** Colour for a unit's parts: warm on the infrared camera. */
const hot = (c: string) => paint(c);

// ---------------------------------------------------------------- guns

/**
 * A muzzle flash at a barrel's end, sized in metres so the zoomed target camera sees it as it
 * really is: a white-hot core, a tongue of flame along the bore and a cross of short side jets
 * from the flash hider. Hidden until the gun fires; it points wherever the barrel points.
 */
const FLASH_CORE = new THREE.MeshBasicMaterial({ color: '#fff0a0', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
const FLASH_FLAME = new THREE.MeshBasicMaterial({ color: '#ff7010', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
FLASH_CORE.userData.glow = FLASH_FLAME.userData.glow = true;
const FLASH_BALL = new THREE.IcosahedronGeometry(0.17, 1);
const FLASH_TONGUE = new THREE.ConeGeometry(0.2, 1.5, 7).rotateX(-Math.PI / 2).translate(0, 0, -0.75);
const FLASH_JET = new THREE.ConeGeometry(0.07, 0.6, 5).translate(0, 0.3, 0);

function muzzleFlash(size: number, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'flash';
  g.userData.flash = true;
  g.userData.size = size;
  g.visible = false;
  g.position.set(x, y, z);
  const core = new THREE.Mesh(FLASH_BALL, FLASH_CORE);
  core.position.z = -0.15;
  g.add(core, new THREE.Mesh(FLASH_TONGUE, FLASH_FLAME));
  for (let k = 0; k < 4; k++) {
    const jet = new THREE.Mesh(FLASH_JET, FLASH_FLAME);
    jet.position.z = -0.1;
    jet.rotation.z = (k * Math.PI) / 2;
    g.add(jet);
  }
  return g;
}

/** A barrel (or any part) along -z from z0 to z1 at (x, y): radius r at the back, r2 at the front. */
const tube = (x: number, y: number, z0: number, z1: number, r: number, r2 = r, seg = 8) => cyl(r2, r, Math.abs(z1 - z0), seg, 'z', x, y, (z0 + z1) / 2);

/**
 * The elevating part of a gun mount, pivoting at (0, y, z) of its turret: one gun drawn by `gun`
 * at each bore [x, y] across the mount, laid along -z from the pivot, a muzzle flash at `length`.
 */
function cradle(y: number, z: number, bores: [number, number][], length: number, flash: number, elev: number, gun: (p: Parts, x: number, y: number) => void, extra?: (p: Parts) => void): THREE.Group {
  const c = new THREE.Group();
  c.name = 'cradle';
  c.position.set(0, y, z);
  c.rotation.x = elev;
  const p = new Parts();
  for (const [bx, by] of bores) {
    gun(p, bx, by);
    c.add(muzzleFlash(flash, bx, by, -length));
  }
  extra?.(p);
  p.build(hot, c);
  return c;
}

function named(name: string, ...parts: THREE.Object3D[]): THREE.Group {
  const t = new THREE.Group();
  t.name = name;
  t.add(...parts);
  return t;
}

/** Height of the S-60's trunnions and the length of its barrel, metres. */
const S60_PIVOT = 2;
const S60_BARREL = 5.2;

// ---------------------------------------------------------------- running gear

/** A cross-section from its right half (bottom to top), mirrored onto the left. */
function mir(half: P2[]): P2[] {
  return [...half, ...half.slice().reverse().map(([x, y]): P2 => [-x, y])];
}

/** Stations moved across and up. */
function shift(st: [number, P2[]][], dx: number, dy: number): [number, P2[]][] {
  return st.map(([z, pts]) => [z, pts.map(([x, y]): P2 => [x + dx, y + dy])]);
}

/** A road wheel or tyre on the right side, axle across x at (x, y, z), with its hub. */
function wheel(p: Parts, x: number, y: number, z: number, r: number, w: number, disc: string, tyre = RUBBER, seg = 12) {
  p.sym(tyre, cyl(r, r, w, seg, 'x', x, y, z));
  p.sym(disc, cyl(r * 0.72, r * 0.72, w + 0.05, seg, 'x', x, y, z));
  p.sym(STEEL, cyl(r * 0.2, r * 0.24, w + 0.14, 6, 'x', x, y, z));
}

interface Tracks {
  /** Outer edge of the track and its width. */
  x: number;
  w: number;
  /** Road wheels along z, their radius. */
  wheels: number[];
  r: number;
  idler: [number, number, number];
  sprocket: [number, number, number];
  rollers?: { z: number[]; y: number; r: number };
  t?: number;
}

/** Tracks run round their road wheels, idler, sprocket and return rollers, both sides. */
function tracked(p: Parts, o: Tracks, disc: string) {
  const t = o.t ?? 0.08;
  const wy = o.r + t;
  const circles: [number, number, number][] = [...o.wheels.map((z): [number, number, number] => [z, wy, o.r]), o.idler, o.sprocket];
  if (o.rollers) for (const z of o.rollers.z) circles.push([z, o.rollers.y, o.rollers.r]);
  const outer = hullOf(circles.map(([z, y, r]) => [z, y, r + t]), 12);
  const inner = inset(outer, t);
  p.sym(TRACK, band(outer, inner, o.x - o.w, o.x));
  // track pads: a ridge every so often along the ground run
  const xc = o.x - o.w / 2;
  for (const z of o.wheels) wheel(p, xc, wy, z, o.r, o.w * 0.75, disc);
  for (const [z, y, r] of [o.idler, o.sprocket]) {
    p.sym(disc, cyl(r, r, o.w * 0.7, 10, 'x', xc, y, z));
    p.sym(STEEL, cyl(r * 0.3, r * 0.3, o.w * 0.7 + 0.1, 6, 'x', xc, y, z));
  }
  // sprocket teeth
  const [sz, sy, sr] = o.sprocket;
  p.sym(STEEL, cyl(sr + 0.06, sr + 0.06, 0.12, 10, 'x', xc, sy, sz));
  if (o.rollers) for (const z of o.rollers.z) p.sym(STEEL, cyl(o.rollers.r, o.rollers.r, o.w * 0.5, 8, 'x', xc, o.rollers.y, z));
}

// ---------------------------------------------------------------- sandbags, soldiers

/** One sandbag lying along its length, centred on (x, y) bottom, turned by `turn` about y. */
function bag(len: number, deep: number, high: number, x: number, y: number, z: number, turn: number): G {
  const d = deep / 2;
  const s: P2[] = [[-d * 0.85, 0], [d * 0.85, 0], [d, high * 0.5], [d * 0.7, high], [-d * 0.7, high], [-d, high * 0.5]];
  const end = s.map(([a, b]): P2 => [a * 0.75, b * 0.85 + high * 0.05]);
  // the section is across the bag (x) and up (y), lofted along z then turned to lie along x
  const g = loft([[-len / 2, end], [0, s], [len / 2, end]]);
  return place(g, x, y, z, 0, turn + Math.PI / 2);
}

/** A ring of sandbags, `courses` high, laid like bricks; `gap` leaves an opening of that many bags at the back. */
function bagRing(p: Parts, r: number, courses: number, len = 0.9, deep = 0.5, high = 0.3, gap = 0, y0 = 0) {
  const n = Math.max(6, Math.round((2 * Math.PI * r) / (len + 0.04)));
  for (let c = 0; c < courses; c++) {
    for (let i = 0; i < n; i++) {
      const a = ((i + (c % 2) * 0.5) / n) * Math.PI * 2;
      // the opening is at +z, behind the position
      const fromBack = Math.min(Math.abs(a), Math.abs(a - Math.PI * 2));
      if (gap && fromBack < (gap / n) * Math.PI) continue;
      p.add((i + c) % 3 === 0 ? SAND_DARK : SAND, bag(len, deep, high, Math.sin(a) * r, y0 + c * high * 0.92, Math.cos(a) * r, a + Math.PI / 2));
    }
  }
}

/** A straight wall of sandbags from (x0, z0) to (x1, z1). */
function bagWall(p: Parts, x0: number, z0: number, x1: number, z1: number, courses: number, len = 0.9, deep = 0.5, high = 0.3, y0 = 0) {
  const L = Math.hypot(x1 - x0, z1 - z0);
  const turn = Math.atan2(x1 - x0, z1 - z0) - Math.PI / 2;
  const n = Math.max(1, Math.round(L / (len + 0.04)));
  for (let c = 0; c < courses; c++) {
    const off = c % 2 ? 0.5 : 0;
    for (let i = 0; i < n - (off ? 1 : 0); i++) {
      const t = (i + 0.5 + off) / n;
      p.add((i + c) % 3 === 0 ? SAND_DARK : SAND, bag(len, deep, high, x0 + (x1 - x0) * t, y0 + c * high * 0.92, z0 + (z1 - z0) * t, turn));
    }
  }
}

type Pose = 'stand' | 'kneel' | 'aim' | 'manpads' | 'prone';

type Kit = { uniform: string; trousers: string; head: 'helmet' | 'pith' | 'cap'; hat: string };

/** Headgear, uniform and kit colours for a region's soldiers. */
function soldierKit(): Kit {
  switch (REGION.id) {
    case 'seasia':
      return { uniform: '#4e5a34', trousers: '#4e5a34', head: 'pith', hat: '#6a7044' };
    case 'camerica':
      return { uniform: '#4a5236', trousers: '#5a5640', head: 'cap', hat: '#3e4630' };
    case 'mideast':
      return { uniform: '#7e7050', trousers: '#7e7050', head: 'helmet', hat: '#6a6040' };
    default:
      return { uniform: '#4c5434', trousers: '#4c5434', head: 'helmet', hat: '#424a2c' };
  }
}

/** One soldier, facing -z turned by `heading`, at (x, z); the enemy's kit unless another is given (ours). */
function soldier(p: Parts, x: number, z: number, heading: number, pose: Pose, variant = 0, kit: Kit = soldierKit()) {
  const SKIN = variant % 2 ? '#8c6a4c' : '#a07a58';
  const BOOT = '#2a2218';
  const GEAR = '#3a3a28';
  const GUN = '#262420';
  const put = (c: string, g: G) => p.add(c, place(g, x, 0, z, 0, heading));
  const head = (y: number, hz: number) => {
    put(SKIN, ball(0.11, 0, y, hz, 1, 1.1, 1, 6, 4));
    if (kit.head === 'helmet') put(kit.hat, dome(0.15, 0, y - 0.02, hz, 1, 0.9, 1.05, -0.15, 8, 3));
    else if (kit.head === 'pith') {
      put(kit.hat, dome(0.15, 0, y, hz, 1, 0.9, 1.1, 0, 8, 3));
      put(kit.hat, cyl(0.24, 0.24, 0.02, 8, 'y', 0, y + 0.01, hz));
    } else {
      put(kit.hat, dome(0.12, 0, y + 0.03, hz, 1, 0.8, 1, 0, 6, 2));
      put(kit.hat, box(0.16, 0.02, 0.1, 0, y + 0.04, hz - 0.13));
    }
  };
  if (pose === 'prone') {
    // lying behind a weapon, elbows down, legs back
    put(kit.uniform, box(0.4, 0.22, 0.6, 0, 0.13, 0));
    put(kit.trousers, box(0.34, 0.16, 0.85, 0, 0.09, 0.7));
    put(BOOT, box(0.36, 0.12, 0.12, 0, 0.12, 1.15));
    put(GEAR, box(0.3, 0.18, 0.3, 0, 0.3, 0.15));
    put(kit.uniform, box(0.48, 0.1, 0.3, 0, 0.06, -0.35));
    head(0.32, -0.42);
    put(GUN, box(0.05, 0.07, 0.9, 0.05, 0.18, -0.75));
    return;
  }
  const kneel = pose === 'kneel' || pose === 'aim';
  const hip = kneel ? 0.5 : 0.9;
  if (kneel) {
    // right knee on the ground, left foot forward
    put(kit.trousers, box(0.15, 0.15, 0.45, 0.1, 0.4, -0.2, -0.3));
    put(kit.trousers, box(0.15, 0.45, 0.15, 0.1, 0.22, -0.42));
    put(BOOT, box(0.14, 0.1, 0.26, 0.1, 0.05, -0.46));
    put(kit.trousers, box(0.15, 0.15, 0.48, -0.1, 0.3, 0.05, 0.6));
    put(kit.trousers, box(0.15, 0.12, 0.4, -0.1, 0.06, 0.38));
    put(BOOT, box(0.14, 0.24, 0.1, -0.1, 0.1, 0.6));
  } else {
    for (const s of [-1, 1]) {
      put(kit.trousers, box(0.15, 0.8, 0.17, s * 0.1, 0.5, 0));
      put(BOOT, box(0.14, 0.12, 0.26, s * 0.1, 0.06, -0.04));
    }
  }
  // body, belt, pouches, pack
  put(kit.uniform, box(0.42, 0.56, 0.24, 0, hip + 0.28, 0, kneel ? -0.1 : 0));
  put(GEAR, box(0.43, 0.06, 0.25, 0, hip + 0.02, 0));
  put(GEAR, box(0.34, 0.16, 0.08, 0, hip + 0.18, -0.15));
  put(GEAR, box(0.3, 0.36, 0.16, 0, hip + 0.32, 0.2));
  head(hip + 0.68, kneel ? -0.04 : 0);
  if (pose === 'manpads') {
    // the launcher tube on the right shoulder, pointing up and ahead, both hands on the grip
    const TUBE = '#46522e';
    put(TUBE, place(cyl(0.05, 0.05, 1.5, 7, 'z'), 0.16, hip + 0.68, -0.15, 0.35));
    put(TUBE, place(box(0.1, 0.12, 0.25), 0.16, hip + 0.58, -0.45, 0.35));
    put(TUBE, place(cyl(0.07, 0.05, 0.25, 7, 'z'), 0.16, hip + 0.94, -0.84, 0.35));
    put(kit.uniform, box(0.11, 0.12, 0.5, 0.25, hip + 0.45, -0.25, 0.3));
    put(kit.uniform, box(0.11, 0.12, 0.45, -0.12, hip + 0.42, -0.3, 0.2, -0.35));
    return;
  }
  // arms and rifle: held across the chest, or shouldered when aiming
  const aim = pose === 'aim';
  const gy = hip + (aim ? 0.55 : 0.32);
  put(kit.uniform, box(0.11, 0.12, 0.45, 0.24, hip + (aim ? 0.48 : 0.3), -0.18, aim ? 0 : 0.5));
  put(kit.uniform, box(0.11, 0.12, 0.45, -0.18, hip + (aim ? 0.46 : 0.32), -0.22, aim ? 0.1 : -0.3, aim ? -0.4 : 0));
  put(GUN, place(box(0.05, 0.08, 0.92), 0.08, gy, -0.28, aim ? 0 : 0.55, aim ? 0 : -0.5));
  put(GUN, place(box(0.04, 0.16, 0.06), 0.08, gy - 0.1, -0.35, aim ? 0.2 : 0.75, aim ? 0 : -0.5));
}

// ---------------------------------------------------------------- tanks

/** T-72 type: cast turret, 125 mm gun with thermal sleeve, rubber skirts, drums on the back. */
function t72(p: Parts, O: string, D: string) {
  tracked(p, {
    x: 1.75, w: 0.58, wheels: [-2.45, -1.5, -0.55, 0.4, 1.35, 2.3], r: 0.375,
    idler: [-3.0, 0.62, 0.3], sprocket: [3.0, 0.64, 0.33], rollers: { z: [-1.9, -0.1, 1.7], y: 0.98, r: 0.12 },
  }, D);
  // lower hull between the tracks, upper hull out over them
  p.add(O, slab([[-3.45, 0.95], [-2.95, 0.45], [3.2, 0.45], [3.45, 0.75], [3.45, 1.2], [-3.0, 1.2]], 2.3, 'side'));
  p.add(O, slab([[-3.45, 0.95], [-1.95, 1.52], [3.4, 1.52], [3.45, 1.45], [3.45, 1.22], [-3.0, 1.2]], 3.5, 'side'));
  // rubber skirts over the upper track run, splash guard and dozer blade
  p.sym(D, box(0.04, 0.42, 5.9, 1.77, 1.03, 0));
  p.add(D, box(2.3, 0.28, 0.06, 0, 0.62, -3.18, 0.6));
  p.sym(D, box(0.6, 0.05, 0.5, 1.45, 1.17, -3.15, 0.4));
  // glacis: driver's hatch and periscope, headlights
  p.add(D, box(0.5, 0.08, 0.5, 0, 1.53, -1.75));
  p.add(GLASS, box(0.22, 0.06, 0.08, 0, 1.58, -2.0));
  p.sym(D, cyl(0.09, 0.09, 0.14, 8, 'z', 1.15, 1.3, -2.8));
  p.sym(LAMP, cyl(0.07, 0.07, 0.02, 8, 'z', 1.15, 1.3, -2.88));
  p.add(D, box(0.04, 0.12, 0.9, 0, 1.39, -2.6, 0.38));
  // engine deck: louvres and the exhaust on the left
  for (let i = 0; i < 6; i++) p.add(HOLE, box(1.7, 0.03, 0.09, 0, 1.535, 1.9 + i * 0.24));
  p.add(D, box(1.9, 0.05, 1.6, 0, 1.53, 2.5));
  p.add(HOLE, box(0.05, 0.2, 0.7, -1.73, 1.3, 2.2));
  // stowage: boxes and fuel cells along the fenders, drums and the unditching log on the back
  for (const z of [-1.3, -0.4, 0.5, 1.4]) p.add(D, block(0.5, 0.32, 0.8, 1.46, 1.52, z));
  for (const z of [-0.8, 0.6]) p.add(D, block(0.5, 0.3, 1.1, -1.46, 1.52, z));
  p.add(LOG, cyl(0.13, 0.13, 3.0, 8, 'x', 0, 1.66, 3.3));
  p.sym(D, cyl(0.3, 0.3, 0.88, 10, 'x', 0.6, 1.2, 3.68));
  p.sym(STEEL, cyl(0.12, 0.12, 0.9, 6, 'x', 0.6, 1.2, 3.68));
  // cast turret, slightly flattened and longer than wide
  const turret = lathe([[1.12, 0], [1.2, 0.18], [1.13, 0.4], [0.88, 0.64], [0.45, 0.78], [0, 0.8]], 16);
  turret.scale(1, 1, 1.12);
  p.add(O, place(turret, 0, 1.52, 0.25));
  // mantlet and 125 mm gun with its thermal sleeve and bore evacuator
  const gy = 1.98;
  p.add(O, box(0.62, 0.46, 0.5, 0, gy, -1.0));
  p.add(STEEL, tube(0, gy, -1.2, -3.3, 0.12, 0.115, 10), tube(0, gy, -3.3, -3.9, 0.165, 0.165, 10), tube(0, gy, -3.9, -5.5, 0.11, 0.1, 10), tube(0, gy, -5.5, -6.0, 0.095, 0.09, 10));
  for (const z of [-2.2, -3.3, -3.9, -4.7]) p.add(D, tube(0, gy, z + 0.05, z - 0.05, 0.135, 0.135, 10));
  // IR searchlight right of the gun, gunner's sight on the left, smoke dischargers
  p.add(D, tube(0.62, 2.22, -0.8, -1.15, 0.17, 0.17, 10));
  p.add(LENS, tube(0.62, 2.22, -1.15, -1.17, 0.15, 0.15, 10));
  p.add(D, block(0.36, 0.34, 0.45, -0.45, 2.15, -0.55));
  p.add(GLASS, box(0.24, 0.12, 0.04, -0.45, 2.36, -0.79));
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) p.add(D, place(cyl(0.045, 0.045, 0.32, 6, 'z'), s * (0.78 + i * 0.1), 2.05 - i * 0.03, -0.62 + i * 0.12, 0.5, s * -0.6));
  // commander's cupola and its 12.7 mm machine gun
  p.add(D, cyl(0.42, 0.44, 0.2, 12, 'y', 0.5, 2.36, 0.45));
  p.add(O, cyl(0.32, 0.34, 0.08, 10, 'y', 0.5, 2.5, 0.55));
  p.add(D, cyl(0.28, 0.3, 0.07, 10, 'y', -0.45, 2.33, 0.6));
  p.add(STEEL, tube(0.5, 2.72, 0.2, -1.2, 0.03, 0.025, 6), block(0.12, 0.18, 0.5, 0.5, 2.55, 0.25));
  p.add(D, block(0.25, 0.22, 0.25, 0.75, 2.5, 0.25));
  // snorkel and stowage on the turret's back
  p.add(D, cyl(0.1, 0.1, 1.5, 8, 'x', 0, 1.95, 1.45), block(1.3, 0.34, 0.32, 0, 1.6, 1.55));
}

/** T-62: rounder turret set further forward, 115 mm gun with its evacuator near the muzzle, five big wheels. */
function t62(p: Parts, O: string, D: string) {
  tracked(p, {
    x: 1.64, w: 0.58, wheels: [-2.2, -1.32, -0.44, 0.9, 1.8], r: 0.41,
    idler: [-2.85, 0.58, 0.3], sprocket: [2.9, 0.6, 0.32],
  }, D);
  p.add(O, slab([[-3.32, 0.9], [-2.85, 0.42], [3.05, 0.42], [3.32, 0.7], [3.32, 1.15], [-2.9, 1.15]], 2.2, 'side'));
  p.add(O, slab([[-3.32, 0.9], [-1.75, 1.42], [3.3, 1.42], [3.32, 1.35], [3.32, 1.17], [-2.9, 1.15]], 3.28, 'side'));
  p.sym(D, box(0.03, 0.06, 6.0, 1.64, 1.14, 0));
  p.add(D, box(0.5, 0.08, 0.5, -0.55, 1.43, -1.65));
  p.sym(D, cyl(0.09, 0.09, 0.14, 8, 'z', 1.1, 1.25, -2.7));
  p.sym(LAMP, cyl(0.07, 0.07, 0.02, 8, 'z', 1.1, 1.25, -2.78));
  for (let i = 0; i < 5; i++) p.add(HOLE, box(1.6, 0.03, 0.1, 0, 1.435, 1.8 + i * 0.26));
  // fuel tanks along the right fender, stowage on the left, drums on the back
  for (const z of [-0.6, 0.4, 1.4]) p.add(D, block(0.52, 0.36, 0.85, 1.38, 1.42, z));
  p.add(D, block(0.52, 0.3, 1.4, -1.38, 1.42, 0.2));
  p.add(LOG, cyl(0.14, 0.14, 3.1, 8, 'x', 0, 0.95, 3.45));
  p.sym(D, cyl(0.3, 0.3, 0.88, 10, 'x', 0.6, 1.35, 3.62));
  // the frying-pan turret
  const turret = lathe([[1.15, 0], [1.18, 0.1], [1.12, 0.32], [0.92, 0.58], [0.55, 0.78], [0, 0.86]], 16);
  turret.scale(1, 1, 1.06);
  p.add(O, place(turret, 0, 1.42, -0.25));
  const gy = 1.85;
  p.add(O, box(0.5, 0.42, 0.4, 0, gy, -1.38));
  p.add(STEEL, tube(0, gy, -1.4, -4.3, 0.1, 0.09, 10), tube(0, gy, -4.3, -4.9, 0.15, 0.15, 10), tube(0, gy, -4.9, -6.05, 0.085, 0.08, 10));
  p.add(D, tube(0.55, 2.08, -1.0, -1.32, 0.16, 0.16, 10));
  p.add(LENS, tube(0.55, 2.08, -1.32, -1.34, 0.14, 0.14, 10));
  p.add(D, cyl(0.38, 0.4, 0.18, 12, 'y', 0.45, 2.24, 0.15), cyl(0.36, 0.38, 0.12, 12, 'y', -0.45, 2.2, 0.2));
  // DShK on the loader's hatch
  p.add(STEEL, tube(-0.45, 2.58, 0.1, -1.3, 0.03, 0.025, 6), block(0.12, 0.2, 0.55, -0.45, 2.36, 0.1));
  p.add(D, block(1.1, 0.3, 0.3, 0, 1.6, 0.9));
}

// ---------------------------------------------------------------- tracked carriers and air defence

/** BMP: long ribbed glacis, the engine at the front, troop compartment and doors behind. */
function bmp(p: Parts, O: string, D: string, one: boolean) {
  tracked(p, {
    x: one ? 1.47 : 1.55, w: 0.3, wheels: [-2.3, -1.45, -0.6, 0.25, 1.1, 1.95], r: 0.36,
    sprocket: [-2.95, 0.62, 0.28], idler: [2.8, 0.55, 0.28], rollers: { z: [-1.85, -0.2, 1.5], y: 0.93, r: 0.08 },
  }, D);
  const W = one ? 1.47 : 1.55;
  // section: lower hull between the tracks, sponsons over them, roof sides sloping in
  const full = (top: number): P2[] => mir([[0.95, 0.42], [0.95, 0.95], [W, 0.95], [W, 1.2], [1.08, top]]);
  // the glacis runs from the sharp nose up to the roof; the lower plate back under the nose
  p.add(O, loft([
    [-3.37, mir([[0.9, 0.74], [0.9, 0.76], [W - 0.1, 0.76], [W - 0.1, 0.77], [1.0, 0.78]])],
    [-2.9, mir([[0.95, 0.42], [0.95, 0.8], [W, 0.85], [W, 0.9], [1.08, 0.96]])],
    [-2.3, mir([[0.95, 0.42], [0.95, 0.95], [W, 0.95], [W, 1.15], [1.08, 1.19]])],
    [-1.2, full(1.62)],
    [3.1, full(1.62)],
    [3.37, mir([[0.95, 0.62], [0.95, 0.95], [W, 0.95], [W, 1.2], [1.08, 1.5]])],
  ]));
  // ribs across the glacis, trim vane, headlights, driver's hatch, engine grille
  for (let i = 0; i < 4; i++) {
    const t = 0.15 + i * 0.2;
    p.add(D, box(2.0, 0.04, 0.06, 0, 0.78 + (1.62 - 0.78) * t + 0.03, -3.37 + (3.37 - 1.2) * t));
  }
  p.add(D, box(2.2, 0.04, 0.7, 0, 1.0, -2.55, 0.38));
  p.sym(D, cyl(0.08, 0.08, 0.12, 8, 'z', 1.2, 1.0, -2.95));
  p.sym(LAMP, cyl(0.06, 0.06, 0.02, 8, 'z', 1.2, 1.0, -3.02));
  p.add(D, cyl(0.28, 0.3, 0.08, 10, 'y', -0.55, 1.63, -1.15));
  p.add(GLASS, box(0.3, 0.06, 0.06, -0.55, 1.66, -1.42));
  p.add(HOLE, box(0.6, 0.03, 0.8, 0.55, 1.42, -1.9, 0.38));
  // the troop compartment: four roof hatches, firing ports along the sides, two fuel-tank doors
  for (const s of [-1, 1]) for (const z of [1.3, 2.3]) p.add(D, box(0.62, 0.05, 0.8, s * 0.45, 1.645, z));
  for (const z of [0.4, 1.1, 1.8, 2.5]) p.sym(HOLE, place(cyl(0.06, 0.06, 0.04, 6, 'y'), 1.3, 1.38, z, 0, 0, -0.95));
  p.sym(D, place(dome(0.45, 0, 0, 0, 1.15, 0.6, 1.1, 0.3, 8, 3), 0.55, 1.0, 3.37, Math.PI / 2));
  p.add(STEEL, cyl(0.07, 0.07, 0.4, 6, 'y', 1.15, 1.42, 2.9));
  // turret: conical on the BMP-1 (73 mm gun, Malyutka on its rail), wider on the BMP-2 (30 mm, Konkurs)
  const tz = one ? -0.45 : -0.3;
  if (one) {
    p.add(O, place(lathe([[0.8, 0], [0.78, 0.12], [0.5, 0.42], [0, 0.48]], 12), 0, 1.62, tz));
    p.add(STEEL, tube(0, 1.86, tz - 0.6, tz - 2.5, 0.075, 0.065, 8), tube(0, 1.86, tz - 2.5, tz - 2.62, 0.085, 0.085, 8));
    p.add(D, box(0.08, 0.06, 0.8, 0, 2.17, tz - 0.9));
    p.add('#4a5a30', tube(0, 2.27, tz - 0.6, tz - 1.35, 0.065, 0.065, 8), tube(0, 2.27, tz - 1.35, tz - 1.55, 0.065, 0.01, 8));
    for (let k = 0; k < 4; k++) p.add('#4a5a30', place(box(0.36, 0.01, 0.12), 0, 2.27, tz - 0.7, 0, 0, (k * Math.PI) / 2 + Math.PI / 4));
  } else {
    p.add(O, place(lathe([[0.9, 0], [0.86, 0.22], [0.62, 0.5], [0, 0.56]], 12).scale(1, 1, 1.12), 0, 1.62, tz));
    p.add(O, box(0.4, 0.36, 0.4, 0, 1.92, tz - 0.95));
    p.add(STEEL, tube(0, 1.92, tz - 1.1, tz - 1.6, 0.075, 0.07, 8), tube(0, 1.92, tz - 1.6, tz - 3.95, 0.04, 0.038, 8), tube(0, 1.92, tz - 3.95, tz - 4.15, 0.06, 0.06, 8));
    p.add('#4a5a30', tube(0.15, 2.4, tz + 0.5, tz - 0.8, 0.09, 0.09, 8));
    p.add(D, block(0.1, 0.22, 0.2, 0.15, 2.18, tz - 0.1));
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) p.add(D, place(cyl(0.045, 0.045, 0.28, 6, 'z'), s * 0.82, 1.95 - i * 0.05, tz + 0.1 + i * 0.1, 0.4, s * -0.9));
  }
  p.add(D, cyl(0.26, 0.28, 0.12, 10, 'y', -0.35, 2.15, tz + 0.15));
  p.add(GLASS, box(0.2, 0.08, 0.05, -0.35, 2.2, tz - 0.12));
}

/** ZSU-23-4: light six-wheeled hull, big flat turret, four guns, the dish radar at the back. */
function zsu(g: THREE.Group, O: string, D: string) {
  const p = new Parts();
  tracked(p, {
    x: 1.55, w: 0.38, wheels: [-2.35, -1.45, -0.55, 0.35, 1.25, 2.15], r: 0.38,
    idler: [-2.95, 0.6, 0.3], sprocket: [2.85, 0.62, 0.3],
  }, D);
  p.add(O, slab([[-3.25, 0.95], [-2.85, 0.42], [3.0, 0.42], [3.25, 0.7], [3.25, 1.42], [-2.35, 1.42]], 2.3, 'side'));
  p.add(O, slab([[-3.25, 0.95], [-2.35, 1.42], [3.25, 1.42], [3.25, 1.05], [-2.9, 1.05]], 3.1, 'side'));
  p.sym(D, cyl(0.09, 0.09, 0.14, 8, 'z', 1.1, 1.2, -2.95));
  p.sym(LAMP, cyl(0.07, 0.07, 0.02, 8, 'z', 1.1, 1.2, -3.03));
  p.add(D, box(0.55, 0.08, 0.55, -0.6, 1.4, -2.0, 0.48));
  for (let i = 0; i < 5; i++) p.add(HOLE, box(1.5, 0.03, 0.09, 0, 1.435, 1.9 + i * 0.24));
  for (const z of [-1.9, 1.9]) p.sym(D, block(0.42, 0.3, 0.8, 1.32, 1.42, z));
  p.build(hot, g);
  // the turret turns; the guns rise in their cradle
  const t = new Parts();
  const ring = (top: number, w: number): P2[] => mir([[w, 0], [w + 0.05, 0.45], [w - 0.25, top]]).map(([x, y]): P2 => [x, y + 1.42]);
  t.add(O, loft([[-1.45, ring(0.72, 1.2)], [-1.05, ring(1.05, 1.42)], [1.25, ring(1.05, 1.42)], [1.45, ring(0.95, 1.36)]]));
  t.add(HOLE, box(1.8, 0.5, 0.04, 0, 2.325, -1.253, 0.88));
  // ventilated boxes on the sides, hatches, the radar on its arm
  t.sym(D, block(0.25, 0.55, 1.6, 1.52, 1.6, 0.1));
  t.sym(D, cyl(0.3, 0.32, 0.08, 10, 'y', 0.6, 2.48, 0.1));
  t.add(GLASS, box(0.5, 0.1, 0.06, -0.55, 2.42, -0.75));
  t.add(D, block(0.3, 0.6, 0.3, 0, 2.47, 1.0));
  const dish = cyl(0.15, 0.62, 0.22, 14, 'z', 0, 0, 0, true);
  t.add(D, place(dish, 0, 3.25, 0.85, 0.35));
  t.add(STEEL, place(box(0.1, 0.1, 0.6), 0, 3.25, 1.05, 0.35));
  const gun = (q: Parts, x: number, y: number) => {
    q.add(D, tube(x, y, 0.2, -0.9, 0.075, 0.075, 8));
    q.add(STEEL, tube(x, y, -0.9, -2.2, 0.035, 0.032, 6), tube(x, y, -2.2, -2.4, 0.055, 0.055, 6));
  };
  const turret = named('turret', cradle(2.3, -1.1, [[-0.6, 0.12], [-0.6, -0.12], [0.6, 0.12], [0.6, -0.12]], 2.4, 1.1, 0.5, gun, (q) => {
    q.add(O, box(1.5, 0.3, 0.4, 0, 0, 0.05));
  }));
  t.build(hot, turret);
  g.add(turret);
}

/** M163 Vulcan: an M113 with the six-barrel gun and its range radar on an open turret. */
function vulcan(p: Parts) {
  const O = '#4a5636', D = '#2e3422';
  tracked(p, {
    x: 1.42, w: 0.38, wheels: [-1.55, -0.85, -0.15, 0.55, 1.25], r: 0.31,
    sprocket: [-2.05, 0.6, 0.25], idler: [1.95, 0.52, 0.25],
  }, D);
  p.add(O, slab([[-2.43, 0.95], [-2.2, 0.42], [2.3, 0.42], [2.43, 0.6], [2.43, 0.97], [-2.43, 0.97]], 2.0, 'side'));
  p.add(O, slab([[-2.43, 0.95], [-2.43, 1.2], [-1.6, 1.85], [2.43, 1.85], [2.43, 0.95]], 2.68, 'side'));
  p.sym(D, box(0.06, 0.05, 4.6, 1.36, 0.98, 0));
  p.add(D, box(1.0, 0.04, 0.6, -0.3, 1.86, -1.2), box(2.0, 0.05, 0.02, 0, 1.6, 2.44));
  p.sym(D, box(0.18, 0.18, 0.08, 1.0, 1.35, -2.25));
  p.sym(LAMP, box(0.12, 0.12, 0.02, 1.0, 1.35, -2.3));
  // turret
  p.add(O, cyl(0.85, 0.9, 0.2, 12, 'y', 0, 1.95, 0.3));
  p.add(O, block(1.1, 0.7, 1.1, -0.15, 2.05, 0.4), block(0.5, 0.8, 0.9, 0.75, 2.05, 0.35));
  p.add(D, cyl(0.42, 0.42, 0.5, 12, 'x', -0.85, 2.45, 0.45));
  // radar dish on the right
  p.add(D, place(cyl(0.1, 0.38, 0.16, 12, 'z', 0, 0, 0, true), 0.75, 3.1, -0.15, 0.15));
  p.add(STEEL, block(0.08, 0.25, 0.08, 0.75, 2.85, 0));
  // the six barrels round their axis, with a clamp near the muzzle
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    p.add(STEEL, place(tube(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0, -1.6, 0.025, 0.025, 5), -0.15, 2.45, -0.1, 0.35));
  }
  p.add(D, place(tube(0, 0, -1.2, -1.28, 0.13, 0.13, 8), -0.15, 2.45, -0.1, 0.35), place(tube(0, 0, 0.2, -0.3, 0.16, 0.16, 8), -0.15, 2.45, -0.1, 0.35));
}

// ---------------------------------------------------------------- wheeled vehicles

/** BTR-70: eight wheels in two pairs, boat-shaped hull with sloping sides, small turret. */
function btr(p: Parts, O: string, D: string) {
  for (const z of [-2.2, -0.85, 0.75, 2.1]) wheel(p, 1.19, 0.53, z, 0.53, 0.36, D);
  const full = mir([[0.6, 0.48], [1.4, 1.15], [1.02, 1.86]]);
  p.add(O, loft([
    [-3.77, mir([[0.75, 1.09], [0.88, 1.15], [0.75, 1.2]])],
    [-2.95, mir([[0.55, 0.52], [1.2, 1.15], [0.92, 1.52]])],
    [-2.3, full],
    [3.2, full],
    [3.77, mir([[0.55, 0.72], [1.3, 1.15], [0.95, 1.72]])],
  ]));
  // windscreen hatches up front, the trim vane, lights
  p.sym(D, poly([[0.15, 1.58, -2.68], [0.75, 1.55, -2.72], [0.72, 1.78, -2.42], [0.12, 1.8, -2.4]]));
  p.sym(GLASS, poly([[0.22, 1.62, -2.66], [0.68, 1.6, -2.69], [0.66, 1.72, -2.52], [0.2, 1.74, -2.5]]));
  p.add(D, box(1.6, 0.04, 0.6, 0, 0.9, -3.3, -0.6));
  p.sym(D, cyl(0.08, 0.08, 0.14, 8, 'z', 0.95, 1.3, -3.3));
  p.sym(LAMP, cyl(0.065, 0.065, 0.02, 8, 'z', 0.95, 1.3, -3.38));
  // hatches on the roof, side doors between the axles, engine grilles at the back
  for (const z of [-1.8, 1.0]) p.sym(D, box(0.5, 0.05, 0.6, 0.45, 1.88, z));
  p.sym(HOLE, poly([[1.34, 1.25, -0.35], [1.34, 1.25, 0.3], [1.12, 1.7, 0.25], [1.12, 1.7, -0.3]]));
  for (let i = 0; i < 4; i++) p.add(HOLE, box(1.4, 0.03, 0.12, 0, 1.875, 2.0 + i * 0.32));
  for (const z of [-1.5, 0, 1.6, 2.7]) p.sym(HOLE, place(cyl(0.06, 0.06, 0.04, 6, 'y'), 1.25, 1.45, z, 0, 0, -1.1));
  p.sym(STEEL, cyl(0.1, 0.1, 0.8, 6, 'z', 1.12, 1.55, 3.3));
  // turret with the 14.5 mm and its coaxial machine gun
  p.add(O, lathe([[0.56, 0], [0.54, 0.18], [0.38, 0.44], [0, 0.47]], 10, 0, 1.86, -1.0));
  p.add(STEEL, tube(0.08, 2.08, -1.4, -2.15, 0.07, 0.07, 8), tube(0.08, 2.08, -2.15, -3.2, 0.035, 0.03, 6), tube(-0.12, 2.06, -1.4, -2.0, 0.025, 0.025, 5));
  p.add(GLASS, box(0.18, 0.06, 0.04, -0.25, 2.18, -1.35));
}

/** SA-9: a BRDM-2 scout car carrying four missile boxes on a launcher at the back. */
function sa9(p: Parts, g: THREE.Group, O: string, D: string) {
  for (const z of [-1.5, 1.6]) wheel(p, 1.0, 0.53, z, 0.53, 0.34, D);
  const full = mir([[0.55, 0.45], [1.17, 1.0], [1.05, 1.76]]);
  p.add(O, loft([
    [-2.88, mir([[0.6, 0.86], [0.95, 1.0], [0.85, 1.08]])],
    [-2.4, mir([[0.55, 0.5], [1.12, 1.0], [0.97, 1.36]])],
    [-1.55, full],
    [2.4, full],
    [2.88, mir([[0.5, 0.66], [1.1, 1.0], [0.95, 1.55]])],
  ]));
  // windscreens with their armour flaps raised
  p.sym(GLASS, poly([[0.12, 1.42, -2.32], [0.8, 1.4, -2.34], [0.78, 1.66, -1.72], [0.1, 1.68, -1.7]]));
  p.sym(D, poly([[0.1, 1.72, -1.68], [0.8, 1.7, -1.7], [0.82, 2.0, -1.88], [0.12, 2.02, -1.86]]));
  p.sym(D, cyl(0.08, 0.08, 0.14, 8, 'z', 0.85, 1.15, -2.62));
  p.sym(LAMP, cyl(0.06, 0.06, 0.02, 8, 'z', 0.85, 1.15, -2.7));
  p.add(D, box(0.45, 0.05, 0.6, 0.4, 1.78, -1.1), box(0.45, 0.05, 0.6, -0.4, 1.78, -1.1));
  for (let i = 0; i < 4; i++) p.add(HOLE, box(1.3, 0.03, 0.1, 0, 1.775, 1.6 + i * 0.22));
  // the launcher: a turntable, and on it the arms and four boxes raised to fire, which turn
  p.add(D, cyl(0.62, 0.66, 0.3, 12, 'y', 0, 1.91, 0.4));
  const t = new Parts();
  t.add(O, block(0.5, 0.65, 0.6, 0, 2.05, 0.05));
  t.add(STEEL, cyl(0.05, 0.05, 2.2, 6, 'x', 0, 2.55, 0.15));
  for (const x of [-0.95, -0.6, 0.6, 0.95]) {
    t.add('#4e5a34', place(box(0.32, 0.34, 2.0), x, 2.72, -0.35, 0.6));
    t.add(MISSILE, place(box(0.28, 0.3, 0.02), x, 3.25, -1.19, 0.6));
  }
  t.add(LENS, box(0.15, 0.12, 0.05, 0, 2.62, -0.28));
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.z = 0.4;
  t.build(hot, turret);
  g.add(turret);
}

/**
 * Ural-type six-wheel truck: long bonnet, steel cab, cargo body under a canvas cover; or, as a
 * fuel tanker, an oval tank on the chassis with a hatch and a walkway on top.
 */
function truck(p: Parts, O: string, D: string, tanker = false) {
  for (const z of [-2.3, 1.2, 2.6]) wheel(p, 1.0, 0.53, z, 0.53, 0.4, D);
  p.sym(D, box(0.12, 0.22, 6.4, 0.45, 0.85, -0.1));
  p.add(STEEL, box(2.3, 0.2, 0.14, 0, 0.85, -3.55));
  // bonnet with grille, front wings, headlights
  p.add(O, slab([[-3.5, 0.95], [-3.48, 1.6], [-3.3, 1.75], [-1.9, 1.86], [-1.9, 0.95]], 1.15, 'side'));
  p.add(HOLE, box(0.9, 0.55, 0.04, 0, 1.3, -3.5));
  for (let i = 0; i < 5; i++) p.add(D, box(0.92, 0.03, 0.05, 0, 1.08 + i * 0.11, -3.52));
  p.sym(O, slab([[-3.1, 1.0], [-2.95, 1.32], [-1.7, 1.36], [-1.6, 0.95], [-1.75, 0.95], [-1.85, 1.2], [-2.8, 1.18], [-2.95, 0.95]], 0.55, 'side', 0.85));
  p.sym(D, cyl(0.12, 0.12, 0.16, 8, 'z', 0.85, 1.48, -2.95));
  p.sym(LAMP, cyl(0.1, 0.1, 0.02, 8, 'z', 0.85, 1.48, -3.04));
  // cab: windscreen, side windows, mirrors, steps, fuel tank
  p.add(O, slab([[-1.9, 0.95], [-1.9, 1.88], [-1.68, 2.55], [-0.45, 2.6], [-0.4, 2.55], [-0.4, 0.95]], 2.2, 'side'));
  for (const s of [-1, 1]) p.add(GLASS, poly([[s * 0.08, 1.95, -1.89], [s * 0.98, 1.95, -1.89], [s * 0.98, 2.45, -1.73], [s * 0.08, 2.45, -1.73]]));
  p.sym(GLASS, poly([[1.105, 1.92, -1.55], [1.105, 1.92, -0.6], [1.105, 2.42, -0.6], [1.105, 2.42, -1.45]]));
  p.sym(D, box(0.02, 0.85, 0.02, 1.106, 1.45, -0.95));
  p.sym(STEEL, box(0.35, 0.03, 0.03, 1.25, 2.3, -1.8), box(0.04, 0.25, 0.12, 1.42, 2.3, -1.8));
  p.add(STEEL, cyl(0.24, 0.24, 1.0, 10, 'z', 1.0, 0.8, -1.1));
  p.add(D, box(0.5, 0.06, 0.5, -1.0, 0.65, -1.15));
  // spare wheel behind the cab
  p.add(RUBBER, cyl(0.53, 0.53, 0.36, 12, 'z', 0, 1.65, -0.19));
  p.add(D, cyl(0.3, 0.3, 0.38, 8, 'z', 0, 1.65, -0.19));
  if (tanker) {
    // the tank: an oval drum on cradles, banded, a filler hatch and a walkway on top, the hose box behind
    const tank = cyl(1, 1, 3.6, 16, 'z', 0, 0, 0);
    tank.scale(1.1, 0.78, 1);
    p.add(O, place(tank, 0, 2.15, 1.95));
    p.add(D, cyl(1.1, 1.1, 0.06, 16, 'z', 0, 0, 0).scale(1, 0.79, 1).translate(0, 2.15, 0.4));
    p.add(D, cyl(1.1, 1.1, 0.06, 16, 'z', 0, 0, 0).scale(1, 0.79, 1).translate(0, 2.15, 3.5));
    for (const z of [0.6, 3.2]) p.add(D, block(1.6, 0.5, 0.25, 0, 1.0, z));
    p.add(STEEL, cyl(0.28, 0.28, 0.14, 10, 'y', 0, 2.97, 1.4));
    p.add(STEEL, block(0.5, 0.04, 3.2, 0, 2.93, 1.95));
    p.add(D, block(1.6, 0.45, 0.35, 0, 1.0, 3.75));
    p.sym(RUBBER, box(0.5, 0.45, 0.03, 1.0, 0.55, 3.25));
    p.sym('#802010', box(0.12, 0.08, 0.03, 1.0, 1.15, 3.94));
    return;
  }
  // cargo body: floor, drop sides, canvas over the bows
  p.add(O, block(2.45, 0.12, 3.75, 0, 1.35, 1.9));
  p.sym(O, block(0.05, 0.6, 3.75, 1.2, 1.45, 1.9));
  p.add(O, block(2.45, 0.6, 0.05, 0, 1.45, 3.75));
  for (let i = 0; i < 4; i++) p.sym(D, box(0.06, 0.6, 0.04, 1.23, 1.75, 0.4 + i * 1.0));
  const cover = mir([[1.21, 2.05], [1.22, 2.65], [1.05, 2.98], [0.55, 3.06]]);
  p.add(CANVAS, loft([[0.06, cover], [3.74, cover]]));
  for (const z of [0.9, 1.9, 2.9]) p.add(SAND_DARK, loft([[z - 0.04, cover.map(([x, y]): P2 => [x * 1.01, y + 0.012])], [z + 0.04, cover.map(([x, y]): P2 => [x * 1.01, y + 0.012])]], false));
  p.sym(RUBBER, box(0.5, 0.45, 0.03, 1.0, 0.55, 3.25));
  p.sym('#802010', box(0.12, 0.08, 0.03, 1.0, 1.15, 3.79));
}

/** Pickup: bonnet, two-door cab, a bed with a tarp tied over the load. */
function pickup(p: Parts) {
  const BODY = '#8a8676', DARK = '#4a4840';
  for (const z of [-1.5, 1.35]) wheel(p, 0.76, 0.37, z, 0.37, 0.24, '#7a7a74', RUBBER, 10);
  // body and bed in one side profile, the wheel arches cut out of it
  const arch = (z: number): P2[] => [[z + 0.5, 0.45], [z + 0.45, 0.7], [z + 0.25, 0.8], [z, 0.83], [z - 0.25, 0.8], [z - 0.45, 0.7], [z - 0.5, 0.45]];
  const side: P2[] = [[-2.45, 0.45], [-2.47, 0.82], [-2.3, 0.96], [-1.25, 1.04], [0.5, 1.04], [0.5, 1.3], [2.42, 1.3], [2.45, 0.45], ...arch(1.35), ...arch(-1.5)];
  p.add(BODY, slab(side, 1.74, 'side'));
  p.add(HOLE, block(1.6, 0.15, 1.85, 0, 1.16, 1.48));
  // grille, lamps, bumpers
  p.add(DARK, box(1.2, 0.3, 0.04, 0, 0.75, -2.47));
  p.sym(LAMP, box(0.24, 0.14, 0.04, 0.68, 0.82, -2.46));
  p.add('#a0a0a0', box(1.8, 0.14, 0.12, 0, 0.5, -2.5), box(1.8, 0.12, 0.1, 0, 0.5, 2.48));
  p.sym('#902018', box(0.14, 0.2, 0.03, 0.75, 1.0, 2.46));
  // cab with glass all round
  p.add(BODY, slab([[-1.25, 1.04], [-0.55, 1.66], [0.42, 1.7], [0.5, 1.04]], 1.62, 'side'));
  p.add(GLASS, poly([[-0.72, 1.08, -1.18], [0.72, 1.08, -1.18], [0.7, 1.6, -0.6], [-0.7, 1.6, -0.6]]));
  p.sym(GLASS, poly([[0.815, 1.12, -0.95], [0.815, 1.12, 0.35], [0.815, 1.58, 0.35], [0.815, 1.58, -0.5]]));
  p.add(GLASS, poly([[-0.65, 1.2, 0.505], [0.65, 1.2, 0.505], [0.65, 1.6, 0.465], [-0.65, 1.6, 0.465]]));
  p.sym(DARK, box(0.18, 0.12, 0.03, 0.95, 1.3, -0.95));
  // the load under a tarp
  const tarp = mir([[0.82, 1.28], [0.8, 1.55], [0.55, 1.72]]);
  p.add(SAND, loft([[0.6, tarp.map(([x, y]): P2 => [x * 0.95, y - 0.05])], [0.75, tarp], [2.3, tarp], [2.4, tarp.map(([x, y]): P2 => [x * 0.95, y - 0.08])]]));
  for (const z of [1.0, 1.6, 2.1]) p.add(DARK, loft([[z - 0.02, tarp.map(([x, y]): P2 => [x * 1.01, y + 0.01])], [z + 0.02, tarp.map(([x, y]): P2 => [x * 1.01, y + 0.01])]], false));
}

/** BTR-152: a six-wheeled lorry with an armoured bonnet and an open troop compartment. */
function btr152(p: Parts, O: string, D: string) {
  for (const z of [-1.95, 1.15, 2.35]) wheel(p, 0.87, 0.5, z, 0.5, 0.32, D);
  p.sym(D, box(0.12, 0.2, 6.0, 0.42, 0.8, 0));
  // armoured bonnet, louvred radiator plate, wings
  const bon = (top: number, w: number): P2[] => mir([[w, 0.8], [w, top - 0.25], [w - 0.18, top]]);
  p.add(O, loft([[-3.27, bon(1.45, 0.52)], [-3.0, bon(1.6, 0.6)], [-1.4, bon(1.72, 0.62)]]));
  for (let i = 0; i < 5; i++) p.add(HOLE, box(0.8, 0.04, 0.05, 0, 0.95 + i * 0.1, -3.28, -0.3));
  p.sym(O, slab([[-2.7, 0.9], [-2.55, 1.18], [-1.35, 1.2], [-1.25, 0.85]], 0.5, 'side', 0.85));
  p.sym(D, cyl(0.1, 0.1, 0.14, 8, 'z', 0.85, 1.32, -2.55));
  p.sym(LAMP, cyl(0.08, 0.08, 0.02, 8, 'z', 0.85, 1.32, -2.63));
  // open-topped body: floor and four sloping armoured walls
  p.add(O, block(2.2, 0.12, 4.6, 0, 0.95, 0.88));
  p.sym(O, place(box(0.08, 1.05, 4.6), 1.1, 1.55, 0.88, 0, 0, 0.08));
  p.add(O, place(box(2.2, 1.05, 0.08), 0, 1.55, 3.16, -0.06));
  p.add(O, place(box(2.2, 1.1, 0.08), 0, 1.6, -1.4, 0.2));
  p.add(HOLE, box(1.6, 0.14, 0.05, 0, 1.85, -1.5, 0.2));
  p.add(D, box(2.05, 0.08, 4.4, 0, 1.08, 0.9));
  // the troops inside, a machine gun on the front plate
  for (const [x, z] of [[-0.5, 0.2], [0.5, 0.9], [-0.45, 1.8], [0.45, 2.5]]) {
    p.add('#4c5434', box(0.4, 0.55, 0.3, x, 1.6, z));
    p.add('#424a2c', dome(0.15, x, 1.98, z, 1, 0.9, 1.05, -0.1, 8, 3));
    p.add('#a07a58', ball(0.1, x, 1.97, z, 1, 1, 1, 6, 4));
  }
  p.add(STEEL, tube(0, 2.3, -1.2, -2.4, 0.03, 0.03, 6), block(0.14, 0.2, 0.6, 0, 2.18, -1.1), rod([0, 1.6, -1.1], [0, 2.2, -1.1], 0.03));
}

// ---------------------------------------------------------------- towed guns

/** S-60: four-wheeled carriage on its outriggers, a shielded mount, the long 57 mm with its pepperpot brake. */
function s60(g: THREE.Group, O: string, D: string) {
  const p = new Parts();
  // carriage: the long frame, the cross arms out to their jacks, wheels raised clear
  p.add(D, block(0.9, 0.42, 5.8, 0, 0.45, 0), block(5.2, 0.32, 0.6, 0, 0.5, 0));
  for (const [x, z] of [[0, -3.0], [0, 3.0], [-2.7, 0], [2.7, 0]]) {
    p.add(STEEL, cyl(0.07, 0.07, 0.6, 6, 'y', x, 0.4, z));
    p.add(D, cyl(0.3, 0.32, 0.08, 8, 'y', x, 0.04, z));
  }
  p.add(D, rod([0, 0.65, -2.9], [0, 0.45, -3.6], 0.06));
  for (const z of [-1.9, 1.9]) wheel(p, 1.0, 0.62, z, 0.48, 0.28, D);
  for (const z of [-1.9, 1.9]) p.add(STEEL, cyl(0.06, 0.06, 2.0, 6, 'x', 0, 0.62, z));
  bagRing(p, 4.8, 3, 0.95, 0.5, 0.32, 3);
  // ammunition: clips in their open boxes by the gun
  for (const [x, z] of [[-3.2, 1.8], [-3.6, 1.0], [3.3, 1.6]]) {
    p.add('#4a5236', block(0.5, 0.3, 0.9, x, 0, z));
    p.add('#a08040', block(0.4, 0.06, 0.8, x, 0.3, z));
  }
  p.build(hot, g);
  // the mount turns, the cradle with the long barrel elevates
  const t = new Parts();
  t.add(O, cyl(1.0, 1.05, 0.25, 12, 'y', 0, 0.98, 0), block(1.6, 0.35, 2.0, 0, 1.1, 0.2));
  t.sym(O, slab([[0.8, 1.4], [-0.7, 1.4], [-0.2, 2.35], [0.4, 2.35]], 0.12, 'side', 0.42));
  // shield: two side plates and the lower plate, leaving room for the barrel
  t.sym(O, place(box(0.75, 1.2, 0.05), 0.72, 1.9, -0.95, -0.15, 0.25));
  t.add(O, place(box(0.8, 0.5, 0.05), 0, 1.55, -0.92, -0.15));
  // seats and sights on both sides
  for (const s of [-1, 1]) {
    t.add(D, block(0.35, 0.08, 0.35, s * 0.95, 1.6, 0.7), block(0.35, 0.4, 0.06, s * 0.95, 1.68, 0.88));
    t.add(STEEL, rod([s * 0.95, 1.1, 0.7], [s * 0.95, 1.6, 0.7], 0.04));
    t.add(D, block(0.18, 0.25, 0.3, s * 0.62, 2.05, 0.1));
  }
  const cr = new THREE.Group();
  cr.name = 'cradle';
  cr.position.y = S60_PIVOT;
  cr.rotation.x = 0.5;
  const c = new Parts();
  c.add(O, box(0.55, 0.55, 2.0, 0, -0.1, 0.35));
  c.add('#a08040', box(0.2, 0.12, 0.5, 0, 0.25, 0.6));
  c.add(STEEL, tube(0, 0, -0.5, -5.55, 0.08, 0.065, 10));
  c.add(D, tube(0, 0.2, -0.3, -1.9, 0.07, 0.07, 8), tube(0, -0.2, -0.3, -1.6, 0.06, 0.06, 8));
  c.add(STEEL, tube(0, 0, -5.55, -5.95, 0.12, 0.12, 10));
  for (let i = 0; i < 4; i++) c.add(HOLE, tube(0, 0, -5.6 - i * 0.09, -5.63 - i * 0.09, 0.125, 0.125, 10));
  c.build(hot, cr);
  cr.add(muzzleFlash(2.6, 0, 0, -0.75 - S60_BARREL));
  const turret = named('turret', cr);
  t.build(hot, turret);
  g.add(turret);
}

/** ZPU-4: quad 14.5 mm on a four-wheeled carriage, the gunner's seat behind, a pit of sandbags. */
function zpu4(g: THREE.Group, O: string, D: string) {
  const p = new Parts();
  p.add(D, block(1.3, 0.3, 3.0, 0, 0.55, 0));
  for (const z of [-1.1, 1.1]) wheel(p, 0.95, 0.42, z, 0.42, 0.22, D);
  for (const [x, z] of [[0, -1.7], [-0.9, 1.5], [0.9, 1.5]]) {
    p.add(STEEL, rod([x * 0.6, 0.6, z * 0.85], [x, 0.05, z], 0.05));
    p.add(D, cyl(0.15, 0.17, 0.05, 8, 'y', x, 0.03, z));
  }
  bagRing(p, 3.6, 3, 0.85, 0.48, 0.3, 2);
  p.add('#4a5236', block(0.6, 0.35, 0.4, -2.4, 0, 1.6), block(0.6, 0.35, 0.4, 2.2, 0, 1.9));
  p.build(hot, g);
  const t = new Parts();
  t.add(O, cyl(0.7, 0.72, 0.14, 12, 'y', 0, 0.92, 0));
  t.sym(O, slab([[0.4, 1.0], [-0.6, 1.0], [-0.35, 1.95], [0.05, 1.95]], 0.08, 'side', 0.66));
  t.add(D, block(0.45, 0.08, 0.4, 0, 1.25, 0.95), block(0.45, 0.45, 0.06, 0, 1.3, 1.15));
  t.add(STEEL, rod([0, 1.0, 0.9], [0, 1.25, 0.95], 0.05), rod([0, 1.4, 0.55], [0, 1.85, 0.4], 0.03));
  t.add(D, block(0.14, 0.18, 0.2, 0, 1.85, 0.35));
  const gun = (q: Parts, x: number, y: number) => {
    q.add(O, box(0.15, 0.2, 1.0, x, y, 0.1));
    q.add(D, tube(x, y, -0.4, -1.3, 0.05, 0.05, 8));
    q.add(STEEL, tube(x, y, -1.3, -2.35, 0.028, 0.026, 6), tube(x, y, -2.35, -2.6, 0.03, 0.05, 6));
  };
  const turret = named('turret', cradle(1.9, -0.3, [[-0.3, -0.15], [0.3, -0.15], [-0.3, 0.15], [0.3, 0.15]], 2.6, 0.7, 0.6, gun, (q) => {
    q.sym('#4a5236', box(0.22, 0.4, 0.55, 0.55, 0, 0.1));
  }));
  t.build(hot, turret);
  g.add(turret);
}

/** ZU-23-2: twin 23 mm on its tripod base, the wheels swung up, ammunition boxes either side. */
function zu23(g: THREE.Group, O: string, D: string) {
  const p = new Parts();
  p.add(D, block(0.8, 0.35, 1.1, 0, 0.25, 0.1));
  for (const [x, z] of [[0, -1.75], [-1.35, 1.0], [1.35, 1.0]]) {
    p.add(D, rod([x * 0.25, 0.4, z * 0.3 + 0.1], [x, 0.1, z], 0.07));
    p.add(STEEL, cyl(0.16, 0.18, 0.06, 8, 'y', x, 0.03, z));
  }
  // the wheels, lifted clear and tilted
  for (const s of [-1, 1]) {
    p.add(RUBBER, place(cyl(0.38, 0.38, 0.2, 10, 'x'), s * 1.15, 0.6, 0.5, 0, 0, s * 0.5));
    p.add(D, place(cyl(0.24, 0.24, 0.22, 8, 'x'), s * 1.15, 0.6, 0.5, 0, 0, s * 0.5));
  }
  bagRing(p, 3.2, 3, 0.85, 0.48, 0.28, 2);
  p.add('#4a5236', block(0.7, 0.4, 0.45, 2.1, 0, 1.5), block(0.7, 0.4, 0.45, 2.1, 0.4, 1.5));
  p.build(hot, g);
  const t = new Parts();
  t.add(O, cyl(0.55, 0.6, 0.12, 12, 'y', 0, 0.66, 0.1));
  t.sym(O, slab([[0.5, 0.72], [-0.5, 0.72], [-0.3, 1.45], [0.1, 1.45]], 0.08, 'side', 0.45));
  for (const s of [-1, 1]) {
    t.add(D, block(0.35, 0.06, 0.35, s * 0.6, 0.9, 0.7), block(0.35, 0.35, 0.05, s * 0.6, 0.96, 0.88));
    t.add(STEEL, rod([s * 0.6, 0.7, 0.6], [s * 0.6, 0.9, 0.7], 0.04));
  }
  t.add(D, block(0.15, 0.22, 0.25, -0.62, 1.35, 0.25));
  t.add(LENS, box(0.1, 0.08, 0.02, -0.62, 1.5, 0.12));
  const gun = (q: Parts, x: number, y: number) => {
    q.add(O, box(0.18, 0.26, 1.1, x, y, -0.05));
    q.add(STEEL, tube(x, y, -0.6, -2.6, 0.035, 0.03, 6), tube(x, y, -2.6, -2.8, 0.06, 0.06, 6));
  };
  const turret = named('turret', cradle(1.4, -0.2, [[-0.25, 0], [0.25, 0]], 2.8, 1, 0.45, gun, (q) => {
    q.sym('#4a5236', box(0.3, 0.42, 0.7, 0.56, -0.05, 0.05));
  }));
  t.build(hot, turret);
  g.add(turret);
}

// ---------------------------------------------------------------- infantry and positions

/** A squad: riflemen kneeling and standing, a missile gunner, a machine gun behind a sandbag parapet. */
function infantry(p: Parts) {
  // a shallow fighting trench with its spoil and sandbags in front
  p.add(HOLE, block(6.4, 0.02, 1.0, 0, 0, -1.9));
  p.add(EARTH, slab([[-0.9, 0], [-0.35, 0.3], [0.3, 0.32], [0.8, 0]], 7.0, 'side', 0, 0, -2.75));
  bagWall(p, -3.2, -2.6, 3.2, -2.6, 2, 0.8, 0.45, 0.28, 0.3);
  soldier(p, -2.2, -1.9, 0.1, 'aim', 0);
  soldier(p, -0.6, -1.95, -0.1, 'kneel', 1);
  soldier(p, 1.0, -1.85, 0.2, 'prone', 2);
  soldier(p, 2.6, -1.9, 0, 'aim', 3);
  soldier(p, -1.5, 0.6, 0.3, 'manpads', 1);
  soldier(p, 1.6, 0.9, -0.4, 'stand', 0);
  // the machine gun on its bipod on the parapet, an ammunition box
  p.add(STEEL, box(0.08, 0.1, 1.2, 1.0, 0.95, -2.85), rod([0.92, 0.95, -3.2], [0.85, 0.82, -3.35], 0.015), rod([1.08, 0.95, -3.2], [1.15, 0.82, -3.35], 0.015));
  p.add('#4a5236', block(0.3, 0.2, 0.18, 1.45, 0.0, -1.6));
}

/** Concrete pillbox: an octagon banked with earth, embrasures to the front, a covered way in at the back. */
function bunker(p: Parts) {
  p.add(EARTH, lathe([[5.8, 0], [4.6, 0.9], [3.9, 1.3], [3.7, 1.32]], 10));
  p.add(CONCRETE, lathe([[3.6, 0], [3.6, 2.0], [3.3, 2.15], [0, 2.15]], 8, 0, 0, 0, Math.PI / 8));
  p.add(CONCRETE_DARK, lathe([[4.05, 0], [4.05, 0.42], [3.7, 0.5], [0, 0.5]], 8, 0, 2.1, 0, Math.PI / 8));
  p.add(TURF, lathe([[3.4, 0], [2.4, 0.3], [0, 0.4]], 8, 0, 2.58, 0, Math.PI / 8));
  // embrasures facing front and the front quarters, a machine gun in the middle one
  for (const a of [0, -Math.PI / 4, Math.PI / 4]) {
    p.add(HOLE, place(box(1.6, 0.4, 0.25), Math.sin(a) * -3.38, 1.4, Math.cos(a) * -3.38, 0, a));
    p.add(CONCRETE_DARK, place(box(2.0, 0.12, 0.6), Math.sin(a) * -3.5, 1.68, Math.cos(a) * -3.5, 0, a));
  }
  p.add(STEEL, tube(0, 1.4, -3.0, -3.9, 0.035, 0.03, 6));
  // periscope and vent on the roof; the entrance trench and steel door at the back
  p.add(STEEL, cyl(0.08, 0.08, 0.6, 6, 'y', 0.8, 2.85, 0.5), cyl(0.14, 0.14, 0.5, 6, 'y', -1.0, 2.8, 1.0), box(0.22, 0.06, 0.22, -1.0, 3.06, 1.0));
  p.add(HOLE, block(1.1, 1.7, 0.2, 0, 0, 3.55));
  p.add('#3c3c34', block(1.0, 1.6, 0.06, 0, 0.05, 3.62));
  p.sym(CONCRETE_DARK, block(0.3, 1.0, 2.6, 0.75, 0, 4.7));
  p.add(HOLE, block(1.2, 0.02, 2.6, 0, 0, 4.7));
}

/** Log bunker: an earth mound roofed with logs and brush, a log front with a dark firing slit. */
function logBunker(p: Parts) {
  const mound = lathe([[5.6, 0], [4.8, 0.7], [3.6, 1.35], [1.8, 1.75], [0, 1.8]], 9);
  mound.scale(1, 1, 0.85);
  p.add(EARTH, mound);
  for (let i = 0; i < 7; i++) p.add(LOG, cyl(0.2, 0.22, 6.4 - Math.abs(i - 3) * 0.5, 7, 'x', 0, 1.62 + (i % 2) * 0.05, -2.2 + i * 0.72));
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) p.add(LOG_END, cyl(0.17, 0.17, 0.02, 7, 'x', s * (3.21 - Math.abs(i - 3) * 0.25), 1.62 + (i % 2) * 0.05, -2.2 + i * 0.72));
  // the front: upright logs, a lintel over the slit, the slit
  for (let i = 0; i < 11; i++) p.add(LOG, cyl(0.18, 0.2, 1.25, 7, 'y', -2.0 + i * 0.4, 0.62, -3.75));
  p.add(LOG, cyl(0.22, 0.22, 4.8, 7, 'x', 0, 1.42, -3.85));
  p.add(HOLE, box(3.0, 0.3, 0.3, 0, 1.12, -3.95));
  // brush and grass thrown over the roof
  for (const [x, z, s] of [[-1.8, -0.5, 1], [0.6, 0.8, 1.3], [1.9, -1.1, 0.9], [-0.4, -1.6, 1.1], [-2.6, 1.1, 0.8], [2.4, 1.4, 1]]) {
    p.add(BRUSH, place(ball(0.7 * s, 0, 0, 0, 1.2, 0.5, 1, 5, 3), x, 1.95, z, 0, x));
  }
  // the way in at the back
  p.add(HOLE, block(1.0, 1.1, 0.4, 0, 0, 4.0));
  p.sym(LOG, cyl(0.15, 0.15, 1.3, 6, 'y', 0.65, 0.65, 4.05));
  p.add(LOG, cyl(0.15, 0.15, 1.6, 6, 'x', 0, 1.3, 4.05));
}

/** Sandbag bunker: walls of bags round a square, a roof of timber and corrugated iron with bags on top. */
function sandbagBunker(p: Parts) {
  bagWall(p, -3.0, -3.0, 3.0, -3.0, 3, 1.0, 0.55, 0.34);
  bagWall(p, -3.0, 3.0, 3.0, 3.0, 4, 1.0, 0.55, 0.34);
  bagWall(p, -3.2, -2.6, -3.2, 2.6, 4, 1.0, 0.55, 0.34);
  bagWall(p, 3.2, -2.6, 3.2, 2.6, 4, 1.0, 0.55, 0.34);
  // the firing slit: a gap above the front wall
  p.add(HOLE, box(4.5, 0.38, 0.5, 0, 1.15, -3.0));
  for (const x of [-2.6, 2.6]) p.add(LOG, cyl(0.12, 0.12, 0.42, 6, 'y', x, 1.15, -3.0));
  // timber bearers and the iron roof
  for (const z of [-2.8, -0.9, 0.9, 2.8]) p.add(LOG, cyl(0.12, 0.12, 7.0, 6, 'x', 0, 1.42, z));
  p.add('#5c5644', box(7.2, 0.06, 6.6, 0, 1.56, 0, 0.03));
  for (let i = 0; i < 8; i++) p.add('#4a463a', box(0.05, 0.05, 6.6, -3.15 + i * 0.9, 1.6, 0, 0.03));
  for (let i = 0; i < 10; i++) {
    const x = -2.4 + (i % 5) * 1.2, z = i < 5 ? -1.0 : 1.2;
    p.add(i % 3 ? SAND : SAND_DARK, bag(1.0, 0.55, 0.32, x, 1.6, z, i * 0.2));
  }
}

// ---------------------------------------------------------------- helicopters

const ROTOR_DISC = new THREE.MeshBasicMaterial({ color: '#202020', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });

/**
 * The rotors, in a group named 'rotor' that is hidden when they stop: a faint disc for the blur
 * and the blades themselves in a group named 'spin' (the tail rotor's in 'tailSpin').
 */
function rotors(main: { y: number; z: number; r: number; blades: number; chord: number }, tail: { x: number; y: number; z: number; r: number; blades: number }): THREE.Group {
  const g = new THREE.Group();
  g.name = 'rotor';
  const disc = new THREE.Mesh(new THREE.CircleGeometry(main.r, 24).rotateX(-Math.PI / 2), ROTOR_DISC);
  disc.position.set(0, main.y, main.z);
  const spin = new THREE.Group();
  spin.name = 'spin';
  spin.position.set(0, main.y, main.z);
  const b = new Parts();
  for (let k = 0; k < main.blades; k++) {
    const a = (k / main.blades) * Math.PI * 2;
    b.add('#1c1c1a', place(box(main.chord, 0.05, main.r - 0.4), Math.sin(a) * (main.r / 2 + 0.2), 0.02, Math.cos(a) * (main.r / 2 + 0.2), 0, a));
  }
  b.build(hot, spin);
  const tdisc = new THREE.Mesh(new THREE.CircleGeometry(tail.r, 16).rotateY(Math.PI / 2), ROTOR_DISC);
  tdisc.position.set(tail.x, tail.y, tail.z);
  const tspin = new THREE.Group();
  tspin.name = 'tailSpin';
  tspin.position.set(tail.x, tail.y, tail.z);
  const tb = new Parts();
  for (let k = 0; k < tail.blades; k++) {
    const a = (k / tail.blades) * Math.PI * 2;
    tb.add('#1c1c1a', place(box(0.04, tail.r - 0.1, 0.22), 0, Math.cos(a) * (tail.r / 2), Math.sin(a) * (tail.r / 2), a));
  }
  tb.build(hot, tspin);
  g.add(disc, spin, tdisc, tspin);
  return g;
}

/** Mi-24: long fuselage with the stepped double canopy, stub wings full of pods, five blades. */
function hind(g: THREE.Group) {
  const p = new Parts();
  const BODY = '#5a6240', DARK = '#3a4028', BELLY = '#7c8680';
  // fuselage stations: [z, width, height, centre height]
  const st: [number, number, number, number][] = [
    [-6.7, 0.25, 0.3, 1.45], [-6.3, 1.0, 1.0, 1.45], [-5.4, 1.4, 1.2, 1.42], [-4.2, 1.65, 1.6, 1.58],
    [-3.0, 1.9, 2.2, 1.85], [0.5, 2.05, 2.55, 2.02], [3.0, 1.95, 2.4, 2.08], [4.4, 1.3, 1.7, 2.35],
    [5.6, 0.85, 1.0, 2.55], [10.8, 0.5, 0.62, 2.75], [11.4, 0.3, 0.4, 2.8],
  ];
  p.add(BODY, loft(st.map(([z, w, h, y]): [number, P2[]] => [z, section(w, h, y, 12, 2.8, 0.1)])));
  // a pale belly
  p.add(BELLY, loft(st.slice(1, 8).map(([z, w, h, y]): [number, P2[]] => {
    const s = section(w * 1.01, h * 1.01, y - 0.005, 12, 2.8, 0.1);
    return [z, [10, 11, 0, 1, 2].map((i) => s[i])];
  }), false));
  // the two canopies: the gunner's low in the nose, the pilot's higher behind
  const canopy = (z0: number, z1: number, base: number, top: number, w: number): G =>
    loft([
      [z0, mir([[w * 0.55, base], [w * 0.4, base + (top - base) * 0.4], [w * 0.15, base + (top - base) * 0.5]])],
      [(z0 + z1) / 2, mir([[w * 0.55, base], [w * 0.48, base + (top - base) * 0.75], [w * 0.25, top]])],
      [z1, mir([[w * 0.55, base], [w * 0.5, base + (top - base) * 0.7], [w * 0.28, top * 0.98 + base * 0.02]])],
    ]);
  p.add(GLASS, canopy(-6.35, -4.95, 1.85, 2.6, 1.15), canopy(-4.85, -3.1, 2.2, 3.15, 1.4));
  p.add(DARK, box(0.05, 0.75, 0.05, 0, 2.2, -5.65), box(0.05, 0.8, 0.05, 0, 2.75, -3.95));
  // chin turret with four barrels, sensor pods
  p.add(DARK, ball(0.32, 0, 0.88, -5.85, 1, 0.9, 1, 8, 5));
  for (const [x, y] of [[-0.06, 0.06], [0.06, 0.06], [-0.06, -0.06], [0.06, -0.06]]) p.add(STEEL, tube(x, 0.85 + y, -6.0, -7.0, 0.025, 0.025, 5));
  p.add(DARK, cyl(0.15, 0.15, 0.6, 8, 'z', -0.55, 1.0, -5.6), cyl(0.12, 0.12, 0.5, 8, 'z', 0.5, 0.95, -5.4));
  // engines side by side on top, intakes forward, exhausts turned out at the back
  for (const s of [-1, 1]) {
    const x = s * 0.55;
    p.add(BODY, loft(shift([[-2.7, section(0.6, 0.6, 3.45, 8)], [-2.2, section(0.85, 0.85, 3.5, 8)], [2.0, section(0.85, 0.85, 3.5, 8)], [2.5, section(0.6, 0.6, 3.45, 8)]], x, 0)));
    p.add(HOLE, place(cyl(0.26, 0.26, 0.04, 8, 'z'), x, 3.45, -2.72));
    p.add(DARK, place(cyl(0.3, 0.25, 0.9, 8, 'z'), x + s * 0.35, 3.4, 2.7, 0, s * 0.5));
    p.add(HOLE, place(cyl(0.22, 0.22, 0.02, 8, 'z'), x + s * 0.58, 3.4, 3.12, 0, s * 0.5));
  }
  p.add(BODY, loft([[-0.5, section(1.0, 0.7, 3.5, 8)], [1.2, section(1.2, 0.9, 3.55, 8)], [3.4, section(0.6, 0.5, 3.35, 8)]]));
  p.add(DARK, cyl(0.18, 0.22, 0.6, 8, 'y', 0, 4.05, 0.4), cyl(0.5, 0.4, 0.2, 10, 'y', 0, 4.35, 0.4));
  // stub wings with anhedral, two pylons each with rocket pods, missile rails at the tips
  for (const s of [-1, 1]) {
    const wing = slab([[-0.9, 0], [1.0, 0], [0.9, 0.08], [-0.75, 0.12]], 2.6, 'side');
    p.add(BODY, place(wing, s * 2.25, 2.0, 0.9, 0, 0, s * -0.22));
    for (const k of [0, 1]) {
      const x = s * (1.55 + k * 0.95), y = 1.82 - k * 0.22;
      p.add(DARK, box(0.12, 0.3, 0.9, x, y - 0.12, 0.9));
      p.add(BODY, tube(x, y - 0.5, 1.9, -0.3, 0.25, 0.25, 10), tube(x, y - 0.5, -0.3, -0.5, 0.25, 0.12, 10));
      p.add(HOLE, tube(x, y - 0.5, -0.51, -0.53, 0.12, 0.12, 8));
    }
    const tx = s * 3.45;
    p.add(DARK, box(0.12, 0.7, 1.4, tx, 1.35, 1.0));
    for (const k of [-1, 1]) p.add(MISSILE, tube(tx + k * 0.16, 1.0, 1.9, 0.0, 0.1, 0.1, 6));
  }
  // tail fin swept up and back, the stabilisers, a tail skid
  p.add(BODY, slab([[10.2, 2.7], [11.4, 2.75], [12.3, 4.6], [11.7, 4.7], [10.9, 3.2]], 0.18, 'side'));
  p.add(BODY, place(slab([[-0.7, 0], [0.6, 0], [0.5, 0.06], [-0.6, 0.06]], 3.2, 'side'), 0, 2.85, 9.6));
  p.add(DARK, rod([0, 2.3, 11.0], [0, 1.6, 11.4], 0.05));
  // landing gear: the nose pair and the main legs under the wings
  for (const s of [-1, 1]) {
    p.add(RUBBER, cyl(0.24, 0.24, 0.16, 10, 'x', s * 0.2, 0.25, -4.5));
    p.add(RUBBER, cyl(0.36, 0.36, 0.26, 10, 'x', s * 1.5, 0.36, 1.7));
    p.add(DARK, rod([s * 1.0, 1.0, 1.5], [s * 1.5, 0.36, 1.7], 0.08), rod([s * 1.0, 1.1, 2.2], [s * 1.5, 0.36, 1.7], 0.06));
  }
  p.add(DARK, rod([0, 0.9, -4.5], [0, 0.25, -4.5], 0.06));
  p.build(hot, g);
  g.add(rotors({ y: 4.5, z: 0.4, r: 8.6, blades: 5, chord: 0.58 }, { x: -0.25, y: 4.35, z: 12.0, r: 1.95, blades: 3 }));
}

/**
 * Ka-50: a single seat helicopter with two three-bladed rotors one above the other turning
 * opposite ways, so no tail rotor; a long narrow nose, the cockpit armoured box with flat glass,
 * stub wings with a Vikhr launcher and a rocket pod a side, the 30 mm cannon on the right flank,
 * and a tail with end plates on the stabiliser.
 */
function hokum(g: THREE.Group) {
  const p = new Parts();
  const BODY = '#4e5a3c', DARK = '#33392a', BELLY = '#7a8478';
  // fuselage stations: [z, width, height, centre height]: a narrow nose, a deep body, a slim boom
  const st: [number, number, number, number][] = [
    [-6.4, 0.2, 0.25, 1.5], [-6.0, 0.8, 0.8, 1.55], [-5.0, 1.15, 1.2, 1.6], [-3.8, 1.35, 1.7, 1.85],
    [-2.2, 1.5, 2.2, 2.05], [0.8, 1.6, 2.35, 2.15], [2.4, 1.3, 1.9, 2.25], [3.6, 0.75, 0.95, 2.45], [8.6, 0.45, 0.55, 2.6], [9.4, 0.3, 0.38, 2.65],
  ];
  p.add(BODY, loft(st.map(([z, w, h, y]): [number, P2[]] => [z, section(w, h, y, 12, 2.6, 0.1)])));
  p.add(BELLY, loft(st.slice(1, 7).map(([z, w, h, y]): [number, P2[]] => {
    const sct = section(w * 1.01, h * 1.01, y - 0.005, 12, 2.6, 0.1);
    return [z, [10, 11, 0, 1, 2].map((i) => sct[i])];
  }), false));
  // the cockpit: flat armoured glass, framed
  p.add(GLASS, loft([
    [-4.9, mir([[0.55, 1.95], [0.45, 2.25], [0.2, 2.35]])],
    [-3.9, mir([[0.66, 2.05], [0.6, 2.6], [0.3, 2.8]])],
    [-3.0, mir([[0.7, 2.2], [0.62, 2.75], [0.3, 2.95]])],
  ]));
  p.add(DARK, box(0.05, 0.85, 0.05, 0, 2.5, -3.95), box(1.35, 0.05, 0.05, 0, 2.25, -3.45));
  // sensor turret under the nose
  p.add(DARK, ball(0.28, 0, 1.0, -5.3, 1, 0.9, 1, 8, 5));
  p.add(HOLE, cyl(0.12, 0.12, 0.04, 8, 'z', 0, 1.0, -5.58));
  // engines high on the flanks, exhausts turned out at the back
  for (const sd of [-1, 1]) {
    const x = sd * 0.95;
    p.add(BODY, loft(shift([[-1.6, section(0.5, 0.5, 3.0, 8)], [-1.2, section(0.7, 0.7, 3.05, 8)], [1.6, section(0.7, 0.7, 3.05, 8)], [2.0, section(0.5, 0.5, 3.0, 8)]], x, 0)));
    p.add(HOLE, cyl(0.22, 0.22, 0.04, 8, 'z', x, 3.0, -1.62));
    p.add(DARK, place(cyl(0.26, 0.22, 0.6, 8, 'z'), x + sd * 0.2, 3.0, 2.15, 0, sd * 0.4));
  }
  p.add(BODY, loft([[-1.4, section(1.0, 0.6, 3.25, 8)], [0.4, section(1.2, 0.8, 3.35, 8)], [2.0, section(0.6, 0.45, 3.15, 8)]]));
  // the tall mast between the two hubs
  p.add(DARK, cyl(0.2, 0.24, 2.0, 8, 'y', 0, 4.4, -0.2));
  p.add(DARK, cyl(0.45, 0.4, 0.22, 10, 'y', 0, 3.85, -0.2), cyl(0.42, 0.36, 0.22, 10, 'y', 0, 5.35, -0.2));
  // the 30 mm on the right flank, its barrel along the side
  p.add(DARK, box(0.35, 0.4, 2.0, 0.8, 1.55, -0.6));
  p.add(STEEL, tube(0.8, 1.6, -1.6, -3.2, 0.05, 0.05, 6));
  // stub wings: a Vikhr launcher (six tubes) outboard, a rocket pod inboard, wingtip pods
  for (const sd of [-1, 1]) {
    const wing = slab([[-0.7, 0], [0.8, 0], [0.7, 0.08], [-0.6, 0.1]], 2.4, 'side');
    p.add(BODY, place(wing, sd * 2.0, 1.95, 0.2));
    p.add(DARK, box(0.12, 0.25, 0.8, sd * 1.4, 1.75, 0.2), box(0.12, 0.25, 0.8, sd * 2.6, 1.75, 0.2));
    p.add(BODY, tube(sd * 1.4, 1.35, 1.2, -0.6, 0.25, 0.25, 10), tube(sd * 1.4, 1.35, -0.6, -0.8, 0.25, 0.12, 10));
    p.add(HOLE, tube(sd * 1.4, 1.35, -0.81, -0.83, 0.12, 0.12, 8));
    p.add(MISSILE, box(0.55, 0.45, 2.4, sd * 2.6, 1.35, 0.2));
    for (const [dx, dy] of [[-0.15, 0.1], [0, 0.1], [0.15, 0.1], [-0.15, -0.1], [0, -0.1], [0.15, -0.1]]) p.add(HOLE, cyl(0.06, 0.06, 0.02, 6, 'z', sd * 2.6 + dx, 1.35 + dy, -1.01));
    p.add(DARK, cyl(0.15, 0.15, 1.1, 8, 'z', sd * 3.25, 1.98, 0.2));
  }
  // tail: the fin, the stabiliser with end plates, a skid; no tail rotor
  p.add(BODY, slab([[8.0, 2.6], [9.4, 2.65], [10.0, 4.5], [9.3, 4.6], [8.6, 3.1]], 0.16, 'side'));
  p.add(BODY, place(slab([[-0.6, 0], [0.55, 0], [0.45, 0.06], [-0.5, 0.06]], 3.0, 'side'), 0, 2.75, 7.6));
  for (const sd of [-1, 1]) p.add(BODY, slab([[7.1, 2.4], [8.1, 2.45], [8.2, 3.25], [7.3, 3.2]], 0.08, 'side').translate(sd * 1.5, 0, 0));
  p.add(DARK, rod([0, 2.2, 8.8], [0, 1.6, 9.2], 0.05));
  // landing gear: a nose wheel and the main legs
  for (const sd of [-1, 1]) {
    p.add(RUBBER, cyl(0.3, 0.3, 0.2, 10, 'x', sd * 1.1, 0.3, 0.9));
    p.add(DARK, rod([sd * 0.7, 1.1, 0.7], [sd * 1.1, 0.3, 0.9], 0.07));
  }
  p.add(RUBBER, cyl(0.22, 0.22, 0.14, 10, 'x', 0, 0.22, -4.6));
  p.add(DARK, rod([0, 0.9, -4.6], [0, 0.22, -4.6], 0.06));
  p.build(hot, g);
  // two rotors one above the other: the lower spins with 'spin', the upper the other way ('spin2')
  const rg = new THREE.Group();
  rg.name = 'rotor';
  for (const [y, name] of [[3.9, 'spin'], [5.4, 'spin2']] as const) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(7.2, 24).rotateX(-Math.PI / 2), ROTOR_DISC);
    disc.position.set(0, y, -0.2);
    const spin = new THREE.Group();
    spin.name = name;
    spin.position.set(0, y, -0.2);
    const b = new Parts();
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + (name === 'spin2' ? Math.PI / 3 : 0);
      b.add('#1c1c1a', place(box(0.5, 0.05, 6.8), Math.sin(a) * 3.8, 0.02, Math.cos(a) * 3.8, 0, a));
    }
    b.build(hot, spin);
    rg.add(disc, spin);
  }
  g.add(rg);
}

/** Mi-8: a long boxy cabin with round windows, a glazed blunt nose, clamshell doors at the back, fuel tanks on the sides, five big blades. */
function hip(g: THREE.Group) {
  const p = new Parts();
  const BODY = '#5e6646', DARK = '#3a4028', BELLY = '#808a82';
  // fuselage stations: [z, width, height, centre height]; the cabin a near box, the boom tapering up to the fin
  const st: [number, number, number, number][] = [
    [-9.3, 0.5, 0.6, 1.55], [-8.9, 1.5, 1.5, 1.65], [-8.1, 2.05, 2.1, 1.85], [-6.9, 2.35, 2.55, 2.0], [-5.6, 2.45, 2.7, 2.05],
    [2.6, 2.45, 2.7, 2.05], [3.9, 2.3, 2.45, 2.15], [5.0, 1.5, 1.5, 2.6], [5.7, 0.85, 0.95, 2.85], [12.4, 0.52, 0.58, 3.1], [13.0, 0.38, 0.44, 3.15],
  ];
  p.add(BODY, loft(st.map(([z, w, h, y]): [number, P2[]] => [z, section(w, h, y, 12, 3.4, 0.15)])));
  p.add(BELLY, loft(st.slice(1, 8).map(([z, w, h, y]): [number, P2[]] => {
    const sct = section(w * 1.01, h * 1.01, y - 0.005, 12, 3.4, 0.15);
    return [z, [10, 11, 0, 1, 2].map((i) => sct[i])];
  }), false));
  // the glazed nose: the upper front all glass, framed
  p.add(GLASS, loft(st.slice(1, 4).map(([z, w, h, y]): [number, P2[]] => {
    const sct = section(w * 1.02, h * 1.02, y + 0.005, 12, 3.4, 0.15);
    return [z, [3, 4, 5, 6, 7, 8, 9].map((i) => sct[i])];
  }), false));
  p.add(DARK, box(0.06, 0.06, 2.0, 0, 3.0, -7.6), box(2.3, 0.06, 0.06, 0, 2.55, -7.4));
  // round windows down both sides, the sliding door forward on the left, the clamshell seam at the back
  for (const sd of [-1, 1]) for (let k = 0; k < 5; k++) p.add(GLASS, cyl(0.27, 0.27, 0.04, 10, 'x', sd * 1.23, 2.45, -3.4 + k * 1.25));
  p.add(DARK, box(0.03, 1.55, 0.05, -1.235, 1.85, -5.0), box(0.03, 1.55, 0.05, -1.235, 1.85, -3.85), box(0.03, 0.05, 1.2, -1.235, 2.62, -4.42));
  p.add(DARK, rod([0, 0.85, 3.55], [0, 3.1, 4.4], 0.04));
  // engines side by side on top, intakes forward under their guards, exhausts turned out behind
  for (const sd of [-1, 1]) {
    const x = sd * 0.6;
    p.add(BODY, loft(shift([[-6.0, section(0.6, 0.6, 3.65, 8)], [-5.5, section(0.9, 0.9, 3.7, 8)], [-1.4, section(0.9, 0.9, 3.7, 8)], [-0.9, section(0.7, 0.7, 3.65, 8)]], x, 0)));
    p.add(HOLE, cyl(0.3, 0.3, 0.04, 8, 'z', x, 3.65, -6.02));
    p.add(DARK, place(cyl(0.32, 0.27, 1.0, 8, 'z'), x + sd * 0.4, 3.6, -0.7, 0, sd * 0.6));
  }
  // the gearbox hump, mast and hub
  p.add(BODY, loft([[-1.6, section(1.2, 0.6, 3.6, 8)], [-0.6, section(1.5, 1.0, 3.8, 8)], [1.8, section(1.1, 0.8, 3.65, 8)], [3.0, section(0.6, 0.5, 3.4, 8)]]));
  p.add(DARK, cyl(0.2, 0.24, 0.7, 8, 'y', 0, 4.6, -0.4), cyl(0.55, 0.45, 0.22, 10, 'y', 0, 4.95, -0.4));
  // long fuel tanks low on each side
  for (const sd of [-1, 1]) {
    p.add(BODY, tube(sd * 1.6, 1.05, -4.6, -0.6, 0.48, 0.48, 10), tube(sd * 1.6, 1.05, -5.1, -4.6, 0.48, 0.15, 10), tube(sd * 1.6, 1.05, -0.6, -0.2, 0.2, 0.48, 10));
    p.add(DARK, rod([sd * 1.22, 1.3, -4.0], [sd * 1.5, 1.2, -4.0], 0.05), rod([sd * 1.22, 1.3, -1.2], [sd * 1.5, 1.2, -1.2], 0.05));
  }
  // tail fin, stabilisers, the tail skid
  p.add(BODY, slab([[12.3, 3.0], [13.1, 3.05], [13.9, 5.0], [13.3, 5.1], [12.6, 3.5]], 0.2, 'side'));
  p.add(BODY, place(slab([[-0.6, 0], [0.55, 0], [0.45, 0.06], [-0.5, 0.06]], 2.8, 'side'), 0, 2.95, 10.8));
  p.add(DARK, rod([0, 2.5, 12.6], [0, 1.9, 13.0], 0.05));
  // landing gear: twin nose wheels, the main legs out on struts
  for (const sd of [-1, 1]) {
    p.add(RUBBER, cyl(0.28, 0.28, 0.18, 10, 'x', sd * 0.24, 0.28, -7.0));
    p.add(RUBBER, cyl(0.45, 0.45, 0.3, 10, 'x', sd * 2.0, 0.45, 0.6));
    p.add(DARK, rod([sd * 1.2, 0.95, 0.2], [sd * 2.0, 0.45, 0.6], 0.08), rod([sd * 1.2, 1.0, 1.3], [sd * 2.0, 0.45, 0.6], 0.07), rod([sd * 1.25, 2.1, 0.6], [sd * 2.0, 0.6, 0.6], 0.09));
  }
  p.add(DARK, rod([0, 0.95, -7.0], [0, 0.28, -7.0], 0.07));
  p.build(hot, g);
  g.add(rotors({ y: 5.05, z: -0.4, r: 10.6, blades: 5, chord: 0.52 }, { x: 0.3, y: 4.5, z: 13.5, r: 1.9, blades: 3 }));
}

/** Our wingman's AH-64A: narrow body, stepped flat-panelled canopy, sensor nose, stub wings with Hellfires. */
function apache(g: THREE.Group) {
  const p = new Parts();
  const BODY = '#3c4430', DARK = '#262b1e';
  const st: [number, number, number, number][] = [
    [-5.4, 0.4, 0.5, 1.35], [-4.6, 0.95, 1.25, 1.5], [-3.2, 1.05, 1.6, 1.68], [-1.6, 1.15, 1.9, 1.85],
    [0.6, 1.25, 1.9, 1.9], [2.2, 0.95, 1.5, 2.0], [3.6, 0.6, 0.85, 2.0], [9.0, 0.38, 0.5, 1.65], [9.6, 0.3, 0.4, 1.65],
  ];
  p.add(BODY, loft(st.map(([z, w, h, y]): [number, P2[]] => [z, section(w, h, y, 10, 3.2, 0.15)])));
  // tandem canopy in flat panels: the gunner in front and lower, the pilot behind and higher
  const pane = (z0: number, z1: number, b: number, t: number, w: number): G =>
    loft([[z0, mir([[w * 0.5, b], [w * 0.3, b + (t - b) * 0.6]])], [z1, mir([[w * 0.5, b], [w * 0.42, t]])]]);
  p.add(GLASS, pane(-4.5, -3.0, 2.0, 2.45, 1.0), pane(-3.0, -1.4, 2.45, 2.95, 1.1));
  p.add(BODY, box(1.12, 0.12, 0.1, 0, 2.47, -3.0));
  // side sponsons (avionics bays) along the cockpit
  p.sym(BODY, slab([[-3.8, 1.0], [-3.4, 1.55], [0.4, 1.6], [0.9, 1.1], [0.6, 0.8], [-3.5, 0.85]], 0.4, 'side', 0.62));
  // TADS/PNVS on the nose: the turret drum, its two side boxes, the night sensor on top
  p.add(DARK, cyl(0.36, 0.36, 0.55, 10, 'y', 0, 1.35, -5.55), box(0.95, 0.35, 0.5, 0, 1.3, -5.6));
  p.add(LENS, box(0.2, 0.2, 0.02, -0.33, 1.32, -5.86), box(0.2, 0.2, 0.02, 0.33, 1.32, -5.86));
  p.add(DARK, ball(0.2, 0, 1.85, -5.0, 1, 1, 1, 8, 5));
  // 30 mm chain gun under the chin
  p.add(DARK, box(0.3, 0.3, 0.6, 0, 0.75, -2.7));
  p.add(STEEL, tube(0, 0.72, -3.0, -4.6, 0.05, 0.045, 6));
  // engine nacelles high on each side with their exhausts, rotor mast and hub
  for (const s of [-1, 1]) {
    p.add(BODY, loft(shift([[-0.6, section(0.55, 0.6, 0, 8)], [-0.2, section(0.7, 0.75, 0, 8)], [2.4, section(0.7, 0.75, 0, 8)], [3.0, section(0.5, 0.5, 0, 8)]], s * 0.85, 2.55)));
    p.add(HOLE, cyl(0.22, 0.22, 0.03, 8, 'z', s * 0.85, 2.55, -0.62));
    p.add(DARK, place(box(0.32, 0.5, 0.7), s * 1.15, 2.6, 2.9, 0, s * 0.5));
  }
  p.add(BODY, loft([[-1.4, section(0.7, 0.5, 2.85, 8)], [0.3, section(0.9, 0.75, 2.95, 8)], [2.0, section(0.5, 0.45, 2.75, 8)]]));
  p.add(DARK, cyl(0.15, 0.18, 0.7, 8, 'y', 0, 3.45, 0.1), cyl(0.45, 0.35, 0.22, 10, 'y', 0, 3.85, 0.1));
  // stub wings, two pylons each: four Hellfires inboard, a rocket pod outboard
  for (const s of [-1, 1]) {
    p.add(BODY, slab([[-0.55, 0], [0.75, 0], [0.65, 0.1], [-0.45, 0.12]], 2.0, 'side', s * 1.6, 1.62, 0.3));
    p.add(DARK, box(0.1, 0.3, 0.7, s * 1.25, 1.45, 0.3), box(0.1, 0.3, 0.7, s * 2.1, 1.45, 0.3));
    for (const [dx, dy] of [[-0.14, 0], [0.14, 0], [-0.14, -0.28], [0.14, -0.28]]) p.add('#5a6048', tube(s * 1.25 + dx, 1.18 + dy, 1.0, -0.6, 0.09, 0.09, 6));
    p.add(BODY, tube(s * 2.1, 1.05, 1.1, -0.45, 0.24, 0.24, 10));
    p.add(HOLE, tube(s * 2.1, 1.05, -0.46, -0.48, 0.18, 0.18, 8));
  }
  // tail: the fin with the tail rotor on its left, the low stabilator, the tail wheel
  p.add(BODY, slab([[8.5, 1.5], [9.7, 1.6], [10.4, 3.95], [9.85, 4.05], [9.2, 2.4]], 0.2, 'side'));
  p.add(BODY, slab([[-0.45, 0], [0.5, 0], [0.4, 0.06], [-0.35, 0.06]], 3.3, 'side', 0, 1.5, 9.5));
  p.add(DARK, rod([0, 1.45, 9.0], [0, 0.3, 9.2], 0.05));
  p.add(RUBBER, cyl(0.18, 0.18, 0.12, 8, 'x', 0, 0.2, 9.2));
  // main gear on trailing legs
  for (const s of [-1, 1]) {
    p.add(DARK, rod([s * 0.6, 1.0, -2.3], [s * 1.05, 0.35, -2.0], 0.06));
    p.add(RUBBER, cyl(0.32, 0.32, 0.2, 10, 'x', s * 1.05, 0.32, -2.0));
  }
  p.build(hot, g);
  g.add(rotors({ y: 4.0, z: 0.1, r: 7.3, blades: 4, chord: 0.53 }, { x: -0.25, y: 3.75, z: 10.25, r: 1.4, blades: 4 }));
}

/** OH-58D: rounded cabin and glass nose, the sight ball over the rotor, skids, slim tail. */
function kiowa(g: THREE.Group) {
  const p = new Parts();
  const BODY = '#4a5236', DARK = '#2a2a24';
  const st: [number, number, number, number][] = [
    [-2.4, 0.35, 0.45, 1.25], [-2.1, 1.0, 1.15, 1.4], [-1.4, 1.35, 1.6, 1.6], [0.0, 1.4, 1.75, 1.7],
    [1.2, 1.2, 1.55, 1.8], [1.9, 0.6, 0.75, 2.0], [6.4, 0.28, 0.32, 2.05], [6.7, 0.2, 0.22, 2.05],
  ];
  p.add(BODY, loft(st.map(([z, w, h, y]): [number, P2[]] => [z, section(w, h, y, 10, 2.4, 0.2)])));
  // the wraparound windscreen: the upper front of the cabin, laid just over the skin
  const nose: [number, number, number, number][] = [[-2.25, 0.675, 0.8, 1.325], st[1], st[2], [-0.8, 1.371, 1.664, 1.643]];
  p.add(GLASS, loft(nose.map(([z, w, h, y]): [number, P2[]] => {
    const s = section(w * 1.015, h * 1.015, y, 10, 2.4, 0.2);
    return [z, [2, 3, 4, 5, 6, 7, 8].map((i) => s[i])];
  }), false));
  p.sym(GLASS, poly([[0.705, 1.6, -0.5], [0.705, 1.6, 0.7], [0.65, 2.25, 0.7], [0.66, 2.3, -0.5]]));
  p.add(BODY, loft([[-0.6, section(0.9, 0.5, 2.55, 8)], [1.4, section(0.8, 0.45, 2.45, 8)], [2.2, section(0.3, 0.2, 2.25, 8)]]));
  p.add(DARK, cyl(0.1, 0.12, 0.7, 8, 'y', 0, 3.05, 0.0), cyl(0.3, 0.25, 0.15, 10, 'y', 0, 3.4, 0.0));
  // the mast-mounted sight over the rotor
  p.add(DARK, cyl(0.07, 0.07, 0.75, 6, 'y', 0, 3.85, 0.0));
  p.add(DARK, ball(0.42, 0, 4.4, 0.0, 1, 0.95, 1, 10, 7));
  p.add(LENS, box(0.2, 0.18, 0.04, -0.14, 4.42, -0.41), box(0.2, 0.18, 0.04, 0.14, 4.42, -0.41));
  // skids on their cross tubes
  for (const s of [-1, 1]) {
    p.add(DARK, tube(s * 1.0, 0.08, 1.6, -1.6, 0.05, 0.05, 6), rod([s * 1.0, 0.08, -1.6], [s * 1.0, 0.3, -2.05], 0.05));
    for (const z of [-1.0, 0.9]) p.add(DARK, rod([s * 0.5, 1.0, z], [s * 1.0, 0.08, z], 0.05));
  }
  // weapons pylon on the left: a rocket pod and two Hellfires
  p.add(DARK, box(1.2, 0.12, 0.3, -1.1, 1.3, 0.2));
  p.add(BODY, tube(-1.65, 1.05, 0.9, -0.5, 0.2, 0.2, 8));
  p.add('#5a6048', tube(1.45, 1.05, 0.8, -0.6, 0.09, 0.09, 6), tube(1.25, 1.05, 0.8, -0.6, 0.09, 0.09, 6));
  p.add(DARK, box(0.9, 0.12, 0.3, 1.0, 1.3, 0.2));
  // tail: fins above and below, the stabiliser
  p.add(BODY, slab([[5.8, 2.1], [6.6, 2.15], [7.0, 3.1], [6.6, 3.15], [6.1, 2.3]], 0.12, 'side'));
  p.add(BODY, slab([[6.0, 1.95], [6.6, 1.95], [6.8, 1.4], [6.5, 1.4]], 0.1, 'side'));
  p.add(BODY, slab([[-0.3, 0], [0.35, 0], [0.3, 0.05], [-0.25, 0.05]], 1.9, 'side', 0, 2.0, 4.8));
  p.build(hot, g);
  g.add(rotors({ y: 3.48, z: 0, r: 5.3, blades: 4, chord: 0.3 }, { x: -0.15, y: 2.6, z: 6.75, r: 0.82, blades: 2 }));
}

// ---------------------------------------------------------------- catalogue

function variant(v: Variant, g: THREE.Group, O: string, D: string) {
  const p = new Parts();
  switch (v) {
    case 't62': t62(p, O, D); break;
    case 'bmp1': bmp(p, O, D, true); break;
    case 'btr152': btr152(p, O, D); break;
    case 'zpu4': zpu4(g, O, D); return;
    case 'zu23': zu23(g, O, D); return;
    case 'logBunker': logBunker(p); break;
    case 'sandbagBunker': sandbagBunker(p); break;
    case 'pickup': pickup(p); break;
  }
  p.build(hot, g);
}

// ---------------------------------------------------------------- our own troops (troops.ts)

/** Our vehicles' paint by region: forest green in Europe, desert tan in the Gulf, olive drab elsewhere. */
function usPaint(): [string, string] {
  switch (REGION.id) {
    case 'mideast':
      return ['#b39b6e', '#8a7652'];
    case 'europe':
      return ['#4a5638', '#2c3422'];
    default:
      return ['#4f5a30', '#353d20'];
  }
}

/** Our soldiers: steel helmets, the region's uniform (desert in the Gulf). */
function usKit(): Kit {
  const uniform = REGION.id === 'mideast' ? '#b8a67c' : REGION.id === 'seasia' ? '#4f5a32' : '#4d5536';
  return { uniform, trousers: uniform, head: 'helmet', hat: REGION.id === 'mideast' ? '#9c8a62' : '#3e4628' };
}

/** M1 Abrams: long low hull, skirts over seven road wheels, the flat-faced angular turret with its bustle rack, the long gun. */
function m1(p: Parts, O: string, D: string) {
  tracked(p, {
    x: 1.83, w: 0.64, wheels: [-2.55, -1.75, -0.95, -0.15, 0.65, 1.45, 2.25], r: 0.32,
    idler: [-3.2, 0.62, 0.3], sprocket: [3.15, 0.66, 0.32],
  }, D);
  p.add(O, slab([[-3.9, 0.95], [-3.3, 0.45], [3.5, 0.45], [3.9, 0.8], [3.9, 1.25], [-3.3, 1.2]], 2.3, 'side'));
  p.add(O, slab([[-3.9, 0.95], [-2.1, 1.45], [3.85, 1.45], [3.9, 1.3], [3.9, 1.2], [-3.4, 1.15]], 3.66, 'side'));
  // skirts, the front sections thicker
  p.sym(D, box(0.06, 0.62, 7.0, 1.84, 1.0, -0.1));
  p.sym(O, box(0.08, 0.64, 1.6, 1.86, 1.0, -2.7));
  // driver's hatch, lights, engine deck and the exhaust grille across the back
  p.add(D, box(0.6, 0.06, 0.5, 0, 1.47, -2.1));
  p.sym(LAMP, box(0.12, 0.1, 0.03, 1.4, 1.35, -3.6));
  for (let i = 0; i < 5; i++) p.add(HOLE, box(2.4, 0.03, 0.1, 0, 1.465, 1.9 + i * 0.32));
  p.add(HOLE, box(2.0, 0.35, 0.05, 0, 1.05, 3.92));
  // the turret: a wedge nose, flat sides, the bustle rack behind
  const tb = 1.45;
  p.add(O, loft([
    [-2.15, mir([[0.85, tb + 0.15], [0.5, tb + 0.62], [0.3, tb + 0.66]])],
    [-1.2, mir([[1.75, tb], [1.75, tb + 0.55], [1.55, tb + 0.8]])],
    [1.4, mir([[1.75, tb], [1.75, tb + 0.55], [1.55, tb + 0.8]])],
    [2.2, mir([[1.5, tb + 0.15], [1.5, tb + 0.6], [1.35, tb + 0.78]])],
  ]));
  p.add(D, block(2.8, 0.45, 0.5, 0, tb + 0.25, 2.5));
  // commander's cupola and machine gun, loader's hatch, the gunner's sight box, smoke launchers
  p.add(D, cyl(0.38, 0.42, 0.25, 10, 'y', 0.6, tb + 0.92, 0.6));
  p.add(STEEL, tube(0.6, tb + 1.15, 0.4, -0.8, 0.03, 0.03, 6));
  p.add(D, box(0.6, 0.06, 0.6, -0.6, tb + 0.83, 0.6), block(0.4, 0.3, 0.45, 0.95, tb + 0.78, -0.4));
  p.add(GLASS, box(0.3, 0.16, 0.03, 0.95, tb + 0.94, -0.63));
  p.sym(D, box(0.25, 0.2, 0.3, 1.62, tb + 0.6, -0.9));
  // mantlet and the gun with its thermal sleeve and bore evacuator
  const gy = tb + 0.45;
  p.add(D, box(0.7, 0.42, 0.3, 0, gy, -2.05));
  p.add(STEEL, tube(0, gy, -2.2, -4.5, 0.13, 0.12, 10), tube(0, gy, -4.5, -5.0, 0.17, 0.17, 10), tube(0, gy, -5.0, -7.3, 0.115, 0.1, 10));
}

/** M2 Bradley: a tall box on six road wheels, spaced armour on the sides, the turret with its 25 mm gun and the TOW box. */
function m2(p: Parts, O: string, D: string) {
  tracked(p, {
    x: 1.62, w: 0.53, wheels: [-2.05, -1.25, -0.45, 0.35, 1.15, 1.95], r: 0.3,
    idler: [2.55, 0.62, 0.28], sprocket: [-2.6, 0.66, 0.3], rollers: { z: [-1.6, 0, 1.6], y: 1.0, r: 0.1 },
  }, D);
  p.add(O, slab([[-3.27, 0.85], [-3.0, 0.45], [3.1, 0.45], [3.27, 0.7], [3.27, 2.05], [-1.6, 2.05], [-3.27, 1.25]], 3.2, 'side'));
  p.sym(D, box(0.06, 0.65, 6.0, 1.64, 1.05, 0.1));
  p.sym(O, box(0.06, 0.8, 4.8, 1.63, 1.65, 0.6));
  // trim vane folded on the nose, lights, the driver's hatch, the ramp at the back
  p.add(D, box(2.6, 0.06, 0.5, 0, 1.25, -3.12, 0.9));
  p.sym(LAMP, box(0.14, 0.1, 0.03, 1.3, 1.05, -3.2));
  p.add(D, box(0.55, 0.06, 0.6, -0.9, 2.06, -1.2));
  p.add(D, box(1.6, 1.3, 0.05, 0, 1.2, 3.29));
  // turret: 25 mm with its muzzle brake, the TOW launcher folded on the left, sights
  const tb = 2.05;
  p.add(O, place(loft([[-1.0, mir([[0.95, 0], [0.85, 0.55], [0.6, 0.72]])], [0.9, mir([[0.95, 0], [0.95, 0.55], [0.7, 0.72]])]]), 0.25, tb, 0.2));
  p.add(STEEL, tube(0.25, tb + 0.4, -0.85, -3.0, 0.05, 0.045, 8));
  p.add(D, tube(0.25, tb + 0.4, -2.85, -3.05, 0.08, 0.08, 8));
  p.add(D, block(0.45, 0.45, 1.1, -0.95, tb + 0.25, 0.1));
  p.add(HOLE, box(0.38, 0.38, 0.02, -0.95, tb + 0.47, -0.46));
  p.add(D, cyl(0.3, 0.32, 0.12, 8, 'y', -0.1, tb + 0.78, 0.5));
  p.add(GLASS, box(0.25, 0.15, 0.03, 0.7, tb + 0.66, -0.66));
}

/** M113: the aluminium box on five road wheels, the commander's .50 (with shields on the ACAV). */
function m113(p: Parts, O: string, D: string) {
  tracked(p, {
    x: 1.42, w: 0.38, wheels: [-1.55, -0.85, -0.15, 0.55, 1.25], r: 0.31,
    sprocket: [-2.05, 0.6, 0.25], idler: [1.95, 0.52, 0.25],
  }, D);
  p.add(O, slab([[-2.43, 0.95], [-2.2, 0.42], [2.3, 0.42], [2.43, 0.6], [2.43, 0.97], [-2.43, 0.97]], 2.0, 'side'));
  p.add(O, slab([[-2.43, 0.95], [-2.43, 1.2], [-1.6, 1.85], [2.43, 1.85], [2.43, 0.95]], 2.68, 'side'));
  p.sym(D, box(0.06, 0.05, 4.6, 1.36, 0.98, 0));
  // trim vane, lights, the cargo hatch, the ramp
  p.add(D, box(2.2, 0.05, 0.45, 0, 1.52, -2.02, 0.9));
  p.sym(LAMP, box(0.12, 0.12, 0.02, 1.0, 1.35, -2.45));
  p.add(D, box(1.2, 0.05, 1.3, 0, 1.87, 1.2), box(1.7, 1.2, 0.05, 0, 1.25, 2.44));
  // the commander's cupola and the .50
  p.add(D, cyl(0.38, 0.4, 0.3, 10, 'y', 0.35, 2.0, -0.6));
  p.add(STEEL, tube(0.35, 2.3, -0.7, -1.9, 0.03, 0.03, 6));
  if (REGION.id === 'seasia') {
    // armoured cavalry: a shield round the .50 and two M60s behind shields on the sides
    p.add(D, box(0.9, 0.6, 0.04, 0.35, 2.35, -1.05));
    p.sym(D, box(0.04, 0.5, 0.6, 1.1, 2.1, 0.9));
    p.sym(STEEL, tube(1.1, 2.2, 0.8, -0.1, 0.025, 0.025, 5));
  }
}

/** M35: the deuce and a half, six wheels, flat bonnet and open cab, canvas over the cargo bed. */
function m35(p: Parts, O: string, D: string) {
  for (const z of [-2.25, 1.15, 2.45]) wheel(p, 0.95, 0.5, z, 0.5, 0.35, D, RUBBER, 10);
  p.sym(D, box(0.12, 0.2, 6.2, 0.45, 0.85, 0));
  p.add(STEEL, box(2.2, 0.18, 0.12, 0, 0.85, -3.4));
  // bonnet, grille and brush guard, the flat fenders, headlights
  p.add(O, slab([[-3.3, 0.95], [-3.3, 1.62], [-1.7, 1.7], [-1.7, 0.95]], 1.2, 'side'));
  p.add(HOLE, box(0.9, 0.5, 0.04, 0, 1.3, -3.32));
  for (let i = 0; i < 4; i++) p.add(STEEL, box(0.05, 0.6, 0.05, -0.35 + i * 0.23, 1.3, -3.4));
  p.sym(O, box(0.6, 0.06, 1.7, 0.88, 1.25, -2.45));
  p.sym(LAMP, cyl(0.09, 0.09, 0.03, 8, 'z', 0.88, 1.38, -3.32));
  // the cab tub, the windscreen, a canvas top
  p.add(O, slab([[-1.7, 0.95], [-1.7, 1.75], [-0.5, 1.75], [-0.5, 0.95]], 2.2, 'side'));
  p.add(D, box(2.1, 0.62, 0.05, 0, 2.06, -1.66));
  for (const s of [-1, 1]) p.add(GLASS, box(0.9, 0.48, 0.02, s * 0.5, 2.06, -1.69));
  p.add(CANVAS, box(2.15, 0.08, 1.15, 0, 2.4, -1.1));
  // cargo bed and its canvas over the bows
  p.add(O, block(2.4, 0.12, 3.9, 0, 1.3, 1.55));
  p.sym(O, block(0.05, 0.55, 3.9, 1.18, 1.4, 1.55));
  p.add(O, block(2.4, 0.55, 0.05, 0, 1.4, 3.5));
  const cover = mir([[1.2, 1.95], [1.21, 2.5], [1.0, 2.8], [0.5, 2.88]]);
  p.add(CANVAS, loft([[-0.38, cover], [3.48, cover]]));
  p.sym('#802010', box(0.12, 0.08, 0.03, 1.0, 1.1, 3.55));
}

/** Our infantry in their fighting position: foxholes behind sandbags, an M60, a Dragon on its bipod. */
function gi(p: Parts) {
  const kit = usKit();
  p.add(HOLE, block(6.0, 0.02, 1.0, 0, 0, -1.9));
  p.add(EARTH, slab([[-0.9, 0], [-0.35, 0.3], [0.3, 0.32], [0.8, 0]], 6.6, 'side', 0, 0, -2.75));
  bagWall(p, -3.0, -2.6, 3.0, -2.6, 2, 0.8, 0.45, 0.28, 0.3);
  soldier(p, -2.0, -1.9, 0.1, 'aim', 0, kit);
  soldier(p, -0.5, -1.95, -0.1, 'kneel', 1, kit);
  soldier(p, 1.1, -1.85, 0.1, 'prone', 2, kit);
  soldier(p, 2.5, -1.9, 0, 'aim', 3, kit);
  soldier(p, 0.4, 0.8, 0.2, 'stand', 0, kit);
  // the M60 on the parapet, the Dragon on its bipod beside the gunner
  p.add(STEEL, box(0.08, 0.1, 1.1, 1.1, 0.95, -2.85), rod([1.02, 0.95, -3.2], [0.95, 0.82, -3.35], 0.015), rod([1.18, 0.95, -3.2], [1.25, 0.82, -3.35], 0.015));
  p.add('#4a5236', place(cyl(0.07, 0.07, 1.15, 8, 'z'), -0.9, 0.85, -2.95, 0.1));
  p.add(STEEL, rod([-0.9, 0.8, -3.4], [-0.9, 0.45, -3.5], 0.015));
}

/** M109: seven road wheels, the big box turret at the back, the long 155 mm with its muzzle brake, spades at the rear. */
function m109(p: Parts, into: THREE.Group, O: string, D: string) {
  tracked(p, {
    x: 1.6, w: 0.42, wheels: [-2.3, -1.55, -0.8, -0.05, 0.7, 1.45, 2.2], r: 0.33,
    idler: [2.75, 0.6, 0.28], sprocket: [-2.85, 0.66, 0.3],
  }, D);
  p.add(O, slab([[-3.05, 0.9], [-2.7, 0.45], [3.0, 0.45], [3.05, 0.7], [3.05, 1.45], [-2.0, 1.5], [-3.05, 1.2]], 3.15, 'side'));
  p.sym(LAMP, box(0.12, 0.1, 0.03, 1.2, 1.15, -3.05));
  // the turret: high, square, set well back
  p.add(O, slab([[-0.9, 1.45], [-0.9, 2.5], [-0.5, 2.8], [2.75, 2.8], [2.75, 1.45]], 3.0, 'side'));
  p.add(D, cyl(0.35, 0.38, 0.25, 10, 'y', 0.9, 2.92, 0.6), box(0.7, 0.05, 0.7, -0.7, 2.82, 1.4));
  p.add(STEEL, tube(0.9, 3.15, 0.5, -0.6, 0.03, 0.03, 6));
  p.sym(D, box(0.05, 0.8, 1.0, 1.52, 2.1, 1.2));
  // the gun, laid a little up: barrel, bore evacuator, muzzle brake
  const gun = new Parts();
  gun.add(D, box(0.8, 0.6, 0.6, 0, 0, -0.1));
  gun.add(STEEL, tube(0, 0, -0.4, -6.2, 0.13, 0.11, 10), tube(0, 0, -3.0, -3.6, 0.17, 0.17, 10), tube(0, 0, -6.2, -6.7, 0.17, 0.17, 8));
  const laid = new THREE.Group();
  laid.position.set(0, 2.15, -0.9);
  laid.rotation.x = 0.12;
  gun.build(hot, laid);
  into.add(laid);
  // spades folded up at the back
  p.sym(D, box(0.35, 0.6, 0.08, 1.0, 0.75, 3.12, 0.5));
}

/** HMMWV: wide and low on four big wheels, sloping bonnet, a gun ring on the roof. */
function hmmwv(p: Parts, O: string, D: string) {
  for (const z of [-1.65, 1.65]) wheel(p, 0.88, 0.47, z, 0.47, 0.32, D, RUBBER, 10);
  p.add(O, slab([[-2.3, 0.6], [-2.3, 1.0], [-2.0, 1.12], [-0.75, 1.22], [-0.75, 0.6]], 2.16, 'side'));
  p.add(O, slab([[-0.75, 0.6], [-0.75, 1.85], [0.6, 1.85], [0.6, 1.1], [2.3, 1.1], [2.3, 0.6]], 2.16, 'side'));
  p.add(HOLE, box(1.3, 0.3, 0.04, 0, 0.85, -2.31));
  p.sym(LAMP, box(0.14, 0.1, 0.02, 0.8, 0.95, -2.31));
  p.sym(D, box(0.22, 0.06, 1.2, 1.0, 1.08, -1.65), box(0.22, 0.06, 1.2, 1.0, 1.12, 1.65));
  for (const s of [-1, 1]) p.add(GLASS, poly([[s * 0.06, 1.24, -0.76], [s * 0.98, 1.24, -0.76], [s * 0.98, 1.8, -0.62], [s * 0.06, 1.8, -0.62]]));
  p.sym(GLASS, poly([[1.085, 1.28, -0.55], [1.085, 1.28, 0.45], [1.085, 1.75, 0.45], [1.085, 1.75, -0.5]]));
  // the gun ring, the .50 and its shield
  p.add(D, cyl(0.45, 0.45, 0.12, 10, 'y', 0, 1.91, 0.0));
  p.add(STEEL, tube(0, 2.15, 0.1, -1.2, 0.03, 0.03, 6));
  p.add(D, box(0.7, 0.42, 0.04, 0, 2.15, -0.4));
}

/** M551 Sheridan: a small aluminium tank on five road wheels, the round turret and its short fat 152 mm. */
function m551(p: Parts, O: string, D: string) {
  tracked(p, {
    x: 1.42, w: 0.44, wheels: [-1.9, -0.95, 0, 0.95, 1.9], r: 0.38,
    idler: [-2.55, 0.62, 0.3], sprocket: [2.55, 0.66, 0.32],
  }, D);
  p.add(O, slab([[-3.1, 0.95], [-2.7, 0.45], [2.9, 0.45], [3.1, 0.75], [3.1, 1.0], [-2.6, 0.95]], 2.0, 'side'));
  p.add(O, slab([[-3.1, 0.95], [-2.3, 1.45], [3.05, 1.45], [3.1, 1.3], [3.1, 1.0], [-2.6, 0.92]], 2.8, 'side'));
  p.sym(LAMP, box(0.12, 0.1, 0.03, 1.0, 1.2, -3.05));
  p.add(D, block(2.2, 0.35, 0.5, 0, 1.45, 2.75));
  // the turret, the gun, the commander's .50 behind its shield
  const turret = lathe([[1.15, 0], [1.15, 0.35], [0.9, 0.65], [0, 0.7]], 14);
  turret.scale(1, 1, 1.25);
  p.add(O, place(turret, 0, 1.45, 0.3));
  p.add(D, box(0.7, 0.45, 0.35, 0, 1.85, -1.15));
  p.add(STEEL, tube(0, 1.85, -1.3, -3.05, 0.17, 0.16, 10));
  p.add(D, cyl(0.32, 0.34, 0.2, 10, 'y', 0.45, 2.2, 0.5), box(0.8, 0.45, 0.04, 0.45, 2.45, 0.05));
  p.add(STEEL, tube(0.45, 2.4, 0.4, -0.7, 0.03, 0.03, 6));
}

/**
 * Whether this enemy supply truck is drawn as a fuel tanker: one in three, where the region's trucks
 * are the six-wheeler (a guerrilla pickup carries no tank). A look only: the sim knows a truck.
 */
export function drawsTanker(u: { kind: UnitKind; id: number; enemy: boolean }): boolean {
  return u.kind === 'truck' && u.enemy && !REGION.kit.truck?.model && u.id % 3 === 1;
}

function build(kind: UnitKind, tanker = false): THREE.Group {
  const [O, D] = REGION.paint ?? [OLIVE_DRAB, OLIVE_DRAB_DARK];
  const g = new THREE.Group();
  const v = REGION.kit[kind]?.model;
  if (v) {
    variant(v, g, O, D);
    return g;
  }
  const p = new Parts();
  switch (kind) {
    case 'tank': t72(p, O, D); break;
    case 'bmp': bmp(p, O, D, false); break;
    case 'btr': btr(p, O, D); break;
    case 'sa9': sa9(p, g, O, D); break;
    case 'truck': truck(p, O, D, tanker); break;
    case 'infantry': infantry(p); break;
    case 'bunker': bunker(p); break;
    case 'vulcan': vulcan(p); break;
    case 'zsu': zsu(g, O, D); break;
    case 's60': s60(g, O, D); break;
    case 'hind': hind(g); break;
    case 'hip': hip(g); break;
    case 'hokum': hokum(g); break;
    // ours, in our paint
    case 'm1': m1(p, ...usPaint()); break;
    case 'm2': m2(p, ...usPaint()); break;
    case 'm113': m113(p, ...usPaint()); break;
    case 'm35': m35(p, ...usPaint()); break;
    case 'gi': gi(p); break;
    case 'm109': m109(p, g, ...usPaint()); break;
    case 'hmmwv': hmmwv(p, ...usPaint()); break;
    case 'm551': m551(p, ...usPaint()); break;
  }
  p.build(hot, g);
  return g;
}

const templates = new Map<string, THREE.Group>();

/** Model for one unit kind as fielded in the current region, nose towards -z (north at heading 0). */
/**
 * A unit's model. `tanker`: a supply truck drawn as a fuel tanker (only where the region's trucks
 * are the six-wheeler; see `drawsTanker`).
 */
export function unitModel(kind: UnitKind, tanker = false): THREE.Group {
  const key = `${REGION.id}/${kind}${tanker ? '/tanker' : ''}`;
  let t = templates.get(key);
  if (!t) templates.set(key, (t = build(kind, tanker)));
  return t.clone();
}

let apacheTemplate: THREE.Group | null = null;
let kiowaTemplate: THREE.Group | null = null;

/** Our wingman's (or the other player's) AH-64A. */
export function apacheModel(): THREE.Group {
  if (!apacheTemplate) apache((apacheTemplate = new THREE.Group()));
  return apacheTemplate.clone();
}

/** Our OH-58D scout (or the other player's Kiowa). */
export function scoutModel(): THREE.Group {
  if (!kiowaTemplate) kiowa((kiowaTemplate = new THREE.Group()));
  return kiowaTemplate.clone();
}

/** Turn the rotor blades of a helicopter model: `t` in seconds. */
export function spinRotors(m: THREE.Object3D, t: number) {
  const s = m.getObjectByName('spin');
  if (s) s.rotation.y = -t * 9.3;
  const ts = m.getObjectByName('tailSpin');
  if (ts) ts.rotation.x = t * 31;
  // the Hokum's upper rotor turns the other way
  const s2 = m.getObjectByName('spin2');
  if (s2) s2.rotation.y = t * 9.3;
}

/** Triangles in a model, for checking the budget. */
export function triangles(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.isMesh && !c.parent?.userData.flash) n += (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3;
  });
  return n;
}
