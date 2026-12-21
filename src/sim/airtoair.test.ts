import { describe, expect, it } from 'vitest';
import { aamHarm, createCombat, SIDEWINDER_FUSE, seekerQuality, stepCombat, weaponAccuracy, type Combat, type CombatInput } from './combat';
import { BASE_SKILL, createThreatStates, HIND_FLARES, launchSeen, LAUNCH_SEEN } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit } from './units';
import { spot } from './spotting';

// Section 23: Hinds against our Sidewinders and Stingers.

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

/** One Hind 2 km north of a hovering helicopter; heading 0 faces north (away), PI faces us. */
function hindAt(world: World, seed: number, heading: number, altitude: number, mode: 'wait' | 'attack' = 'wait'): { c: Combat; h: Heli; hind: Unit } {
  const c = createCombat(world, seed);
  const z = -2000;
  const hind: Unit = {
    id: 0, kind: 'hind', x: 0, y: terrainHeight(world, 0, z) + 15, z, heading, hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group: 0,
    air: { vx: 0, vy: 0, vz: 0, mode, modeTime: 0, gunCool: 99, aam: 0, falling: false },
  };
  c.units = [hind];
  c.los = [true];
  c.threats = createThreatStates(c.units);
  c.react.on = false;
  spot(c, 0);
  const h = createFlyingHeli(0, 0, 0, altitude);
  // the flight model sets this as it flies; the Hind's eyes go by it
  h.agl = altitude;
  return { c, h, hind };
}

function fireAt(c: Combat, h: Heli, world: World) {
  stepCombat(c, h, world, { ...idle(), select: 'sidewinder' }, DT);
  stepCombat(c, h, world, { ...idle(), lockUnit: 0 }, DT);
  stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
}

function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, idle(), DT);
}

/** Fire one missile at the Hind for each seed: how many killed, crippled, or missed. */
function tally(world: World, heading: number, altitude: number, mode: 'wait' | 'attack', kiowa = false) {
  const out = { killed: 0, crippled: 0, missed: 0 };
  for (let seed = 1; seed <= 80; seed++) {
    const { c, h, hind } = hindAt(world, seed, heading, altitude, mode);
    if (kiowa) {
      h.frame = 'kiowa';
      c.stingers = true;
    }
    fireAt(c, h, world);
    run(c, h, world, 9);
    if (!hind.alive) out.killed++;
    else if (hind.crippled) out.crippled++;
    else out.missed++;
  }
  return out;
}

describe('air-to-air damage by miss distance', () => {
  it('the Sidewinder does full damage close in, 40 % at the fuse edge, kills inside about 6 m', () => {
    expect(aamHarm(0, false, 0)).toBe(1);
    expect(aamHarm(3, false, 0)).toBe(1);
    expect(aamHarm(SIDEWINDER_FUSE, false, 0)).toBeCloseTo(0.4, 5);
    const kill = UNIT_TYPES.hind.hp / 12;
    expect(aamHarm(6, false, 0)).toBeGreaterThan(kill);
    expect(aamHarm(7, false, 0)).toBeLessThan(kill);
  });

  it('a Stinger hit kills a Hind about half the time and cripples it otherwise', () => {
    const kill = UNIT_TYPES.hind.hp / 12;
    expect(aamHarm(0, true, 0)).toBeLessThan(kill);
    expect(aamHarm(0, true, 1)).toBeGreaterThan(kill);
    // even the weakest hit leaves it at half health or less
    expect(UNIT_TYPES.hind.hp - 12 * aamHarm(0, true, 0)).toBeLessThanOrEqual(UNIT_TYPES.hind.hp / 2);
  });
});

describe('seeker quality', () => {
  const world = flatWorld();
  const hind = (heading: number): Unit => ({ id: 0, kind: 'hind', x: 0, y: terrainHeight(world, 0, -2000) + 15, z: -2000, heading, hp: 8, alive: true, enemy: true, group: 0 });
  const level: [number, number, number] = [0, terrainHeight(world, 0, 0) + 17, 0];

  it('best up its tail, poorer on the beam, poor head-on', () => {
    const tail = seekerQuality(hind(0), world, level);
    const beam = seekerQuality(hind(Math.PI / 2), world, level);
    const head = seekerQuality(hind(Math.PI), world, level);
    expect(tail).toBeCloseTo(1, 2);
    expect(beam).toBeLessThan(tail);
    expect(head).toBeLessThan(beam);
    expect(head).toBeCloseTo(0.4, 2);
  });

  it('looking down on a low Hind against the ground costs a quarter', () => {
    const above: [number, number, number] = [0, terrainHeight(world, 0, 0) + 300, 0];
    expect(seekerQuality(hind(0), world, above)).toBeCloseTo(0.75, 2);
  });
});

describe('ranges', () => {
  it('Sidewinder good to 3 km, gone past 5; Stinger good to 2.5, gone past 4.5', () => {
    expect(weaponAccuracy('sidewinder', 3000, 0, true)).toBe(3);
    expect(weaponAccuracy('sidewinder', 4800, 0, true)).toBe(1);
    expect(weaponAccuracy('sidewinder', 5500, 0, true)).toBe(0);
    expect(weaponAccuracy('sidewinder', 2500, 0, true, true)).toBe(3);
    expect(weaponAccuracy('sidewinder', 4000, 0, true, true)).toBe(1);
    expect(weaponAccuracy('sidewinder', 5000, 0, true, true)).toBe(0);
  });
});

describe('the Hind sees the launch', () => {
  const hind: Unit = { id: 0, kind: 'hind', x: 0, y: 15, z: -2000, heading: Math.PI, hp: 8, alive: true, enemy: true, group: 0 };
  const us: [number, number, number] = [0, 20, 0];

  it('off its nose, side and tail; less when busy, far less when it has not seen you', () => {
    expect(launchSeen(hind, us, true, false, BASE_SKILL)).toBeCloseTo(LAUNCH_SEEN.nose, 5);
    expect(launchSeen({ ...hind, heading: Math.PI / 2 }, us, true, false, BASE_SKILL)).toBeCloseTo(LAUNCH_SEEN.side, 5);
    expect(launchSeen({ ...hind, heading: 0 }, us, true, false, BASE_SKILL)).toBeCloseTo(LAUNCH_SEEN.tail, 5);
    expect(launchSeen(hind, us, true, true, BASE_SKILL)).toBeCloseTo(LAUNCH_SEEN.nose / 2, 5);
    expect(launchSeen(hind, us, false, false, BASE_SKILL)).toBeCloseTo(LAUNCH_SEEN.nose / 3, 5);
  });
});

describe('Sidewinder against a Hind', () => {
  const world = flatWorld();

  it('a surprise shot up its tail almost always kills', () => {
    // low over the ground 2 km off, it never sees us
    const r = tally(world, 0, 8, 'wait');
    expect(r.killed).toBeGreaterThanOrEqual(72);
  });

  it('head-on at a Hind that is after you is a gamble: fewer kills, some crippled, some missed', () => {
    const r = tally(world, Math.PI, 40, 'attack');
    expect(r.killed).toBeLessThan(56);
    expect(r.killed).toBeGreaterThan(10);
    expect(r.crippled + r.missed).toBeGreaterThan(24);
  });

  it('a Stinger head-on kills less often than a Sidewinder', () => {
    const side = tally(world, Math.PI, 40, 'attack');
    const stinger = tally(world, Math.PI, 40, 'attack', true);
    expect(stinger.killed).toBeLessThan(side.killed);
  });

  it('a Hind that sees it coming flares and breaks, and its flares run out', () => {
    const { c, h, hind } = hindAt(world, 3, Math.PI, 40, 'attack');
    // it always sees these
    c.skill = { ...c.skill, track: 0.1 };
    for (let k = 0; k < 3; k++) {
      c.stores.sidewinder = 2;
      fireAt(c, h, world);
      run(c, h, world, 3);
      if (!hind.alive) break;
      hind.hp = UNIT_TYPES.hind.hp;
      hind.crippled = false;
      c.missiles = [];
    }
    expect(hind.air!.flares ?? HIND_FLARES).toBeLessThan(HIND_FLARES);
    expect(hind.air!.flares ?? HIND_FLARES).toBeGreaterThanOrEqual(0);
    expect(hind.air!.breakUntil).toBeDefined();
  });
});

describe('a crippled Hind', () => {
  const world = flatWorld();

  it('turns for home trailing smoke, holds fire, and does not come back', () => {
    const { c, h, hind } = hindAt(world, 5, Math.PI, 40, 'attack');
    hind.air!.homeX = 0;
    hind.air!.homeZ = -6000;
    hind.air!.aam = 2;
    hind.hp = UNIT_TYPES.hind.hp / 2;
    run(c, h, world, 2);
    expect(hind.crippled).toBe(true);
    expect(hind.air!.mode).toBe('return');
    expect(c.blasts.some((b) => b.kind === 'smoke')).toBe(true);
    run(c, h, world, 60);
    expect(c.enemyMissiles.length).toBe(0);
    expect(hind.air!.aam).toBe(2);
    expect(['return', 'wait']).toContain(hind.air!.mode);
    expect(hind.z).toBeLessThan(-3000);
  });
});
