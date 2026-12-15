import { describe, expect, it } from 'vitest';
import { createCombat, damage, eyePos, killUnit, lineOfSight, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { alarmAt, alarmGroup, FIRING_RADIUS, hullDown, LAID_RADIUS, LAID_TIME, laidOn, shotFrom } from './react';
import { generateWorld, makeHill, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import type { EnemyLine } from './mission';

const DT = 1 / 60;
const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });

/** Flat, with a low rise 1 km north of the helicopter: ground to go hull-down behind. */
function riseWorld(): World {
  const world: World = { ...generateWorld(1986), hills: [], grid: new Map() };
  const hill = makeHill(0, -1000, 4, 40, 6, 0, 1, 0);
  world.hills.push(hill);
  for (let ix = -2; ix <= 2; ix++) for (let iz = -4; iz <= 0; iz++) world.grid.set(ix * 10007 + iz, [hill]);
  return world;
}

/** Units as [kind, x, z, group]; the helicopter hovers at (0, 0), 20 m up. */
function setup(world: World, line: EnemyLine, kinds: [UnitKind, number, number, number?][]): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.line = line;
  c.units = kinds.map(([kind, x, z, group], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: group ?? 0 }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = [-99, -99, -99];
  const h = createFlyingHeli(0, 0, 0, 20);
  c.react.shooter = eyePos(h);
  return { c, h };
}

function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, idle(), DT);
}

describe('hull-down (20.7)', () => {
  it('when a tank is killed, the others back behind the rise: hull hidden, turret showing, harder to hurt', () => {
    const world = riseWorld();
    const { c, h } = setup(world, 1, [['tank', 0, -930], ['tank', 30, -930], ['tank', -30, -930]]);
    const eye = eyePos(h);
    killUnit(c, c.units[0]);
    alarmGroup(c, world, 0, [0, 0, -930]);
    // their guess of where you are is off at random: here they guess right
    c.react.groups.get(0)!.from = eye;
    run(c, h, world, 60);
    for (const u of c.units.slice(1)) {
      expect(hullDown(c, u)).toBe(true);
      const y = terrainHeight(world, u.x, u.z);
      expect(lineOfSight(world, eye, [u.x, y + 1, u.z])).toBe(false);
      // still facing you (you are to the south: heading 180°)
      expect(Math.cos(u.heading)).toBeLessThan(-0.9);
    }
    const u = c.units[1];
    const before = u.hp;
    damage(c, u, 'round', 0.1);
    const hull = before - u.hp;
    const open = c.units[2];
    c.react.moves.delete(open.id);
    const b2 = open.hp;
    damage(c, open, 'round', 0.1);
    expect(hull).toBeLessThan(b2 - open.hp);
  });

  it('3rd line crews only scatter, as before', () => {
    const world = riseWorld();
    const { c, h } = setup(world, 3, [['tank', 0, -930], ['tank', 30, -930]]);
    killUnit(c, c.units[0]);
    alarmGroup(c, world, 0, [0, 0, -930]);
    run(c, h, world, 60);
    expect(hullDown(c, c.units[1])).toBe(false);
  });
});

describe('lying in wait (20.7)', () => {
  it('rockets or Hellfires from one spot leave the guns laid on it for 3 minutes', () => {
    const world = riseWorld();
    const { c } = setup(world, 2, [['zsu', 0, -2000], ['tank', 50, -2000]]);
    alarmAt(c, world, [50, 0, -2000], [0, 20, 0]);
    expect(laidOn(c, c.units[0], 0, LAID_RADIUS - 10)).toBe(true);
    expect(laidOn(c, c.units[0], 0, LAID_RADIUS + 50)).toBe(false);
    c.time += LAID_TIME + 1;
    expect(laidOn(c, c.units[0], 0, 0)).toBe(false);
  });

  it('show yourself there again and the gun is tracking at once', () => {
    const world: World = { ...generateWorld(1986), hills: [], grid: new Map() };
    const { c, h } = setup(world, 1, [['zsu', 0, -800]]);
    alarmAt(c, world, [0, 0, -800], eyePos(h));
    stepCombat(c, h, world, idle(), DT);
    expect(c.threats[0].seen).toBe(true);
    expect(c.threats[0].track).toBeGreaterThan(1);
  });

  it('not the 3rd line, nor a gun burst (no launch point)', () => {
    const world = riseWorld();
    const a = setup(world, 3, [['zsu', 0, -2000]]);
    alarmAt(a.c, world, [0, 0, -2000], [0, 20, 0]);
    expect(laidOn(a.c, a.c.units[0], 0, 0)).toBe(false);
    const b = setup(world, 1, [['zsu', 0, -2000]]);
    alarmAt(b.c, world, [0, 0, -2000]);
    expect(laidOn(b.c, b.c.units[0], 0, 0)).toBe(false);
  });
});

describe('firing positions (20.7)', () => {
  it('in Realistic against the 1st line, a second shot near the first is seen at once', () => {
    const world = riseWorld();
    const { c, h } = setup(world, 1, [['zsu', 0, -2000, 0], ['zsu', 3000, -2000, 1]]);
    alarmGroup(c, world, 0);
    const near = eyePos(h);
    near[0] += FIRING_RADIUS - 20;
    shotFrom(c, near, true);
    expect(laidOn(c, c.units[0], near[0], near[2])).toBe(true);
    expect(c.react.groups.get(0)!.from).toEqual(near);
    // a group that never searched there knows nothing
    expect(laidOn(c, c.units[1], near[0], near[2])).toBe(false);
  });

  it('not from farther off, not in Easy, not the 2nd line', () => {
    const world = riseWorld();
    const far = setup(world, 1, [['zsu', 0, -2000]]);
    alarmGroup(far.c, world, 0);
    shotFrom(far.c, [FIRING_RADIUS + 50, 20, 0], true);
    expect(far.c.react.laid.size).toBe(0);
    shotFrom(far.c, [0, 20, 0], false);
    expect(far.c.react.laid.size).toBe(0);
    const second = setup(world, 2, [['zsu', 0, -2000]]);
    alarmGroup(second.c, world, 0);
    shotFrom(second.c, [0, 20, 0], true);
    expect(second.c.react.laid.size).toBe(0);
  });
});
