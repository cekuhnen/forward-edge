import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCombat } from '../sim/combat';
import { generateWorld } from '../sim/terrain';
import { CombatView } from './combatView';

/** The meshes drawn in the infrared picture (the group shown only in the night-vision look). */
function irShown(view: CombatView) {
  const ir = (view as unknown as { ir: THREE.Group }).ir;
  let n = 0;
  ir.traverse((o) => {
    if (o !== ir && o.visible && (o as THREE.Mesh).isMesh) n++;
  });
  return n;
}

describe('smoke on night vision', () => {
  const world = { ...generateWorld(1986), hills: [], grid: new Map() };
  const scene = () => {
    const c = createCombat(world, 7);
    c.blasts = [];
    c.missiles = [];
    for (const u of c.units) u.alive = true;
    return c;
  };
  const eye = new THREE.Vector3(0, 300, 0);

  for (const look of ['flir', 'night'] as const) {
    it(`motor smoke, rocket tails and wreck smoke get an infrared copy (${look})`, () => {
      const view = new CombatView(new THREE.Scene(), world);
      view.setLook(look);
      const c = scene();
      view.setUnits(c.units);
      view.sync(c, eye);
      const before = irShown(view);
      c.blasts.push({ kind: 'smoke', p: [0, 100, 0], age: 1, life: 6 }, { kind: 'trail', p: [10, 100, 0], age: 0.1, life: 3.5 });
      c.missiles.push({ kind: 'rocket', p: [0, 100, 50], v: [0, 0, 700], travelled: 80 } as (typeof c.missiles)[number]);
      const wreck = c.units.find((u) => !u.air)!;
      wreck.alive = false;
      view.sync(c, eye);
      // its smoke climbs from the moment it was hit
      c.time += 30;
      view.sync(c, eye);
      // two smoke puffs, a rocket tail, and the wreck's climbing column
      expect(irShown(view) - before).toBeGreaterThan(10);
    });
  }

  it('draws no infrared smoke by day', () => {
    const view = new CombatView(new THREE.Scene(), world);
    view.setLook('day');
    const c = scene();
    view.setUnits(c.units);
    c.blasts.push({ kind: 'smoke', p: [0, 100, 0], age: 1, life: 6 });
    view.sync(c, eye);
    expect(irShown(view)).toBe(0);
  });
});
