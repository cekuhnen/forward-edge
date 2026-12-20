// three.js view of the sector. Flat things on the ground (grass, fields,
// rivers, roads, the base pad) are drawn first without depth so they never
// flicker against each other; hills, buildings and later vehicles are drawn
// after them with normal depth testing.

import * as THREE from 'three';
import { frameModel } from './tadsFrame';
import { FLIR_TONE, PAL } from './palette';
import type { Heli } from '../sim/flight';
import { CombatView, EYE_LAYER } from './combatView';
import type { Strip, World, XZ } from '../sim/terrain';
import { addSceneryMeshes } from './sceneryView';
import { addBuildings } from './buildingModels';
import { NightLights } from './nightLights';
import { fbm, valueNoise, type Heightfield } from '../sim/heightfield';
import { drapeGeometry } from './drape';
import { flirAware, GroundLayers, TILE } from './tiles';
import { addChannels, channelCutGlsl, channelMask, type ChannelMask } from './riverView';
import { BridgeView } from './bridgeView';

const EYE_HEIGHT = 2.4;
/** RUGGED haze: clear air to here, metres, then thickening to the sky colour at HAZE_FAR. */
const HAZE_NEAR = 2500;
const HAZE_FAR = 17000;

function flatMat(color: string, order: number) {
  const m = new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  return { m, order };
}

function stripGeometry(strip: Strip): THREE.BufferGeometry {
  const pos: number[] = [];
  const pts = strip.pts;
  const half = strip.width / 2;
  const side = (i: number): XZ => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    return [(-dz / len) * half, (dx / len) * half];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[i + 1];
    const [s1x, s1z] = side(i);
    const [s2x, s2z] = side(i + 1);
    pos.push(x1 - s1x, 0, z1 - s1z, x1 + s1x, 0, z1 + s1z, x2 + s2x, 0, z2 + s2z);
    pos.push(x1 - s1x, 0, z1 - s1z, x2 + s2x, 0, z2 + s2z, x2 - s2x, 0, z2 - s2z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

// RUGGED colours by height above the lowland (metres), and the rock that shows on steep faces
// (read from the palette when the world is built, so they follow the region)
const bandColours = (): [number, string][] => [
  [18, PAL.grass],
  [45, PAL.band1],
  [130, PAL.band2],
  [240, PAL.band3],
  [360, PAL.band4],
  [480, PAL.band5],
  [560, PAL.band6],
  [Infinity, PAL.snow],
];

/** How far either side of a band's top its colour blends into the next, metres. */
const BAND_BLEND = 14;
/** How far below the snow line steep faces may still turn to rock, metres of rise. */
const SNOW_LINE = 560;
/**
 * Shading painted into the terrain's colours on top of the lights: from a low sun on the same
 * side as the real one and the moon (west-south-west), so smooth slopes still show their form,
 * and lighter on crests, darker in gullies, so the small relief reads by any light.
 */
const SHADE_DIR = new THREE.Vector3(-0.75, 0.55, 0.4).normalize();
const SHADE_SUN = 0.38;
const SHADE_CREST = 9;

/** Side of the grain texture, texels; it repeats. */
const GRAIN_SIZE = 128;

/** Smooth, seamlessly repeating noise in 0..1: a coarse random lattice, eased between its points. */
function grainTexture(): THREE.DataTexture {
  const L = 16, step = GRAIN_SIZE / L;
  let seed = 4242;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lat = Array.from({ length: L * L }, rand);
  const at = (i: number, j: number) => lat[((j + L) % L) * L + ((i + L) % L)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const data = new Uint8Array(GRAIN_SIZE * GRAIN_SIZE * 4);
  for (let y = 0; y < GRAIN_SIZE; y++) {
    for (let x = 0; x < GRAIN_SIZE; x++) {
      const i = Math.floor(x / step), j = Math.floor(y / step);
      const u = ease((x % step) / step), v = ease((y % step) / step);
      const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
      // plus a finer octave of plain speckle
      const n = 0.8 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) + 0.2 * rand();
      const o = (y * GRAIN_SIZE + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = Math.round(255 * n);
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, GRAIN_SIZE, GRAIN_SIZE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * Fine grain on the ground, laid in world space at two scales: close in, smooth slopes show
 * patchy grass and scree instead of a clean gradient. It fades out with distance, where it
 * would only shimmer.
 */
function grainy<M extends THREE.MeshLambertMaterial>(m: M, cut: ChannelMask | null): M {
  const grain = { value: grainTexture() };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGrain = grain;
    // the cut over the river channels (riverView.ts); off when there are none
    shader.uniforms.uChanMask = { value: cut?.texture ?? null };
    shader.uniforms.uChanBox = { value: cut?.box ?? new THREE.Vector4(0, 0, 0, 0) };
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec2 vGrainXZ;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrainXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform sampler2D uGrain;\nuniform sampler2D uChanMask;\nuniform vec4 uChanBox;\nvarying vec2 vGrainXZ;\nvoid main() {')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${channelCutGlsl('vGrainXZ')}
        {
          float g = texture2D(uGrain, vGrainXZ / 160.0).r * 0.6 + texture2D(uGrain, vGrainXZ / 37.0).r * 0.4;
          float fade = 1.0 - smoothstep(600.0, 2600.0, length(vViewPosition));
          diffuseColor.rgb *= 1.0 + 0.22 * fade * (g - 0.5);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'grain';
  return m;
}

/**
 * The terrain as smooth ground, one indexed mesh per tile (see tiles.ts). Each vertex takes its
 * normal from the height grid itself, so neighbouring tiles meet without a seam, and its colour
 * from its height above the lowland (bands blending into each other) and its steepness (rock).
 * The triangles split each cell along the same diagonal the height lookup uses.
 */
function ruggedTiles(f: Heightfield): THREE.BufferGeometry[] {
  const row = f.n + 1;
  const bands = bandColours().map(([top, c]) => [top, new THREE.Color(c)] as const);
  const ROCK = new THREE.Color(PAL.rock);
  // per vertex: normal and colour, worked out once and shared by the tiles that meet there
  const nrm = new Float32Array(row * row * 3);
  const col = new Float32Array(row * row * 3);
  const c = new THREE.Color(), next = new THREE.Color();
  // the band edges wander up and down the slopes instead of running level round them
  const wander = valueNoise(911);
  const at = (i: number, j: number) => f.h[Math.min(f.n, Math.max(0, j)) * row + Math.min(f.n, Math.max(0, i))];
  for (let j = 0; j <= f.n; j++) {
    for (let i = 0; i <= f.n; i++) {
      const k = j * row + i;
      // central differences: the slope across two cells each way
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * f.cell), gz = (at(i, j + 1) - at(i, j - 1)) / (2 * f.cell);
      const len = Math.hypot(gx, 1, gz);
      nrm[k * 3] = -gx / len;
      nrm[k * 3 + 1] = 1 / len;
      nrm[k * 3 + 2] = -gz / len;
      const x = f.x0 + i * f.cell, z = f.z0 + j * f.cell;
      // open country stays open country: the wander only starts above the lowland
      const rise = f.rise[k] + Math.min(1, f.rise[k] / 30) * (70 * (fbm(wander, x / 700, z / 700, 3) - 0.5));
      let b = bands.findIndex(([top]) => rise < top);
      c.copy(bands[b][1]);
      // blend into the band above near the top of this one, and from the one below near its bottom
      const top = bands[b][0];
      if (b + 1 < bands.length && rise > top - BAND_BLEND) c.lerp(next.copy(bands[b + 1][1]), 0.5 * smooth01((rise - (top - BAND_BLEND)) / BAND_BLEND));
      if (b > 0 && rise < bands[b - 1][0] + BAND_BLEND) c.lerp(next.copy(bands[b - 1][1]), 0.5 * (1 - smooth01((rise - bands[b - 1][0]) / BAND_BLEND)));
      // steep faces below the snow turn to bare rock
      const steep = 1 - 1 / len;
      if (rise < SNOW_LINE) c.lerp(ROCK, Math.min(0.7, Math.max(0, (steep - 0.3) * 2)));
      // hillshade: the low sun, relative to flat ground
      const lit = nrm[k * 3] * SHADE_DIR.x + nrm[k * 3 + 1] * SHADE_DIR.y + nrm[k * 3 + 2] * SHADE_DIR.z;
      let shade = 1 + SHADE_SUN * (Math.max(0, lit) - SHADE_DIR.y);
      // crests and gullies: the ground against the mean of its ring two cells out
      const ring = (at(i + 2, j) + at(i - 2, j) + at(i, j + 2) + at(i, j - 2)) / 4;
      shade += Math.max(-0.16, Math.min(0.12, (SHADE_CREST * (f.h[k] - ring)) / (4 * f.cell)));
      c.multiplyScalar(shade);
      // a faint mottle so large slopes do not look painted; fainter on open country
      const r = ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1 + 1) % 1;
      c.multiplyScalar(rise < 18 ? 0.975 + 0.05 * r : 0.95 + 0.1 * r);
      col[k * 3] = c.r;
      col[k * 3 + 1] = c.g;
      col[k * 3 + 2] = c.b;
    }
  }
  // the cells of each tile: tile edges fall on cell edges (TILE is a whole number of cells)
  const ranges = (count: number, origin: number) => {
    const out: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      const t = Math.floor((origin + (i + 0.5) * f.cell) / TILE);
      if (!out.length || Math.floor((origin + (out[out.length - 1][0] + 0.5) * f.cell) / TILE) !== t) out.push([i, i + 1]);
      else out[out.length - 1][1] = i + 1;
    }
    return out;
  };
  const out: THREE.BufferGeometry[] = [];
  for (const [j1, j2] of ranges(f.n, f.z0)) {
    for (const [i1, i2] of ranges(f.n, f.x0)) {
      const w = i2 - i1 + 1, hgt = j2 - j1 + 1;
      const pos = new Float32Array(w * hgt * 3), n = new Float32Array(w * hgt * 3), cl = new Float32Array(w * hgt * 3);
      for (let j = 0; j < hgt; j++) {
        for (let i = 0; i < w; i++) {
          const k = (j1 + j) * row + i1 + i, v = (j * w + i) * 3;
          pos[v] = f.x0 + (i1 + i) * f.cell;
          pos[v + 1] = f.h[k];
          pos[v + 2] = f.z0 + (j1 + j) * f.cell;
          for (let e = 0; e < 3; e++) {
            n[v + e] = nrm[k * 3 + e];
            cl[v + e] = col[k * 3 + e];
          }
        }
      }
      const idx = new Uint32Array((w - 1) * (hgt - 1) * 6);
      let q = 0;
      for (let j = 0; j < hgt - 1; j++) {
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i, b = a + 1, cc = a + w, d = cc + 1;
          // the a-d diagonal, matching the height lookup; wound so the faces look up
          idx[q++] = a; idx[q++] = d; idx[q++] = b;
          idx[q++] = a; idx[q++] = cc; idx[q++] = d;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      out.push(g);
    }
  }
  return out;
}

const smooth01 = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

/** The target camera's half-height in target radii, used when there is no model to frame. */
const TADS_FRAME = 0.8;
/** The target camera's near plane with nothing locked, metres: its 6° view sees little close in. */
const TADS_NEAR_FREE = 10;
const tadsAim = new THREE.Vector3();
/**
 * How the world is lit: day; night (moonlight: unlit colours darkened and blued, lights
 * turned down, while tracers, flames and fire keep glowing); or the target camera's
 * infrared picture at night, warm vehicles white on dark green.
 */
export type Look = 'day' | 'night' | 'flir';
// three.js works in linear light: these are about 0.15 to 0.25 of the brightness on screen
const NIGHT_TINT = new THREE.Color(0.022, 0.028, 0.06);
const NIGHT_SKY = '#070b1c';
const FLIR_SKY = '#04140a';
const FLIR_HOT = new THREE.Color('#eaffea');

function tint(m: THREE.Material, look: Look) {
  const mat = m as THREE.MeshBasicMaterial;
  // tracers, flames and fires shine through the haze
  if (m.userData.glow && mat.fog) {
    mat.fog = false;
    m.needsUpdate = true;
  }
  if (!mat.color || m.userData.glow || m.userData.look === look) return;
  // colours per vertex or instance: the shader does the infrared look (see tiles.ts)
  if (m.userData.flir) {
    m.userData.flir.value = look === 'flir' ? 1 : 0;
    if (look === 'flir') {
      m.userData.look = look;
      mat.color.copy((m.userData.base ??= mat.color.clone()));
      return;
    }
  }
  m.userData.look = look;
  const base: THREE.Color = (m.userData.base ??= mat.color.clone());
  if (look === 'day') mat.color.copy(base);
  else if (look === 'night') {
    mat.color.copy(base);
    // lit materials are darkened by the lights; unlit ones by hand
    if (m.type === 'MeshBasicMaterial') mat.color.multiply(NIGHT_TINT);
  } else if (m.userData.hot) mat.color.copy(FLIR_HOT);
  else flirColor(base, mat.color);
}

/**
 * The infrared picture of a cold surface: brightness to green. The square root stretches the
 * dark end, where fields, woods and roads all sit, so the terrain still reads at night (the
 * shader in tiles.ts does the same for colours per vertex). Warm things are FLIR_HOT instead.
 */
function flirColor(base: THREE.Color, out: THREE.Color) {
  const raw = Math.sqrt(0.3 * base.r + 0.59 * base.g + 0.11 * base.b);
  // the region's contrast (palette.ts)
  const l = Math.min(1, Math.max(0, FLIR_TONE.mid.value + (raw - FLIR_TONE.mid.value) * FLIR_TONE.gain.value));
  out.setRGB(0.02 + 0.1 * l, 0.05 + 0.32 * l, 0.03 + 0.12 * l);
}

/** How the stars show: not at all (day, the infrared camera), to the eye, or bright through goggles. */
export type StarLook = 'off' | 'eye' | 'goggles';
const STAR_COUNT = 1400;
/** Metres: inside the nearest the cameras can be told to stop drawing (haze ends at 200 m past the view). */
const STAR_RADIUS = 150;

/**
 * The night sky: points on a dome round the eye, drawn first and without depth so the ground, the
 * hills and the haze in front of them all cover them. Most are faint, a few bright.
 */
function starField(): THREE.Points {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pos: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < STAR_COUNT; i++) {
    // even over the dome, down to just under the horizon (the eye sits above the ground)
    const y = -0.04 + 1.04 * rand();
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos.push(Math.cos(a) * r * STAR_RADIUS, y * STAR_RADIUS, Math.sin(a) * r * STAR_RADIUS);
    const b = 0.25 + 0.75 * rand() ** 4;
    // a faint tint, some bluish, some warm
    const t = rand() - 0.5;
    col.push(b * (1 + 0.15 * t), b, b * (1 - 0.15 * t));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: true, fog: false, depthTest: false, depthWrite: false });
  // keep the look tinting off it: setStars sets its colour
  m.userData.glow = true;
  const p = new THREE.Points(g, m);
  p.renderOrder = -1000;
  p.frustumCulled = false;
  p.visible = false;
  return p;
}

/** Where the moon hangs: low in the west-south-west (bearing 240, 12 degrees up), in the window. */
const MOON_DIR = new THREE.Vector3(-0.845, 0.208, 0.493).normalize();
/** The night light comes from the moon's side, but from higher up, so slopes away from it still read. */
const MOON_LIGHT = new THREE.Vector3(-0.845, 0.8, 0.493);
/** Degrees across: four times the real moon, so it reads on a 320 x 200 screen. */
const MOON_SIZE = 2.2;
/** Day light comes from high up; at night the light comes from the moon. */
const SUN_DIR = new THREE.Vector3(-0.6, 1, 0.35);

/** A waning gibbous moon: lit disc, a few darker seas, the shadowed edge on the left. */
function moonTexture(): THREE.Texture {
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const r = n / 2 - 2;
  g.translate(n / 2, n / 2);
  g.fillStyle = '#f4f2e6';
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  // seas
  g.fillStyle = 'rgba(120, 125, 135, 0.45)';
  for (const [x, y, s] of [[-0.25, -0.3, 0.28], [0.2, -0.15, 0.22], [0.05, 0.25, 0.3], [-0.35, 0.2, 0.16], [0.35, 0.3, 0.12]]) {
    g.beginPath();
    g.ellipse(x * r, y * r, s * r, s * r * 0.8, x * 2, 0, Math.PI * 2);
    g.fill();
  }
  // the unlit part: an ellipse from the left limb, cut out so the sky shows through
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(0, 0, r + 1, Math.PI / 2, (Math.PI * 3) / 2);
  g.ellipse(0, 0, r * 0.45, r + 1, 0, -Math.PI / 2, Math.PI / 2, true);
  g.fillStyle = 'rgba(0, 0, 0, 0.92)';
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The moon, a child of the star dome so it moves and hides with it. */
function moonSprite(): THREE.Sprite {
  const m = new THREE.SpriteMaterial({ map: moonTexture(), fog: false, depthTest: false, depthWrite: false, transparent: true });
  m.userData.glow = true;
  const s = new THREE.Sprite(m);
  const d = STAR_RADIUS * 0.9;
  s.position.copy(MOON_DIR).multiplyScalar(d);
  const size = 2 * d * Math.tan((MOON_SIZE * Math.PI) / 360);
  s.scale.set(size, size, 1);
  s.renderOrder = -999;
  s.frustumCulled = false;
  return s;
}

export class WorldView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 3, 0.5, 30000);
  /** Target camera for the centre screen. */
  readonly tads = new THREE.PerspectiveCamera(10, 1.7, 1, 30000);
  /** Camera under the helicopter, looking straight down, for the centre screen. */
  readonly below = new THREE.PerspectiveCamera(70, 1.7, 0.5, 30000);
  readonly combat: CombatView;
  private ambient = new THREE.AmbientLight(0xffffff, 1.6);
  private sun = new THREE.DirectionalLight(0xffffff, 1.9);
  private background = new THREE.Color(PAL.sky);
  private rugged: boolean;
  private stars = starField();
  private moon = moonSprite();
  private lights: NightLights;
  /** The bridges, built again when a span falls (PLAN.md 24.2). */
  private bridges: BridgeView;

  constructor(world: World) {
    const scene = this.scene;
    scene.background = this.background;
    this.rugged = !!world.heights;
    this.setVisibility(HAZE_FAR);
    scene.add(this.ambient);
    scene.add(this.stars);
    this.stars.add(this.moon);
    const sun = this.sun;
    sun.position.copy(SUN_DIR);
    scene.add(sun);

    const add = (geo: THREE.BufferGeometry, { m, order }: { m: THREE.Material; order: number }) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };

    // ground
    const plain = new THREE.PlaneGeometry(60000, 60000);
    plain.rotateX(-Math.PI / 2);
    add(plain, flatMat(PAL.grass, -100));

    // RUGGED: the flat layers are cut up, laid over the terrain (see drape.ts) and merged per
    // tile (see tiles.ts); CLASSIC: one flat mesh each
    const draped = !!world.heights;
    const ground = new GroundLayers();
    const flats = new Map<string, ReturnType<typeof flatMat>>();
    const lay = (g: THREE.BufferGeometry, color: string, order: number) => {
      if (draped) return ground.add(drapeGeometry(g, world), color, order);
      const k = `${color}/${order}`;
      if (!flats.has(k)) flats.set(k, flatMat(color, order));
      add(g, flats.get(k)!);
    };

    // fields
    const fieldCols = [PAL.fieldA, PAL.fieldB, PAL.fieldC];
    for (const f of world.fields) {
      const g = new THREE.PlaneGeometry(f.w, f.l);
      g.rotateX(-Math.PI / 2);
      g.rotateY(-f.rot);
      g.translate(f.cx, 0, f.cz);
      lay(g.toNonIndexed(), fieldCols[f.shade], -90);
    }
    // RUGGED rivers lie in channels, drawn as banks and water of their own (riverView.ts)
    if (!world.channels) for (const r of world.rivers) lay(stripGeometry(r), r.dry ? PAL.wadi : PAL.river, -80);
    for (const r of world.roads) lay(stripGeometry(r), PAL.road, -70);
    // footpaths to the camps in the woods: hidden under the trees, seen where they cross the open
    for (const t of world.trails ?? []) lay(stripGeometry(t), PAL.road, -71);

    // bases: concrete pad and landing T
    for (const b of world.bases) {
      const pad = new THREE.PlaneGeometry(b.w, b.l);
      pad.rotateX(-Math.PI / 2);
      pad.translate(b.x, 0, b.z);
      lay(pad.toNonIndexed(), PAL.concrete, -60);
      const bar = new THREE.PlaneGeometry(30, 5);
      bar.rotateX(-Math.PI / 2);
      bar.translate(b.x, 0, b.z - 12);
      lay(bar.toNonIndexed(), PAL.white, -50);
      const stem = new THREE.PlaneGeometry(5, 26);
      stem.rotateX(-Math.PI / 2);
      stem.translate(b.x, 0, b.z + 3);
      lay(stem.toNonIndexed(), PAL.white, -50);
    }

    // hills: one pyramid mesh each, flat shaded so the faces read as facets
    const hillMat = new THREE.MeshLambertMaterial({ color: PAL.hill, flatShading: true, side: THREE.DoubleSide });
    const pos: number[] = [];
    for (const h of world.hills) {
      const n = h.verts.length;
      for (let i = 0; i < n; i++) {
        const [x1, z1] = h.verts[i];
        const [x2, z2] = h.verts[(i + 1) % n];
        // counter-clockwise in x/z means clockwise seen from above in three.js; order for outward faces
        pos.push(h.cx, h.h, h.cz, x2, 0, z2, x1, 0, z1);
      }
    }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    hg.computeVertexNormals();
    const hills = new THREE.Mesh(hg, hillMat);
    hills.renderOrder = 0;
    scene.add(hills);

    if (world.heights) {
      const mat = flirAware(grainy(new THREE.MeshLambertMaterial({ vertexColors: true }), channelMask(world)));
      // one mesh per tile, after the far plain, before the layers laid over it
      for (const g of ruggedTiles(world.heights)) {
        const mountains = new THREE.Mesh(g, mat);
        mountains.renderOrder = -99;
        scene.add(mountains);
      }
    }

    addChannels(scene, world);
    this.bridges = new BridgeView(scene, world);
    addBuildings(scene, world);
    this.lights = new NightLights(world);
    scene.add(this.lights.group);
    addSceneryMeshes(scene, world, ground);
    ground.build(scene);
    this.combat = new CombatView(scene, world);
    this.camera.layers.enable(EYE_LAYER);
  }

  /** Free the GPU buffers when this view is replaced (the terrain setting changed). */
  dispose() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }

  /**
   * Point the target camera from the cockpit at a target. With the target's model it zooms so
   * the model, as seen from here, fills most of the screen's width (or most of its height, for
   * a target seen nose on); without, it frames the hit sphere. With no target it looks along
   * the line of sight at a fixed zoom. Call after updateCamera.
   */
  updateTads(target: [number, number, number] | null, size: number, aspect: number, obj?: THREE.Object3D) {
    const t = this.tads;
    t.position.copy(this.camera.position);
    t.aspect = aspect;
    if (!target) {
      t.quaternion.copy(this.camera.quaternion);
      t.fov = 6;
      t.near = TADS_NEAR_FREE;
      t.updateProjectionMatrix();
      return;
    }
    t.up.set(0, 1, 0);
    const d = t.position.distanceTo(tadsAim.set(...target));
    // Depth precision goes with the near plane: at 1 m a target 3 km off has parts closer than
    // half a metre fighting each other every frame. The zoomed camera sees a sliver of the world
    // close in, so push the plane out to a quarter of the range, kept well short of the target.
    t.near = Math.max(1, Math.min(d * 0.25, d - size * 4));
    let tanHalf = obj ? frameModel(t, obj, aspect) : 0;
    if (tanHalf === 0) {
      t.lookAt(target[0], target[1], target[2]);
      tanHalf = (size * TADS_FRAME) / Math.max(1, d);
    }
    t.fov = Math.min(25, Math.max(0.04, (2 * Math.atan(tanHalf) * 180) / Math.PI));
    t.updateProjectionMatrix();
  }

  /** Point the downward camera: straight down from the helicopter, the nose at the top of the screen. */
  updateBelow(x: number, y: number, z: number, heading: number, aspect: number) {
    const b = this.below;
    b.position.set(x, y + 30, z);
    b.aspect = aspect;
    b.up.set(Math.sin(heading), 0, -Math.cos(heading));
    b.lookAt(x, 0, z);
    b.updateProjectionMatrix();
  }

  /**
   * How far the air is clear, metres. RUGGED always has haze, so far ridges fade into the sky and the
   * ranges read as layers in depth; CLASSIC is drawn crisp to the horizon unless the weather closes in.
   */
  setVisibility(far: number) {
    const hazy = this.rugged || far < HAZE_FAR;
    this.scene.fog = hazy ? new THREE.Fog(this.background, Math.min(HAZE_NEAR, far * 0.15), far) : null;
    // past the haze everything is sky colour, so the cameras stop there and skip those tiles
    for (const cam of [this.camera, this.tads, this.below]) {
      cam.far = hazy ? far + 200 : 30000;
      cam.updateProjectionMatrix();
    }
  }

  /** Light the world for day, night or the infrared camera. Cheap to call every frame. */
  setLook(look: Look) {
    this.combat.setLook(look);
    const L = { day: [1.6, 1.9, 0xffffff], night: [0.14, 0.16, 0x8898d0], flir: [1.1, 1.2, 0xffffff] } as const;
    const [amb, sun, col] = L[look];
    this.ambient.intensity = amb;
    this.ambient.color.set(col);
    this.sun.intensity = sun;
    this.sun.color.set(col);
    this.sun.position.copy(look === 'day' ? SUN_DIR : MOON_LIGHT);
    // lamps and windows by night; the infrared pictures see heat, not light
    this.lights.group.visible = look === 'night';
    this.background.set(look === 'night' ? NIGHT_SKY : look === 'flir' ? FLIR_SKY : PAL.sky);
    // the haze takes the colour of the sky behind it
    if (this.scene.fog) (this.scene.fog as THREE.Fog).color.copy(this.background);
    this.scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material;
      if (!mat) return;
      if (Array.isArray(mat)) for (const m of mat) tint(m, look);
      else tint(mat, look);
    });
  }

  /**
   * Show the stars or not. `px` is buffer pixels per logical pixel: a star is a dot about half a
   * logical pixel across when sharp, one pixel in retro mode. Goggles turn them green and brighter.
   */
  setStars(look: StarLook, px = 1) {
    const s = this.stars;
    s.visible = look !== 'off';
    if (!s.visible) return;
    const m = s.material as THREE.PointsMaterial;
    m.size = Math.max(1, Math.round(px / 3));
    this.lights.setPixel(px);
    const moon = this.moon.material;
    if (look === 'goggles') {
      m.color.setRGB(0.55, 1.6, 0.6);
      moon.color.setRGB(0.75, 1, 0.75);
    } else {
      m.color.setRGB(0.6, 0.65, 0.8);
      moon.color.setRGB(0.85, 0.87, 0.92);
    }
  }

  /** Screen position (logical 320 x 200) of a world point in the main view, or null if behind. */
  project(p: [number, number, number]): [number, number] | null {
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return [((v.x + 1) / 2) * 320, ((1 - v.y) / 2) * 200];
  }

  /**
   * Put the camera in the cockpit. `look` is the side view angle in radians (0 = ahead).
   * `aspect` is the on-screen width / height of the area drawn into. `centre` is where the
   * line of sight sits, as a fraction of that height from the top (0.5 = middle); the cockpit
   * raises it so the gunsight sits in the middle of the window above the panel.
   */
  updateCamera(h: Heli, look: number, aspect: number, centre = 0.5) {
    // each frame: a span that fell shows at once
    this.bridges.update();
    const cam = this.camera;
    const hfov = 78 * (Math.PI / 180);
    // a taller virtual frame centred on the line of sight, of which the screen shows a part
    const full = 2 * Math.max(centre, 1 - centre);
    cam.aspect = aspect / full;
    cam.fov = (2 * Math.atan(Math.tan(hfov / 2) / cam.aspect) * 180) / Math.PI;
    if (Math.abs(centre - 0.5) < 1e-6) cam.clearViewOffset();
    else cam.setViewOffset(aspect, full, 0, full / 2 - centre, aspect, 1);
    cam.updateProjectionMatrix();
    cam.rotation.order = 'YXZ';
    cam.rotation.set(h.pitch, -h.heading, -h.roll);
    if (look !== 0) {
      cam.updateMatrix();
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -look);
      cam.quaternion.multiply(q);
    }
    const up = new THREE.Vector3(0, EYE_HEIGHT, 0).applyQuaternion(cam.quaternion);
    cam.position.set(h.x + up.x, h.y + up.y, h.z + up.z);
    // its rotor blows up dust near the ground (combatView.ts)
    this.combat.own = h;
    this.stars.position.copy(cam.position);
  }
}
