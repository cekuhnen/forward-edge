import { describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { createCoop } from './coop';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { gauss } from './math';
import {
  adjust, callForFire, DANGER_CLOSE_OURS, fireTarget, KILL_REACH, KNOCKED_TIME, knockedNow, missionsLeft, movingNow, MOVING_FOR, NEAR_REACH, RANGING_AFTER, REST,
  shellHits, shotCall, SHOT_AFTER, stepRedleg, suppressedNow, SUPPRESS_RANGE, STILL_FOR, AT_ONCE_COST,
} from './redleg';
import { IMMOBILE_HP } from './combat';
import { BALLISTIC_ERROR, COPPERHEAD_FLIGHT, COPPERHEAD_TERMINAL, COPPERHEADS, HIT_RADIUS } from './copperhead';
import { proneNow, PRONE_DELAY, SHELLED_DELAY, shelledAt, stepReactions } from './react';
import { setRegion } from './region';
import { ICM_KILL, ICM_MISSIONS, ICM_SHEAF, icmBurst, ROOF, shellSet } from './icm';
import { ADAM_CHANCE, FASCAM_FLIGHT, FIELD_RADIUS, MINE_COST, MINE_HALT, MINE_MISSIONS, mineHeld, minefields } from './mines';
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

describe('the ranging round gives you away (section 36.2)', () => {
  it('a burst near a group: its vehicles drive a short way off after a few seconds and stay; infantry go flat', () => {
    const { c, world } = setup([['s60', 60, -3000]]);
    const sam = c.units[0], men = c.units[2], tank = c.units[3], gun = c.units[7];
    const was = { sx: sam.x, sz: sam.z, tx: tank.x, gx: gun.x };
    shelledAt(c, [0, 0, -3000]);
    expect(proneNow(c, men)).toBe(false);
    for (let t = 0; t < SHELLED_DELAY[0] - 0.5; t += DT) {
      c.time += DT;
      stepReactions(c, world, DT);
    }
    expect(proneNow(c, men)).toBe(true);
    expect(Math.hypot(sam.x - was.sx, sam.z - was.sz)).toBeLessThan(1);
    for (let t = 0; t < 40; t += DT) {
      c.time += DT;
      stepReactions(c, world, DT);
    }
    const went = Math.hypot(sam.x - was.sx, sam.z - was.sz);
    expect(went).toBeGreaterThan(50);
    expect(went).toBeLessThan(160);
    // the tank is 300 m off, but in another group: it stays
    expect(tank.x).toBe(was.tx);
    // the towed gun cannot run
    expect(gun.x).toBe(was.gx);
    // and the SA-9 holds its new spot
    const there = [sam.x, sam.z];
    for (let t = 0; t < 90; t += DT) {
      c.time += DT;
      stepReactions(c, world, DT);
    }
    expect([sam.x, sam.z]).toEqual(there);
  });

  it('flat infantry are only hit close in', () => {
    const { c } = setup();
    c.rand = () => 0;
    const men = c.units[2];
    shelledAt(c, [0, 0, -3000]);
    c.time += PRONE_DELAY + 0.1;
    shellHits(c, men, KILL_REACH.soft * 0.6, KILL_REACH, NEAR_REACH, 1);
    expect(men.alive).toBe(true);
    shellHits(c, men, KILL_REACH.soft * 0.4, KILL_REACH, NEAR_REACH, 1);
    expect(men.alive).toBe(false);
  });

  it('fires for effect at once on a lock in sight that has stood still, for a mission and a half', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    run(c, h, world, STILL_FOR + 0.5);
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(true);
    expect(radio(c)).toEqual([expect.stringMatching(/^REDLEG: FIRE FOR EFFECT, GRID /)]);
    expect(missionsLeft(c)).toBe(3 - AT_ONCE_COST);
    run(c, h, world, RANGING_AFTER.easy + 0.1);
    // no ranging shell and no adjustment: the effect is coming down
    expect(radio(c)).toEqual(['REDLEG: SHOT, OVER']);
    expect(c.redleg.mission!.phase).toBe('effect');
  });

  it('not on a lock it just found, nor out of sight', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    run(c, h, world, STILL_FOR - 2);
    callForFire(c, h, world, 'guns', null, false);
    expect(radio(c)[0]).toMatch(/FIRE MISSION/);
    const hid = setup();
    hid.c.lock = 0;
    hid.c.los[0] = false;
    run(hid.c, hid.h, hid.world, STILL_FOR + 1);
    callForFire(hid.c, hid.h, hid.world, 'guns', null, false);
    expect(radio(hid.c)[0]).toMatch(/FIRE MISSION/);
  });
});

describe('Copperhead (section 36.4)', () => {
  const flight = (c: Combat) => c.redleg.copperhead.shell!.due - c.time;

  it('kills a lased tank, even one driving off, with the laser on it to the end', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    c.lock = 3;
    expect(callForFire(c, h, world, 'copperhead', null, false)).toBe(true);
    expect(radio(c)).toEqual([expect.stringMatching(/^REDLEG: COPPERHEAD, GRID \d\d-\d\d, OUT$/)]);
    expect(c.redleg.copperhead.left).toBe(COPPERHEADS - 1);
    expect(c.help.fire).toBe(1);
    const t = flight(c);
    expect(t).toBeGreaterThan(SHOT_AFTER + COPPERHEAD_FLIGHT[0] - 0.1);
    expect(t).toBeLessThan(SHOT_AFTER + COPPERHEAD_FLIGHT[1] + 0.1);
    run(c, h, world, t - COPPERHEAD_TERMINAL + 0.1);
    expect(radio(c)).toEqual(['REDLEG: SHOT, OVER', 'REDLEG: SPLASH, LASE TARGET']);
    const tank = c.units[3];
    for (let k = 0; k < COPPERHEAD_TERMINAL; k += DT) {
      tank.x += 6 * DT;
      run(c, h, world, DT);
    }
    run(c, h, world, 0.5);
    expect(tank.alive).toBe(false);
    expect(tank.killer).toBe('arty');
    expect(c.redleg.copperhead.shell).toBeNull();
  });

  it('falls ballistic with no spot, and seldom hits', () => {
    setRegion('europe');
    let hits = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { c, h, world } = setup([], 3, seed);
      c.lock = 3;
      callForFire(c, h, world, 'copperhead', null, false);
      c.lock = null;
      run(c, h, world, 50);
      if (!c.units[3].alive) hits++;
    }
    expect(HIT_RADIUS).toBeLessThan(BALLISTIC_ERROR);
    expect(hits).toBeLessThan(4);
  });

  it('needs a laser spot, two a flight, one mission at a time, and not in 1966', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    expect(callForFire(c, h, world, 'copperhead', null, false)).toBe(false);
    expect(radio(c)).toEqual(['REDLEG: COPPERHEAD NEEDS A LASER SPOT']);
    c.lock = 3;
    callForFire(c, h, world, 'copperhead', null, false);
    radio(c);
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(false);
    expect(radio(c)).toEqual(['REDLEG: MISSION IN PROGRESS']);
    c.redleg.copperhead.shell = null;
    callForFire(c, h, world, 'copperhead', null, false);
    c.redleg.copperhead.shell = null;
    radio(c);
    expect(callForFire(c, h, world, 'copperhead', null, false)).toBe(false);
    expect(radio(c)).toEqual(['REDLEG: OUT OF COPPERHEAD']);
    setRegion('seasia');
    const old = setup();
    old.c.lock = 3;
    expect(callForFire(old.c, old.h, old.world, 'copperhead', null, false)).toBe(false);
    expect(radio(old.c)).toEqual(['REDLEG: NO COPPERHEAD IN THEATER']);
    setRegion('europe');
  });
});

describe('ICM, the cluster shell (section 39)', () => {
  it('Semicolon on the map steps HE and ICM, and says so', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    expect(callForFire(c, h, world, 'shell', null, false)).toBe(false);
    expect(radio(c)).toEqual([`REDLEG: ICM, ${ICM_MISSIONS} LEFT`]);
    expect(shellSet(c)).toBe('icm');
    callForFire(c, h, world, 'shell', null, false);
    expect(radio(c)).toEqual([`REDLEG: MINES, ${MINE_MISSIONS} LEFT`]);
    expect(shellSet(c)).toBe('mines');
    callForFire(c, h, world, 'shell', null, false);
    expect(radio(c)).toEqual(['REDLEG: HE']);
    expect(shellSet(c)).toBe('he');
    setRegion('camerica');
    callForFire(c, h, world, 'shell', null, false);
    expect(radio(c)).toEqual(['REDLEG: HE ONLY']);
    setRegion('europe');
  });

  it('a fire mission with ICM: HE ranging shell, ICM effect, one of two used, back to HE', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    c.lock = 0;
    c.redleg.shell = 'icm';
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(true);
    expect(radio(c)).toEqual([expect.stringMatching(/^REDLEG: FIRE MISSION, ICM, GRID /)]);
    const m = c.redleg.mission!;
    expect(m.icm).toBe(true);
    expect(m.sheaf).toBe(ICM_SHEAF);
    expect(c.redleg.icmLeft).toBe(ICM_MISSIONS - 1);
    expect(shellSet(c)).toBe('he');
    run(c, h, world, RANGING_AFTER.easy + 0.1);
    // the ranging shell was HE: earth thrown up, no grenades yet
    expect(c.blasts.some((b) => b.kind === 'earth')).toBe(true);
    expect(c.blasts.some((b) => b.kind === 'hedp')).toBe(false);
    run(c, h, world, 12);
    expect(c.blasts.some((b) => b.kind === 'hedp')).toBe(true);
  });

  it('none left: the setting falls back to HE; a barrage made of an ICM mission is HE and gives it back', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    c.lock = 0;
    c.redleg.shell = 'icm';
    callForFire(c, h, world, 'guns', null, false);
    expect(c.redleg.icmLeft).toBe(ICM_MISSIONS - 1);
    callForFire(c, h, world, 'barrage', null, false);
    expect(c.redleg.mission!.kind).toBe('barrage');
    expect(c.redleg.mission!.icm).toBe(false);
    expect(c.redleg.icmLeft).toBe(ICM_MISSIONS);
    c.redleg.icmLeft = 0;
    c.redleg.shell = 'icm';
    expect(shellSet(c)).toBe('he');
  });

  it('reaches APCs and flat infantry HE spares, and pierces a tank roof now and then; not concrete', () => {
    setRegion('europe');
    const { c, h } = setup([['btr', 0, -2970], ['bunker', 10, -3000]]);
    c.rand = () => 0;
    const men = c.units[2], tank = c.units[3], apc = c.units[7], bunker = c.units[8];
    shelledAt(c, [0, 0, -3000]);
    c.time += PRONE_DELAY + 0.1;
    // the APC is 30 m off: past HE's kill reach, inside ICM's
    expect(30).toBeGreaterThan(KILL_REACH.light);
    expect(30).toBeLessThan(ICM_KILL.light);
    tank.x = 15;
    tank.z = -3000;
    icmBurst(c, h, [0, 0, -3000]);
    expect(apc.alive).toBe(false);
    expect(men.alive).toBe(false);
    expect(tank.alive).toBe(false);
    expect(15).toBeLessThan(ROOF.reach);
    expect(bunker.hp).toBe(UNIT_TYPES.bunker.hp);
  });

  it('APICM in 1966: men only, the rest as HE', () => {
    setRegion('seasia');
    const { c, h } = setup([['btr', 0, -2975]]);
    c.rand = () => 0;
    const men = c.units[2], apc = c.units[7];
    men.x = 35;
    men.z = -3000;
    icmBurst(c, h, [0, 0, -3000]);
    expect(men.alive).toBe(false);
    // 25 m: HE's near ring, hurt but standing
    expect(apc.alive).toBe(true);
    expect(apc.hp).toBeLessThan(UNIT_TYPES.btr.hp);
    setRegion('europe');
  });
});

describe('FASCAM, the scatterable mines (section 39.4, 39.5)', () => {
  /** The mines' side: time runs with enemy unit `u` driving north at `speed` m/s. */
  function drive(c: Combat, h: Heli, world: World, u: Unit, speed: number, seconds: number) {
    for (let t = 0; t < seconds; t += DT) {
      c.time += DT;
      c.events = [];
      if (!u.immobile && u.alive && !mineHeld(c, u)) u.z -= speed * DT;
      stepRedleg(c, h, world);
    }
  }

  it('MINES set: no ranging round, the field laid on the grid, two missions and the one MINES spent, back to HE', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    c.lock = 3;
    c.redleg.shell = 'mines';
    const before = missionsLeft(c);
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    expect(radio(c)).toEqual([expect.stringMatching(/^REDLEG: FASCAM, GRID \d\d-\d\d, OUT$/)]);
    expect(missionsLeft(c)).toBe(before - MINE_COST);
    expect(c.redleg.mines.left).toBe(MINE_MISSIONS - 1);
    expect(shellSet(c)).toBe('he');
    // the mortars did not take it
    expect(c.redleg.mortars.mission).toBeNull();
    run(c, h, world, SHOT_AFTER + 0.1);
    expect(radio(c)).toEqual(['REDLEG: SHOT, OVER']);
    expect(minefields(world)).toHaveLength(0);
    run(c, h, world, FASCAM_FLIGHT);
    expect(radio(c)).toEqual([expect.stringMatching(/^REDLEG: MINEFIELD LAID, GRID \d\d-\d\d, SELF-DESTRUCT FOUR HOURS$/)]);
    const f = minefields(world)[0];
    expect(f.r).toBe(FIELD_RADIUS);
    // aimed off the lock by the call's error, not by a ranging round
    expect(Math.hypot(f.x - 300, f.z + 3000)).toBeLessThan(250);
    // nothing was hurt by the laying itself
    expect(c.units.every((u) => u.alive)).toBe(true);
    // the next call waits on the guns
    c.redleg.shell = 'he';
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(false);
    expect(radio(c)[0]).toMatch(/^REDLEG: GUNS RELAYING/);
  });

  it('none left, or not in Southeast Asia: the setting skips MINES', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    c.redleg.mines.left = 0;
    c.redleg.icmLeft = 0;
    callForFire(c, h, world, 'shell', null, false);
    expect(radio(c)).toEqual(['REDLEG: NO ICM OR MINES LEFT. HE']);
    setRegion('seasia');
    const old = setup();
    callForFire(old.c, old.h, old.world, 'shell', null, false);
    expect(radio(old.c)).toEqual([`REDLEG: ICM, ${ICM_MISSIONS} LEFT`]);
    callForFire(old.c, old.h, old.world, 'shell', null, false);
    expect(radio(old.c)).toEqual(['REDLEG: HE']);
    setRegion('europe');
  });

  it('a tank driving through loses its tracks; its group halts, then breaches on', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    const tank = c.units[3];
    world.mines = [{ x: tank.x, z: tank.z - 150, r: FIELD_RADIUS, grid: '00-00', laidAt: 0 }];
    // standing still in front of it: nothing
    drive(c, h, world, tank, 0, 30);
    expect(tank.immobile).toBeFalsy();
    let struck = false;
    for (let tries = 0; tries < 20 && !struck; tries++) {
      tank.z = -3000;
      tank.immobile = false;
      c.redleg.mines.last.clear();
      c.redleg.mines.halt.clear();
      drive(c, h, world, tank, 6, 70);
      struck = !!tank.immobile;
    }
    expect(struck).toBe(true);
    expect(tank.alive).toBe(true);
    expect(tank.hp).toBeLessThanOrEqual(IMMOBILE_HP);
    expect(c.redleg.mines.halt.get(tank.group)).toBeGreaterThan(c.time - 70);
  });

  it('light armour is destroyed, infantry less often (ADAM); our own troops never strike', () => {
    setRegion('europe');
    const { c, h, world } = setup([['m113', 0, -1000, { hold: true }]]);
    world.mines = [{ x: 0, z: -3000, r: FIELD_RADIUS, grid: '00-00', laidAt: 0 }];
    const sam = c.units[0], ours = c.units[c.units.length - 1];
    sam.z = -2900;
    ours.z = -2900;
    ours.x = 20;
    let hits = 0;
    for (let k = 0; k < 10; k++) {
      sam.alive = true;
      sam.hp = UNIT_TYPES.sa9.hp;
      sam.z = -2900;
      ours.z = -2900;
      c.redleg.mines.last.clear();
      c.redleg.mines.halt.clear();
      for (let t = 0; t < 40; t += DT) {
        c.time += DT;
        if (sam.alive && !mineHeld(c, sam)) sam.z -= 5 * DT;
        ours.z -= 5 * DT;
        stepRedleg(c, h, world);
      }
      if (!sam.alive) hits++;
    }
    expect(hits).toBeGreaterThan(6);
    expect(ours.alive).toBe(true);
    expect(ADAM_CHANCE).toBeLessThan(0.25);
  });

  it('the halt ends after MINE_HALT', () => {
    setRegion('europe');
    const { c } = setup();
    c.redleg.mines.halt.set(1, c.time + MINE_HALT);
    expect(mineHeld(c, c.units[3])).toBe(true);
    c.time += MINE_HALT + 1;
    expect(mineHeld(c, c.units[3])).toBe(false);
  });
});
