import { describe, expect, it } from 'vitest';
import { batteryBusy } from './artillery';
import { createCombat, eyePos, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates, IR_JAM_NIGHT, JAM_FIX, JAM_FIX_ERROR, JAM_HEAR, visualRange } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

const input = (realistic = false): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0, realistic });

/**
 * A ZSU-23-4 (radar, group 0) and a bunker (by eye, group 1), both 4 km north, too far to see a
 * helicopter hovering low at (0, 0); a truck far away (group 2).
 */
function setup(world: World): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  const units: [UnitKind, number, number, number][] = [
    ['zsu', 0, -4000, 0],
    ['bunker', 300, -4000, 1],
    ['truck', 20000, -20000, 2],
  ];
  c.units = units.map(([kind, x, z, group], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = [-99, -99, -99];
  const h = createFlyingHeli(0, 0, 0, 20);
  h.agl = 20;
  c.react.shooter = eyePos(h);
  return { c, h };
}

function run(c: Combat, h: Heli, world: World, seconds: number, realistic = false) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, input(realistic), DT);
}

const alerted = (c: Combat, g: number) => (c.alerted[g] ?? -99) > c.time;

describe('the radar jammer', () => {
  it('is heard by radar crews in line of sight, not by crews that aim by eye', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 1);
    expect(alerted(c, 0)).toBe(false);
    c.radarJam = true;
    run(c, h, world, 1);
    expect(alerted(c, 0)).toBe(true);
    expect(alerted(c, 1)).toBe(false);
    // the bearing is not a radar track: still out of its sight, it neither tracks nor fires
    expect(c.threats[0].seen).toBe(false);
    expect(c.threats[0].track).toBe(0);
  });

  it('is not heard beyond JAM_HEAR', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.radarJam = true;
    c.units[0].z = -(JAM_HEAR + 500);
    run(c, h, world, 1);
    expect(alerted(c, 0)).toBe(false);
  });

  it('no longer makes you easier to see by eye', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    const plain = visualRange(c, h);
    c.radarJam = true;
    expect(visualRange(c, h)).toBeCloseTo(plain);
  });
});

describe('the IR jammer', () => {
  it('shows by day to nobody, and by night a little in their night sights', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    const day = visualRange(c, h);
    c.irJam = true;
    expect(visualRange(c, h)).toBeCloseTo(day);
    c.night = true;
    c.irJam = false;
    const night = visualRange(c, h);
    c.irJam = true;
    expect(visualRange(c, h)).toBeCloseTo(night * IR_JAM_NIGHT);
  });

  it('is never located', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.irJam = true;
    run(c, h, world, JAM_FIX * c.skill.track + 10);
    expect(c.react.searches.size).toBe(0);
    expect(batteryBusy(c)).toBe(false);
  });
});

describe('a radar jammer left on', () => {
  it('is located: a grid near you that they search and shell, and on Easy you are told', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.radarJam = true;
    run(c, h, world, JAM_FIX * c.skill.track - 2);
    expect(c.react.searches.size).toBe(0);
    run(c, h, world, 3);
    const s = c.react.searches.get(0);
    expect(s).toBeDefined();
    expect(Math.hypot(s!.at[0], s!.at[2])).toBeLessThan(JAM_FIX_ERROR * 4);
    expect(c.react.searches.has(2)).toBe(false);
    expect(batteryBusy(c)).toBe(true);
    expect(c.alert).toBe('JAMMER LOCATED BY ENEMY');
  });

  it('on Realistic, you are not told', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.radarJam = true;
    run(c, h, world, JAM_FIX * c.skill.track + 1, true);
    expect(c.react.searches.has(0)).toBe(true);
    expect(c.alert).not.toBe('JAMMER LOCATED BY ENEMY');
  });

  it('in short bursts is never located', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    for (let i = 0; i < 8; i++) {
      c.radarJam = true;
      run(c, h, world, 12);
      c.radarJam = false;
      run(c, h, world, 8);
    }
    expect(c.react.searches.size).toBe(0);
    expect(batteryBusy(c)).toBe(false);
  });

  it('is not located with the enemy reactions off', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.react.on = false;
    c.radarJam = true;
    run(c, h, world, JAM_FIX * c.skill.track + 5);
    expect(batteryBusy(c)).toBe(false);
  });
});
