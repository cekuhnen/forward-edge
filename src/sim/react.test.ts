import { describe, expect, it } from 'vitest';
import { createCombat, eyePos, lineOfSight, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { alarmAt, alarmGroup, inSearchCone, SEARCH_TIME, SMOKE_DELAY } from './react';
import { SMOKE_GROW, SMOKE_LIFE, smokeBlocks, smokeDensity, stepSmoke, type SmokeCloud } from './smoke';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });

/** Units as [kind, x, z, group]; the helicopter hovers at (0, 0), 20 m up. */
function setup(world: World, kinds: [UnitKind, number, number, number?][]): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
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

const cloud = (x: number, z: number, age = 10): SmokeCloud => ({ x, y: 0, z, age });

describe('smoke clouds', () => {
  it('block a line through them once grown, and not above them', () => {
    const s = [cloud(0, -300)];
    expect(smokeBlocks(s, [0, 5, 0], [0, 2, -600])).toBe(true);
    expect(smokeBlocks(s, [0, 60, 0], [0, 60, -600])).toBe(false);
    expect(smokeBlocks(s, [100, 5, 0], [100, 2, -600])).toBe(false);
  });

  it('are thin at first, thick for most of their life, and gone at the end', () => {
    expect(smokeDensity(cloud(0, 0, 0))).toBe(0);
    expect(smokeBlocks([cloud(0, -300, 0.5)], [0, 5, 0], [0, 2, -600])).toBe(false);
    expect(smokeDensity(cloud(0, 0, SMOKE_GROW + 1))).toBe(1);
    expect(smokeDensity(cloud(0, 0, SMOKE_LIFE - 1))).toBeLessThan(0.5);
    expect(stepSmoke([cloud(0, 0, SMOKE_LIFE - 0.5)], 0, 0, 1)).toEqual([]);
  });

  it('drift with the wind', () => {
    const [s] = stepSmoke([cloud(0, 0)], 10, 0, 2);
    expect(s.x).toBeGreaterThan(2);
    expect(s.x).toBeLessThan(10); // slower than the wind: it hangs as a screen
    expect(s.z).toBe(0);
  });

  it('stop line of sight on the world', () => {
    const world = flatWorld();
    world.smoke = [cloud(0, -300)];
    expect(lineOfSight(world, [0, 5, 0], [0, 2, -600])).toBe(false);
    world.smoke = [];
    expect(lineOfSight(world, [0, 5, 0], [0, 2, -600])).toBe(true);
  });
});

describe('enemy reactions', () => {
  it('a burst near a group makes its tanks pop smoke toward the shooter after a moment; a group far off stays calm', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500, 0], ['tank', 30, -1500, 0], ['tank', 0, -3000, 1]]);
    c.rand = () => 0; // smoke for sure, from two
    alarmAt(c, world, [0, 0, -1520]);
    expect(world.smoke ?? []).toHaveLength(0); // the crews are still reacting
    run(c, h, world, SMOKE_DELAY[0] - 0.1);
    expect(world.smoke ?? []).toHaveLength(0);
    run(c, h, world, SMOKE_DELAY[1] - SMOKE_DELAY[0] + 0.2);
    expect(world.smoke).toHaveLength(2);
    // in front of the tanks, toward the helicopter (south, +z)
    for (const s of world.smoke!) expect(s.z).toBeGreaterThan(-1500);
    expect(c.react.groups.has(0)).toBe(true);
    expect(c.react.groups.has(1)).toBe(false);
    expect(c.alert).toBe("THEY'RE POPPING SMOKE");
    // once grown, the smoke hides the tank from the helicopter
    run(c, h, world, SMOKE_GROW + 1);
    expect(lineOfSight(world, eyePos(h), [c.units[0].x, c.units[0].y + 1.4, c.units[0].z])).toBe(false);
  });

  it('only the one or two vehicles nearest the hit smoke, not the whole group', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500], ['tank', 60, -1500], ['bmp', 120, -1500], ['bmp', 180, -1500], ['truck', 200, -1520]]);
    c.rand = () => 0;
    alarmGroup(c, world, 0, [190, 0, -1500]);
    run(c, h, world, SMOKE_DELAY[1] + 0.2);
    expect(world.smoke).toHaveLength(2);
    expect([...c.react.salvosUsed.keys()].sort()).toEqual([2, 3]);
  });

  it('sometimes they do not smoke at all', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500]]);
    c.rand = () => 0.99;
    alarmGroup(c, world, 0);
    run(c, h, world, SMOKE_DELAY[1] + 0.2);
    expect(world.smoke ?? []).toHaveLength(0);
  });

  it('a vehicle killed before its crew reacts fires no smoke', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500]]);
    c.rand = () => 0;
    alarmGroup(c, world, 0);
    c.units[0].alive = false;
    run(c, h, world, SMOKE_DELAY[1] + 0.2);
    expect(world.smoke ?? []).toHaveLength(0);
  });

  it('trucks carry no smoke', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -1500], ['truck', 20, -1500]]);
    c.rand = () => 0;
    alarmGroup(c, world, 0);
    run(c, h, world, SMOKE_DELAY[1] + 0.2);
    expect(world.smoke ?? []).toHaveLength(0);
  });

  it('each vehicle has two salvos, and one alarm fires one', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500]]);
    c.rand = () => 0;
    alarmGroup(c, world, 0);
    alarmGroup(c, world, 0); // still alarmed: no second salvo yet
    run(c, h, world, SMOKE_DELAY[1] + 0.2);
    expect(world.smoke).toHaveLength(1);
    run(c, h, world, SEARCH_TIME + 1);
    alarmGroup(c, world, 0);
    run(c, h, world, SEARCH_TIME + 1);
    alarmGroup(c, world, 0);
    expect(c.react.salvosUsed.get(0)).toBe(2);
  });

  it('an immobilized tank stays where it was stopped when its group scatters', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500], ['tank', 30, -1500]]);
    c.units[0].immobile = true;
    alarmGroup(c, world, 0);
    expect(c.react.moves.has(1)).toBe(true);
    run(c, h, world, 30);
    expect(c.units[0].x).toBe(0);
    expect(c.units[0].z).toBe(-1500);
    expect(Math.hypot(c.units[1].x - 30, c.units[1].z + 1500)).toBeGreaterThan(20);
  });

  it('trucks drive off away from the shooter, wait, and come back', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -1500]]);
    alarmGroup(c, world, 0);
    expect(c.react.moves.has(0)).toBe(true);
    const mv = c.react.moves.get(0)!;
    expect(Math.hypot(mv.tx, mv.tz)).toBeGreaterThan(1500 - 1);
    run(c, h, world, 50);
    const u = c.units[0];
    expect(Math.hypot(u.x - 0, u.z + 1500)).toBeGreaterThan(100);
    expect(c.react.moves.get(0)?.phase).toBe('wait');
    run(c, h, world, 120);
    expect(c.react.moves.has(0)).toBe(false);
    expect(u.x).toBeCloseTo(0);
    expect(u.z).toBeCloseTo(-1500);
  });

  it('guns search toward where the shot came from, for a while', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['zsu', 0, -2000]]);
    expect(inSearchCone(c, c.units[0], h.x, h.z)).toBe(false);
    alarmGroup(c, world, 0);
    expect(c.react.moves.has(0)).toBe(false); // air defence stays put
    // the guess is off by a few hundred metres, but 2 km away the helicopter is still in the cone
    expect(inSearchCone(c, c.units[0], h.x, h.z)).toBe(true);
    expect(inSearchCone(c, c.units[0], 0, -4000)).toBe(false);
    run(c, h, world, SEARCH_TIME + 1);
    expect(inSearchCone(c, c.units[0], h.x, h.z)).toBe(false);
  });

  it('do nothing when turned off', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -1500], ['truck', 20, -1500]]);
    c.react.on = false;
    alarmAt(c, world, [0, 0, -1500]);
    expect(world.smoke).toHaveLength(0);
    expect(c.react.moves.size).toBe(0);
    expect(c.react.groups.size).toBe(0);
  });

  it('a lock behind smoke is lost, and says why', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -1500]]);
    const u = c.units[0];
    const e = eyePos(h);
    h.pitch = Math.atan2(u.y + 1.4 - e[1], 1500);
    c.lock = 0;
    world.smoke = [cloud(0, -1460)];
    run(c, h, world, DT * 2);
    expect(c.lock).toBeNull();
    expect(c.note).toBe('LOCK LOST: SMOKE');
  });
});
