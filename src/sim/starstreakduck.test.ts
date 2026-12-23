import { describe, expect, it } from 'vitest';
import { createCombat, damage, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates, duckSpot, WARY_AGL, WARY_WAIT } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, makeHill, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit } from './units';
import { spot } from './spotting';
import { createCoop } from './coop';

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
    expect(c.spent.starstreak).toBe(1);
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

/** A second Hind beside the first, in this mode, at (x, z). */
function another(world: World, c: Combat, x: number, z: number, mode: 'wait' | 'attack'): Unit {
  const u: Unit = {
    id: c.units.length, kind: 'hind', x, y: terrainHeight(world, x, z) + 25, z, heading: Math.PI, hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group: 1,
    air: { vx: 0, vy: 0, vz: 0, mode, modeTime: 0, gunCool: 99, aam: 0, falling: false },
  };
  c.units.push(u);
  c.los.push(true);
  c.threats = createThreatStates(c.units);
  spot(c, u.id);
  return u;
}

const agl = (world: World, u: Unit) => u.y - terrainHeight(world, u.x, u.z);

describe('Hinds after losing one to a Starstreak (section 34)', () => {
  it('a Starstreak kill makes the rest wary; other kills do not', () => {
    const world = flatWorld();
    const { c, h, hind } = shot(world, 1, RANGE);
    for (let t = 0; t < 8 && hind.alive; t += DT) stepCombat(c, h, world, idle(), DT);
    expect(hind.alive).toBe(false);
    expect(c.hindsWary).toBe(true);
    const other = shot(world, 2, RANGE);
    damage(other.c, other.hind, 'sidewinder', 1);
    damage(other.c, other.hind, 'hellfire', 1);
    expect(other.hind.alive).toBe(false);
    expect(other.c.hindsWary).toBeFalsy();
  });

  it('a waiting Hind sinks from 15 m to WARY_WAIT', () => {
    const world = flatWorld();
    const run = (wary: boolean) => {
      const { c, h } = shot(world, 3, RANGE);
      c.missiles = [];
      const u = another(world, c, 3000, -9000, 'wait');
      c.hindsWary = wary;
      for (let t = 0; t < 6; t += DT) stepCombat(c, h, world, idle(), DT);
      return agl(world, u);
    };
    expect(run(false)).toBeCloseTo(15, 0);
    expect(run(true)).toBeCloseTo(WARY_WAIT, 0);
  });

  it('coming in to attack, it stays at WARY_AGL until its own missiles reach, then comes up', () => {
    const world = flatWorld();
    const { c, h } = shot(world, 4, RANGE);
    c.missiles = [];
    c.units[0].alive = false;
    const u = another(world, c, 0, -6000, 'attack');
    c.hindsWary = true;
    let far = 0, near = 0;
    for (let t = 0; t < 60; t += DT) {
      stepCombat(c, h, world, idle(), DT);
      const d = Math.hypot(u.x, u.z);
      if (d > 4000 && d < 5000) far = Math.max(far, agl(world, u));
      if (d < 3000) near = Math.max(near, agl(world, u));
    }
    expect(far).toBeLessThan(WARY_AGL + 1.5);
    expect(near).toBeGreaterThan(25);
  });
});

describe('Hinds that have learnt to fear the Starstreak (section 37)', () => {
  it('a waiting Hind sits at WARY_WAIT from the start when the war has taught it', () => {
    const world = flatWorld();
    const { c, h } = shot(world, 3, RANGE);
    c.missiles = [];
    const u = another(world, c, 3000, -9000, 'wait');
    world.war = { lessons: { ridges: false, guns: false, ambush: null, streak: true, attention: 0 } } as unknown as World['war'];
    try {
      for (let t = 0; t < 6; t += DT) stepCombat(c, h, world, idle(), DT);
    } finally {
      world.war = undefined;
    }
    expect(c.hindsWary).toBeFalsy();
    expect(agl(world, u)).toBeCloseTo(WARY_WAIT, 0);
  });
});

describe("a co-op guest's Starstreaks (section 35)", () => {
  it('the guest tells the host when it fires one at a Hind', () => {
    const world = flatWorld();
    const { c, h } = shot(world, 1, RANGE);
    c.coop = createCoop('guest');
    stepCombat(c, h, world, idle(), DT);
    stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
    expect(c.stores.starstreak).toBe(0);
    expect(c.coop.launches).toEqual([{ id: 1, target: 0, from: expect.any(Array), streak: 1 }]);
  });

  it("the host's Hind may catch the guest's flash and duck behind the hill; no flares for it", () => {
    const tally = (world: World) => {
      let ducked = 0, broke = 0, flared = 0;
      for (let seed = 1; seed <= 80; seed++) {
        const { c, h, hind } = shot(world, seed, RANGE);
        c.missiles = [];
        c.coop = createCoop('host');
        c.coop.aams.push({ id: 1, target: 0, from: [600, 30, 0], streak: 1, at: c.time });
        for (let t = 0; t < 4; t += DT) stepCombat(c, h, world, idle(), DT);
        if (hind.air!.duck) ducked++;
        else if (hind.air!.breakUntil !== undefined) broke++;
        if (hind.air!.flares !== undefined) flared++;
      }
      return { ducked, broke, flared };
    };
    const hill = tally(hillWorld());
    expect(hill.ducked).toBeGreaterThan(3);
    expect(hill.flared).toBe(0);
    // with no cover it only breaks
    const open = tally(flatWorld());
    expect(open.ducked).toBe(0);
    expect(open.broke).toBeGreaterThan(3);
    expect(open.flared).toBe(0);
  });
});

