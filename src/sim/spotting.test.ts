import { describe, expect, it } from 'vitest';
import { createCombat, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { FORGET, isSpotted, lastSeen, stepSpotting } from './spotting';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0, realistic: true };
}

/** Units north of a helicopter hovering at (0, 0) facing north, all in sight. */
function setup(kinds: [UnitKind, number, number][]): { c: Combat; h: Heli; world: World } {
  const world = flatWorld();
  const c = createCombat(world, 7);
  c.units = kinds.map(([kind, x, z], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0 }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  return { c, h: createFlyingHeli(0, 0, 0, 20), world };
}

function run(c: Combat, h: Heli, secs: number, realistic = true) {
  for (let t = 0; t < secs; t += DT) {
    c.time += DT;
    stepSpotting(c, h, 0, realistic, DT);
  }
}

describe('spotting', () => {
  it('a tank off the nose at 4 km that has not seen you stays unknown', () => {
    const { c, h } = setup([['tank', 2500, -3500]]);
    run(c, h, 10);
    expect(isSpotted(c, 0)).toBe(false);
  });

  it('anything that has seen you is spotted at once, before it can fire', () => {
    const { c, h } = setup([['infantry', 2500, -2500]]);
    c.threats[0].seen = true;
    run(c, h, DT);
    expect(isSpotted(c, 0)).toBe(true);
  });

  it('near ones are seen by eye: 1.5 km realistic, 2.5 km easy', () => {
    const a = setup([['truck', 1000, 1000]]);
    run(a.c, a.h, DT);
    expect(isSpotted(a.c, 0)).toBe(true);
    const b = setup([['truck', 1400, 1400]]);
    run(b.c, b.h, DT);
    expect(isSpotted(b.c, 0)).toBe(false);
    run(b.c, b.h, DT, false);
    expect(isSpotted(b.c, 0)).toBe(true);
  });

  it('held near the crosshair: 1 s inside 3 km, 2 s beyond, the gunner finds it', () => {
    const { c, h } = setup([['tank', 0, -2500], ['tank', 0, -5000]]);
    run(c, h, 0.9);
    expect(isSpotted(c, 0)).toBe(false);
    run(c, h, 0.2);
    expect(isSpotted(c, 0)).toBe(true);
    expect(isSpotted(c, 1)).toBe(false);
    run(c, h, 1);
    expect(isSpotted(c, 1)).toBe(true);
  });

  it('out of sight it leaves a last-seen mark, then is forgotten', () => {
    const { c, h } = setup([['tank', 0, -1000]]);
    run(c, h, DT);
    c.los[0] = false;
    run(c, h, 1);
    expect(isSpotted(c, 0)).toBe(false);
    expect(lastSeen(c).map((e) => e.id)).toEqual([0]);
    c.los[0] = true;
    run(c, h, DT);
    expect(isSpotted(c, 0)).toBe(true);
    c.los[0] = false;
    run(c, h, FORGET + 1);
    expect(lastSeen(c)).toEqual([]);
  });

  it('Tab skips the unspotted; a click locks and spots one', () => {
    const { c, h, world } = setup([['tank', 2500, -3500]]);
    stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    expect(c.lock).toBe(null);
    stepCombat(c, h, world, { ...idle(), lockUnit: 0 }, DT);
    expect(c.lock).toBe(0);
    expect(isSpotted(c, 0)).toBe(true);
  });
});
