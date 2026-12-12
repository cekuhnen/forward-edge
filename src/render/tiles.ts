// The big RUGGED world in tiles, so three.js can skip what is out of view. The terrain is cut
// into one mesh per tile; the ground layers laid over it (fields, roads, rivers, crops, wood
// floors) are merged per tile into one mesh each, in their draw order; trees are instanced
// per tile. A tile is two grid squares across on the default sector.

import * as THREE from 'three';
import { drapeMaterial } from './drape';
import { FLIR_TONE } from './palette';

/** Side of one tile, metres. */
export const TILE = 4800;

export const tileOf = (x: number, z: number) => `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;

/**
 * A material that takes its colours per vertex or per instance, with the infrared look done in
 * the shader: the usual "luminance to green" applied to each colour, rather than to the
 * material's one colour as tint() does for the rest. tint() flips the switch.
 */
export function flirAware<M extends THREE.Material>(m: M): M {
  const flir = { value: 0 };
  m.userData.flir = flir;
  const before = m.onBeforeCompile.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uFlir = flir;
    shader.uniforms.uFlirMid = FLIR_TONE.mid;
    shader.uniforms.uFlirGain = FLIR_TONE.gain;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform float uFlir;\nuniform float uFlirMid;\nuniform float uFlirGain;\nvoid main() {')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // same mapping as flirColor() in world.ts
        if (uFlir > 0.5) {
          float l = sqrt(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));
          l = clamp(uFlirMid + (l - uFlirMid) * uFlirGain, 0.0, 1.0);
          diffuseColor.rgb = vec3(0.02 + 0.10 * l, 0.05 + 0.32 * l, 0.03 + 0.12 * l);
        }`,
      );
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => key() + '+flir';
  return m;
}

/**
 * Cut a non-indexed geometry with positions (and colours, if it has them) into one piece per
 * tile, each triangle going to the tile its middle lies in.
 */
export function tileGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry[] {
  const p = geo.getAttribute('position');
  const c = geo.getAttribute('color');
  const buckets = new Map<string, { pos: number[]; col: number[] }>();
  for (let i = 0; i < p.count; i += 3) {
    const k = tileOf((p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3);
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = { pos: [], col: [] }));
    for (let v = i; v < i + 3; v++) {
      b.pos.push(p.getX(v), p.getY(v), p.getZ(v));
      if (c) b.col.push(c.getX(v), c.getY(v), c.getZ(v));
    }
  }
  geo.dispose();
  return [...buckets.values()].map((b) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    if (c) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  });
}

/**
 * Ground layers laid over the terrain, gathered and then merged per tile. The layers cover each
 * other in draw order; merged, they keep that order inside each tile's one draw.
 */
export class GroundLayers {
  private parts: { order: number; geo: THREE.BufferGeometry; color: THREE.Color }[] = [];

  /** A draped geometry (see drape.ts) in one colour, to draw at `order` among the layers. */
  add(geo: THREE.BufferGeometry, color: string, order: number) {
    this.parts.push({ order, geo, color: new THREE.Color(color) });
  }

  /** Merge into tiles and add them to the scene, drawn where the first layer would be. */
  build(scene: THREE.Scene) {
    if (!this.parts.length) return;
    // a stable sort keeps the layers of one order as they came
    const parts = this.parts.map((p, i) => ({ ...p, i })).sort((a, b) => a.order - b.order || a.i - b.i);
    const buckets = new Map<string, { pos: number[]; col: number[] }>();
    for (const { geo, color } of parts) {
      const p = geo.getAttribute('position');
      for (let i = 0; i < p.count; i += 3) {
        const k = tileOf((p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3);
        let b = buckets.get(k);
        if (!b) buckets.set(k, (b = { pos: [], col: [] }));
        for (let v = i; v < i + 3; v++) {
          b.pos.push(p.getX(v), p.getY(v), p.getZ(v));
          b.col.push(color.r, color.g, color.b);
        }
      }
      geo.dispose();
    }
    const { m } = drapeMaterial('#ffffff', 0);
    m.vertexColors = true;
    flirAware(m);
    for (const b of buckets.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, m);
      mesh.renderOrder = parts[0].order;
      scene.add(mesh);
    }
    this.parts = [];
  }
}

export interface TreeAt {
  matrix: THREE.Matrix4;
  color: THREE.Color;
}

/** Instanced trees, one mesh per tile, each tree in its own colour. */
export function tiledInstances(scene: THREE.Scene, geo: THREE.BufferGeometry, material: THREE.Material, list: TreeAt[]) {
  const buckets = new Map<string, TreeAt[]>();
  const at = new THREE.Vector3();
  for (const t of list) {
    at.setFromMatrixPosition(t.matrix);
    const k = tileOf(at.x, at.z);
    const b = buckets.get(k);
    if (b) b.push(t);
    else buckets.set(k, [t]);
  }
  for (const b of buckets.values()) {
    const mesh = new THREE.InstancedMesh(geo, material, b.length);
    b.forEach((t, i) => {
      mesh.setMatrixAt(i, t.matrix);
      mesh.setColorAt(i, t.color);
    });
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
}
