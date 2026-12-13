/**
 * Splashes: rounds, rockets and shells striking a river throw up water instead of dust. A white
 * column of spray shoots up and falls back, and droplets fly out round it and drop into the
 * water. Its size goes with what struck: a spout for a cannon round, a tall column for a shell.
 * Far off it keeps a least size on screen, so a burst walking across a river still shows.
 *
 * Spray is cold: the infrared camera does not see it (it is in the combat view's effects group).
 * By night it is a faint grey shape in the moonlight.
 */
import * as THREE from 'three';

/** Seconds a splash of size 1 lasts (bigger ones hang a little longer), and at most how many at once. */
const LIFE = 0.9;
const MAX_SPLASHES = 80;
/** Droplets thrown out round the column. */
const DROPS = 6;
const G = 9.8;
const SPRAY = new THREE.Color('#e6eef2');
/** The least width of the column per metre of distance, so far splashes still show. */
const MIN_WIDTH = 0.003;

interface Splash {
  x: number;
  y: number;
  z: number;
  /** Column height, metres: about 3 for a cannon round, 25 for a shell. */
  h: number;
  at: number;
  seed: number;
}

export class Splashes {
  private list: Splash[] = [];
  private meshes: THREE.Mesh[] = [];
  private geo = new THREE.IcosahedronGeometry(1, 0);
  private colour = new THREE.Color();

  constructor(private parent: THREE.Object3D) {}

  /** Water thrown up at (x, y, z), the surface, by a strike that raises a column `h` metres high. */
  add(x: number, y: number, z: number, h: number, now: number) {
    if (this.list.length >= MAX_SPLASHES) this.list.shift();
    this.list.push({ x, y, z, h, at: now, seed: Math.random() });
  }

  clear() {
    this.list = [];
  }

  update(look: string, now: number, eye: THREE.Vector3) {
    const life = (s: Splash) => LIFE * (0.8 + Math.sqrt(s.h) * 0.2);
    this.list = this.list.filter((s) => now - s.at < life(s));
    this.colour.copy(SPRAY);
    if (look !== 'day') this.colour.multiplyScalar(0.12);
    let n = 0;
    const next = () => {
      let m = this.meshes[n];
      if (!m) {
        m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
        (m.material as THREE.MeshBasicMaterial).userData.glow = true;
        this.meshes.push(m);
        this.parent.add(m);
      }
      n++;
      m.visible = true;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.copy(this.colour);
      return m;
    };
    for (const s of this.list) {
      const t = (now - s.at) / life(s);
      const far = Math.max(1, (Math.hypot(eye.x - s.x, eye.y - s.y, eye.z - s.z) * MIN_WIDTH) / (s.h * 0.12));
      // the column: up fast, then slumping back as it spreads
      const rise = Math.sin(Math.min(1, t * 1.4) * Math.PI);
      const height = s.h * Math.max(0.05, rise) * far;
      const width = s.h * (0.12 + 0.12 * t) * far;
      for (let k = 0; k < 3; k++) {
        const m = next();
        const f = (k + 0.5) / 3;
        m.scale.set(width * (1.2 - f * 0.5), height / 3, width * (1.2 - f * 0.5));
        m.position.set(s.x, s.y + height * f, s.z);
        m.rotation.set(s.seed * 7 + k, s.seed * 3, 0);
        (m.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - t) ** 1.2;
      }
      // droplets: thrown out and up, falling back into the water
      const v = Math.sqrt(2 * G * s.h) * 0.6;
      const age = now - s.at;
      for (let k = 0; k < DROPS; k++) {
        const a = s.seed * 6.28 + (k / DROPS) * Math.PI * 2;
        const out = v * 0.45 * age * far;
        const up = Math.max(0, v * 0.8 * age - 0.5 * G * age * age) * far;
        const m = next();
        m.scale.setScalar(Math.max(0.15, s.h * 0.05) * far);
        m.position.set(s.x + Math.cos(a) * out, s.y + up, s.z + Math.sin(a) * out);
        (m.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - t);
      }
      // the white water left spreading on the surface
      const ring = next();
      const r = s.h * (0.3 + 0.5 * Math.sqrt(t)) * far;
      ring.scale.set(r, 0.15, r);
      ring.position.set(s.x, s.y + 0.1, s.z);
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - t);
    }
    for (let i = n; i < this.meshes.length; i++) this.meshes[i].visible = false;
  }
}
