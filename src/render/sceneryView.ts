// three.js side of the countryside: grass, fields and woods. There are thousands of small
// objects, so everything is merged or instanced: a handful of draw calls in all. The villages
// and towns are built in buildingModels.ts.

import { REGION } from '../sim/region';
import * as THREE from 'three';
import { PAL } from './palette';
import type { Patch } from '../sim/scenery';
import { TREE_H, terrainHeight, woodsOf, type World } from '../sim/terrain';
import { rng } from '../sim/math';
import { drapeGeometry } from './drape';
import { flirAware, tiledInstances, type GroundLayers, type TreeAt } from './tiles';

const UP = new THREE.Vector3(0, 1, 0);

function geometry(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const lambert = (color: string) => new THREE.MeshLambertMaterial({ color, flatShading: true, side: THREE.DoubleSide });

/** Flat patches, one mesh per colour, drawn without depth like the rest of the ground (RUGGED: laid over it, with the other ground layers). */
function addPatches(scene: THREE.Scene, world: World, ground: GroundLayers, patches: Patch[], colours: readonly string[], order: number) {
  colours.forEach((colour, i) => {
    const pos: number[] = [];
    for (const p of patches) {
      if (p.colour !== i) continue;
      const [a, b, c, d] = p.corners;
      for (const [x, z] of [a, b, c, a, c, d]) pos.push(x, 0, z);
    }
    if (!pos.length) return;
    if (world.heights) {
      ground.add(drapeGeometry(geometry(pos), world), colour, order);
      return;
    }
    const mesh = new THREE.Mesh(geometry(pos), new THREE.MeshBasicMaterial({ color: colour, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    scene.add(mesh);
  });
}

/** Trees per wooded cell: enough that a wood reads as a wood, not a scatter. */
const TREES_PER_CELL = 14;

/** A conifer: one cone over a 1 x 1 footprint, 1 high. */
function coneGeometry(): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(1, 1, 6);
  cone.translate(0, 0.5, 0);
  return cone;
}

/** A date palm in the same 1 x 1 x 1 box: a thin trunk and a flat, drooping crown on top. */
function palmGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.08, 0.12, 0.8, 5);
  trunk.translate(0, 0.4, 0);
  const crown = new THREE.ConeGeometry(1, 0.3, 7);
  // point up: the fronds fall away from the top
  crown.translate(0, 0.85, 0);
  const geo = new THREE.BufferGeometry();
  const a = trunk.toNonIndexed(), b = crown.toNonIndexed();
  const pos = [...a.getAttribute('position').array, ...b.getAttribute('position').array];
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * A broadleaf jungle crown in the same box: wide and lumpy, its base hidden in the canopy, so no
 * trunk (it would never be seen, and the jungle has hundreds of thousands of trees).
 */
function canopyGeometry(): THREE.BufferGeometry {
  const crown = new THREE.IcosahedronGeometry(1, 0);
  crown.scale(1, 0.45, 1);
  crown.translate(0, 0.55, 0);
  return crown;
}

/**
 * Woods: a dark floor laid over each wooded cell and flat-shaded trees on it. On RUGGED in every
 * region; on CLASSIC in the jungle and highland regions.
 */
function addForest(scene: THREE.Scene, world: World, ground: GroundLayers) {
  const f = woodsOf(world);
  if (!f?.forest) return;
  const rand = rng(world.seed * 61 + 5);
  const floor: number[] = [];
  const trees: TreeAt[] = [];
  const colours = [PAL.treeA, PAL.treeB, PAL.treeC].map((c) => new THREE.Color(c));
  // jungle canopy is closed: fewer, wider crowns cover more ground for far fewer triangles
  const jungle = REGION.land === 'jungle' || REGION.land === 'highland';
  const perCell = jungle ? 5 : TREES_PER_CELL;
  const q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  for (let j = 0; j < f.n; j++) {
    for (let i = 0; i < f.n; i++) {
      if (!f.forest[j * f.n + i]) continue;
      const x1 = f.x0 + i * f.cell, z1 = f.z0 + j * f.cell, x2 = x1 + f.cell, z2 = z1 + f.cell;
      floor.push(x1, 0, z1, x1, 0, z2, x2, 0, z2, x1, 0, z1, x2, 0, z2, x2, 0, z1);
      for (let k = 0; k < perCell; k++) {
        const r = jungle ? 9 + rand() * 5 : 4.5 + rand() * 2.5;
        const x = x1 + r + rand() * (f.cell - 2 * r), z = z1 + r + rand() * (f.cell - 2 * r);
        const hgt = TREE_H * (0.8 + rand() * 0.3);
        // sunk a little so a tree on a slope never floats
        const colour = colours[Math.floor(rand() * colours.length)];
        const matrix = new THREE.Matrix4().compose(p.set(x, terrainHeight(world, x, z) - 1, z), q.setFromAxisAngle(UP, rand() * Math.PI), s.set(r, hgt + 1, r));
        trees.push({ matrix, color: colour });
      }
    }
  }
  if (!floor.length) return;
  ground.add(drapeGeometry(geometry(floor), world), PAL.forestFloor, -84);
  // one mesh per tile, so woods out of view are skipped
  const shape = REGION.land === 'desert' ? palmGeometry() : REGION.land === 'jungle' || REGION.land === 'highland' ? canopyGeometry() : coneGeometry();
  tiledInstances(scene, shape, flirAware(lambert('#ffffff')), trees);
}

export function addSceneryMeshes(scene: THREE.Scene, world: World, ground: GroundLayers) {
  const s = world.scenery;
  addPatches(scene, world, ground, s.tufts, [PAL.grassDark, PAL.grassLight], -95);
  addPatches(scene, world, ground, s.parcels, [PAL.wheat, PAL.ploughed, PAL.rape, PAL.fieldA, PAL.fieldB], -88);
  addPatches(scene, world, ground, s.rows, [PAL.furrowDark, PAL.furrowLight], -86);
  addForest(scene, world, ground);
}
