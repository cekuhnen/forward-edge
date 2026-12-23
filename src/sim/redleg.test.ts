import { describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { createCoop } from './coop';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { gauss } from './math';
import {
  adjust, callForFire, DANGER_CLOSE_OURS, fireTarget, KILL_REACH, KNOCKED_TIME, knockedNow, missionsLeft, movingNow, MOVING_FOR, NEAR_REACH, RANGING_AFTER, REST,
  shellHits, shotCall, SHOT_AFTER, stepRedleg, suppressedNow, SUPPRESS_RANGE,
} from './redleg';
import { IMMOBILE_HP } from './combat';
import { KILL_REACH as BOMB_KILL, NEAR_REACH as BOMB_NEAR, TUBES } from './mortars';
import { helpCost, scoreMission } from './scoring';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

type Spec = [UnitKind, number, number, { guns?: boolean; hold?: boolean }?];

/**
 * You hover at (0, 0), 30 m up. An SA-9 site 3 km north (an SA-9, a second SA-9 and infantry, group 0),
 * a tank 300 m east of it (group 1), and our three M109s 8 km south.
 */
function setup(extra: Spec[] = [], guns = 3, seed = 7): { c: Combat; h: Heli; world: World } {
  const world = flatWorld();
  const c = createCombat(world, seed);
  c.rand = seeded(seed);
  const specs: Spec[] = [
    ['sa9', 0, -3000], ['sa9', 40, -3010], ['infantry', -30, -2990], ['tank', 300, -3000],
    ...Array.from({ length: guns }, (_, i): Spec => ['m109', (i - 1) * 60, 8000, { guns: true }]),
    ...extra,
  ];
  c.units = specs.map(([kind, x, z, o], id): Unit => {
    const ours = !!(o?.guns || o?.hold);
    return {
      id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: !ours, group: kind === 'tank' ? 1 : ours ? 9 : 0,
      ...(ours ? { troop: { role: o!.guns ? 'guns' : 'hold', zone: 0, value: 0 } as Unit['troop'] } : {}),
    };
  });
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = c.units.map(() => -99);
  const h = createFlyingHeli(0, 0, 0, 30);
  h.agl = 30;
  return { c, h, world };
}

/** Our battery's side only: time runs, the shells fall. */
function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) {
    c.time += DT;
    c.events = [];
    stepRedleg(c, h, world);
  }
}

const radio = (c: Combat) => c.troops.radio.splice(0);

describe('calling our battery', () => {
  it('fires on the lock: SHOT, a ranging shell, the adjustment, the fire for effect, then the guns relay', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    expect(radio(c)).toEqual([expect.stringMatching(/^REDLEG: FIRE MISSION, GRID \d\d-\d\d, OUT$/)]);
    run(c, h, world, SHOT_AFTER + 0.1);
    expect(radio(c)).toEqual(['REDLEG: SHOT, OVER']);
    run(c, h, world, RANGING_AFTER.easy - SHOT_AFTER);
    expect(radio(c)).toEqual(['REDLEG: ADJUSTING. FIRE FOR EFFECT']);
    run(c, h, world, 30);
    expect(radio(c)).toEqual(['REDLEG: ROUNDS COMPLETE']);
    expect(c.redleg.mission).toBeNull();
    expect(c.redleg.readyAt).toBeGreaterThan(c.time + REST - 30);
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(false);
    expect(radio(c)[0]).toMatch(/^REDLEG: GUNS RELAYING/);
  });

  it('takes longer in Realistic', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    callForFire(c, h, world, 'fire', null, true);
    run(c, h, world, RANGING_AFTER.easy + 1);
    expect(c.redleg.mission!.phase).toBe('flight');
    run(c, h, world, RANGING_AFTER.realistic - RANGING_AFTER.easy);
    expect(c.redleg.mission!.phase).toBe('effect');
  });

  it('has one mission a gun; a barrage takes two', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    expect(missionsLeft(c)).toBe(3);
    expect(callForFire(c, h, world, 'barrage', null, false)).toBe(true);
    expect(missionsLeft(c)).toBe(1);
    c.redleg.mission = null;
    expect(callForFire(c, h, world, 'barrage', null, false)).toBe(false);
    expect(radio(c).pop()).toBe('REDLEG: ONE MISSION LEFT, NO BARRAGE');
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    c.redleg.mission = null;
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(false);
    expect(radio(c).pop()).toBe('REDLEG: OUT OF MISSIONS');
  });

  it('two guns, two missions; no guns, no fire', () => {
    expect(missionsLeft(setup([], 2).c)).toBe(2);
    const { c, h, world } = setup([], 0);
    c.lock = 0;
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(false);
    expect(radio(c)).toEqual(['REDLEG: NO GUNS IN REACH']);
  });

  it('refuses out of range, danger close to our troops, and with nothing to fire on', () => {
    const far = setup([['truck', 0, -11000]]);
    far.c.lock = 7;
    expect(callForFire(far.c, far.h, far.world, 'fire', null, false)).toBe(false);
    expect(radio(far.c)).toEqual(['REDLEG: OUT OF RANGE']);
    const close = setup([['m1', 0, -3000 + DANGER_CLOSE_OURS - 100, { hold: true }]]);
    close.c.lock = 0;
    expect(callForFire(close.c, close.h, close.world, 'guns', null, false)).toBe(false);
    expect(radio(close.c)).toEqual(['REDLEG: DANGER CLOSE, UNABLE']);
    const none = setup();
    expect(callForFire(none.c, none.h, none.world, 'fire', null, false)).toBe(false);
    expect(radio(none.c)[0]).toMatch(/^REDLEG: NO TARGET/);
  });

  it('warns you when you are near the call', () => {
    const { c, h, world } = setup();
    h.z = -2850;
    c.lock = 0;
    callForFire(c, h, world, 'fire', null, false);
    expect(radio(c)[0]).toContain('DANGER CLOSE, OUT');
  });

  it('aims at the lock, then a stored target, then the INS cross on the map, then a post\'s fix', () => {
    const { c, world } = setup();
    expect(fireTarget(c, null, world)).toBeNull();
    c.react.fixes.set(2, { x: 10, z: -2900, r: 100, at: 0, callAt: 0, called: true, mark: 0 });
    expect(fireTarget(c, null, world)!.source).toBe('fix');
    expect(fireTarget(c, [500, -500], world)!.source).toBe('map');
    c.stored.push({ id: 3, p: [300, 0, -3000] });
    expect(fireTarget(c, [500, -500], world)).toMatchObject({ source: 'stored', target: 3 });
    c.lock = 1;
    expect(fireTarget(c, [500, -500], world)).toMatchObject({ source: 'lock', target: 1 });
  });

  it('is the lead\'s on a co-op guest', () => {
    const { c, h, world } = setup();
    c.coop = createCoop('guest');
    c.lock = 0;
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(false);
    expect(c.note).toBe('THE LEAD CALLS THE GUNS');
  });
});

/** Over seeds: SA-9s and infantry destroyed, the tank destroyed, called on the lock (adjusted) or on a map point. */
function strike(how: 'lock' | 'map' | 'barrage-map'): { site: number; tank: number } {
  let site = 0, tank = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const { c, h, world } = setup([], 3, seed);
    c.lock = how === 'lock' ? 0 : null;
    // the map's INS cross dropped on the site by eye: a little off
    const ins: [number, number] | null = how === 'lock' ? null : [gauss(c.rand) * 40, -3000 + gauss(c.rand) * 40];
    callForFire(c, h, world, how === 'barrage-map' ? 'barrage' : 'fire', ins, false);
    run(c, h, world, 90);
    site += [0, 1, 2].filter((i) => !c.units[i].alive).length;
    if (!c.units[3].alive) tank++;
  }
  return { site, tank };
}

describe('what the shells do', () => {
  it('break up a lased SA-9 site; a map grid alone thins it; a barrage on the grid does more; tanks seldom go', () => {
    const lock = strike('lock'), map = strike('map'), barrage = strike('barrage-map');
    // 20 strikes on 3 units each
    expect(lock.site).toBeGreaterThan(map.site);
    expect(barrage.site).toBeGreaterThan(map.site);
    expect(lock.site).toBeGreaterThanOrEqual(10);
    expect(lock.tank + map.tank + barrage.tank).toBeLessThan(10);
  });

  it('throw the crews off near the bursts', () => {
    const { c, h, world } = setup([['zsu', 0, -3000 - SUPPRESS_RANGE * 4]]);
    c.lock = 0;
    callForFire(c, h, world, 'fire', null, false);
    run(c, h, world, RANGING_AFTER.easy + 12);
    expect(suppressedNow(c, c.units[2])).toBe(true);
    expect(suppressedNow(c, c.units[7])).toBe(false);
  });

  it('kill for half points, and cost points as help unless a standoff strike sent them', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    callForFire(c, h, world, 'fire', null, false);
    expect(c.help.fire).toBe(1);
    const free = setup();
    free.c.redleg.free = true;
    free.c.lock = 0;
    callForFire(free.c, free.h, free.world, 'fire', null, false);
    expect(free.c.help.fire).toBe(0);
    free.c.redleg.mission = null;
    free.c.redleg.readyAt = 0;
    callForFire(free.c, free.h, free.world, 'barrage', null, false);
    expect(free.c.help.barrage).toBe(1);
    expect(helpCost({ lase: 0, scoutLaunch: 0, scoutMove: 0, wingman: false, fire: 2, barrage: 1 })).toBe(350);
    const base = { primary: false, secondary: false, kills: [] as UnitKind[], elapsed: 60, ending: 'base' as const, risk: 1 };
    expect(scoreMission({ ...base, artyKills: ['sa9'] }).targets * 2).toBe(scoreMission({ ...base, kills: ['sa9'] }).targets);
  });
});

describe('moving targets (section 36.1)', () => {
  it('a unit is moving while it keeps going, and standing a few seconds after it stops', () => {
    const { c, h, world } = setup();
    const tank = c.units[3];
    run(c, h, world, 1);
    expect(movingNow(c, tank)).toBe(false);
    for (let t = 0; t < 2; t += DT) {
      tank.x += 5 * DT;
      run(c, h, world, DT);
    }
    expect(movingNow(c, tank)).toBe(true);
    run(c, h, world, MOVING_FOR + 0.5);
    expect(movingNow(c, tank)).toBe(false);
  });

  it('SHOT warns of a moving target, and the ranging round does not chase it', () => {
    const { c, h, world } = setup();
    const tank = c.units[3];
    c.lock = 3;
    run(c, h, world, 1);
    const still = { target: 3, aim: [tank.x + 100, 0, tank.z] as [number, number, number] };
    expect(shotCall(c, 3)).toBe('SHOT, OVER');
    expect(adjust(c, world, still)).toBe('ADJUSTING. FIRE FOR EFFECT');
    expect(Math.hypot(still.aim[0] - tank.x, still.aim[2] - tank.z)).toBeLessThan(80);
    for (let t = 0; t < 1; t += DT) {
      tank.x += 8 * DT;
      run(c, h, world, DT);
    }
    const driving = { target: 3, aim: [tank.x + 100, 0, tank.z] as [number, number, number] };
    expect(shotCall(c, 3)).toBe('SHOT. TARGET MOVING, OVER');
    expect(adjust(c, world, driving)).toBe('TARGET MOVING, NO ADJUSTMENT. FIRE FOR EFFECT');
    expect(driving.aim[0]).toBe(tank.x + 100);
  });
});

describe('near misses (section 36.3)', () => {
  const always = (c: Combat) => (c.rand = () => 0);

  it('immobilize a tank, then blind it, without destroying it', () => {
    const { c } = setup();
    always(c);
    const tank = c.units[3];
    const d = (KILL_REACH.heavy + NEAR_REACH.heavy!) / 2;
    shellHits(c, tank, d, KILL_REACH, NEAR_REACH, 1);
    expect(tank.immobile).toBe(true);
    expect(tank.hp).toBe(IMMOBILE_HP);
    expect(tank.blind).toBeFalsy();
    shellHits(c, tank, d, KILL_REACH, NEAR_REACH, 1);
    expect(tank.blind).toBe(true);
    expect(tank.alive).toBe(true);
  });

  it('hurt an SA-9 and knock its launcher out for a minute; a second kills it', () => {
    const { c } = setup();
    always(c);
    const sam = c.units[0];
    shellHits(c, sam, KILL_REACH.light + 1, KILL_REACH, NEAR_REACH, 1);
    expect(sam.alive).toBe(true);
    expect(sam.hp).toBe(UNIT_TYPES.sa9.hp - 2);
    expect(knockedNow(c, sam)).toBe(true);
    c.time += KNOCKED_TIME + 1;
    expect(knockedNow(c, sam)).toBe(false);
    shellHits(c, sam, KILL_REACH.light + 1, KILL_REACH, NEAR_REACH, 1);
    shellHits(c, sam, KILL_REACH.light + 1, KILL_REACH, NEAR_REACH, 1);
    expect(sam.alive).toBe(false);
  });

  it('do nothing past the ring, and nothing to infantry or bunkers outside kill reach', () => {
    const { c } = setup([['bunker', 0, -2900]]);
    always(c);
    const tank = c.units[3], men = c.units[2], bunker = c.units[7];
    shellHits(c, tank, NEAR_REACH.heavy! + 1, KILL_REACH, NEAR_REACH, 1);
    shellHits(c, men, KILL_REACH.soft + 1, KILL_REACH, NEAR_REACH, 1);
    shellHits(c, bunker, KILL_REACH.bunker + 1, KILL_REACH, NEAR_REACH, 1);
    expect(tank.immobile || tank.blind).toBeFalsy();
    expect(men.hp).toBe(UNIT_TYPES.infantry.hp);
    expect(bunker.hp).toBe(UNIT_TYPES.bunker.hp);
  });

  it('a mortar bomb\'s ring is smaller, and the 81 mm\'s smaller still', () => {
    const { c } = setup();
    always(c);
    const tank = c.units[3];
    shellHits(c, tank, BOMB_NEAR.heavy! * TUBES.camerica.punch + 0.1, BOMB_KILL, BOMB_NEAR, TUBES.camerica.punch);
    expect(tank.immobile || tank.blind).toBeFalsy();
    shellHits(c, tank, BOMB_NEAR.heavy! - 0.5, BOMB_KILL, BOMB_NEAR, 1);
    expect(tank.immobile).toBe(true);
  });
});
