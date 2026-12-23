// Dev page (models.html): every unit model in a grid, lit as in the game, to check them by eye.
// ?region=europe|mideast|seasia|camerica  ?only=tank,hind  ?az=35 (degrees round from the front)
// ?el=18 (degrees up)  ?look=day|night  ?set=buildings (the buildings instead of the units)

import * as THREE from 'three';
import { applyRegionPalette } from '../render/palette';
import { apacheModel, scoutModel, triangles, unitModel } from '../render/unitModels';
import { buildingMesh } from '../render/buildingModels';
import { setRegion, type RegionId } from '../sim/region';
import type { BuildingKind } from '../sim/terrain';
import type { UnitKind } from '../sim/units';

const q = new URLSearchParams(location.search);
const region = (q.get('region') ?? 'europe') as RegionId;
setRegion(region);
applyRegionPalette(region);

const KINDS: UnitKind[] = ['tank', 'bmp', 'btr', 'zsu', 'sa9', 's60', 'truck', 'infantry', 'bunker', 'vulcan', 'hind', 'hokum', 'hip', 'm1', 'm2', 'm113', 'm35', 'gi', 'm109', 'hmmwv', 'm551'];
type Item = { name: string; make: () => THREE.Object3D };
const building = (name: string, kind: BuildingKind, w: number, l: number, h: number, i: number, friendly = true): Item => ({
  name,
  make: () => buildingMesh({ x: 0, z: 0, w, l, h, rot: 0, kind, friendly }, i),
});
const all: Item[] =
  q.get('set') === 'buildings'
    ? [
        building('house', 'house', 12, 9, 6, 1),
        building('house2', 'house', 15, 11, 8, 2),
        building('house3', 'house', 11, 8, 5.5, 7),
        building('block', 'block', 22, 14, 14, 3),
        building('block2', 'block', 25, 16, 19, 4),
        building('church', 'church', 8, 8, 34, 5),
        building('nave', 'nave', 10, 20, 15, 5),
        building('hut', 'house', 8, 6, 4, 6, false),
        building('hangar', 'hangar', 26, 46, 12, 0),
        building('tower', 'tower', 8, 8, 18, 0),
        building('barracks', 'barracks', 12, 30, 5, 0),
        building('tank', 'tank', 10, 10, 7, 0),
        building('tent', 'tent', 10, 22, 4, 0),
        building('bladder', 'bladder', 7, 11, 1.2, 0),
      ]
    : [
        ...KINDS.map((k) => ({ name: k, make: () => unitModel(k) })),
        { name: 'apache', make: apacheModel },
        { name: 'kiowa', make: scoutModel },
      ];
const only = q.get('only')?.split(',');
const items = only ? all.filter((i) => only.includes(i.name)) : all;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.AmbientLight(0xffffff, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.9);
sun.position.set(-0.6, 1, 0.35);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#5c8a3c' }));
scene.add(ground);

const az = (Number(q.get('az') ?? 35) * Math.PI) / 180;
const el = (Number(q.get('el') ?? 18) * Math.PI) / 180;
const cols = Math.min(items.length, Math.ceil(Math.sqrt(items.length * (innerWidth / innerHeight) / 1.3)));
const rows = Math.ceil(items.length / cols);
const cw = innerWidth / cols, ch = innerHeight / rows;

const labels = document.createElement('div');
labels.style.cssText = 'position:absolute;left:0;top:0;font:12px monospace;color:#fff;pointer-events:none';
document.body.appendChild(labels);

const models = items.map((it, i) => {
  const m = it.make();
  // ?rotor=0 takes the rotors off, so the camera frames the fuselage
  if (q.get('rotor') === '0') m.getObjectByName('rotor')?.removeFromParent();
  m.visible = false;
  scene.add(m);
  const box = new THREE.Box3().setFromObject(m);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.z, size.y * 1.4) * 0.62;
  const cam = new THREE.PerspectiveCamera(30, cw / ch, 0.1, 1000);
  const d = r / Math.tan((15 * Math.PI) / 180);
  cam.position.set(centre.x + Math.sin(az) * Math.cos(el) * -d, centre.y + Math.sin(el) * d, centre.z - Math.cos(az) * Math.cos(el) * d);
  cam.lookAt(centre);
  const col = i % cols, row = Math.floor(i / cols);
  const l = document.createElement('div');
  l.style.cssText = `position:absolute;left:${col * cw + 6}px;top:${row * ch + 4}px`;
  l.textContent = `${it.name}  ${triangles(m)} tris`;
  labels.appendChild(l);
  return { m, cam, col, row };
});

const look = q.get('look') ?? 'day';
if (look === 'night') {
  scene.children.forEach((o) => {
    if (o instanceof THREE.Light) o.intensity *= 0.09;
  });
}
scene.background = new THREE.Color(look === 'night' ? '#070b1c' : '#86aee0');

function draw(t: number) {
  for (const { m, cam, col, row } of models) {
    const spin = m.getObjectByName('spin');
    if (spin) spin.rotation.y = t * 0.0004;
    m.visible = true;
    const y = innerHeight - (row + 1) * ch;
    renderer.setViewport(col * cw, y, cw, ch);
    renderer.setScissor(col * cw, y, cw, ch);
    renderer.render(scene, cam);
    m.visible = false;
  }
}
renderer.setAnimationLoop(draw);
