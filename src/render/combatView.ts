// three.js side of combat: low-poly ground units (each well under 100 triangles), their
// wrecks, cannon tracers, rockets and missiles, explosions, dust and smoke.

import { MATE_TIMEOUT } from '../sim/coop';
import { SMOKE_HEIGHT, SMOKE_RADIUS, smokeDensity, smokeSize } from '../sim/smoke';
import * as THREE from 'three';
import type { BlastKind, Combat } from '../sim/combat';
import { REGION, type Variant } from '../sim/region';
import { UNIT_TYPES, type Unit, type UnitKind } from '../sim/units';
import type { Look } from './world';

const OLIVE_DRAB = '#56602e';
const OLIVE_DRAB_DARK = '#3c4422';
const SAND = '#8a7f5c';
const WRECK = '#2b2824';
const CONCRETE = '#8c8a7c';

const mats = new Map<string, THREE.Material>();
function lambert(color: string): THREE.Material {
  let m = mats.get(color);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true });
    // vehicles show warm on the infrared camera; wrecks soon go cold
    m.userData.hot = color !== WRECK;
    mats.set(color, m);
  }
  return m;
}

function box(w: number, h: number, l: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), lambert(color));
  m.position.set(x, y + h / 2, z);
  return m;
}

/** A sloped-front hull: a box whose front top edge is pulled back. */
function hull(w: number, h: number, l: number, slope: number, color: string, y = 0): THREE.Mesh {
  const g = new THREE.BoxGeometry(w, h, l);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0 && p.getZ(i) < 0) p.setZ(i, p.getZ(i) + slope);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, lambert(color));
  m.position.y = y + h / 2;
  return m;
}

function barrel(length: number, r: number, color: string, x: number, y: number, z: number, elev = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 5), lambert(color));
  m.rotation.x = Math.PI / 2 - elev;
  m.position.set(x, y, z - (length / 2) * Math.cos(elev));
  m.position.y += (length / 2) * Math.sin(elev);
  return m;
}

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

/**
 * The elevating part of a gun mount, pivoting at (0, y, z) of its turret: barrels laid along -z
 * from the pivot, each with its muzzle flash at the end. `bores` are [x, y] across the mount.
 */
function cradle(y: number, z: number, bores: [number, number][], length: number, r: number, flash: number, elev: number): THREE.Group {
  const c = new THREE.Group();
  c.name = 'cradle';
  c.position.set(0, y, z);
  c.rotation.x = elev;
  for (const [bx, by] of bores) c.add(barrel(length, r, '#222', bx, by, 0), muzzleFlash(flash, bx, by, -length));
  return c;
}

function turret(...parts: THREE.Object3D[]): THREE.Group {
  const t = new THREE.Group();
  t.name = 'turret';
  t.add(...parts);
  return t;
}

/** Height of the S-60's trunnions and the length of its barrel, metres. */
const S60_PIVOT = 2;
const S60_BARREL = 5.2;

const EARTH = '#5a4a30';
const LOG = '#3e3020';

/** A ring of sandbags around a gun pit or bunker. */
function sandbags(g: THREE.Group, n: number, r: number, len: number, h = 0.8, gap = 0, y = 0) {
  for (let i = 0; i < n; i++) {
    if (gap && i === 0) continue;
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const bag = box(len, h, 0.8, SAND, Math.sin(a) * r, y, Math.cos(a) * r);
    bag.rotation.y = a;
    g.add(bag);
  }
}

/** A regional model in place of the standard one, nose towards -z. */
function variant(v: Variant, olive: string, dark: string): THREE.Group {
  const g = new THREE.Group();
  switch (v) {
    case 't62': {
      // older tank: low hull, round domed turret set forward, long gun
      g.add(hull(3.3, 1.1, 6.6, 1, olive, 0.4), box(3.6, 0.7, 6.3, dark, 0, 0));
      const t = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 0.9, 8), lambert(olive));
      t.position.set(0, 1.95, 0);
      g.add(t, barrel(5.6, 0.11, dark, 0, 2, -1.3), box(0.34, 0.34, 0.7, dark, 0, 1.83, -3.6));
      break;
    }
    case 'btr152':
      // six-wheeled carrier: long bonnet, open box for the troops behind
      g.add(hull(2.2, 1.2, 2.4, 0.6, olive, 0.9), box(2.3, 1.1, 1, olive, 0, 0.9, -0.6));
      g.add(box(2.4, 1.4, 3.8, olive, 0, 0.9, 1.8), box(2.1, 0.2, 3.5, dark, 0, 2.15, 1.8));
      for (const z of [-2.2, 1.2, 2.8]) for (const x of [-1.1, 1.1]) g.add(box(0.35, 1, 1, '#222', x, 0, z));
      break;
    case 'zpu4': {
      // quad 14.5 mm on a four-wheeled carriage, in a pit of sandbags
      g.add(box(1.8, 0.4, 3.2, dark, 0, 0.6));
      for (const x of [-1, 1]) for (const z of [-1.1, 1.1]) g.add(box(0.25, 0.8, 0.8, '#222', x, 0.1, z));
      g.add(turret(box(1.2, 0.7, 1.2, olive, 0, 1, 0.1), box(0.3, 0.5, 0.6, olive, 0.8, 1.3, 0.6),
        cradle(1.9, -0.3, [[-0.3, -0.15], [0.3, -0.15], [-0.3, 0.15], [0.3, 0.15]], 2.6, 0.05, 0.7, 0.6)));
      sandbags(g, 7, 3.6, 3, 0.8, 1);
      break;
    }
    case 'zu23':
      // twin 23 mm on a light two-wheeled mount with its legs spread
      g.add(box(0.7, 0.3, 3.4, dark, 0, 0.2), box(3.4, 0.3, 0.6, dark, 0, 0.2, 0.4));
      for (const x of [-1.3, 1.3]) g.add(box(0.25, 0.9, 0.9, '#222', x, 0, 0.4));
      g.add(turret(box(1.4, 0.6, 1.4, olive, 0, 0.6, 0.2), box(0.5, 0.6, 0.5, dark, -0.9, 0.9, 0.7), box(0.5, 0.6, 0.5, dark, 0.9, 0.9, 0.7),
        cradle(1.4, -0.2, [[-0.25, 0], [0.25, 0]], 2.8, 0.06, 1, 0.45)));
      sandbags(g, 6, 3.2, 2.8, 0.6, 1);
      break;
    case 'logBunker': {
      // earth mound roofed with logs, a dark firing slit
      const mound = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 5.4, 1.6, 7), lambert(EARTH));
      mound.position.y = 0.8;
      g.add(mound);
      for (const z of [-1.6, -0.5, 0.6, 1.7]) g.add(box(6.2, 0.45, 0.5, LOG, 0, 1.6, z));
      g.add(box(3, 0.35, 0.6, '#151515', 0, 0.9, -4.1));
      break;
    }
    case 'sandbagBunker':
      // walls of sandbags under a flat roof
      for (const y of [0, 0.75]) sandbags(g, 8, 3.4, 2.9, 0.75, 0, y);
      g.add(box(6, 0.3, 6, '#5c5644', 0, 1.6), box(2.6, 0.35, 0.4, '#151515', 0, 1.2, -3.6));
      break;
    case 'pickup':
      // civilian pickup: cab and a low bed with a tarp
      g.add(box(2, 0.8, 1.6, '#8a8676', 0, 0.6, -1.7), box(1.9, 0.8, 1.4, '#8a8676', 0, 1.4, -0.4));
      g.add(box(2, 0.7, 2.6, '#8a8676', 0, 0.6, 1.5), box(1.8, 0.5, 2.3, SAND, 0, 1.3, 1.5));
      for (const z of [-1.7, 1.6]) for (const x of [-0.95, 0.95]) g.add(box(0.3, 0.75, 0.75, '#222', x, 0, z));
      break;
  }
  return g;
}

/** Model for one unit kind as fielded in the current region, nose towards -z (north at heading 0). */
function model(kind: UnitKind): THREE.Group {
  const [OLIVE, OLIVE_DARK] = REGION.paint ?? [OLIVE_DRAB, OLIVE_DRAB_DARK];
  const v = REGION.kit[kind]?.model;
  if (v) return variant(v, OLIVE, OLIVE_DARK);
  const g = new THREE.Group();
  switch (kind) {
    case 'tank':
      g.add(hull(3.6, 1.2, 7, 1.2, OLIVE, 0.4), box(3.9, 0.7, 6.6, OLIVE_DARK, 0, 0));
      g.add(box(2.6, 0.9, 3, OLIVE, 0, 1.6, 0.4), barrel(5, 0.12, OLIVE_DARK, 0, 2.05, -1.1));
      break;
    case 'bmp':
      g.add(hull(3.1, 1.6, 6.6, 1.8, OLIVE, 0.4), box(3.2, 0.5, 6.2, OLIVE_DARK));
      g.add(box(1.4, 0.6, 1.4, OLIVE_DARK, 0, 2, 0), barrel(2.4, 0.08, OLIVE_DARK, 0, 2.3, -0.7));
      break;
    case 'btr':
      g.add(hull(2.8, 1.8, 7.4, 1.6, OLIVE, 0.7));
      for (const z of [-2.6, -0.9, 0.9, 2.6]) for (const x of [-1.45, 1.45]) g.add(box(0.4, 1, 1, '#222', x, 0, z));
      g.add(box(0.9, 0.5, 0.9, OLIVE_DARK, 0, 2.5, -1));
      break;
    case 's60': {
      // towed 57 mm gun: cross-shaped carriage on jacks, inside a ring of sandbags
      g.add(box(1.1, 0.5, 6.4, OLIVE_DARK, 0, 0.5), box(5.4, 0.4, 0.8, OLIVE_DARK, 0, 0.5));
      for (const x of [-1.2, 1.2]) for (const z of [-2.2, 2.2]) g.add(box(0.5, 1.1, 1.1, '#222', x, 0, z));
      sandbags(g, 8, 4.8, 3.3);
      // the mount turns, the cradle with the long barrel elevates
      const turret = new THREE.Group();
      turret.name = 'turret';
      turret.add(box(2.2, 0.8, 2.2, OLIVE, 0, 0.9), box(0.9, 1.3, 0.2, OLIVE, -1, 1.5, -0.8), box(0.9, 1.3, 0.2, OLIVE, 1, 1.5, -0.8));
      for (const x of [-1, 1]) turret.add(box(0.45, 1, 0.45, '#4a4a34', x, 1.7, 0.4));
      const cradle = new THREE.Group();
      cradle.name = 'cradle';
      cradle.position.y = S60_PIVOT;
      cradle.rotation.x = 0.5;
      cradle.add(box(0.7, 0.6, 1.8, OLIVE, 0, -0.3, 0.2), barrel(S60_BARREL, 0.14, '#222', 0, 0, -0.5));
      cradle.add(box(0.4, 0.4, 0.5, '#222', 0, -0.2, -0.5 - S60_BARREL), muzzleFlash(2.6, 0, 0, -0.75 - S60_BARREL));
      turret.add(cradle);
      g.add(turret);
      break;
    }
    case 'vulcan':
      g.add(hull(2.7, 1.5, 4.9, 1.4, '#4a5636', 0.6), box(2.8, 0.4, 4.6, '#2e3422'));
      g.add(box(1.6, 0.8, 1.6, '#4a5636', 0, 1.9, 0.6));
      for (const x of [-0.15, 0.15]) g.add(barrel(2.2, 0.07, '#222', x, 2.5, -0.4, 0.4));
      break;
    case 'zsu':
      g.add(hull(3.1, 1.2, 6.4, 1, OLIVE, 0.4), box(3.2, 0.5, 6, OLIVE_DARK));
      // the turret swings round and the four 23 mm guns rise together as it follows you
      g.add(turret(box(2.8, 1.1, 2.8, OLIVE, 0, 1.6, 0.2), box(1.4, 0.6, 0.8, '#304030', 0, 2.7, 1.2),
        cradle(2.3, -1.1, [[-0.9, 0], [-0.5, 0], [0.5, 0], [0.9, 0]], 2.4, 0.06, 1.1, 0.5)));
      break;
    case 'sa9':
      g.add(hull(2.6, 1.6, 6.8, 1.6, OLIVE, 0.7));
      for (const x of [-1.3, 1.3]) for (const z of [-2.2, -0.7, 0.7, 2.2]) g.add(box(0.3, 0.9, 0.9, '#222', x, 0, z));
      g.add(box(0.5, 0.5, 0.5, OLIVE_DARK, 0, 2.3, 0.4));
      for (const x of [-0.9, -0.5, 0.5, 0.9]) g.add(barrel(2, 0.14, '#c8c8b8', x, 3, 0.8, 0.35));
      break;
    case 'truck':
      g.add(box(2.3, 1.7, 2, OLIVE, 0, 0.6, -2.4), box(2.4, 2, 4.4, SAND, 0, 0.8, 0.9));
      for (const z of [-2.4, 0, 2]) for (const x of [-1.1, 1.1]) g.add(box(0.35, 0.9, 0.9, '#222', x, 0, z));
      break;
    case 'infantry':
      // a squad: small figures in a loose line, plus a dug-in position
      for (let i = 0; i < 6; i++) {
        const x = (i - 2.5) * 1.6, z = (i % 2) * 1.2;
        g.add(box(0.5, 1.7, 0.4, OLIVE_DARK, x, 0, z), box(0.35, 0.3, 0.35, '#4a4a34', x, 1.7, z));
      }
      g.add(box(7, 0.4, 0.8, SAND, 0, 0, 2.6));
      break;
    case 'hind': {
      // Mi-24: long fuselage, stepped double canopy, stub wings with pods, tail boom and fin
      const HIND = '#4f5a3a', HIND_DARK = '#353d26', GLASS = '#203040';
      g.add(hull(2.2, 2.4, 9, 2.4, HIND, 0.6));
      g.add(box(1.4, 1, 2, GLASS, 0, 2.3, -3.6), box(1.5, 1, 1.8, GLASS, 0, 2.6, -1.6));
      g.add(box(6.4, 0.25, 1.4, HIND_DARK, 0, 1.6, 0.6));
      for (const x of [-2.8, 2.8]) g.add(barrel(1.8, 0.3, HIND_DARK, x, 1.3, 1.4));
      const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.7, 8, 5), lambert(HIND));
      boom.rotation.x = Math.PI / 2;
      boom.position.set(0, 2.1, 8);
      g.add(boom, box(0.3, 2.6, 1.6, HIND, 0, 1.6, 11.6));
      const rotor = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 8.6, 0.05, 10), new THREE.MeshBasicMaterial({ color: '#202020', transparent: true, opacity: 0.35, depthWrite: false }));
      rotor.position.y = 3.6;
      rotor.name = 'rotor';
      g.add(rotor);
      break;
    }
    case 'bunker': {
      const geo = new THREE.CylinderGeometry(3.2, 5, 2.2, 6);
      const m = new THREE.Mesh(geo, lambert(CONCRETE));
      m.position.y = 1.1;
      g.add(m, box(3, 0.4, 0.6, '#151515', 0, 1.2, -3.7));
      break;
    }
  }
  return g;
}

/** Our OH-58D scout: small round cabin, the ball sight on the mast over the rotor, a thin tail. */
function scoutModel(): THREE.Group {
  const g = new THREE.Group();
  const BODY = '#4a5236', GLASS = '#203040';
  const cabin = new THREE.Mesh(new THREE.SphereGeometry(1.2, 6, 4), lambert(BODY));
  cabin.scale.set(1, 1, 1.6);
  cabin.position.set(0, 1.4, -0.4);
  g.add(cabin, box(1.6, 0.6, 1.2, GLASS, 0, 1.5, -1.8));
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.3, 5, 4), lambert(BODY));
  boom.rotation.x = Math.PI / 2;
  boom.position.set(0, 1.6, 3.6);
  g.add(boom, box(0.15, 1.3, 0.7, BODY, 0, 1.4, 6));
  g.add(box(0.15, 1, 0.15, '#2a2a2a', 0, 2.4, -0.2));
  const sight = new THREE.Mesh(new THREE.SphereGeometry(0.45, 6, 4), lambert('#2a2a2a'));
  sight.position.set(0, 3.9, -0.2);
  g.add(sight, box(2.2, 0.1, 0.15, '#2a2a2a', 0, 0.2, 0));
  const rotor = new THREE.Mesh(new THREE.CylinderGeometry(5.3, 5.3, 0.05, 10), new THREE.MeshBasicMaterial({ color: '#202020', transparent: true, opacity: 0.35, depthWrite: false }));
  rotor.position.y = 3.2;
  rotor.name = 'rotor';
  g.add(rotor);
  return g;
}

/** Our wingman's AH-64A: narrow body, stepped tandem canopy, stub wings with Hellfires, a long boom. */
function apacheModel(): THREE.Group {
  const g = new THREE.Group();
  const BODY = '#3c4430', DARK = '#262b1e', GLASS = '#1c2838';
  g.add(hull(1.4, 1.9, 8, 1.9, BODY, 0.5));
  // the gunner's canopy in front and lower, the pilot's behind and higher
  g.add(box(1, 0.7, 1.4, GLASS, 0, 2.1, -3.2), box(1.1, 0.9, 1.5, GLASS, 0, 2.5, -1.7));
  g.add(box(0.3, 0.3, 1.1, DARK, 0, 0.9, -4.4)); // nose sight
  g.add(barrel(1.6, 0.08, DARK, 0, 0.4, -2.4)); // chain gun under the chin
  g.add(box(4.6, 0.2, 1.1, BODY, 0, 1.4, 0.2)); // stub wings
  for (const x of [-2, -1.3, 1.3, 2]) g.add(box(0.35, 0.35, 1.6, DARK, x, 1.05, 0.2));
  g.add(box(0.8, 0.7, 2.2, BODY, -0.9, 2.4, 0.3), box(0.8, 0.7, 2.2, BODY, 0.9, 2.4, 0.3)); // engines
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.55, 7, 5), lambert(BODY));
  boom.rotation.x = Math.PI / 2;
  boom.position.set(0, 2, 6.8);
  g.add(boom, box(0.2, 2.2, 1.2, BODY, 0, 2.8, 10.2), box(2.4, 0.12, 0.8, BODY, 0, 1.4, 10));
  g.add(box(0.2, 0.9, 0.2, DARK, 0, 3.3, 0.1));
  const rotor = new THREE.Mesh(new THREE.CylinderGeometry(7.3, 7.3, 0.05, 10), new THREE.MeshBasicMaterial({ color: '#202020', transparent: true, opacity: 0.35, depthWrite: false }));
  rotor.position.y = 3.8;
  rotor.name = 'rotor';
  g.add(rotor);
  return g;
}

function wreckify(g: THREE.Group, u: Unit) {
  for (const f of flashesOf(g)) f.removeFromParent();
  g.userData.flashes = [];
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.material = lambert(WRECK);
  });
  g.scale.y = UNIT_TYPES[u.kind].armor === 'soft' ? 0.25 : 0.55;
  g.rotation.z = 0.08;
}

/** The muzzle flashes on a model's guns (kept on the model once found). */
function flashesOf(g: THREE.Object3D): THREE.Object3D[] {
  if (!g.userData.flashes) {
    const found: THREE.Object3D[] = [];
    g.traverse((o) => {
      if (o.userData.flash) found.push(o);
    });
    g.userData.flashes = found;
  }
  return g.userData.flashes as THREE.Object3D[];
}

/** Light one muzzle flash for this frame: each round's flash is a different shape and size. */
function lightFlash(f: THREE.Object3D, on: boolean, fade = 1) {
  f.visible = on;
  if (!on) return;
  const s = (f.userData.size as number) * fade * (0.65 + Math.random() * 0.6);
  f.scale.set(s * (0.8 + Math.random() * 0.4), s * (0.8 + Math.random() * 0.4), s * (0.6 + Math.random() * 0.8));
  f.rotation.z = Math.random() * Math.PI;
}

/** Past this range the gun's real flash is under a pixel, so a pilot's-eye glow stands in for it. */
const GLOW_FROM = 700;

// ---------------------------------------------------------------- effects

/** Motor glow radius per metre of distance (about a pixel and a half across), and its least. */
const GLOW_SIZE = 0.0035;
const GLOW_MIN = 0.3;
/**
 * The same for the glow of an enemy tracer round: a thin streak along its flight, so far-off
 * fire stays visible without turning into balls. Radius, its limits, and half the length.
 */
const TRACER_SIZE = 0.0015;
const TRACER_MIN = 0.1;
const TRACER_MAX = 1.2;
const TRACER_HALF = 6;
/** A 57 mm shell is one big round, so its tracer is fatter. */
const SHELL_SIZE = 0.003;
/**
 * Render layer of those glows and the muzzle flashes: the pilot's eye sees it, the zoomed
 * target camera does not (rounds passing its lens would fill the screen).
 */
export const EYE_LAYER = 1;
const tmp = new THREE.Vector3();
/** Puffs that make one smoke cloud: offset across, up and along (fractions of its size) and radius. */
const SMOKE_PUFFS: [number, number, number, number][] = [
  [0, 0.35, 0, 0.55], [-0.45, 0.25, 0.1, 0.42], [0.45, 0.3, -0.1, 0.45], [0.1, 0.3, 0.45, 0.4], [-0.1, 0.25, -0.45, 0.42],
  [0.25, 0.7, 0.2, 0.38], [-0.3, 0.65, -0.2, 0.36], [0.05, 0.95, 0, 0.3],
];

const DARK_BY_NIGHT = new Set<BlastKind>(['smoke', 'trail', 'dust', 'dud', 'chaff', 'flak']);

const BLAST_STYLE: Record<BlastKind, { color: string; end: string; from: number; to: number; rise: number; opacity: number }> = {
  spark: { color: '#fff2a0', end: '#ffb040', from: 0.4, to: 1.2, rise: 0, opacity: 1 },
  dust: { color: '#a89068', end: '#c8b090', from: 0.6, to: 3, rise: 1, opacity: 0.8 },
  rocket: { color: '#ffd060', end: '#404040', from: 2, to: 9, rise: 3, opacity: 0.95 },
  hellfire: { color: '#ffe080', end: '#383838', from: 3, to: 12, rise: 4, opacity: 0.95 },
  kill: { color: '#ffb030', end: '#202020', from: 4, to: 16, rise: 10, opacity: 0.95 },
  // motor smoke, laid every few hundredths of a second so the puffs join into a thin line that
  // slowly spreads and thins out
  smoke: { color: '#f0f0f0', end: '#b8b8b8', from: 0.3, to: 1.5, rise: 0.3, opacity: 0.45 },
  // an enemy missile's motor smoke: thick and slow to clear, so you can see where it came from
  trail: { color: '#f4f4f4', end: '#a8a8a8', from: 0.5, to: 2.8, rise: 0.8, opacity: 0.55 },
  dud: { color: '#a89068', end: '#808080', from: 1, to: 3, rise: 0.5, opacity: 0.7 },
  // a 57 mm shell bursting: a hard flash, then black smoke that hangs where it went off
  flash: { color: '#ffffe0', end: '#ff9020', from: 3, to: 7, rise: 0, opacity: 1 },
  flak: { color: '#242220', end: '#4a4642', from: 3, to: 8, rise: 0.5, opacity: 0.9 },
  flare: { color: '#ffffff', end: '#ffd060', from: 0.8, to: 0.5, rise: -14, opacity: 1 },
  chaff: { color: '#c8ccd0', end: '#9aa0a6', from: 2, to: 9, rise: -4, opacity: 0.35 },
};

class Pool<T extends THREE.Object3D> {
  private items: T[] = [];
  private used = 0;
  constructor(private parent: THREE.Object3D, private make: () => T) {}
  begin() {
    this.used = 0;
  }
  next(): T {
    let o = this.items[this.used];
    if (!o) {
      o = this.make();
      this.items.push(o);
      this.parent.add(o);
    }
    this.used++;
    o.visible = true;
    return o;
  }
  end() {
    for (let i = this.used; i < this.items.length; i++) this.items[i].visible = false;
  }
}

export class CombatView {
  readonly group = new THREE.Group();
  /** Smoke, dust and fire, hidden on the infrared camera. */
  private effects = new THREE.Group();
  private look: Look = 'day';

  /** Lighting the world view is drawn in (WorldView.setLook). */
  setLook(look: Look) {
    this.look = look;
    this.effects.visible = look !== 'flir';
  }
  private unitMeshes: THREE.Group[] = [];
  private wrecked: boolean[] = [];
  /** Our wingman's Apache, when one flies with you. */
  private wingMesh: THREE.Group | null = null;
  /** The other player's Apache in co-op. */
  private mateMesh: THREE.Group | null = null;
  /** Our scout helicopter, when the mission has one. */
  private scoutMesh: THREE.Group | null = null;
  private tracers: Pool<THREE.Mesh>;
  private missiles: Pool<THREE.Mesh>;
  private blasts: Pool<THREE.Mesh>;
  private enemyTracers: Pool<THREE.Mesh>;
  private enemyGlow: Pool<THREE.Mesh>;
  private enemyMissiles: Pool<THREE.Mesh>;
  private burning: Pool<THREE.Mesh>;
  /** Smoke screens: drawn in every look, infrared too (they block the thermal sight as well). */
  private smoke: Pool<THREE.Mesh>;
  private flames: Pool<THREE.Mesh>;
  private hellfires: Pool<THREE.Group>;
  private hellGlow: Pool<THREE.Mesh>;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    const tracerGeo = new THREE.BoxGeometry(0.25, 0.25, 7);
    this.group.add(this.effects);
    const tracerMat = new THREE.MeshBasicMaterial({ color: '#ffe680' });
    tracerMat.userData.glow = true;
    this.tracers = new Pool(this.group, () => new THREE.Mesh(tracerGeo, tracerMat));
    const missileGeo = new THREE.BoxGeometry(0.35, 0.35, 2);
    const missileMat = new THREE.MeshBasicMaterial({ color: '#f4f4f0' });
    this.missiles = new Pool(this.group, () => new THREE.Mesh(missileGeo, missileMat));
    // Hellfire: a body with cross fins, so its tumble off the rail shows
    const finGeo = new THREE.BoxGeometry(0.9, 0.06, 0.35);
    const hellMat = new THREE.MeshBasicMaterial({ color: '#d8dcd0' });
    const finMat = new THREE.MeshBasicMaterial({ color: '#8a9080' });
    const hellGeo = new THREE.BoxGeometry(0.3, 0.3, 1.7);
    this.hellfires = new Pool(this.group, () => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(hellGeo, hellMat));
      for (const [z, rot] of [[-0.65, 0], [-0.65, Math.PI / 2], [0.45, 0], [0.45, Math.PI / 2]]) {
        const f = new THREE.Mesh(finGeo, finMat);
        f.position.z = z;
        f.rotation.z = rot;
        g.add(f);
      }
      return g;
    });
    const enemyTracerMat = new THREE.MeshBasicMaterial({ color: '#ff7040' });
    enemyTracerMat.userData.glow = true;
    this.enemyTracers = new Pool(this.group, () => new THREE.Mesh(tracerGeo, enemyTracerMat));
    const enemyGlowGeo = new THREE.IcosahedronGeometry(1, 0);
    this.enemyGlow = new Pool(this.group, () => {
      const m = new THREE.Mesh(enemyGlowGeo, enemyTracerMat);
      m.layers.set(EYE_LAYER);
      return m;
    });
    this.enemyMissiles = new Pool(this.group, () => new THREE.Mesh(missileGeo, missileMat));
    const blastGeo = new THREE.IcosahedronGeometry(1, 0);
    const glowing = (p: THREE.MeshBasicMaterialParameters) => {
      const m = new THREE.MeshBasicMaterial(p);
      m.userData.glow = true;
      return () => new THREE.Mesh(blastGeo, m);
    };
    this.blasts = new Pool(this.effects, () => {
      const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
      m.userData.glow = true;
      return new THREE.Mesh(blastGeo, m);
    });
    this.flames = new Pool(this.group, glowing({ color: '#fff4c0' }));
    this.hellGlow = new Pool(this.group, glowing({ color: '#ffd84a' }));
    this.smoke = new Pool(this.group, () => new THREE.Mesh(blastGeo, new THREE.MeshBasicMaterial({ color: '#b4b4ac', transparent: true, depthWrite: false })));
    this.burning = new Pool(this.effects, () => {
      const m = new THREE.MeshBasicMaterial({ color: '#303030', transparent: true, opacity: 0.45, depthWrite: false });
      m.userData.glow = true;
      return new THREE.Mesh(blastGeo, m);
    });
  }

  private syncScout(c: Combat) {
    const s = c.team?.scout;
    if (!s) {
      if (this.scoutMesh) this.scoutMesh.visible = false;
      return;
    }
    if (!this.scoutMesh) {
      this.scoutMesh = scoutModel();
      this.group.add(this.scoutMesh);
    }
    const m = this.scoutMesh;
    m.visible = s.mode !== 'wreck';
    m.position.set(s.x, s.y, s.z);
    const moving = s.mode === 'transit' || s.mode === 'evade';
    m.rotation.set(moving ? -0.12 : 0, -s.heading, s.mode === 'down' ? 0.5 : 0, 'YXZ');
  }

  private syncWing(c: Combat) {
    const w = c.wing;
    if (!w) {
      if (this.wingMesh) this.wingMesh.visible = false;
      return;
    }
    if (!this.wingMesh) {
      this.wingMesh = apacheModel();
      this.group.add(this.wingMesh);
    }
    const m = this.wingMesh;
    m.visible = true;
    m.position.set(w.x, w.y, w.z);
    // nose down with speed, tumbling when it goes down, flat and dark as a wreck
    const pitch = w.mode === 'down' ? -0.35 : -Math.min(0.2, w.speed / 300);
    m.rotation.set(pitch, -w.heading, w.mode === 'down' ? 0.5 : w.mode === 'wreck' ? 0.3 : 0, 'YXZ');
    const rotor = m.getObjectByName('rotor');
    if (rotor) rotor.visible = w.mode !== 'wreck';
    if (w.mode === 'wreck' && !m.userData.wrecked) {
      m.userData.wrecked = true;
      m.traverse((o) => {
        if (o instanceof THREE.Mesh && o.name !== 'rotor') o.material = lambert(WRECK);
      });
    }
    if (w.mode !== 'wreck' && m.userData.wrecked) {
      // a new flight: a fresh model
      this.group.remove(m);
      this.wingMesh = null;
    }
  }

  /** Co-op: the other player's Apache, where their last report puts it. */
  private syncMate(c: Combat) {
    const mate = c.coop?.mates[0];
    if (!mate || mate.age >= MATE_TIMEOUT) {
      if (this.mateMesh) this.mateMesh.visible = false;
      return;
    }
    const kind = mate.h.frame === 'kiowa' ? 'kiowa' : 'apache';
    if (this.mateMesh && this.mateMesh.userData.kind !== kind) {
      this.group.remove(this.mateMesh);
      this.mateMesh = null;
    }
    if (!this.mateMesh) {
      // a Kiowa in the other seat looks like our AI scout: the same helicopter
      this.mateMesh = kind === 'kiowa' ? scoutModel() : apacheModel();
      this.mateMesh.userData.kind = kind;
      this.group.add(this.mateMesh);
    }
    const m = this.mateMesh;
    const h = mate.h;
    m.visible = true;
    m.position.set(h.x, h.y, h.z);
    m.rotation.set(h.pitch, -h.heading, -h.roll, 'YXZ');
    const rotor = m.getObjectByName('rotor');
    if (rotor) rotor.visible = mate.rotor > 0.05 && !h.crashed;
  }

  /** The model drawn for unit `i`, for the target camera to frame. */
  unitObject(i: number): THREE.Object3D | undefined {
    return this.unitMeshes[i];
  }

  /** Replace all unit models (new flight). */
  setUnits(units: Unit[]) {
    for (const m of this.unitMeshes) this.group.remove(m);
    this.unitMeshes = units.map((u) => {
      const g = model(u.kind);
      g.position.set(u.x, u.y, u.z);
      g.rotation.y = -u.heading;
      this.group.add(g);
      return g;
    });
    this.wrecked = units.map(() => false);
  }

  /** `eye` is the camera position: motor glows are sized to stay a pixel or two across. */
  sync(c: Combat, eye: THREE.Vector3) {
    // co-op: the other pilot's shots, missiles and bursts, and the enemy fire at them, drawn with ours
    const gh = c.coop?.ghosts;
    const both = <T,>(mine: T[], theirs: T[] | undefined): T[] => (theirs?.length ? mine.concat(theirs) : mine);
    // a gun's firing, as our enemy runs it or, for a co-op guest, as the host's does
    const remote = c.coop?.role === 'guest' ? c.coop : null;
    const streaming = (i: number) => (c.threats[i]?.stream ?? 0) > 0 || ((remote?.guns.get(i) ?? 0) & 1) !== 0;
    const bursting = (i: number) => (c.threats[i]?.burst ?? 0) > 0 || ((remote?.guns.get(i) ?? 0) & 2) !== 0;
    const shotAt = (i: number) => Math.max(c.threats[i]?.shotAt ?? -99, remote?.gunShotAt.get(i) ?? -99);
    const glow = (x: number, y: number, z: number) => Math.max(GLOW_MIN, eye.distanceTo(tmp.set(x, y, z)) * GLOW_SIZE);
    this.syncScout(c);
    this.syncWing(c);
    this.syncMate(c);
    c.units.forEach((u, i) => {
      const m = this.unitMeshes[i];
      // ground units drive to cover and back when their group is hit (react.ts)
      if (!u.air && u.alive) {
        m.position.set(u.x, u.y, u.z);
        m.rotation.y = -u.heading;
      }
      if (u.air) {
        m.position.set(u.x, u.y, u.z);
        // nose down when attacking, tumbling when hit
        m.rotation.set(u.air.falling ? -0.35 : u.air.mode === 'wait' ? 0 : -0.12, -u.heading, u.air.falling ? 0.4 : 0, 'YXZ');
        const rotor = m.getObjectByName('rotor');
        if (rotor) rotor.visible = u.alive || u.air.falling;
      }
      // a gun swings round and raises its barrels as it follows you
      if ((u.kind === 's60' || u.kind === 'zsu') && u.alive && c.threats[i].track > 0.5) {
        const dx = eye.x - u.x, dz = eye.z - u.z;
        const turret = m.getObjectByName('turret');
        const cradle = m.getObjectByName('cradle');
        if (turret) turret.rotation.y = u.heading - Math.atan2(dx, -dz);
        if (cradle) cradle.rotation.x = Math.max(0.05, Math.atan2(eye.y - u.y - cradle.position.y, Math.hypot(dx, dz)));
      }
      // muzzle flashes: the four-barrel 23 mm flickers on every frame of a burst, round after
      // round from one barrel or another; the 57 mm flares once as each shell leaves
      const flashes = flashesOf(m);
      if (flashes.length) {
        const st = c.threats[i];
        const since = c.time - shotAt(i);
        const firing = u.alive && !!st && (streaming(i) || bursting(i));
        const shell = u.alive && since >= 0 && since < 0.08;
        for (const f of flashes) {
          if (u.kind === 's60') lightFlash(f, shell, 1 - since * 6);
          else lightFlash(f, firing && Math.random() < 0.55);
        }
      }
      if (!u.alive && !this.wrecked[i] && !u.air?.falling) {
        wreckify(this.unitMeshes[i], u);
        this.wrecked[i] = true;
      }
    });

    const look = new THREE.Vector3();
    this.tracers.begin();
    for (const r of both(c.rounds, gh?.rounds)) {
      const m = this.tracers.next();
      m.position.set(r.p[0], r.p[1], r.p[2]);
      m.lookAt(look.set(r.p[0] + r.v[0], r.p[1] + r.v[1], r.p[2] + r.v[2]));
    }
    this.tracers.end();

    this.enemyTracers.begin();
    this.enemyGlow.begin();
    for (const r of both(c.enemyRounds, gh?.enemyRounds)) {
      if (r.dark) continue;
      // the burning tracer: still a point of light far off and coming straight at you
      const streak = this.enemyGlow.next();
      streak.position.set(r.p[0], r.p[1], r.p[2]);
      const thick = Math.min(TRACER_MAX, Math.max(TRACER_MIN, eye.distanceTo(streak.position) * TRACER_SIZE));
      streak.lookAt(look.set(r.p[0] + r.v[0], r.p[1] + r.v[1], r.p[2] + r.v[2]));
      streak.scale.set(thick, thick, Math.max(thick, TRACER_HALF));
      const m = this.enemyTracers.next();
      m.position.set(r.p[0], r.p[1], r.p[2]);
      m.lookAt(look.set(r.p[0] + r.v[0], r.p[1] + r.v[1], r.p[2] + r.v[2]));
    }
    // muzzle flash flickering on a gun in a long burst, to show where the stream comes from
    const muzzle = new THREE.Vector3();
    const muzzleOf = (i: number, u: Unit, up: number) => {
      const f = flashesOf(this.unitMeshes[i])[0];
      return f ? f.getWorldPosition(muzzle) : muzzle.set(u.x, u.y + up, u.z);
    };
    c.units.forEach((u, i) => {
      if (!u.alive || !streaming(i)) return;
      if (eye.distanceTo(muzzleOf(i, u, 3.2)) < GLOW_FROM) return;
      const flash = this.enemyGlow.next();
      flash.position.copy(muzzle);
      flash.scale.setScalar(Math.min(TRACER_MAX, Math.max(0.6, eye.distanceTo(flash.position) * TRACER_SIZE)) * (1 + 0.35 * Math.sin(c.time * 70)));
    });
    // 57 mm shells: one bright tracer each, and a big flash at the gun as it leaves
    for (const sh of both(c.shells, gh?.shells)) {
      const dot = this.enemyGlow.next();
      dot.position.set(sh.p[0], sh.p[1], sh.p[2]);
      dot.scale.setScalar(Math.min(2.4, Math.max(0.3, eye.distanceTo(dot.position) * SHELL_SIZE)));
    }
    c.units.forEach((u, i) => {
      const since = c.time - shotAt(i);
      if (!u.alive || since < 0 || since > 0.18) return;
      if (eye.distanceTo(muzzleOf(i, u, 5)) < GLOW_FROM * 2) return;
      const flash = this.enemyGlow.next();
      flash.position.copy(muzzle);
      flash.scale.setScalar(Math.min(9, Math.max(2, eye.distanceTo(flash.position) * SHELL_SIZE * 2.4)) * (1 - since * 3));
    });
    this.enemyTracers.end();
    this.enemyGlow.end();

    this.enemyMissiles.begin();
    this.flames.begin();
    for (const ms of both<{ p: number[]; v: number[] }>(c.enemyMissiles, gh?.enemyMissiles)) {
      const m = this.enemyMissiles.next();
      m.position.set(ms.p[0], ms.p[1], ms.p[2]);
      m.lookAt(look.set(ms.p[0] + ms.v[0], ms.p[1] + ms.v[1], ms.p[2] + ms.v[2]));
      // the motor's flame, bright enough to pick out against the ground
      const f = this.flames.next();
      f.scale.setScalar(glow(ms.p[0], ms.p[1], ms.p[2]) * (1 + 0.3 * Math.sin(c.time * 60 + ms.p[0])));
      f.position.set(ms.p[0], ms.p[1], ms.p[2]);
    }
    this.enemyMissiles.end();

    this.missiles.begin();
    this.hellfires.begin();
    this.hellGlow.begin();
    for (const ms of both(c.missiles, gh?.missiles)) {
      const m = ms.kind === 'hellfire' ? this.hellfires.next() : this.missiles.next();
      m.position.set(ms.p[0], ms.p[1], ms.p[2]);
      m.lookAt(look.set(ms.p[0] + ms.v[0], ms.p[1] + ms.v[1], ms.p[2] + ms.v[2]));
      if (ms.kind === 'hellfire') {
        // the motor's glow, the big yellow light you follow along the arc
        const f = this.hellGlow.next();
        f.scale.setScalar(glow(ms.p[0], ms.p[1], ms.p[2]) * (1 + 0.25 * Math.sin(c.time * 50 + ms.p[2])));
        f.position.set(ms.p[0] - ms.v[0] * 0.004, ms.p[1] - ms.v[1] * 0.004, ms.p[2] - ms.v[2] * 0.004);
      }
    }
    this.missiles.end();
    this.hellfires.end();
    this.hellGlow.end();
    this.flames.end();

    this.blasts.begin();
    const col = new THREE.Color();
    const end = new THREE.Color();
    for (const b of both(c.blasts, gh?.blasts)) {
      const s = BLAST_STYLE[b.kind];
      const t = b.age / b.life;
      const m = this.blasts.next();
      const size = s.from + (s.to - s.from) * Math.sqrt(t);
      m.scale.setScalar(size);
      m.position.set(b.p[0], b.p[1] + s.rise * t + size * 0.4, b.p[2]);
      m.rotation.set(b.p[0], b.p[2], t);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.copy(col.set(s.color).lerp(end.set(s.end), Math.min(1, t * 1.6)));
      // by night only fire shows; smoke and dust are faint shapes in the moonlight
      if (this.look === 'night' && DARK_BY_NIGHT.has(b.kind)) mat.color.multiplyScalar(0.05);
      mat.opacity = s.opacity * (1 - t * t);
    }
    this.blasts.end();

    // wrecks keep smoking: a few puffs rising from each, cycling with time
    this.burning.begin();
    c.units.forEach((u) => {
      if (u.alive || u.air?.falling) return;
      for (let k = 0; k < 3; k++) {
        const t = (c.time * 0.25 + k / 3 + u.id * 0.37) % 1;
        const m = this.burning.next();
        m.scale.setScalar(1.5 + t * 5);
        m.position.set(u.x + t * 4, u.y + 2 + t * 22, u.z + t * 2);
        (m.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - t);
      }
    });
    this.burning.end();

    // smoke screens: a heap of grey puffs per cloud, billowing out and thinning away
    this.smoke.begin();
    for (const s of c.react.smoke) {
      const k = smokeSize(s);
      const dens = smokeDensity(s);
      for (let p = 0; p < SMOKE_PUFFS.length; p++) {
        const [ox, oy, oz, r] = SMOKE_PUFFS[p];
        const m = this.smoke.next();
        const swirl = Math.sin(c.time * 0.3 + p * 1.7) * 0.06;
        m.position.set(s.x + (ox + swirl) * SMOKE_RADIUS * k, s.y + oy * SMOKE_HEIGHT * k, s.z + oz * SMOKE_RADIUS * k);
        m.scale.setScalar(r * SMOKE_RADIUS * k);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.set(this.look === 'flir' ? '#d8d8d8' : '#b4b4ac');
        if (this.look === 'night') mat.color.multiplyScalar(0.12);
        mat.opacity = 0.55 * dens;
      }
    }
    this.smoke.end();
  }
}
