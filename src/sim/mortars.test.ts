import { afterEach, describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { DANGER_CLOSE_OURS, EFFECT_AFTER, MISSIONS, RANGING_AFTER, SHOT_AFTER, TUBES } from './mortars';
import { BARRAGE, BARRAGE_DOUBLE, callForFire, FIRE, missionsLeft, RANGING_AFTER as GUNS_RANGING, stepRedleg } from './redleg';
import { setRegion } from './region';
import { helpCost } from './scoring';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

type Spec = [UnitKind, number, number, ('guns' | 'hold')?];

/**
 * You hover at (0, 0), 30 m up. An SA-9 site 3 km north (two SA-9s and infantry), a tank by it,
 * one of our positions 4 km south facing north (its mortars 150 m behind), and three M109s 8 km south.
 */
function setup(o: { guns?: number; hold?: [number, number] | null; seed?: number } = {}): { c: Combat; h: Heli; world: World } {
  const world: World = { ...generateWorld(1986), hills: [], grid: new Map() };
  const seed = o.seed ?? 7;
  const c = createCombat(world, seed);
  c.rand = seeded(seed);
  const hold = o.hold === undefined ? [0, 1000] : o.hold;
  const specs: Spec[] = [
    ['sa9', 0, -3000], ['sa9', 40, -3010], ['infantry', -30, -2990], ['tank', 300, -3000],
    ...(hold ? [['m1', hold[0], hold[1], 'hold'] as Spec] : []),
    ...Array.from({ length: o.guns ?? 3 }, (_, i): Spec => ['m109', (i - 1) * 60, 8000, 'guns']),
  ];
  c.units = specs.map(([kind, x, z, role], id): Unit => ({
    id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: !role, group: role ? 9 : kind === 'tank' ? 1 : 0,
    ...(role ? { troop: { role, zone: 0, value: 0 } } : {}),
  }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = c.units.map(() => -99);
  const h = createFlyingHeli(0, 0, 0, 30);
  h.agl = 30;
  return { c, h, world };
}

function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) {
    c.time += DT;
    c.events = [];
    stepRedleg(c, h, world);
  }
}

const radio = (c: Combat) => c.troops.radio.splice(0);

describe('our mortars', () => {
  afterEach(() => setRegion('europe'));
  it('pass K to the guns with ICM set: the mortars have none', () => {
    setRegion('europe');
    const { c, h, world } = setup();
    c.lock = 0;
    c.redleg.shell = 'icm';
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    expect(c.redleg.mortars.mission).toBeNull();
    expect(c.redleg.mission?.icm).toBe(true);
  });

  it('take K when the target is in reach: SHOT, ranging round, adjustment, fire for effect, rest; quicker than the guns', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    expect(c.redleg.mission).toBeNull();
    expect(radio(c)).toEqual([expect.stringMatching(/^MORTARS: 120 MM, GRID \d\d-\d\d, OUT$/)]);
    run(c, h, world, SHOT_AFTER + 0.1);
    expect(radio(c)).toEqual(['MORTARS: SHOT, OVER']);
    run(c, h, world, RANGING_AFTER.easy - SHOT_AFTER);
    expect(radio(c)).toEqual(['MORTARS: ADJUSTING. FIRE FOR EFFECT']);
    expect(RANGING_AFTER.easy).toBeLessThan(GUNS_RANGING.easy / 2);
    run(c, h, world, EFFECT_AFTER + 10);
    expect(radio(c)).toEqual(['MORTARS: ROUNDS COMPLETE']);
    expect(c.redleg.mortars.mission).toBeNull();
    expect(c.redleg.mortars.missions).toBe(MISSIONS - 1);
    expect(missionsLeft(c)).toBe(3);
    expect(c.help.mortar).toBe(1);
    expect(c.help.fire).toBe(0);
  });

  it('pass K to the guns when the target is out of their reach, or while they fire or rest', () => {
    const far = setup({ hold: [0, TUBES.europe.reach + 200] });
    far.c.lock = 0;
    expect(callForFire(far.c, far.h, far.world, 'fire', null, false)).toBe(true);
    expect(radio(far.c)[0]).toMatch(/^REDLEG: FIRE MISSION/);
    const busy = setup();
    busy.c.lock = 0;
    callForFire(busy.c, busy.h, busy.world, 'fire', null, false);
    expect(callForFire(busy.c, busy.h, busy.world, 'fire', null, false)).toBe(true);
    expect(busy.c.redleg.mission).not.toBeNull();
    // the guns are now busy too: the battery says so
    expect(callForFire(busy.c, busy.h, busy.world, 'fire', null, false)).toBe(false);
    expect(radio(busy.c).pop()).toBe('REDLEG: MISSION IN PROGRESS');
  });

  it('Shift+K goes to the guns; again at once makes it a barrage', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(true);
    expect(c.redleg.mortars.mission).toBeNull();
    expect(missionsLeft(c)).toBe(2);
    run(c, h, world, BARRAGE_DOUBLE / 2);
    expect(callForFire(c, h, world, 'barrage', null, false)).toBe(true);
    expect(c.redleg.mission!.kind).toBe('barrage');
    expect(c.redleg.mission!.left).toBe(BARRAGE.perGun * 3);
    expect(missionsLeft(c)).toBe(3 - BARRAGE.cost);
    expect(c.help).toMatchObject({ fire: 0, barrage: 1 });
    expect(radio(c).pop()).toBe('REDLEG: MAKE IT A BARRAGE, OUT');
    expect(FIRE.cost).toBe(1);
  });

  it('fire closer to our own troops than the guns may', () => {
    const { c, h, world } = setup({ hold: [0, -3000 + DANGER_CLOSE_OURS + 150] });
    c.lock = 0;
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(false);
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    expect(c.redleg.mortars.mission).not.toBeNull();
  });

  it('are the airborne\'s only fire: without guns they say why they cannot', () => {
    setRegion('camerica');
    const { c, h, world } = setup({ guns: 0 });
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(false);
    expect(radio(c)[0]).toMatch(/^MORTARS: NO TARGET/);
    c.lock = 0;
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(true);
    expect(radio(c)[0]).toMatch(/^MORTARS: 81 MM/);
    expect(callForFire(c, h, world, 'fire', null, false)).toBe(false);
    expect(radio(c)[0]).toBe('MORTARS: MISSION IN PROGRESS');
  });

  it('break up soft targets but seldom armour', () => {
    let site = 0, tank = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { c, h, world } = setup({ seed });
      c.lock = 0;
      callForFire(c, h, world, 'fire', null, false);
      run(c, h, world, 40);
      site += [0, 1, 2].filter((i) => !c.units[i].alive).length;
      if (!c.units[3].alive) tank++;
    }
    // the infantry go to ground after the ranging round (react.ts, 36.2), so fewer of them go
    expect(site).toBeGreaterThanOrEqual(6);
    expect(tank).toBeLessThan(4);
  });

  it('cost less help than a fire mission', () => {
    const none = { lase: 0, scoutLaunch: 0, scoutMove: 0, wingman: false };
    expect(helpCost({ ...none, mortar: 1 })).toBeLessThan(helpCost({ ...none, fire: 1 }));
  });
});
