/**
 * Vehicle lights by night: while a vehicle drives it shows two headlamps, a pale pool of light on
 * the ground ahead and two red tail lights. Parked vehicles are dark. The enemy drives with lights
 * until its group is on the alert (it has seen you or been hit), then blacks out.
 *
 * Shown only in the night look: the infrared pictures see the engines' heat, not the lamps.
 */
import * as THREE from 'three';
import type { Combat } from '../sim/combat';
import { terrainHeight, type World } from '../sim/terrain';
import type { Unit, UnitKind } from '../sim/units';
import { LIGHT_PX, lightMaterial } from './nightLights';
import { unitModel } from './unitModels';

/** The kinds that drive and carry lamps: not troops, bunkers, the towed gun or helicopters. */
const VEHICLES = new Set<UnitKind>(['tank', 'bmp', 'btr', 'zsu', 'sa9', 'truck', 'vulcan', 'm1', 'm2', 'm113', 'm35', 'm109', 'hmmwv', 'm551']);
/** Faster than this, metres a second, a vehicle counts as driving. */
const DRIVING = 0.8;
/** Seconds the lamps stay on after it stops (a halt in a column, a turn). */
const LINGER = 3;
/** The pool of light: how far ahead it reaches, metres, and how wide it is there. */
const BEAM_LENGTH = 30;
const BEAM_WIDTH = 13;
/** Its brightness at the lamps (added to the ground), fading to nothing at its far end. */
const BEAM = new THREE.Color('#463f2c');

const HEAD = new THREE.Color('#fff2d0');
const TAIL = new THREE.Color('#ff2410');

/** Where a kind's lamps sit, in the model's frame (nose to -z): half width apart, height, front and back. */
interface Lamps {
  x: number;
  y: number;
  front: number;
  back: number;
}
const lampsOf = new Map<UnitKind, Lamps>();
function lamps(kind: UnitKind): Lamps {
  let l = lampsOf.get(kind);
  if (!l) {
    // the hull at lamp height, so a tank's gun reaching out over the front does not count
    const m = unitModel(kind);
    m.updateMatrixWorld(true);
    let front = 0, back = 0, side = 0;
    const v = new THREE.Vector3();
    m.traverse((o) => {
      const pos = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry.attributes.position : null;
      if (!pos || !o.visible) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (v.y < 0.3 || v.y > 1.6) continue;
        front = Math.min(front, v.z);
        back = Math.max(back, v.z);
        side = Math.max(side, Math.abs(v.x));
      }
    });
    l = { x: Math.max(0.5, side * 0.65), y: 1, front: front - 0.12, back: back + 0.12 };
    lampsOf.set(kind, l);
  }
  return l;
}

/** A buffer of `n` points or vertices, drawn up to the count used. */
function buffer(n: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setDrawRange(0, 0);
  return g;
}

class Writer {
  n = 0;
  constructor(readonly g: THREE.BufferGeometry) {}
  put(x: number, y: number, z: number, c: THREE.Color, k = 1) {
    const p = this.g.attributes.position.array as Float32Array;
    const col = this.g.attributes.color.array as Float32Array;
    const i = this.n++ * 3;
    p[i] = x; p[i + 1] = y; p[i + 2] = z;
    col[i] = c.r * k; col[i + 1] = c.g * k; col[i + 2] = c.b * k;
  }
  done() {
    this.g.setDrawRange(0, this.n);
    this.g.attributes.position.needsUpdate = true;
    this.g.attributes.color.needsUpdate = true;
  }
}

export class Headlights {
  readonly group = new THREE.Group();
  private heads: THREE.Points;
  private tails: THREE.Points;
  private beams: THREE.Mesh;
  /** Where each unit was last frame, and when it last drove. */
  private prev: { x: number; z: number; moved: number }[] = [];
  private at = 0;

  constructor(private world?: World) {
    this.heads = new THREE.Points(buffer(0), lightMaterial(0.9, LIGHT_PX.large));
    this.tails = new THREE.Points(buffer(0), lightMaterial(0.35, LIGHT_PX.small));
    // added to what is behind it: black at the far end adds nothing, so the pool fades out
    const beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    beamMat.userData.glow = true;
    this.beams = new THREE.Mesh(buffer(0), beamMat);
    for (const o of [this.heads, this.tails, this.beams]) {
      o.frustumCulled = false;
      this.group.add(o);
    }
  }

  /** A new set of units (a new flight): room for all their lights, nobody driving yet. */
  reset(units: Unit[]) {
    const n = units.length;
    for (const [o, per] of [[this.heads, 2], [this.tails, 2], [this.beams, 6]] as const) {
      o.geometry.dispose();
      o.geometry = buffer(n * per);
    }
    this.prev = units.map((u) => ({ x: u.x, z: u.z, moved: -99 }));
  }

  /** Light the vehicles that are driving; `on` only in the night look. */
  update(c: Combat, on: boolean) {
    const dt = c.time - this.at;
    this.at = c.time;
    const heads = new Writer(this.heads.geometry);
    const tails = new Writer(this.tails.geometry);
    const beams = new Writer(this.beams.geometry);
    c.units.forEach((u, i) => {
      const p = this.prev[i];
      if (!p) return;
      if (dt > 0 && dt < 1 && Math.hypot(u.x - p.x, u.z - p.z) > DRIVING * dt) p.moved = c.time;
      p.x = u.x;
      p.z = u.z;
      if (!on || !u.alive || u.air || !VEHICLES.has(u.kind) || c.time - p.moved > LINGER) return;
      // the enemy blacks out once it knows you are about
      if (u.enemy && (c.alerted[u.group] ?? -99) > c.time) return;
      const l = lamps(u.kind);
      // the model's frame: -z is the nose, turned by the heading
      const fx = Math.sin(u.heading), fz = -Math.cos(u.heading);
      const rx = -fz, rz = fx;
      const at = (side: number, along: number, y: number): [number, number, number] => [u.x + rx * side - fx * along, u.y + y, u.z + rz * side - fz * along];
      for (const s of [-l.x, l.x]) {
        heads.put(...at(s, l.front, l.y), HEAD);
        tails.put(...at(s * 0.9, l.back, l.y), TAIL);
      }
      // the pool: from under the lamps out ahead, widening, on the ground
      const ground = (x: number, z: number) => (this.world ? terrainHeight(this.world, x, z) : u.y) + 0.3;
      const nl = at(-l.x, l.front, 0), nr = at(l.x, l.front, 0);
      const fl = at(-BEAM_WIDTH / 2, l.front - BEAM_LENGTH, 0), fr = at(BEAM_WIDTH / 2, l.front - BEAM_LENGTH, 0);
      nl[1] = nr[1] = u.y + 0.3;
      fl[1] = ground(fl[0], fl[2]);
      fr[1] = ground(fr[0], fr[2]);
      beams.put(...nl, BEAM);
      beams.put(...fl, BEAM, 0);
      beams.put(...nr, BEAM);
      beams.put(...nr, BEAM);
      beams.put(...fl, BEAM, 0);
      beams.put(...fr, BEAM, 0);
    });
    heads.done();
    tails.done();
    beams.done();
  }
}
