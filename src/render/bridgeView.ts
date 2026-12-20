// RUGGED road bridges over the rivers (terrain.ts Bridge): a concrete deck from bank top to bank
// top with low parapets, a pier in the river for a wide one, and abutments that hide the banks
// under the deck. The deck's top is the road's colour: it is the road there (the road laid on the
// ground is drawn under it). A span down (PLAN.md 24.2, sim/bridges.ts) leaves a gap in the deck
// and its slab lies in the river below, one end on the bottom, the other still on its pier.

import * as THREE from 'three';
import { PAL } from './palette';
import { flirAware } from './tiles';
import { pontoonBounds, spanBounds, spanCount, terrainHeight, type Bridge, type World } from '../sim/terrain';

/** The deck slab's depth under its top, metres. */
const DECK_DEPTH = 1.1;
/** Parapets: height over the deck and thickness, metres. */
const PARAPET_H = 0.9;
const PARAPET_T = 0.4;
/** A pier's thickness along the road, metres. */
const PIER_T = 1.4;
/** A fallen slab: its low end this far under the water, its high end this far under where the deck was, metres. */
const SLAB_SUNK = 0.7;
const SLAB_HANG = 1.6;
/** On the infrared picture: the concrete's green, as a share of what its colour would give. */
const FLIR_COOL = 0.7;
/** How far below the water the piers and abutments reach (out of sight), metres. */
const FOOTING = 1.5;

const CONCRETE = new THREE.Color('#b4afa4');
/** Baked shading: the sides along the road (the left one a touch lighter), the ends, the underside. */
const SHADE_SIDE = 0.72;
const SHADE_END = 0.62;
const SHADE_UNDER = 0.45;
const PIER = new THREE.Color('#99948a');
/** A pontoon (PLAN.md 24.4): olive-drab floats in sections, a darker deck, ramps to each bank. */
const FLOAT = new THREE.Color('#5f6538');
const FLOAT_DECK = new THREE.Color('#4b4f33');
const FLOAT_SECTION = 6.5;
const FLOAT_GAP = 0.35;
const FLOAT_DEPTH = 0.9;
const RAMP = 9;
const RAMP_STEP = 1.5;
/** Over the bank: the river's bank is drawn pulled toward the eye (riverView.ts), so a ramp lies a little proud of it. */
const RAMP_LIFT = 0.6;

/** All the bridges in one mesh (there are only a handful), built again when a span falls. */
export class BridgeView {
  private mesh: THREE.Mesh | null = null;
  /** The spans down when the mesh was built. */
  private down = '';

  constructor(
    private scene: THREE.Scene,
    private world: World,
  ) {
    this.update();
  }

  /** Each frame: rebuilt only when the spans down have changed. */
  update() {
    const list = this.world.bridges ?? [];
    if (!list.length) return;
    const down = list.map((b) => (b.fallen ?? []).join(',') + (b.pontoon ? 'p' : '')).join('|');
    if (this.mesh && down === this.down) return;
    this.down = down;
    const pos: number[] = [], col: number[] = [];
    const road = new THREE.Color(PAL.road);
    for (const b of list) bridge(b, pos, col, road, (x, z) => terrainHeight(this.world, x, z));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // flat faces: each triangle its own normal
    g.computeVertexNormals();
    g.computeBoundingSphere();
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = g;
    } else {
      this.mesh = new THREE.Mesh(g, flirAware(bridgeMaterial()));
      this.scene.add(this.mesh);
    }
  }
}

/**
 * One bridge in its own frame: u along the road, v across it (to the road's left, as deckAt in
 * terrain.ts has it), heights in world metres.
 */
function bridge(b: Bridge, pos: number[], col: number[], road: THREE.Color, ground: (x: number, z: number) => number) {
  const at = (u: number, v: number): [number, number] => [b.x + b.ux * u - b.uz * v, b.z + b.uz * u + b.ux * v];
  const deck = (u: number) => b.ya + ((b.yb - b.ya) * (u / b.half + 1)) / 2;
  /**
   * A block from u0 to u1 and v0 to v1, its bottom and top given as heights at u0 and u1 (so a
   * block under the sloping deck follows it). The top in `topColour`, the rest in `colour`.
   */
  const block = (u0: number, u1: number, v0: number, v1: number, bot: [number, number], top: [number, number], colour: THREE.Color, topColour = colour) => {
    const p = (u: number, v: number, y: number) => {
      const [x, z] = at(u, v);
      return [x, y, z] as const;
    };
    // corners: bottom 0-3, top 4-7, going u0v0, u1v0, u1v1, u0v1
    const c = [
      p(u0, v0, bot[0]), p(u1, v0, bot[1]), p(u1, v1, bot[1]), p(u0, v1, bot[0]),
      p(u0, v0, top[0]), p(u1, v0, top[1]), p(u1, v1, top[1]), p(u0, v1, top[0]),
    ];
    const quad = (a: number, bb: number, cc: number, d: number, colour: THREE.Color, shade: number) => {
      for (const k of [a, bb, cc, a, cc, d]) {
        pos.push(...c[k]);
        col.push(colour.r * shade, colour.g * shade, colour.b * shade);
      }
    };
    // wound so each face looks out (v is to the left of u, y up); shaded by which way it faces,
    // as the terrain's hillshade is, so the concrete reads as a solid
    quad(4, 7, 6, 5, topColour, 1);
    quad(0, 1, 2, 3, colour, SHADE_UNDER);
    quad(0, 4, 5, 1, colour, SHADE_SIDE);
    quad(1, 5, 6, 2, colour, SHADE_END);
    quad(2, 6, 7, 3, colour, SHADE_SIDE * 1.12);
    quad(3, 7, 4, 0, colour, SHADE_END);
  };
  const h = b.half, s = b.side;
  // the deck in the stretches still standing, between the spans down
  const fallen = (b.fallen ?? []).map((k) => spanBounds(b, k)).sort((p, q) => p[0] - q[0]);
  const stretches: [number, number][] = [];
  let from = -h;
  for (const [u0, u1] of fallen) {
    if (u0 > from) stretches.push([from, u0]);
    from = u1;
  }
  if (from < h) stretches.push([from, h]);
  for (const [u0, u1] of stretches) {
    const top: [number, number] = [deck(u0), deck(u1)];
    const under: [number, number] = [top[0] - DECK_DEPTH, top[1] - DECK_DEPTH];
    // the deck, its top the road
    block(u0, u1, -s, s, under, top, CONCRETE, road);
    // parapets along both sides
    const rail: [number, number] = [top[0] + PARAPET_H, top[1] + PARAPET_H];
    block(u0, u1, s - PARAPET_T, s, top, rail, CONCRETE);
    block(u0, u1, -s, -s + PARAPET_T, top, rail, CONCRETE);
  }
  // a fallen span's slab: broken off at both ends, one end on the river's bottom, the other
  // still hanging from its pier or abutment (the end nearer the bank, so it leans out from it)
  for (const k of b.fallen ?? []) {
    const [u0, u1] = spanBounds(b, k);
    const a = u0 + 0.5, c = u1 - 0.5;
    const lowAtStart = (u0 + u1) / 2 >= 0;
    const sunk = b.water - SLAB_SUNK;
    const top: [number, number] = lowAtStart ? [sunk, deck(c) - SLAB_HANG] : [deck(a) - SLAB_HANG, sunk];
    const under: [number, number] = [top[0] - DECK_DEPTH, top[1] - DECK_DEPTH];
    const wet = road.clone().multiplyScalar(0.8);
    block(a, c, -s + 0.3, s - 0.3, under, top, CONCRETE, wet);
    const rail: [number, number] = [top[0] + PARAPET_H, top[1] + PARAPET_H];
    block(a, c, s - 0.3 - PARAPET_T, s - 0.3, top, rail, CONCRETE);
  }
  // abutments: from the water's edge back into each bank, under the deck
  const foot = b.water - FOOTING;
  const inset = s - 0.6;
  for (const sign of [-1, 1]) {
    const u0 = sign * (b.wet - 0.5), u1 = sign * (h - 2);
    const [a, c] = sign < 0 ? [u1, u0] : [u0, u1];
    block(a, c, -inset, inset, [foot, foot], [deck(a) - DECK_DEPTH, deck(c) - DECK_DEPTH], PIER);
  }
  // piers in the water, evenly between the abutments
  for (let k = 1; k < spanCount(b); k++) {
    const u = spanBounds(b, k)[0];
    const u0 = u - PIER_T / 2, u1 = u + PIER_T / 2;
    block(u0, u1, -inset, inset, [foot, foot], [deck(u0) - DECK_DEPTH, deck(u1) - DECK_DEPTH], PIER);
  }
  // a pontoon beside it: floats in sections across the water, a ramp up onto each bank
  if (b.pontoon) {
    const p = pontoonBounds(b);
    const n = Math.max(2, Math.round((p.u1 - p.u0) / FLOAT_SECTION));
    const len = (p.u1 - p.u0) / n;
    for (let k = 0; k < n; k++) {
      const a = p.u0 + k * len + FLOAT_GAP / 2, c = a + len - FLOAT_GAP;
      block(a, c, p.v0, p.v1, [p.top - FLOAT_DEPTH, p.top - FLOAT_DEPTH], [p.top, p.top], FLOAT, FLOAT_DECK);
    }
    // the ramps lie on the bank, in short pieces that follow it up from the water
    const vm = (p.v0 + p.v1) / 2;
    const lay = (u: number) => {
      const [x, z] = at(u, vm);
      return Math.max(p.top, ground(x, z) + RAMP_LIFT);
    };
    for (const sign of [-1, 1]) {
      const edge = sign < 0 ? p.u0 : p.u1;
      for (let k = 0; k < RAMP / RAMP_STEP; k++) {
        const u0 = edge + sign * k * RAMP_STEP, u1 = u0 + sign * RAMP_STEP;
        const [a, c] = sign < 0 ? [u1, u0] : [u0, u1];
        const tops: [number, number] = [lay(a), lay(c)];
        block(a, c, p.v0 + 0.4, p.v1 - 0.4, [tops[0] - 0.3, tops[1] - 0.3], tops, FLOAT, FLOAT_DECK);
      }
    }
  }
}

/**
 * Lit like the terrain, and pulled toward the eye a little more than the layers laid on the
 * ground (drape.ts) and the risen water far off (riverView.ts), so the deck stays on top of the
 * road and the river it carries. Wrapped in flirAware (tiles.ts), whose infrared mapping runs
 * before the cooling here.
 */
function bridgeMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      {
        float d = length(mvPosition.xyz);
        gl_Position = projectionMatrix * vec4(mvPosition.xyz * max(0.0, (d - 0.3 - 0.0045 * d) / d), 1.0);
      }`,
    );
    // on the infrared picture (tiles.ts maps colour to green first) concrete has cooled: darker
    // than the river under it, which holds the day's heat
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      if (uFlir > 0.5) diffuseColor.rgb *= ${FLIR_COOL.toFixed(2)};`,
    );
  };
  m.customProgramCacheKey = () => 'bridge';
  return m;
}
