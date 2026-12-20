import { describe, expect, it } from 'vitest';
import { createCombat, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, createHeli, type Heli } from './flight';
import { createTeam, teamSpot, TEAM_WINDOW } from './team';
import { eta, HIND_SEES_SCOUT } from './scout';
import { createWingman } from './wingman';
import { rng } from './math';
import { generateWorld, makeHill, solidHeight, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

/** Targets at the objective 3 km north, you hovering at (0, 0), the scout on the pad 500 m south. */
function setup(kinds: [UnitKind, number, number][] = [['tank', 0, -3000], ['zsu', 120, -3050]]): { c: Combat; h: Heli; world: World } {
  const world = flatWorld();
  const c = createCombat(world, 7);
  c.units = kinds.map(([kind, x, z], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0 }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.team = createTeam(world, { kind: 'scout', callsign: 'KIOWA 2', x: 0, z: 500, grid: '', over: [0, -3000] });
  c.selected = 'hellfire';
  // never spotted, never hit, unless a test says so
  c.rand = () => 0.99;
  const h = createFlyingHeli(0, 0, 0, 8);
  return { c, h, world };
}

function run(c: Combat, h: Heli, world: World, seconds: number, input: Partial<CombatInput> = {}) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, { ...idle(), ...input }, DT);
}

function step(c: Combat, h: Heli, world: World, input: Partial<CombatInput>) {
  stepCombat(c, h, world, { ...idle(), ...input }, DT);
}

function addHind(c: Combat, x: number, z: number): Unit {
  const u: Unit = { id: c.units.length, kind: 'hind', x, y: 40, z, heading: 0, hp: UNIT_TYPES.hind.hp, alive: true, enemy: true, group: 1,
    air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false } };
  c.units.push(u);
  c.los.push(true);
  c.threats = createThreatStates(c.units);
  return u;
}

/** Send it forward and wait until it is on station. */
function toStation(c: Combat, h: Heli, world: World) {
  step(c, h, world, { sendScout: true });
  run(c, h, world, eta(c.team!.scout!) + 5);
  expect(c.team!.scout!.mode).toBe('station');
}

describe('scout helicopter', () => {
  it('starts parked beside you on the pad, clear of you and of the wingman', () => {
    const world = flatWorld();
    // as the game starts a mission: you on the home pad facing north, the scout's plan on the same spot
    const h = createHeli(-1200, 8400, 0, 0);
    const team = createTeam(world, { kind: 'scout', callsign: 'KIOWA 2', x: -1200, z: 8400, grid: '', over: [-1200, 4000] });
    const s = team.scout!;
    expect(s.mode).toBe('pad');
    expect(Math.hypot(s.x - h.x, s.z - h.z)).toBeGreaterThanOrEqual(30);
    const w = createWingman(world, h);
    expect(Math.hypot(s.x - w.x, s.z - w.z)).toBeGreaterThanOrEqual(30);
    // a co-op guest starts 25 m east of the pad
    expect(Math.hypot(s.x - (h.x + 25), s.z - h.z)).toBeGreaterThanOrEqual(30);
  });

  it('waits on the pad until J; G before that says so', () => {
    const { c, h, world } = setup();
    run(c, h, world, 5);
    expect(c.team!.scout!.mode).toBe('pad');
    step(c, h, world, { callTeam: true });
    expect(c.alert).toBe('KIOWA 2: ON THE PAD. {KeyJ} TO SEND ME FORWARD');
    expect(c.team!.state).toBe('ready');
  });

  it('climbs over a steep hill on its way to the station, never into it', () => {
    const { c, h, world } = setup();
    // a 200 m ridge with steep sides between the pad and the objective
    const hill = makeHill(0, -700, 200, 300, 4, 0, 1, 0);
    world.hills.push(hill);
    for (let ix = -2; ix <= 2; ix++) for (let iz = -4; iz <= 1; iz++) world.grid.set(ix * 10007 + iz, [hill]);
    expect(terrainHeight(world, 0, -700)).toBeGreaterThan(150);
    step(c, h, world, { sendScout: true });
    const s = c.team!.scout!;
    s.dest = [0, -1600]; // past the ridge
    let lowest = Infinity;
    for (let t = 0; t < 150 && s.mode !== 'station'; t += DT) {
      step(c, h, world, {});
      if (s.z < 300) lowest = Math.min(lowest, s.y - solidHeight(world, s.x, s.z));
    }
    expect(s.mode).toBe('station');
    expect(lowest).toBeGreaterThan(4);
  });

  it('J: flies to a station on your side of the objective and stores what it sees', () => {
    const { c, h, world } = setup();
    step(c, h, world, { sendScout: true });
    expect(c.alert).toMatch(/^KIOWA 2: LIFTING. ON STATION AT .* IN \d+ SECONDS$/);
    const s = c.team!.scout!;
    const d = Math.hypot(s.dest[0], s.dest[1] + 3000);
    expect(d).toBeGreaterThanOrEqual(1500);
    expect(d).toBeLessThanOrEqual(2700);
    // within 50 degrees of the line from the objective to you (due south)
    expect(Math.abs(Math.atan2(s.dest[0], s.dest[1] + 3000))).toBeLessThan(50 * Math.PI / 180 + 1e-6);
    step(c, h, world, { callTeam: true });
    expect(c.alert).toMatch(/EN ROUTE. ON STATION IN/);
    run(c, h, world, eta(s) + 5);
    expect(s.mode).toBe('station');
    // the gun first: the more dangerous
    expect(c.stored.map((e) => e.id)).toEqual([1, 0]);
    expect(c.alert).toBe('KIOWA 2: ON STATION. 2 TARGETS STORED. {KeyG} FOR LASER');
  });

  it('G on station: lases, a Hellfire rides its laser, and after the laser time it moves on by itself', () => {
    const { c, h, world } = setup([['tank', 0, -3000]]);
    toStation(c, h, world);
    step(c, h, world, { callTeam: true });
    expect(c.team!.state).toBe('acquiring');
    run(c, h, world, 10.5);
    expect(teamSpot(c)?.id).toBe(0);
    step(c, h, world, { firePressed: true, fireHeld: true });
    expect(c.missiles[0].code).toBe('team');
    run(c, h, world, 14);
    expect(c.units[0].alive).toBe(false);
    // nothing more in sight: ready again, still on station
    expect(c.team!.state).toBe('ready');
    expect(c.team!.scout!.mode).toBe('station');
  });

  it('when the laser time runs out it moves to a new station', () => {
    const { c, h, world } = setup([['tank', 0, -3000]]);
    toStation(c, h, world);
    const was = [c.team!.scout!.x, c.team!.scout!.z];
    step(c, h, world, { callTeam: true });
    c.rand = rng(3);
    run(c, h, world, 10 + TEAM_WINDOW);
    expect(c.team!.scout!.mode).toBe('transit');
    expect(c.alert).toMatch(/LASER OFF. NEW POSITION IN/);
    const s = c.team!.scout!;
    expect(Math.hypot(s.dest[0] - was[0], s.dest[1] - was[1])).toBeGreaterThan(300);
  });

  it('a Hind that sees it hunts it: it runs to you, and once you kill the Hind it goes back', () => {
    const { c, h, world } = setup();
    toStation(c, h, world);
    const s = c.team!.scout!;
    step(c, h, world, { callTeam: true });
    const hind = addHind(c, s.x + 2500, s.z - 1000);
    expect(Math.hypot(hind.x - s.x, hind.z - s.z)).toBeLessThan(HIND_SEES_SCOUT);
    step(c, h, world, {});
    expect(s.mode).toBe('evade');
    expect(c.team!.state).toBe('ready');
    expect(c.alert).toBe('KIOWA 2: HIND ON ME. RUNNING TO YOU');
    run(c, h, world, 5);
    expect(hind.air!.mode).toBe('attack');
    // it runs toward you
    expect(Math.hypot(s.x, s.z)).toBeLessThan(Math.hypot(s.dest[0], s.dest[1]));
    hind.alive = false;
    run(c, h, world, 9);
    expect(s.mode).toBe('transit');
    expect(c.alert).toMatch(/^KIOWA 2: THANKS FOR THE SAVE/);
  });

  it('left to the Hind it is shot down: counts as one of ours lost', () => {
    const { c, h, world } = setup();
    toStation(c, h, world);
    const s = c.team!.scout!;
    // you are out of it: the Hind only has the scout to chase
    h.crashed = true;
    addHind(c, s.x + 1500, s.z);
    c.rand = () => 0.2;
    run(c, h, world, 90);
    expect(c.team!.state).toBe('lost');
    expect(c.friendlyKills).toBe(1);
    expect(s.mode).toBe('wreck');
    step(c, h, world, { sendScout: true });
    expect(c.note).toBe('KIOWA 2 IS LOST');
  });

  it('the Hind sends its missiles at it too: two that find it bring it down', () => {
    const { c, h, world } = setup();
    toStation(c, h, world);
    const s = c.team!.scout!;
    h.crashed = true; // only the scout to go for
    const hind = addHind(c, s.x + 2500, s.z);
    hind.heading = -Math.PI / 2; // nose on it
    let launches = 0;
    for (let t = 0; t < 30 && c.team!.state !== 'lost'; t += DT) {
      c.events = [];
      step(c, h, world, {});
      launches += c.events.filter((e) => e.sound === 'launch').length;
      expect(c.enemyMissiles.every((m) => m.at === 'scout')).toBe(true);
    }
    expect(launches).toBe(2);
    expect(c.team!.state).toBe('lost');
  });

  it('spotted while lasing it takes a hit and moves, instead of being pinned', () => {
    const { c, h, world } = setup([['tank', 0, -3000], ['zsu', 120, -3050]]);
    toStation(c, h, world);
    step(c, h, world, { callTeam: true });
    run(c, h, world, 10.5);
    expect(c.team!.state).toBe('lasing');
    c.rand = () => 0;
    step(c, h, world, {});
    expect(c.team!.state).toBe('ready');
    expect(c.team!.hp).toBe(75);
    expect(c.team!.scout!.mode).toBe('transit');
    expect(c.alert).toMatch(/TAKING FIRE FROM .*DISPLACING/);
  });

  it('guns in sight of it on the way in wear it down', () => {
    const { c, h, world } = setup([['tank', 0, -3000], ['zsu', 0, -1200]]);
    step(c, h, world, { sendScout: true });
    run(c, h, world, 30);
    expect(c.team!.hp).toBeLessThan(100);
  });

  it('J with no scout says so', () => {
    const { c, h, world } = setup();
    c.team = null;
    step(c, h, world, { sendScout: true });
    expect(c.note).toBe('NO SCOUT');
  });
});
