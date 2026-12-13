/**
 * Gunfire lighting the ground by night: every muzzle flash throws a brief warm pool of light on
 * the ground under it. The 23 mm flickers it on and off through a burst, each 57 mm shell and
 * tank round flares it once, the ground fight's rifles wink small pools along the line, and a
 * rocket or missile leaving its rail lights the ground for a moment; a flare lights it white as
 * it falls. Fired from high up it
 * barely reaches the ground, so a gun close to the ground lights it most.
 *
 * Drawn added to the ground, bright in the middle and fading to nothing at the edge; only in the
 * night look (by day it would not show, and the infrared pictures see heat, not light).
 */
import * as THREE from 'three';
import { terrainHeight, type World } from '../sim/terrain';

/** The colour of the light at full strength, in linear light: a warm orange-white. */
const FIRE = new THREE.Color('#ffb860');
/** Segments round a pool, and its two rings (the inner one lets it lie over bumps). */
const SEGMENTS = 12;
const MAX_POOLS = 96;
const VERTS_PER_POOL = SEGMENTS * 9;

interface Pool {
  x: number;
  y: number;
  z: number;
  /** Strength at the middle (0 to 1 or so) and radius on the ground, metres. */
  k: number;
  r: number;
  /** Combat time it lit, and seconds it takes to die away (0: this frame only). */
  at: number;
  life: number;
  /** Its colour, if not the warm light of fire. */
  colour?: THREE.Color;
}

/** How a flash's light reaches the ground from `h` metres up: full on the ground, a quarter at `r` up. */
const fromHeight = (h: number, r: number) => 1 / (1 + (Math.max(0, h) / r) ** 2 * 3);

export class GroundFlashes {
  readonly mesh: THREE.Mesh;
  private pools: Pool[] = [];
  private pos: Float32Array;
  private col: Float32Array;

  constructor(private world?: World) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_POOLS * VERTS_PER_POOL * 3);
    this.col = new Float32Array(MAX_POOLS * VERTS_PER_POOL * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    // added to what is under it: black at the edge adds nothing, so the pool fades out
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    m.userData.glow = true;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * A flash at (x, y, z): `k` its strength, `r` how far its light spreads on the ground, `life`
   * seconds it dies away over (0 for one frame, as a gun in a burst lights it frame by frame),
   * and its colour (the warm light of fire if not given).
   */
  flash(x: number, y: number, z: number, k: number, r: number, now: number, life = 0, colour?: THREE.Color) {
    if (this.pools.length >= MAX_POOLS) return;
    this.pools.push({ x, y, z, k, r, at: now, life, colour });
  }

  /** Lay this frame's pools on the ground, and let the spent ones go. */
  draw(now: number) {
    let n = 0;
    let light = FIRE;
    const put = (x: number, y: number, z: number, k: number) => {
      const i = n++ * 3;
      this.pos[i] = x; this.pos[i + 1] = y; this.pos[i + 2] = z;
      this.col[i] = light.r * k; this.col[i + 1] = light.g * k; this.col[i + 2] = light.b * k;
    };
    const ground = (x: number, z: number, y: number) => (this.world ? terrainHeight(this.world, x, z) : y) + 0.3;
    for (const p of this.pools) {
      const age = now - p.at;
      const fade = p.life > 0 ? Math.max(0, 1 - age / p.life) ** 2 : 1;
      const gy = ground(p.x, p.z, p.y - 2);
      // higher up, the light is spread wider and weaker
      const up = p.y - gy;
      const r = p.r * (1 + Math.max(0, up) / (p.r * 2));
      const k = p.k * fade * fromHeight(up, p.r);
      if (k < 0.01) continue;
      light = p.colour ?? FIRE;
      const ring = (a: number, f: number): [number, number, number] => {
        const x = p.x + Math.cos(a) * r * f, z = p.z + Math.sin(a) * r * f;
        return [x, ground(x, z, gy), z];
      };
      // strength falls off as the square of the distance, softened: 1 at the middle, 0.3 halfway, 0 at the edge
      const mid = 0.3 * k;
      for (let s = 0; s < SEGMENTS; s++) {
        const a0 = (s / SEGMENTS) * Math.PI * 2, a1 = ((s + 1) / SEGMENTS) * Math.PI * 2;
        const i0 = ring(a0, 0.45), i1 = ring(a1, 0.45), o0 = ring(a0, 1), o1 = ring(a1, 1);
        put(p.x, gy, p.z, k);
        put(...i0, mid);
        put(...i1, mid);
        put(...i0, mid);
        put(...o0, 0);
        put(...i1, mid);
        put(...i1, mid);
        put(...o0, 0);
        put(...o1, 0);
      }
    }
    this.pools = this.pools.filter((p) => p.life > 0 && now - p.at < p.life);
    const g = this.mesh.geometry;
    g.setDrawRange(0, n);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }

  /** A new flight: nothing alight. */
  clear() {
    this.pools = [];
  }
}
