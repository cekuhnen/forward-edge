import { describe, expect, it } from 'vitest';
import { DANGER_CLOSE, REST } from './artillery';
import { createCombat, eyePos, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { answerGrid, LAUNCH, LOOK, SCRAMBLE_GAP, SCRAMBLE_REACH, searchingHind } from './scramble';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import type { Vec3 } from './vec';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map(), bases: [] };
}

const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });

/**
 * An observation post 2 km north of the helicopter (unit 0, group 0), a truck of group 1 1.5 km
 * off, and two Hinds waiting: unit 2 6 km east of the helicopter, unit 3 8 km west. The
 * helicopter hovers at (0, 0), 20 m up.
 */
function setup(world: World): { c: Combat; h: Heli; post: Unit } {
  const c = createCombat(world, 7);
  const units: [UnitKind, number, number, number, boolean?][] = [
    ['infantry', 0, -2000, 0, true],
    ['truck', 1500, -1500, 1],
    ['hind', 6000, 0, 1],
    ['hind', -8000, 0, 0],
  ];
  c.units = units.map(([kind, x, z, group, post], id): Unit => ({
    id, kind, x, y: kind === 'hind' ? 15 : 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, post,
    ...(kind === 'hind' ? { air: { vx: 0, vy: 0, vz: 0, mode: 'wait' as const, modeTime: 0, gunCool: 0, falling: false } } : {}),
  }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = [-99, -99];
  const h = createFlyingHeli(0, 0, 0, 20);
  h.agl = 20;
  c.react.shooter = eyePos(h);
  return { c, h, post: c.units[0] };
}

function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, idle(), DT);
}

const GRID: Vec3 = [0, 0, 0];
/** The battery's mission done and resting, as after it shelled you once. */
function resting(c: Combat) {
  c.arty.mission = null;
  c.arty.readyAt = c.time + REST;
}

describe('what answers a grid', () => {
  it('the battery first, while it is free: no Hind goes', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    expect(answerGrid(c, world, post, GRID).by).toBe('battery');
    expect(c.arty.mission).not.toBeNull();
    expect(searchingHind(c)).toBeNull();
    // firing already: the post corrects it, still no Hind
    expect(answerGrid(c, world, post, GRID).by).toBe('none');
  });

  it('a Hind when the battery rests: the nearest waiting one', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    resting(c);
    const a = answerGrid(c, world, post, GRID);
    expect(a.by).toBe('hind');
    if (a.by !== 'hind') return;
    expect(a.sent).toBe(true);
    expect(a.hind.id).toBe(2);
    expect(a.hind.air!.mode).toBe('search');
    expect(c.units[3].air!.mode).toBe('wait');
  });

  it('a Hind when the grid is too near their own troops to shell', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    const grid: Vec3 = [1500 + DANGER_CLOSE - 50, 0, -1500];
    const a = answerGrid(c, world, post, grid);
    expect(a.by).toBe('hind');
    expect(c.arty.mission).toBeNull();
  });

  it('while a Hind searches, a new grid moves it on and brings no shells', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    resting(c);
    answerGrid(c, world, post, GRID);
    c.arty.readyAt = 0;
    const a = answerGrid(c, world, post, [500, 0, 300]);
    expect(a.by).toBe('hind');
    if (a.by === 'hind') expect(a.sent).toBe(false);
    expect(c.arty.mission).toBeNull();
    expect(c.units[2].air!.searchX).toBe(500);
  });

  it('is not endless: one at a time, a gap between, each Hind once, none out of reach', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    resting(c);
    answerGrid(c, world, post, GRID);
    // the first comes home, its search spent
    c.units[2].air!.mode = 'wait';
    expect(answerGrid(c, world, post, GRID).by).toBe('none'); // too soon
    c.time += SCRAMBLE_GAP;
    resting(c);
    const second = answerGrid(c, world, post, GRID);
    expect(second.by === 'hind' && second.hind.id).toBe(3);
    c.units[3].air!.mode = 'wait';
    c.time += SCRAMBLE_GAP;
    resting(c);
    expect(answerGrid(c, world, post, GRID).by).toBe('none'); // both have flown their search
  });

  it('sends none from beyond reach, none in the jungle (no Hinds), none under our bases', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    resting(c);
    expect(answerGrid(c, world, post, [SCRAMBLE_REACH + 7000, 0, 0]).by).toBe('none');
    c.units[2].alive = false;
    c.units[3].alive = false;
    expect(answerGrid(c, world, post, GRID).by).toBe('none');
    const w2 = flatWorld();
    w2.bases = [{ ...generateWorld(1986).bases[0], x: 500, z: 0, friendly: true }];
    const s = setup(w2);
    resting(s.c);
    expect(answerGrid(s.c, w2, s.post, GRID).by).toBe('none');
  });

  it('nothing with enemy reactions off', () => {
    const world = flatWorld();
    const { c, post } = setup(world);
    c.react.on = false;
    resting(c);
    expect(answerGrid(c, world, post, GRID).by).toBe('none');
  });
});

describe('the post on a hovering helicopter', () => {
  it('brings the shells first, and reported again while the battery rests, a Hind, called on the radio', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 5);
    expect(c.arty.mission).not.toBeNull();
    expect(searchingHind(c)).toBeNull();
    // the helicopter is somehow fine; the mission ends and the battery rests
    let launched = '';
    for (let t = 0; t < 90 && !searchingHind(c); t += DT) {
      stepCombat(c, h, world, idle(), DT);
      h.crashed = false;
      if (c.alert.startsWith('HIND LAUNCHED')) launched = c.alert;
    }
    expect(searchingHind(c)?.id).toBe(2);
    expect(launched).toMatch(/^HIND LAUNCHED \d+ O'CLOCK \d+\.\d KM$/);
  });
});

describe('a Hind sent to look', () => {
  it('lifts off, flies to the grid, circles it, gives up and goes home', () => {
    const world = flatWorld();
    const { c, h, post } = setup(world);
    c.units[0].alive = false; // no more grids
    c.units[3].alive = false;
    h.x = 40000; // far away: nothing to find
    resting(c);
    answerGrid(c, world, post, GRID);
    const u = c.units[2];
    run(c, h, world, LAUNCH - 2);
    expect(Math.hypot(u.x - 6000, u.z)).toBeLessThan(5);
    run(c, h, world, 80);
    expect(Math.hypot(u.x, u.z)).toBeLessThan(900);
    expect(u.air!.mode).toBe('search');
    run(c, h, world, LOOK + 5);
    expect(u.air!.mode).toBe('return');
    run(c, h, world, 150);
    expect(u.air!.mode).toBe('wait');
    expect(Math.hypot(u.x - 6000, u.z)).toBeLessThan(150);
    expect(u.air!.searched).toBe(true);
  });

  it('finds a helicopter still hovering by the grid and attacks', () => {
    const world = flatWorld();
    const { c, h, post } = setup(world);
    c.units[0].alive = false;
    resting(c);
    answerGrid(c, world, post, GRID);
    const u = c.units[2];
    for (let t = 0; t < 120 && u.air!.mode === 'search'; t += DT) {
      stepCombat(c, h, world, idle(), DT);
      h.crashed = false;
    }
    expect(u.air!.mode === 'attack' || u.air!.mode === 'extend').toBe(true);
  });
});
