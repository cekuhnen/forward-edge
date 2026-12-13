/**
 * Searchlights at the enemy's dug-in positions by night: one to a group, on its first bunker, or
 * failing that on a towed 57 mm gun. Quiet, the beam sweeps slowly and low across the approaches
 * towards our lines, lighting a patch of ground where it touches. Once the group is alerted, or its
 * guns have you in their sights, it lifts and searches the sky towards you, swinging past you. Destroy the unit and its light goes out.
 *
 * Only a look: the lights spot nothing (the enemy's eyes are its own, in the sim). Shown in the
 * night look only: by day it would not show, and the infrared pictures see heat, not light.
 */
import * as THREE from 'three';
import type { Combat } from '../sim/combat';
import { terrainHeight, type World } from '../sim/terrain';
import type { Unit } from '../sim/units';
import type { GroundFlashes } from './groundFlash';

/** How far a beam reaches, metres, its radius out there, and the lamp's height over the unit. */
const REACH = 900;
const SPREAD = 30;
const LAMP_UP = 3;
/** The beam's light near the lamp (it fades to nothing at the far end), and where it falls on the ground. */
const BEAM = new THREE.Color('#8a96a8');
const SPOT = new THREE.Color('#c8d4e4');
/** How fast a beam swings to where it is wanted, rad/s. */
const SLEW = 0.6;
/** The lamp's least radius per metre of distance, so far off it stays a point of light. */
const LAMP_SIZE = 0.0025;

interface Light {
  unit: Unit;
  /** Its group's units, by index in the combat's units (their threat states say who sees you). */
  members: number[];
  /** Where it points now, radians: bearing (0 = -z, the enemy's side looking north) and elevation. */
  az: number;
  el: number;
  /** Its own pace, so no two sweep together. */
  seed: number;
  beam: THREE.Mesh;
  lamp: THREE.Mesh;
}

export class Searchlights {
  readonly group = new THREE.Group();
  private lights: Light[] = [];
  private beamGeo: THREE.BufferGeometry;
  private beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  private lampGeo = new THREE.IcosahedronGeometry(1, 1);
  private lampMat = new THREE.MeshBasicMaterial({ color: '#f4f8ff', fog: false });

  constructor(private world?: World) {
    this.beamMat.userData.glow = this.lampMat.userData.glow = true;
    // an open cone, its tip at the lamp and its mouth 1 along +z: bright at the lamp, fading out
    const g = new THREE.ConeGeometry(1, 1, 18, 10, true);
    g.translate(0, -0.5, 0);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const k = (1 - pos.getZ(i)) ** 1.2;
      col[i * 3] = BEAM.r * k;
      col[i * 3 + 1] = BEAM.g * k;
      col[i * 3 + 2] = BEAM.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.beamGeo = g;
    this.group.visible = false;
  }

  /** A new flight: a light at each dug-in group. */
  reset(units: Unit[]) {
    for (const l of this.lights) this.group.remove(l.beam, l.lamp);
    this.lights = [];
    const groups = new Map<number, Unit[]>();
    const index = new Map<Unit, number>();
    units.forEach((u, i) => {
      index.set(u, i);
      if (!u.enemy || u.post || u.convoy || u.hunted || u.air) return;
      groups.set(u.group, [...(groups.get(u.group) ?? []), u]);
    });
    for (const list of groups.values()) {
      const unit = list.find((u) => u.kind === 'bunker') ?? list.find((u) => u.kind === 's60');
      if (!unit) continue;
      const beam = new THREE.Mesh(this.beamGeo, this.beamMat);
      const lamp = new THREE.Mesh(this.lampGeo, this.lampMat);
      beam.frustumCulled = false;
      this.group.add(beam, lamp);
      const seed = (unit.id * 0.618) % 1;
      this.lights.push({ unit, members: list.map((u) => index.get(u)!), az: Math.PI + (seed - 0.5), el: 0.02, seed, beam, lamp });
    }
  }

  /**
   * Point the beams this frame: `own` is your helicopter, `eye` the camera. Where a beam touches
   * the ground it lights a patch (the ground flashes' pools).
   */
  update(c: Combat, own: { x: number; y: number; z: number } | null, eye: THREE.Vector3, night: boolean, dt: number, gf: GroundFlashes) {
    this.group.visible = night;
    if (!night) return;
    const dir = new THREE.Vector3();
    const at = new THREE.Vector3();
    for (const l of this.lights) {
      const u = l.unit;
      const on = u.alive;
      l.beam.visible = l.lamp.visible = on;
      if (!on) continue;
      at.set(u.x, u.y + LAMP_UP, u.z);
      const t = c.time * (0.8 + 0.4 * l.seed) + l.seed * 40;
      // our lines lie south (+z) of theirs: a quiet light sweeps that way
      let az = Math.PI + 1.1 * Math.sin(t * 0.13);
      // low over the ground, now and then dipping to touch it
      let el = 0.06 + 0.07 * Math.sin(t * 0.31 + 1);
      const hunting = (c.alerted[u.group] ?? 0) > c.time || l.members.some((i) => c.threats[i]?.seen || (c.threats[i]?.track ?? 0) > 0);
      if (hunting) {
        // alerted: up into the sky towards you, swinging past you as it searches
        if (own) {
          const dx = own.x - at.x, dz = own.z - at.z;
          az = Math.atan2(dx, -dz) + 0.45 * Math.sin(t * 0.5);
          el = clampEl(Math.atan2(own.y - at.y, Math.hypot(dx, dz)) + 0.15 * Math.sin(t * 0.37)) + 0.08;
        } else {
          az = t * 0.25;
          el = 0.6 + 0.3 * Math.sin(t * 0.4);
        }
      }
      l.az += clampTurn(wrap(az - l.az), SLEW * dt);
      l.el += clampTurn(el - l.el, SLEW * dt);
      dir.set(Math.sin(l.az) * Math.cos(l.el), Math.sin(l.el), -Math.cos(l.az) * Math.cos(l.el));
      // the beam stops where it meets the ground
      let reach = REACH;
      if (this.world && dir.y < 0.3) {
        for (let s = 15; s < REACH; s += 15) {
          const x = at.x + dir.x * s, y = at.y + dir.y * s, z = at.z + dir.z * s;
          const g = terrainHeight(this.world, x, z);
          if (y <= g) {
            reach = s;
            gf.flash(x, g + 1, z, 0.55 * (1 - s / REACH) + 0.15, SPREAD * (0.5 + s / REACH), c.time, 0, SPOT);
            break;
          }
        }
      }
      l.beam.position.copy(at);
      l.beam.lookAt(at.x + dir.x, at.y + dir.y, at.z + dir.z);
      const r = SPREAD * (reach / REACH);
      l.beam.scale.set(Math.max(0.3, r), Math.max(0.3, r), reach);
      l.lamp.position.copy(at);
      l.lamp.scale.setScalar(Math.max(0.5, eye.distanceTo(at) * LAMP_SIZE));
    }
  }
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clampTurn = (d: number, most: number) => Math.max(-most, Math.min(most, d));
const clampEl = (e: number) => Math.max(0.05, Math.min(1.3, e));
