// RUGGED rivers in their channels (terrain.ts Channel): banks sloping down to the water, which
// lies a few metres below the ground. The height grid is far coarser than a river, so the
// terrain over a channel is cut away in its shader (channelMask) and a ribbon of banks and water
// is drawn in the gap. Far off, where a channel is thinner than a pixel and the cut would only
// shimmer, the cut stops and the water rises to the bank tops: the river reads as a line on the
// land, as before.

import * as THREE from 'three';
import { PAL } from './palette';
import { flirAware } from './tiles';
import { fieldHeight } from '../sim/heightfield';
import type { Channel, World } from '../sim/terrain';

/** Metres from the eye: the cut ends here, and the water has risen to the bank tops by then. */
export const CHANNEL_CUT_FAR = 1400;
/** Metres from the eye where the water starts rising. */
const RISE_NEAR = 700;
/** How far up the banks the terrain is cut away: the rest of each bank tucks under the ground. */
const CUT_SHARE = 0.6;
/** Side of the cut mask, texels: about 7.6 m each over the default sector. */
const MASK_SIZE = 4096;
/** Mask values: metres past the cut edge, times 4, offset so the edge sits at 32 of 255. */
const MASK_SCALE = 4;
const MASK_EDGE = 32;
/** How far up a bank, as a share, the bare mud reaches; grass above it. */
const MUD_LINE = 0.4;
/** Segments per ribbon mesh, so a river out of view is skipped piece by piece. */
const CHUNK = 32;

export interface ChannelMask {
  texture: THREE.DataTexture;
  /** x0, z0 of the square it covers, 1 / its side, and 1 (on). */
  box: THREE.Vector4;
}

/**
 * Where the terrain is cut away: per texel, how far it lies past each channel's cut edge
 * (CUT_SHARE up its banks), the nearest one counting. A distance, not a yes or no, so the edge
 * stays sharp between texels.
 */
export function channelMask(world: World): ChannelMask | null {
  const chs = world.channels, f = world.heights;
  if (!chs || !f) return null;
  const side = f.n * f.cell, step = side / MASK_SIZE;
  const data = new Uint8Array(MASK_SIZE * MASK_SIZE).fill(255);
  for (const c of chs.list) {
    for (let s = 0; s < c.pts.length - 1; s++) {
      const [ax, az] = c.pts[s], [bx, bz] = c.pts[s + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const reach = c.half + Math.max(c.bank[s], c.bank[s + 1]) + 64 / MASK_SCALE;
      const i1 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - f.x0) / step)), i2 = Math.min(MASK_SIZE - 1, Math.ceil((Math.max(ax, bx) + reach - f.x0) / step));
      const j1 = Math.max(0, Math.floor((Math.min(az, bz) - reach - f.z0) / step)), j2 = Math.min(MASK_SIZE - 1, Math.ceil((Math.max(az, bz) + reach - f.z0) / step));
      for (let j = j1; j <= j2; j++) {
        const z = f.z0 + (j + 0.5) * step;
        for (let i = i1; i <= i2; i++) {
          const x = f.x0 + (i + 0.5) * step;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
          const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
          const cut = c.half + CUT_SHARE * (c.bank[s] + (c.bank[s + 1] - c.bank[s]) * t);
          const v = Math.max(0, Math.min(255, Math.round((d - cut) * MASK_SCALE + MASK_EDGE)));
          const k = j * MASK_SIZE + i;
          if (v < data[k]) data[k] = v;
        }
      }
    }
  }
  const texture = new THREE.DataTexture(data, MASK_SIZE, MASK_SIZE, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, box: new THREE.Vector4(f.x0, f.z0, 1 / side, 1) };
}

/** The fragment-shader lines that cut a terrain fragment away over a channel; `xz` is its world x and z. */
export function channelCutGlsl(xz: string): string {
  return `if (uChanBox.w > 0.5 && length(vViewPosition) < ${CHANNEL_CUT_FAR.toFixed(1)}) {
            float m = texture2D(uChanMask, (${xz} - uChanBox.xy) * uChanBox.z).r;
            if (m < ${(MASK_EDGE / 255).toFixed(4)}) discard;
          }`;
}

/**
 * Banks and water for every channel, a few meshes per river. Each point of the centreline gives
 * four vertices across: bank top, water's edge, water's edge, bank top. The banks reach from
 * the water up to the height grid; the water lies flat between them.
 */
export function addChannels(scene: THREE.Scene, world: World) {
  const chs = world.channels, f = world.heights;
  if (!chs || !f) return;
  const mat = flirAware(channelMaterial());
  for (const c of chs.list) {
    for (let s0 = 0; s0 < c.pts.length - 1; s0 += CHUNK) {
      const g = ribbon(c, f, s0, Math.min(c.pts.length - 1, s0 + CHUNK));
      const mesh = new THREE.Mesh(g, mat);
      // after the terrain, before the layers laid over it (a road across a ford shows on the water)
      mesh.renderOrder = -98;
      scene.add(mesh);
    }
  }
}

function ribbon(c: Channel, f: NonNullable<World['heights']>, from: number, to: number): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], lift: number[] = [], wet: number[] = [], idx: number[] = [];
  const bank = new THREE.Color(PAL.bank), water = new THREE.Color(c.dry ? PAL.wadi : PAL.river);
  // grass down the upper bank, bare mud (or sand) from MUD_LINE down to the water
  const turf = new THREE.Color(PAL.grassDark);
  // water a touch lighter mid-stream
  const mid = water.clone().lerp(new THREE.Color('#ffffff'), c.dry ? 0.03 : 0.05);
  const put = (x: number, y: number, z: number, colour: THREE.Color, up: number) => {
    pos.push(x, y, z);
    col.push(colour.r, colour.g, colour.b);
    lift.push(up);
    wet.push(colour === water || colour === mid ? (c.dry ? 0 : 1) : 0);
    return pos.length / 3 - 1;
  };
  const rows: number[][] = [];
  for (let i = from; i <= to; i++) {
    const a = c.pts[Math.max(0, i - 1)], b = c.pts[Math.min(c.pts.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // across the river, to its right looking downstream
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    const [x, z] = c.pts[i];
    const lv = c.level[i], up = c.depth[i] + 0.5, half = c.half, top = half + c.bank[i];
    const at = (o: number) => [x + nx * o, z + nz * o] as const;
    const [lx, lz] = at(-top), [rx, rz] = at(top), [wlx, wlz] = at(-half), [wrx, wrz] = at(half), [mx, mz] = at(0);
    // the bank tops a little under the ground, so the ground covers the seam where they meet
    const gl = Math.max(lv + 0.3, fieldHeight(f, lx, lz) - 0.2), gr = Math.max(lv + 0.3, fieldHeight(f, rx, rz) - 0.2);
    // the mud line, part way up each bank (on the straight line from the water to the top)
    const ml = half + MUD_LINE * c.bank[i];
    const [mlx, mlz] = at(-ml), [mrx, mrz] = at(ml);
    rows.push([
      put(lx, gl, lz, turf, 0),
      put(mlx, lv + (gl - lv) * MUD_LINE, mlz, bank, up * (1 - MUD_LINE)),
      put(wlx, lv, wlz, bank, up),
      put(wlx, lv, wlz, water, up),
      put(mx, lv, mz, mid, up),
      put(wrx, lv, wrz, water, up),
      put(wrx, lv, wrz, bank, up),
      put(mrx, lv + (gr - lv) * MUD_LINE, mrz, bank, up * (1 - MUD_LINE)),
      put(rx, gr, rz, turf, 0),
    ]);
  }
  for (let r = 0; r + 1 < rows.length; r++) {
    const p = rows[r], q = rows[r + 1];
    // left bank, the water in two halves, right bank; wound so each face looks up
    for (const [a, b] of [[0, 1], [1, 2], [3, 4], [4, 5], [6, 7], [7, 8]]) idx.push(p[a], p[b], q[a], p[b], q[b], q[a]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aLift', new THREE.Float32BufferAttribute(lift, 1));
  g.setAttribute('aWet', new THREE.Float32BufferAttribute(wet, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Lit like the terrain, with the water raised toward the bank tops with distance and then pulled
 * toward the eye, as the ground layers are (drape.ts), so it shows over the ground far off.
 * Wrapped in flirAware (tiles.ts), whose infrared mapping runs before the warm water here.
 */
function channelMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute float aLift;\nattribute float aWet;\nvarying float vWet;\nvoid main() {\n  float chRise = 0.0;\n  vWet = aWet;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float eye = distance((modelMatrix * vec4(transformed, 1.0)).xyz, cameraPosition);
          chRise = smoothstep(${RISE_NEAR.toFixed(1)}, ${CHANNEL_CUT_FAR.toFixed(1)}, eye);
          transformed.y += aLift * chRise;
        }`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          // only once risen: close in, the ground must win at the bank tops
          float d = length(mvPosition.xyz);
          gl_Position = projectionMatrix * vec4(mvPosition.xyz * max(0.0, (d - chRise * (0.25 + 0.004 * d)) / d), 1.0);
        }`,
      );
    // on the infrared picture (tiles.ts maps colour to green first) water holds the day's heat:
    // a lighter band than the ground round it, as rivers show on a night sight
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying float vWet;\nvoid main() {').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      if (uFlir > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.31, 0.13), vWet);`,
    );
  };
  m.customProgramCacheKey = () => 'channel';
  return m;
}
