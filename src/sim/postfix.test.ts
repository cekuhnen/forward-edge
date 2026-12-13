import { describe, expect, it } from 'vitest';
import { createCombat, eyePos, stepCombat, suitsWeapon, type Combat, type CombatInput } from './combat';
import { createThreatStates, enemyFire } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { FIX_CALL_DELAY, FIX_FIRST, FIX_FLOOR, liveFixes } from './postfix';
import { POST_UPDATE } from './react';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

const input = (realistic = false): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0, realistic });

/** A post 2 km north of the helicopter (unit 0), a truck of its group behind it, and plain infantry. */
function setup(world: World, seed = 7): { c: Combat; h: Heli } {
  const c = createCombat(world, seed);
  const units: [UnitKind, number, number, number, boolean?][] = [
    ['infantry', 0, -2000, 0, true],
    ['truck', 0, -3500, 0],
    ['infantry', 9000, -9000, 1],
  ];
  c.units = units.map(([kind, x, z, group, post], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, post }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = [-99, -99];
  const h = createFlyingHeli(0, 0, 0, 20);
  h.agl = 20;
  c.react.shooter = eyePos(h);
  return { c, h };
}

function run(c: Combat, h: Heli, world: World, seconds: number, realistic = false) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, input(realistic), DT);
}

const postIn = (c: Combat) => {
  const f = c.react.fixes.get(0)!;
  return Math.hypot(f.x - c.units[0].x, f.z - c.units[0].z) <= f.r;
};

describe('a fix on a post that transmits', () => {
  it('is taken when the post sends its grid, with the post inside the circle', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4);
    const f = c.react.fixes.get(0);
    expect(f).toBeDefined();
    expect(f!.r).toBe(FIX_FIRST.easy);
    expect(postIn(c)).toBe(true);
    expect(liveFixes(c).map((x) => x.id)).toEqual([0]);
  });

  it('halves with each further transmission down to the floor, the post always inside', () => {
    const world = flatWorld();
    for (const seed of [1, 2, 3, 4, 5]) {
      const { c, h } = setup(world, seed);
      run(c, h, world, 4);
      const radii = [c.react.fixes.get(0)!.r];
      for (let i = 0; i < 4; i++) {
        run(c, h, world, POST_UPDATE);
        radii.push(c.react.fixes.get(0)!.r);
        expect(postIn(c)).toBe(true);
      }
      expect(radii).toEqual([200, 100, 50, 50, 50]);
    }
  });

  it('is called on the radio a few seconds later: Easy with clock and range', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4);
    expect(c.alert).toContain('SPOTTED BY OBSERVATION POST');
    run(c, h, world, FIX_CALL_DELAY + 0.5);
    expect(c.alert).toMatch(/^OP TRANSMITTING 12 O'CLOCK [12]\.\d KM$/);
    // once only
    c.alert = '';
    run(c, h, world, POST_UPDATE + 1);
    expect(c.alert).not.toContain('OP TRANSMITTING');
  });

  it('Realistic: wider, a higher floor, and only the grid on the radio', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4, true);
    expect(c.react.fixes.get(0)!.r).toBe(FIX_FIRST.realistic);
    run(c, h, world, FIX_CALL_DELAY + 0.5, true);
    expect(c.alert).toMatch(/^ENEMY TRANSMITTER, GRID \d\d-\d\d$/);
    run(c, h, world, POST_UPDATE * 3, true);
    expect(c.react.fixes.get(0)!.r).toBe(FIX_FLOOR.realistic);
  });

  it('is never taken on a post that has not seen you', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    h.x = 20000;
    run(c, h, world, 30);
    expect(c.react.fixes.size).toBe(0);
  });

  it('leaves the map when the post is dead', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4);
    c.units[0].alive = false;
    expect(liveFixes(c)).toEqual([]);
  });

  it('reaches a co-op guest as enemy fire', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    enemyFire(c, h, { k: 'fix', id: 0, x: 10, z: -1990, r: 200 });
    expect(liveFixes(c)[0]).toMatchObject({ id: 0, x: 10, z: -1990, r: 200 });
  });
});

describe('a post is worth a Hellfire', () => {
  it('unlike plain infantry', () => {
    const world = flatWorld();
    const { c } = setup(world);
    expect(suitsWeapon('hellfire', c.units[0])).toBe(true);
    expect(suitsWeapon('hellfire', c.units[2])).toBe(false);
  });
});
