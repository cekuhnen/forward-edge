// RUGGED road bridges over the rivers (terrain.ts Bridge): a concrete deck from bank top to bank
// top with low parapets, a pier in the river for a wide one, and abutments that hide the banks
// under the deck. The deck's top is the road's colour: it is the road there (the road laid on the
// ground is drawn under it).

import * as THREE from 'three';
import { PAL } from './palette';
import { flirAware } from './tiles';
import type { Bridge, World } from '../sim/terrain';

/** The deck slab's depth under its top, metres. */
const DECK_DEPTH = 1.1;
/** Parapets: height over the deck and thickness, metres. */
const PARAPET_H = 0.9;
const PARAPET_T = 0.4;
/** About this many metres of water per span between piers; a pier is this thick along the road. */
const SPAN = 12;
const PIER_T = 1.4;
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

/** All the bridges in one mesh: there are only a handful. */
export function addBridges(scene: THREE.Scene, world: World) {
  const list = world.bridges ?? [];
  if (!list.length) return;
  const pos: number[] = [], col: number[] = [];
  const road = new THREE.Color(PAL.road);
  for (const b of list) bridge(b, pos, col, road);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // flat faces: each triangle its own normal
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, flirAware(bridgeMaterial()));
  scene.add(mesh);
}

/**
 * One bridge in its own frame: u along the road, v across it (to the road's left, as deckAt in
 * terrain.ts has it), heights in world metres.
 */
function bridge(b: Bridge, pos: number[], col: number[], road: THREE.Color) {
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
  const top: [number, number] = [deck(-h), deck(h)];
  const under: [number, number] = [top[0] - DECK_DEPTH, top[1] - DECK_DEPTH];
  // the deck, its top the road
  block(-h, h, -s, s, under, top, CONCRETE, road);
  // parapets along both sides
  const rail: [number, number] = [top[0] + PARAPET_H, top[1] + PARAPET_H];
  block(-h, h, s - PARAPET_T, s, top, rail, CONCRETE);
  block(-h, h, -s, -s + PARAPET_T, top, rail, CONCRETE);
  // abutments: from the water's edge back into each bank, under the deck
  const foot = b.water - FOOTING;
  const inset = s - 0.6;
  for (const sign of [-1, 1]) {
    const u0 = sign * (b.wet - 0.5), u1 = sign * (h - 2);
    const [a, c] = sign < 0 ? [u1, u0] : [u0, u1];
    block(a, c, -inset, inset, [foot, foot], [deck(a) - DECK_DEPTH, deck(c) - DECK_DEPTH], PIER);
  }
  // piers in the water, evenly between the abutments
  const spans = Math.max(1, Math.round((2 * b.wet) / SPAN));
  for (let k = 1; k < spans; k++) {
    const u = -b.wet + (2 * b.wet * k) / spans;
    const u0 = u - PIER_T / 2, u1 = u + PIER_T / 2;
    block(u0, u1, -inset, inset, [foot, foot], [deck(u0) - DECK_DEPTH, deck(u1) - DECK_DEPTH], PIER);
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
