// Dev page (terrain.html): one sector's Rugged terrain from fixed viewpoints, to compare the
// ground's look by eye and time it. ?region=europe|mideast|seasia|camerica  ?n=0 (which map of
// the region)  ?v=1..7 (viewpoint)  ?terrain=rugged|classic  ?look=day|night|flir. Keys 1-7 switch viewpoint.
// window.terrainStats holds the build times, triangle count and frame time.

import * as THREE from 'three';
import { applyRegionPalette } from '../render/palette';
import { WorldView, type Look } from '../render/world';
import { sectorSeed, setRegion, type RegionId } from '../sim/region';
import { generateWorld, terrainHeight, type TerrainKind, type World } from '../sim/terrain';
import type { Heli } from '../sim/flight';

const q = new URLSearchParams(location.search);
const region = (q.get('region') ?? 'europe') as RegionId;
setRegion(region);
applyRegionPalette(region);

const t0 = performance.now();
const world = generateWorld(sectorSeed(region, Number(q.get('n') ?? 0)), (q.get('terrain') ?? 'rugged') as TerrainKind);
const t1 = performance.now();
const view = new WorldView(world);
const t2 = performance.now();

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
addEventListener('resize', () => renderer.setSize(innerWidth, innerHeight));

/** The highest point of the grid, to look at the mountains. */
function peak(w: World): [number, number] {
  // ?peak=x,z looks at a fixed spot instead, to compare the same view across changes
  const fixed = q.get('peak')?.split(',').map(Number);
  if (fixed?.length === 2) return [fixed[0], fixed[1]];
  const f = w.heights;
  if (!f) return [w.hills[0]?.cx ?? 0, w.hills[0]?.cz ?? 0];
  let best = 0;
  for (let k = 0; k < f.h.length; k++) if (f.h[k] > f.h[best]) best = k;
  return [f.x0 + (best % (f.n + 1)) * f.cell, f.z0 + Math.floor(best / (f.n + 1)) * f.cell];
}

type Spot = { x: number; z: number; agl: number; heading: number; pitch: number };
/** Heading (radians, 0 north, clockwise) from a to b. */
const bearing = (ax: number, az: number, bx: number, bz: number) => Math.atan2(bx - ax, -(bz - az));

/** The first place a road crosses a river (with water), or null. */
function crossing(w: World): [number, number] | null {
  for (const r of w.rivers.filter((x) => !x.dry)) {
    for (const rd of w.roads) {
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
        for (let j = 0; j < rd.pts.length - 1; j++) {
          const [cx, cz] = rd.pts[j], [dx, dz] = rd.pts[j + 1];
          const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
          if (Math.abs(den) < 1e-9) continue;
          const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
          const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && Math.abs(ax) < 12000 && Math.abs(az) < 12000) return [ax + (bx - ax) * t, az + (bz - az) * t];
        }
      }
    }
  }
  return null;
}

function spots(): Spot[] {
  const [px, pz] = peak(world);
  const r = world.rivers[0].pts;
  const mid = r[Math.floor(r.length / 2)], next = r[Math.floor(r.length / 2) + 6];
  const home = world.home;
  const cross = crossing(world);
  const br = (world.bridges ?? []).find((b) => Math.abs(b.x) < 12000 && Math.abs(b.z) < 12000);
  // ?drop=0,1: those spans of that bridge are down (PLAN.md 24.2)
  if (br && q.has('drop')) br.fallen = q.get('drop')!.split(',').map(Number);
  // &pontoon: a pontoon beside it (PLAN.md 24.4)
  if (br && q.has('pontoon')) br.pontoon = true;
  // which way the river runs there, as a unit vector
  const ul = Math.hypot(next[0] - mid[0], next[1] - mid[1]) || 1, ux = (next[0] - mid[0]) / ul, uz = (next[1] - mid[1]) / ul;
  return [
    // the highest range from 4 km off, a little above its foot
    { x: px - 4000, z: pz + 2500, agl: 250, heading: bearing(px - 4000, pz + 2500, px, pz), pitch: 0.06 },
    // low along the first river
    { x: mid[0], z: mid[1], agl: 40, heading: bearing(mid[0], mid[1], next[0], next[1]), pitch: -0.08 },
    // from home base north over the sector, high
    { x: home.x, z: home.z, agl: 600, heading: 0, pitch: -0.2 },
    // close in on the peak's slopes
    { x: px - 2200, z: pz + 1300, agl: 300, heading: bearing(px - 2200, pz + 1300, px, pz), pitch: 0.02 },
    // low beside the first river, 35 m off its line, looking across and down it
    { x: mid[0] + uz * 35, z: mid[1] - ux * 35, agl: 12, heading: bearing(mid[0] + uz * 35, mid[1] - ux * 35, mid[0] + ux * 90, mid[1] + uz * 90), pitch: -0.1 },
    // a road crossing a river, from 150 m off and 30 m up
    ...(cross ? [{ x: cross[0] - 110, z: cross[1] + 100, agl: 30, heading: bearing(cross[0] - 110, cross[1] + 100, cross[0], cross[1]), pitch: -0.18 }] : []),
    // RUGGED: low by a bridge, 60 m off to its side and a little along it
    ...(br ? [{ x: br.x + br.uz * 60 + br.ux * 12, z: br.z - br.ux * 60 + br.uz * 12, agl: 4, heading: bearing(br.x + br.uz * 60 + br.ux * 12, br.z - br.ux * 60 + br.uz * 12, br.x, br.z), pitch: 0 }] : []),
    // RUGGED: the same bridge from above and to one side, close in (a span down shows best here)
    ...(br ? [{ x: br.x + br.uz * 38 - br.ux * 30, z: br.z - br.ux * 38 - br.uz * 30, agl: 26, heading: bearing(br.x + br.uz * 38 - br.ux * 30, br.z - br.ux * 38 - br.uz * 30, br.x, br.z), pitch: -0.42 }] : []),
  ];
}

let current = Number(q.get('v') ?? 1) - 1;
const look = (q.get('look') ?? 'day') as Look;
const heli = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0 } as unknown as Heli;
function place() {
  const s = spots()[current];
  heli.x = s.x;
  heli.z = s.z;
  heli.y = terrainHeight(world, s.x, s.z) + s.agl;
  heli.heading = s.heading;
  heli.pitch = s.pitch;
}
place();
addEventListener('keydown', (e) => {
  const k = Number(e.key);
  if (k >= 1 && k <= spots().length) {
    current = k - 1;
    place();
  }
});

let tris = 0;
view.scene.traverse((o) => {
  const m = o as THREE.Mesh;
  if (!m.isMesh || !m.geometry) return;
  const g = m.geometry;
  const n = g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
  tris += (m as THREE.InstancedMesh).isInstancedMesh ? n * (m as THREE.InstancedMesh).count : n;
});

const stats = { generateMs: Math.round(t1 - t0), viewMs: Math.round(t2 - t1), triangles: Math.round(tris), frameMs: 0, cell: world.heights?.cell ?? 0 };
(window as unknown as { terrainStats: typeof stats }).terrainStats = stats;
const info = document.getElementById('info')!;
const times: number[] = [];
let last = performance.now();
function frame() {
  const now = performance.now();
  times.push(now - last);
  last = now;
  if (times.length > 60) times.shift();
  stats.frameMs = Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10;
  view.updateCamera(heli, 0, innerWidth / innerHeight);
  view.setLook(look);
  renderer.clear();
  renderer.render(view.scene, view.camera);
  info.textContent = `${region} view ${current + 1}  cell ${stats.cell} m\ngenerate ${stats.generateMs} ms  view ${stats.viewMs} ms\ntriangles ${stats.triangles.toLocaleString()}  frame ${stats.frameMs} ms`;
  requestAnimationFrame(frame);
}
frame();
