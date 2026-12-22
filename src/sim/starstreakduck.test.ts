import { describe, expect, it } from 'vitest';
import { createCombat, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates, duckSpot } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, makeHill, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit } from './units';
import { spot } from './spotting';

// PLAN.md section 32: a Hind that catches a Starstreak's launch flash dives for cover.

const DT = 1 / 60;
const RANGE = 5500;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

/** A low hill just in front of the Hind: over it the Hind shows, down behind it it doesn't. */
function hillWorld(range = RANGE): World {
  const world = flatWorld();
  const hill = makeHill(0, -range + 160, 12, 70, 6, 0, 1, 0);
  world.hills.push(hill);
  const iz = Math.floor((-range + 160) / 600);
  for (let ix = -2; ix <= 1; ix++) for (let k = iz - 2; k <= iz + 2; k++) world.grid.set(ix * 10007 + k, [hill]);
  return world;
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

/** One Hind hovering RANGE north, facing us, and a helicopter with Starstreaks up and locked on it. */
function shot(world: World, seed: number, range: number): { c: Combat; h: Heli; hind: Unit } {
  const c = createCombat(world, seed);
  const z = -range;
  const hind: Unit = {
    id: 0, kind: 'hind', x: 0, y: terrainHeight(world, 0, z) + 15, z, heading: Math.PI, hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group: 0,
    air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 99, aam: 0, falling: false },
  };
  c.units = [hind];
  c.los = [true];
  c.threats = createThreatStates(c.units);
  c.react.on = false;
  spot(c, 0);
  const h = createFlyingHeli(0, 0, 0, 30);
  h.agl = 30;
  c.stores.sidewinder = 0;
  c.stores.starstreak = 2;
  stepCombat(c, h, world, { ...idle(), select: 'sidewinder' }, DT);
  stepCombat(c, h, world, { ...idle(), lockUnit: 0 }, DT);
  stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
  return { c, h, hind };
}

function tally(world: World, range = RANGE) {
  let escaped = 0, ducked = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const { c, h, hind } = shot(world, seed, range);
    expect(c.stores.starstreak).toBe(1);
    let down = false;
    for (let t = 0; t < 8; t += DT) {
      stepCombat(c, h, world, idle(), DT);
      down ||= !!hind.air!.duck;
    }
    if (down) ducked++;
    if (hind.alive) escaped++;
  }
  return { escaped, ducked };
}

describe('a Hind against a Starstreak', () => {
  it('duckSpot: none on open ground; behind a hill, the nearest spot the hill hides', () => {
    const eye: [number, number, number] = [0, 30, 0];
    const hind = { x: 0, y: 15, z: -RANGE, heading: Math.PI, kind: 'hind' } as Unit;
    expect(duckSpot(flatWorld(), hind, eye)).toBeNull();
    const world = hillWorld();
    hind.y = terrainHeight(world, 0, -RANGE) + 15;
    expect(duckSpot(world, hind, eye)).toEqual([0, -RANGE]);
  });

  it('on open ground ducking is no use: the darts find it every time', () => {
    const r = tally(flatWorld());
    expect(r.ducked).toBe(0);
    expect(r.escaped).toBe(0);
  });

  it('with a hill at hand, a Hind that catches the flash sometimes gets down behind it in time', () => {
    const r = tally(hillWorld());
    expect(r.ducked).toBeGreaterThan(3);
    expect(r.escaped).toBeGreaterThan(0);
    expect(r.escaped).toBeLessThanOrEqual(r.ducked);
    expect(r.escaped).toBeLessThan(40);
  });

  it('close in it has no time: the darts are there before it is down', () => {
    const r = tally(hillWorld(2000), 2000);
    expect(r.escaped).toBeLessThanOrEqual(2);
  });
});
