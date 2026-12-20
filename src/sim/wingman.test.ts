import { describe, expect, it } from 'vitest';
import { createCombat, type Combat, type CombatInput, stepCombat } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, createHeli, type Heli } from './flight';
import { generateWorld, makeHill, solidHeight, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { createWingman, orderWing, stepWingman, WING_BURST, wingSpot, hurtWing } from './wingman';
import { FRIENDLY_PENALTY, HELP_COST, helpCost, DISABLED_SHARE, scoreMission, TARGET_VALUE, UNSEEN_BONUS } from './scoring';
import { sendScout } from './scout';
import { callTeam, createTeam } from './team';

const DT = 1 / 30;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

/** Enemy units as [kind, x, z]; you hover at (0, 0) 20 m up, facing north. */
function setup(world: World, kinds: [UnitKind, number, number][]): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.units = kinds.map(([kind, x, z], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0 }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = [-99];
  c.react.on = false;
  const h = createFlyingHeli(0, 0, 0, 20);
  h.agl = 20;
  c.wing = createWingman(world, h);
  return { c, h };
}

const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });

function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) {
    stepCombat(c, h, world, idle(), DT);
    // you just hover: no flight model here
    h.agl = 20;
  }
}

describe('wingman', () => {
  it('climbs over a steep hill on its way to you, never into it', () => {
    const world = flatWorld();
    // a 250 m ridge with steep sides square across its way
    const hill = makeHill(0, 2000, 250, 350, 4, 0, 1, 0);
    world.hills.push(hill);
    for (let ix = -2; ix <= 2; ix++) for (let iz = 0; iz <= 8; iz++) world.grid.set(ix * 10007 + iz, [hill]);
    expect(terrainHeight(world, 0, 2000)).toBeGreaterThan(200);
    const { c, h } = setup(world, []);
    const w = c.wing!;
    Object.assign(w, { mode: 'fly', x: 60, z: 4000, y: 25, heading: 0, speed: 70 });
    let lowest = Infinity;
    for (let t = 0; t < 120; t += DT) {
      stepWingman(c, w, h, world, DT);
      if (w.z > 300) lowest = Math.min(lowest, w.y - solidHeight(world, w.x, w.z));
    }
    const [sx, sz] = wingSpot(h);
    expect(Math.hypot(w.x - sx, w.z - sz)).toBeLessThan(40); // over it and with you
    expect(lowest).toBeGreaterThan(5);
  });

  it('waits on the pad until you lift, then takes its place off your wing', () => {
    const world = flatWorld();
    const h0 = createHeli(0, 0, 0, 0);
    const c = createCombat(world, 3);
    c.wing = createWingman(world, h0);
    stepWingman(c, c.wing, h0, world, DT);
    expect(c.wing.mode).toBe('pad');
    const { c: c2, h } = setup(world, []);
    run(c2, h, world, 25);
    const w = c2.wing!;
    expect(w.mode).toBe('fly');
    const [sx, sz] = wingSpot(h);
    expect(Math.hypot(w.x - sx, w.z - sz)).toBeLessThan(40);
    // behind you and out to the right
    expect(w.z).toBeGreaterThan(h.z);
    expect(w.x).toBeGreaterThan(h.x);
  });

  it('engages your target with a Hellfire and the kill is its own', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -3000]]);
    run(c, h, world, 10);
    c.lock = 0;
    orderWing(c, c.wing!, 'engage', world);
    expect(c.wing!.target).toBe(0);
    run(c, h, world, 60);
    expect(c.units[0].alive).toBe(false);
    expect(c.units[0].killer).toBe('wing');
    expect(c.wing!.hellfires).toBeLessThan(8);
    expect(c.wing!.order).toBe('follow');
  });

  it('with no target it says so and keeps its order', () => {
    const world = flatWorld();
    const { c } = setup(world, []);
    orderWing(c, c.wing!, 'engage', world);
    expect(c.wing!.order).toBe('follow');
    expect(c.alert).toMatch(/NO TARGET/);
  });

  it('hunts what it sees, air defence first', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 300, -2500], ['zsu', -300, -2600]]);
    run(c, h, world, 10);
    orderWing(c, c.wing!, 'hunt', world);
    run(c, h, world, 3);
    expect(c.wing!.target).toBe(1);
  });

  it('goes home and lands, out of the fight', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    run(c, h, world, 5);
    orderWing(c, c.wing!, 'home', world);
    run(c, h, world, 400);
    expect(c.wing!.mode).toBe('landed');
    expect(Math.hypot(c.wing!.x - world.home.x - 60, c.wing!.z - world.home.z)).toBeLessThan(20);
  });

  it('is worn down by air defence that sees it, and lost counts as one of ours', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['zsu', 300, 1500]]);
    run(c, h, world, 20);
    expect(c.wing!.hp).toBeLessThan(100);
    hurtWing(c, c.wing!, WING_BURST * 10);
    expect(c.wing!.mode).toBe('down');
    expect(c.friendlyKills).toBe(1);
    run(c, h, world, 15);
    expect(c.wing!.mode).toBe('wreck');
  });
});

describe('help costs points', () => {
  it('adds up the calls and the wingman', () => {
    expect(helpCost({ lase: 2, scoutLaunch: 1, scoutMove: 1, wingman: true })).toBe(2 * HELP_COST.lase + HELP_COST.scoutLaunch + HELP_COST.scoutMove + HELP_COST.wingman);
    expect(helpCost({ lase: 0, scoutLaunch: 0, scoutMove: 0, wingman: false })).toBe(0);
  });

  it('comes off the score, and the wingman kills give half', () => {
    const base = { primary: true, secondary: false, elapsed: 600, ending: 'base' as const, risk: 1 };
    const alone = scoreMission({ ...base, kills: ['tank', 'tank'] });
    const helped = scoreMission({ ...base, kills: ['tank'], wingKills: ['tank'], help: { lase: 1, scoutLaunch: 0, scoutMove: 0, wingman: true } });
    expect(alone.total - helped.total).toBe(TARGET_VALUE.tank / 2 + HELP_COST.lase + HELP_COST.wingman);
    expect(helped.help).toBe(HELP_COST.lase + HELP_COST.wingman);
    expect(FRIENDLY_PENALTY).toBeGreaterThan(0);
  });

  it('a tank left disabled scores half, and finishing it earns the rest', () => {
    const base = { primary: true, secondary: false, elapsed: 600, ending: 'base' as const, risk: 1 };
    const none = scoreMission({ ...base, kills: [] });
    const stopped = scoreMission({ ...base, kills: [], disabled: ['tank'] });
    const finished = scoreMission({ ...base, kills: ['tank'] });
    expect(stopped.total - none.total).toBe(TARGET_VALUE.tank * DISABLED_SHARE);
    expect(finished.total - stopped.total).toBe(TARGET_VALUE.tank * (1 - DISABLED_SHARE));
  });

  it('counts a laser call to the ground team', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -1000]]);
    c.team = createTeam(world, { kind: 'ground', callsign: 'DAGGER 1', x: 0, z: -200, grid: '' });
    c.team.p = [0, 5, -200];
    callTeam(c, world);
    expect(c.help.lase).toBe(1);
    // standing them down is free
    callTeam(c, world);
    expect(c.help.lase).toBe(1);
  });
  it('support the mission assigns costs nothing', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -1000]]);
    c.team = createTeam(world, { kind: 'ground', callsign: 'DAGGER 1', x: 0, z: -200, grid: '', assigned: true });
    c.team.p = [0, 5, -200];
    callTeam(c, world);
    expect(c.team.state).toBe('acquiring');
    expect(c.help.lase).toBe(0);
    c.team = createTeam(world, { kind: 'scout', callsign: 'KIOWA 1', x: 0, z: 500, grid: '', over: [0, -1000], assigned: true });
    sendScout(c, world);
    expect(c.team.scout!.mode).toBe('transit');
    expect(c.help).toEqual({ lase: 0, scoutLaunch: 0, scoutMove: 0, fire: 0, barrage: 0, mortar: 0 });
  });

  it('a standoff strike flown unseen earns the bonus, only with the primary', () => {
    const base = { secondary: false, elapsed: 600, ending: 'base' as const, risk: 1, kills: [] };
    expect(scoreMission({ ...base, primary: true, unseen: true }).total - scoreMission({ ...base, primary: true }).total).toBe(UNSEEN_BONUS);
    expect(scoreMission({ ...base, primary: true, unseen: true }).bonus).toBe(UNSEEN_BONUS);
    expect(scoreMission({ ...base, primary: false, unseen: true }).bonus).toBe(0);
  });
});
