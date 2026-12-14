import { describe, expect, it } from 'vitest';
import { BATTERY, callFire, DANGER_CLOSE, fuzeFor, HOB_BLIND, HOB_MAX, HOB_MIN, REST, shellBurst, WHISTLE } from './artillery';
import { createCombat, eyePos, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates, enemyFire } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { AREA_RADIUS, inSearch, POST_UPDATE, SPOT_SEARCH } from './react';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;
const LINE = BATTERY[3];

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });

/**
 * An observation post 2 km north of the helicopter (unit 0, group 0), a truck of its group behind
 * it, a truck of another group 2 km off (group 1) and one far away (group 2). The helicopter
 * hovers at (0, 0), 20 m up, where the post sees it.
 */
function setup(world: World): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  const units: [UnitKind, number, number, number, boolean?][] = [
    ['infantry', 0, -2000, 0, true],
    ['truck', 0, -3500, 0],
    ['truck', 1500, -1500, 1],
    ['truck', 9000, -9000, 2],
  ];
  c.units = units.map(([kind, x, z, group, post], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group, post }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = [-99, -99, -99];
  const h = createFlyingHeli(0, 0, 0, 20);
  h.agl = 20;
  c.react.shooter = eyePos(h);
  return { c, h };
}

/** Run the battle; counts the shells that whistled in and burst. */
function run(c: Combat, h: Heli, world: World, seconds: number) {
  let whistles = 0;
  let bursts = 0;
  for (let t = 0; t < seconds; t += DT) {
    stepCombat(c, h, world, idle(), DT);
    whistles += c.events.filter((e) => e.sound === 'incoming').length;
    bursts += c.events.filter((e) => e.sound === 'explosion').length;
  }
  return { whistles, bursts };
}

describe('a post that spots you', () => {
  it('sends a grid near you to its own group and the groups near it', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4);
    const own = c.react.searches.get(0);
    expect(own).toBeDefined();
    expect(Math.hypot(own!.at[0], own!.at[2])).toBeLessThan(500);
    expect(c.react.searches.has(1)).toBe(true);
    expect(c.react.searches.has(2)).toBe(false);
    // they search round the grid: near it, not a kilometre off
    const truck = c.units[2];
    expect(inSearch(c, truck, h.x, h.z)).toBe(true);
    expect(inSearch(c, truck, own!.at[0] + AREA_RADIUS + 300, own!.at[2])).toBe(false);
  });

  it('sends fresh grids while it sees you, and once it has lost you they search where you were, then stop', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4);
    h.x = 4000; // out of the post's sight
    run(c, h, world, 20);
    const at = c.react.searches.get(0)!.at;
    expect(Math.hypot(at[0], at[2])).toBeLessThan(500);
    run(c, h, world, SPOT_SEARCH);
    expect(c.react.searches.size).toBe(0);
  });

  it('brings a ranging shell, then the fire for effect, then the battery rests', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    h.y = 400; // high above the shells: this is about their timing
    run(c, h, world, LINE.delay - 1);
    expect(c.arty.mission?.phase).toBe('ranging');
    let n = run(c, h, world, 4);
    expect(n.bursts).toBe(1);
    expect(n.whistles).toBe(1);
    expect(c.arty.mission?.phase).toBe('effect');
    n = run(c, h, world, LINE.adjust + LINE.shells);
    expect(n.bursts).toBe(LINE.shells);
    expect(c.arty.mission).toBeNull();
    expect(c.arty.readyAt).toBeGreaterThan(c.time);
    // the post still sees you, but the battery is resting
    expect(callFire(c, world, 0, [0, 0, 0])).toBe(false);
    // and calls again with its next grid after the rest
    run(c, h, world, REST + POST_UPDATE);
    expect(c.arty.mission).not.toBeNull();
  });

  it('moves the fire onto you if it still sees you when the ranging shell lands', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    h.x = 600; // the post sees you here too
    run(c, h, world, LINE.delay + 4);
    const aim = c.arty.mission!.aim;
    expect(Math.hypot(aim[0] - h.x, aim[2] - h.z)).toBeLessThan(150);
  });

  it('fires on the grid where you were once it has lost you, and you are not hurt', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    run(c, h, world, 4);
    const grid = c.arty.mission!.grid;
    h.x = 4000;
    run(c, h, world, LINE.delay + LINE.adjust + LINE.shells);
    expect(c.arty.mission).toBeNull();
    expect(c.damage.hits).toBe(0);
    expect(Math.hypot(grid[0], grid[2])).toBeLessThan(500);
  });

  it('hurts a helicopter that stays hovering low on the spot', () => {
    let hurt = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = flatWorld();
      const { c, h } = setup(world);
      c.rand = (() => {
        let s = seed;
        return () => ((s = (s * 16807) % 2147483647) / 2147483647);
      })();
      run(c, h, world, LINE.delay + LINE.adjust + LINE.shells + 2);
      if (c.damage.hits > 0) hurt++;
    }
    expect(hurt).toBeGreaterThan(0);
  });

  it('does nothing of this with enemy reactions off', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.react.on = false;
    run(c, h, world, 10);
    expect(c.react.searches.size).toBe(0);
    expect(c.arty.mission).toBeNull();
    // the post's own group is still alerted, as before
    expect(c.alerted[0]).toBeGreaterThan(c.time);
  });
});

describe('the battery', () => {
  it('does not fire danger close to its own troops', () => {
    const world = flatWorld();
    const { c } = setup(world);
    expect(callFire(c, world, 0, [1500 + DANGER_CLOSE - 50, 0, -1500])).toBe(false);
    expect(callFire(c, world, 0, [1500 + DANGER_CLOSE + 200, 0, -1500])).toBe(true);
  });

  it('starts the whistle shortly before each shell lands', () => {
    expect(WHISTLE).toBeGreaterThan(1);
    expect(WHISTLE).toBeLessThan(LINE.adjust);
  });
});

describe('a shell bursting', () => {
  it('hurts a helicopter hovering low over it, not one well off or high above', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    shellBurst(c, h, [0, 0, -5], true);
    expect(c.damage.hits).toBe(1);
    shellBurst(c, h, [90, 0, 0], true);
    h.y = 150;
    shellBurst(c, h, [0, 0, 0], true);
    expect(c.damage.hits).toBe(1);
    expect(c.blasts.some((b) => b.kind === 'earth')).toBe(true);
  });

  it('on a co-op guest: hurts its helicopter and is called on the radio, drawn by the host', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    enemyFire(c, h, { k: 'arty', p: [0, 0, -100], call: true });
    expect(c.alert).toMatch(/^ARTILLERY 12 O'CLOCK 0\.1 KM/);
    expect(c.blasts.length).toBe(0);
    enemyFire(c, h, { k: 'arty', p: [0, 0, -4] });
    expect(c.damage.hits).toBe(1);
    // an air burst reaches farther: 28 m off is a warhead's hit
    enemyFire(c, h, { k: 'arty', p: [0, 20, -28], air: true });
    expect(c.damage.hits).toBe(2);
    expect(c.blasts.length).toBe(0);
  });
});

/** A seeded random stream, so the counts below don't drift. */
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Hover at `agl` metres where the post sees you; `move`: slip this far sideways once the ranging shell is down. Seeds hit of 8. */
function hovering(agl: number, move = 0): number {
  let hit = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const world = flatWorld();
    const { c, h } = setup(world);
    c.rand = seeded(seed);
    h.y = agl;
    h.agl = agl;
    // the post watches a few seconds before it calls; step to just after the ranging shell
    for (let t = 0; t < LINE.delay + 10 && c.arty.mission?.phase !== 'effect'; t += DT) stepCombat(c, h, world, idle(), DT);
    expect(c.arty.mission?.phase).toBe('effect');
    h.x += move;
    run(c, h, world, LINE.adjust + LINE.shells + 2);
    if (c.damage.hits > 0) hit++;
  }
  return hit;
}

describe('air bursts (19.3)', () => {
  it('are fuzed for the height the post saw you at, within the fuzes\' limits', () => {
    expect(fuzeFor(2)).toBe(HOB_MIN);
    expect(fuzeFor(35)).toBe(35);
    expect(fuzeFor(300)).toBe(HOB_MAX);
    const world = flatWorld();
    const { c, h } = setup(world);
    h.y = h.agl = 40;
    run(c, h, world, 4);
    expect(c.arty.mission!.hob).toBe(40);
    // a grid with no height (a located jammer): the default
    c.arty.mission = null;
    c.arty.readyAt = 0;
    expect(callFire(c, world, 0, [3000, 0, 3000])).toBe(true);
    expect(c.arty.mission!.hob).toBe(HOB_BLIND);
  });

  it('hurt a helicopter hovering on the spot at 50 m, which ground bursts mostly spared', () => {
    expect(hovering(50)).toBeGreaterThanOrEqual(6);
    expect(hovering(100)).toBeGreaterThanOrEqual(3);
  });

  it('spare one hovering at 150 m, well above the fuzes', () => {
    expect(hovering(150)).toBe(0);
  });

  it('spare one that moves 300 m once the ranging shell is down', () => {
    expect(hovering(20, 300)).toBe(0);
  });

  it('leave their smoke hanging: the pall of a ground burst 20 s, the puff of an air burst 10 s', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    h.y = 400;
    shellBurst(c, h, [0, 0, 0], true);
    shellBurst(c, h, [300, 30, 0], true, 0);
    expect(c.blasts.find((b) => b.kind === 'pall')?.life).toBe(20);
    expect(c.blasts.find((b) => b.kind === 'flak')?.life).toBe(10);
  });

  it('look like a black puff with dust below, not a fountain of earth', () => {
    const world = flatWorld();
    const { c, h } = setup(world);
    h.y = 400;
    shellBurst(c, h, [0, 30, 0], true, 0);
    expect(c.blasts.some((b) => b.kind === 'flak')).toBe(true);
    expect(c.blasts.some((b) => b.kind === 'dust' && b.p[1] < 2)).toBe(true);
    expect(c.blasts.some((b) => b.kind === 'earth')).toBe(false);
    // and one level with you is a warhead's hit
    h.y = 30;
    shellBurst(c, h, [5, 30, 0], true, 0);
    expect(c.damage.hits).toBe(1);
  });
});
