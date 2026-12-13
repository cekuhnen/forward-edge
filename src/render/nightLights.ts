/**
 * Lights by night: lit windows in the towns and villages, and our bases marked out for the way
 * home (green lights round the pad, the landing T picked out, a red beacon on the tower and the
 * fuel tanks, lamps over the hangar doors). Forward pads keep to a few dim lights; the enemy's
 * camps in the woods stay dark.
 *
 * Every light is a point a set size in metres up close that never shrinks under a pixel or so
 * far off, so a town reads as a scatter of dots across the dark ground. Shown only in the night
 * look: the infrared pictures see heat, not lamps.
 */
import * as THREE from 'three';
import { terrainHeight, type Building, type World } from '../sim/terrain';

/** A light: where, and its colour (linear). */
type Light = [number, number, number, THREE.Color];

const WARM = [new THREE.Color('#ffc46a'), new THREE.Color('#ffd98c'), new THREE.Color('#ffb04a'), new THREE.Color('#fff0c8')];
/** The odd window lit by a television. */
const TV = new THREE.Color('#9fb4ff');
const PAD_GREEN = new THREE.Color('#3cff78');
const T_WHITE = new THREE.Color('#fff4d8');
const BEACON = new THREE.Color('#ff2a1a');
const FLOOD = new THREE.Color('#ffd27a');
/** Forward pads: dim, just enough to find them. */
const DIM_GREEN = new THREE.Color('#1c8a3c');
const DIM_RED = new THREE.Color('#8a1a10');

/** The same 0..1 for the same building and salt, so the same windows are lit every flight. */
function hash(i: number, salt: number) {
  let h = (i * 374761393 + salt * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A point on a building's wall, `d` out from it, in the world. Side: 0 -z, 1 +z, 2 -x, 3 +x. */
function onWall(b: Building, side: number, u: number, y: number, d: number): [number, number, number] {
  const hw = b.w / 2, hl = b.l / 2;
  const [lx, lz] = side === 0 ? [u, -hl - d] : side === 1 ? [u, hl + d] : side === 2 ? [-hw - d, u] : [hw + d, u];
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  return [b.x + lx * c - lz * s, (b.y ?? 0) + y, b.z + lx * s + lz * c];
}

/** How far a wall runs along itself. */
const wallLength = (b: Building, side: number) => (side < 2 ? b.w : b.l);

/** Lit windows in a town or village building. */
function windows(b: Building, i: number, out: Light[]) {
  const warm = (k: number) => (hash(i, 40 + k) < 0.06 ? TV : WARM[Math.floor(hash(i, 50 + k) * WARM.length)]);
  if (b.kind === 'house') {
    // about half the houses have someone up, at one or two windows
    if (hash(i, 1) > 0.55) return;
    const n = hash(i, 2) < 0.35 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const side = Math.floor(hash(i, 10 + k) * 4);
      const len = wallLength(b, side);
      const u = (hash(i, 20 + k) - 0.5) * (len - 2.5);
      const y = Math.min(b.h * 0.5, 1.6 + (hash(i, 30 + k) < 0.3 ? 2.8 : 0));
      out.push([...onWall(b, side, u, y, 0.35), warm(k)]);
    }
  } else if (b.kind === 'block') {
    // flats over shops: a window in three lit, floor by floor
    const floors = Math.max(1, Math.floor((b.h - 2) / 3));
    let k = 0;
    for (let side = 0; side < 4; side++) {
      const len = wallLength(b, side);
      const per = Math.max(1, Math.floor(len / 3.5));
      for (let fl = 0; fl < floors; fl++) {
        for (let w = 0; w < per; w++, k++) {
          // the street floor's shop windows lit more often
          if (hash(i, 100 + k) > (fl === 0 ? 0.45 : 0.32)) continue;
          const u = ((w + 0.5) / per - 0.5) * (len - 1.5);
          out.push([...onWall(b, side, u, 1.6 + fl * 3, 0.35), warm(k % 8)]);
        }
      }
    }
  } else {
    // church, mosque or temple: a lamp over the door
    out.push([...onWall(b, 0, 0, 3, 0.5), WARM[3]]);
  }
}

/** Our base's lights: the pad's edge, the landing T, beacons and lamps on its buildings. */
function baseLights(world: World, lights: Light[], big: Light[], beacons: Light[]) {
  const ground = (x: number, z: number, up: number): [number, number, number] => [x, terrainHeight(world, x, z) + up, z];
  for (const base of world.bases) {
    if (!base.friendly) continue;
    const hw = base.w / 2, hl = base.l / 2;
    if (base.forward) {
      // a dim green at each corner and halfway along each side
      for (const [fx, fz] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) big.push([...ground(base.x + fx * hw, base.z + fz * hl, 0.4), DIM_GREEN]);
      continue;
    }
    // green lights round the pad, about every 20 m
    const nx = Math.round(base.w / 20), nz = Math.round(base.l / 20);
    for (let i = 0; i < nx; i++) {
      const x = base.x - hw + (i * base.w) / nx;
      big.push([...ground(x, base.z - hl, 0.4), PAD_GREEN]);
      big.push([...ground(x + base.w / nx, base.z + hl, 0.4), PAD_GREEN]);
    }
    for (let i = 0; i < nz; i++) {
      const z = base.z - hl + (i * base.l) / nz;
      big.push([...ground(base.x + hw, z, 0.4), PAD_GREEN]);
      big.push([...ground(base.x - hw, z + base.l / nz, 0.4), PAD_GREEN]);
    }
    // the landing T (world.ts): its bar across at z - 12, its stem down to z + 16
    for (let i = -2; i <= 2; i++) big.push([...ground(base.x + i * 6.5, base.z - 12, 0.3), T_WHITE]);
    for (let i = 1; i <= 4; i++) big.push([...ground(base.x, base.z - 12 + i * 6.5, 0.3), T_WHITE]);
  }
  world.buildings.forEach((b, i) => {
    if (!b.friendly) return;
    const y0 = b.y ?? 0;
    switch (b.kind) {
      case 'tower':
        // the beacon on the cab roof, and the cab lit
        beacons.push([b.x, y0 + b.h + 3.8, b.z, BEACON]);
        for (let side = 0; side < 4; side++) lights.push([...onWall(b, side, 0, b.h + 1.5, 2.1), FLOOD]);
        for (let side = 0; side < 4; side++) if (hash(i, 60 + side) < 0.5) lights.push([...onWall(b, side, 0, 5.2, 0.35), WARM[0]]);
        break;
      case 'hangar':
        // a lamp over each end's door, a red light on the ridge
        for (const side of [0, 1]) big.push([...onWall(b, side, 0, b.h * 0.75, 0.6), FLOOD]);
        beacons.push([b.x, y0 + b.h + 0.6, b.z, BEACON]);
        break;
      case 'tank':
        beacons.push([b.x, y0 + b.h + 0.4, b.z, BEACON]);
        break;
      case 'barracks': {
        const per = Math.floor(Math.max(b.w, b.l) / 4);
        const long = b.l > b.w ? 2 : 0;
        for (const side of [long, long + 1]) {
          for (let w = 0; w < per; w++) {
            if (hash(i, 70 + side * 20 + w) > 0.45) continue;
            const u = ((w + 0.5) / per - 0.5) * (wallLength(b, side) - 2);
            lights.push([...onWall(b, side, u, 1.8, 0.35), WARM[Math.floor(hash(i, 90 + w) * WARM.length)]]);
          }
        }
        break;
      }
      case 'tent':
        // red light in the doorway, kept low at the forward pads
        big.push([...onWall(b, 0, 0, 1.2, 0.4), DIM_RED]);
        break;
    }
  });
}

/**
 * The least size of a light on screen, buffer pixels: `small` for windows, `large` for lamps.
 * Shared by every light material (vehicle headlights too); NightLights.setPixel sets them.
 */
export const LIGHT_PX = { small: { value: 1 }, large: { value: 1 } };

/**
 * Points that are `metres` across up close and never less than the `minPx` uniform (buffer
 * pixels) far off.
 */
export function lightMaterial(metres: number, minPx: { value: number }): THREE.PointsMaterial {
  const m = new THREE.PointsMaterial({ size: metres, sizeAttenuation: true, vertexColors: true, fog: false, depthWrite: false });
  // keep the look tinting off it (world.ts); the lights show only by night anyway
  m.userData.glow = true;
  m.onBeforeCompile = (s) => {
    s.uniforms.minPx = minPx;
    s.vertexShader = s.vertexShader
      .replace('uniform float size;', 'uniform float size;\nuniform float minPx;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\n\tgl_PointSize = max(gl_PointSize, minPx);');
  };
  return m;
}

function points(ls: Light[], m: THREE.Material): THREE.Points {
  const pos: number[] = [];
  const col: number[] = [];
  for (const [x, y, z, c] of ls) {
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return new THREE.Points(g, m);
}

/** Seconds a red beacon takes to blink once: on for half. */
const BLINK = 1.4;

export class NightLights {
  readonly group = new THREE.Group();
  private small = LIGHT_PX.small;
  private large = LIGHT_PX.large;

  constructor(world: World) {
    const windowsLit: Light[] = [];
    const lamps: Light[] = [];
    const beacons: Light[] = [];
    world.buildings.forEach((b, i) => {
      // the enemy's camp huts (friendly: false) stay dark
      if (b.friendly && (b.kind === 'house' || b.kind === 'block' || b.kind === 'church' || b.kind === 'nave')) windows(b, i, windowsLit);
    });
    baseLights(world, windowsLit, lamps, beacons);
    this.group.add(points(windowsLit, lightMaterial(0.7, this.small)));
    this.group.add(points(lamps, lightMaterial(1.2, this.large)));
    const beaconMat = lightMaterial(1.6, this.large);
    beaconMat.transparent = true;
    const blink = points(beacons, beaconMat);
    blink.onBeforeRender = () => {
      beaconMat.opacity = (performance.now() / 1000 / BLINK) % 1 < 0.5 ? 1 : 0;
    };
    this.group.add(blink);
    this.group.visible = false;
  }

  /** `px` is buffer pixels per logical pixel (1 in retro mode, about 6 sharp). */
  setPixel(px: number) {
    // half a logical pixel for a window, three quarters for a lamp: one pixel each in retro mode
    this.small.value = Math.max(1, Math.round(px * 0.5));
    this.large.value = Math.max(1, Math.round(px * 0.75));
  }
}
