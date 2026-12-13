/**
 * Rotor wash: a helicopter low over the ground blows up a ring of dust that rolls outwards
 * under it, thicker the lower it hovers. Sand in the desert, dry earth elsewhere, a lighter spray
 * of leaves and grass over the jungle, and only a little off the concrete of a pad. Your own
 * helicopter does it too, so coming in to land you see the dust spread out as the ground comes up.
 *
 * Dust is cold: the infrared camera does not see it (it is in the combat view's effects group).
 * By night it is a faint shape in the moonlight.
 */
import * as THREE from 'three';
import { REGION } from '../sim/region';
import { terrainHeight, type World } from '../sim/terrain';

/** A helicopter whose rotor may raise dust: where it is, and how hard its rotor turns (0 to 1). */
export interface WashSource {
  x: number;
  y: number;
  z: number;
  rotor: number;
}

/** Below this height, metres, the wash reaches the ground; it is strongest at the ground. */
const WASH_HEIGHT = 30;
/** Puffs a second at full strength, how long each lives, and at most how many at once. */
const RATE = 36;
const LIFE = 2.6;
const MAX_PUFFS = 420;
/** Where a puff starts out from under the rotor, and how fast it rolls outwards, metres and m/s. */
const START_MIN = 3;
const START_SPREAD = 8;
const SPEED_MIN = 7;
const SPEED_SPREAD = 8;

/** The colour of the dust, and how much of it, by the land. */
const DUST: Record<string, [string, number]> = {
  desert: ['#cbb48c', 1.3],
  temperate: ['#a2967a', 0.9],
  highland: ['#a89a7e', 1],
  jungle: ['#8d9a72', 0.55],
};

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  at: number;
  /** Its thickness when made: how low the rotor was. */
  k: number;
  seed: number;
}

export class RotorWash {
  private puffs: Puff[] = [];
  private meshes: THREE.Mesh[] = [];
  private geo = new THREE.IcosahedronGeometry(1, 0);
  private colour = new THREE.Color();
  /** The fraction of a puff carried over to the next frame. */
  private owed = 0;

  constructor(private parent: THREE.Object3D, private world?: World) {}

  /** A new flight: the air is clear. */
  clear() {
    this.puffs = [];
  }

  /** Raise dust under the sources this frame, move it on, and draw it. */
  update(sources: WashSource[], look: string, now: number, dt: number) {
    const [hex, amount] = DUST[REGION.land] ?? DUST.temperate;
    const ground = (x: number, z: number) => (this.world ? terrainHeight(this.world, x, z) : 0);
    for (const s of sources) {
      if (s.rotor < 0.3) continue;
      const gy = ground(s.x, s.z);
      const h = s.y - gy;
      if (h > WASH_HEIGHT || h < -2) continue;
      // thickest close down, fading to nothing at the top of the wash
      let k = (1 - Math.max(0, h) / WASH_HEIGHT) ** 1.5 * Math.min(1, s.rotor) * amount;
      // the concrete of a pad holds little dust
      if (this.world?.bases.some((b) => Math.abs(s.x - b.x) < b.w / 2 && Math.abs(s.z - b.z) < b.l / 2)) k *= 0.35;
      this.owed += RATE * k * dt;
      for (; this.owed >= 1; this.owed--) {
        if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
        const a = Math.random() * Math.PI * 2;
        const r = START_MIN + Math.random() * START_SPREAD;
        const v = SPEED_MIN + Math.random() * SPEED_SPREAD;
        const x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r;
        this.puffs.push({ x, y: ground(x, z), z, vx: Math.cos(a) * v, vz: Math.sin(a) * v, at: now, k: Math.min(1, k), seed: Math.random() });
      }
    }
    this.puffs = this.puffs.filter((p) => now - p.at < LIFE);
    this.colour.set(hex);
    // by night only a faint shape in the moonlight
    if (look !== 'day') this.colour.multiplyScalar(0.1);
    let n = 0;
    for (const p of this.puffs) {
      const age = now - p.at;
      const t = age / LIFE;
      // it rolls out fast and slows as it spreads, lifting a little
      const out = (1 - Math.exp(-age * 1.6)) / 1.6;
      let m = this.meshes[n];
      if (!m) {
        m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
        (m.material as THREE.MeshBasicMaterial).userData.glow = true;
        this.meshes.push(m);
        this.parent.add(m);
      }
      n++;
      m.visible = true;
      const size = 1.2 + 4.5 * Math.sqrt(t) * (0.8 + 0.4 * p.seed);
      m.scale.set(size, size * 0.6, size);
      m.position.set(p.x + p.vx * out, p.y + size * 0.4 + age * 1.2, p.z + p.vz * out);
      m.rotation.set(p.seed * 5, p.seed * 9, 0);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.copy(this.colour);
      mat.opacity = 0.55 * p.k * Math.min(1, t * 6) * (1 - t) ** 1.4;
    }
    for (let i = n; i < this.meshes.length; i++) this.meshes[i].visible = false;
  }
}
