import { describe, expect, it } from 'vitest';
import { emptyRoster, loadRoster, newPilot, recordMission, saveRoster, type KeyValue } from '../save/roster';
import { createCombat } from './combat';
import { DEFAULT_LOADOUT, loadoutWeight, MAX_WEIGHT, maxWeight, storesFor } from './loadout';
import { generateMission, objectiveDone } from './mission';
import { riskFactor, scoreMission, timeFactor } from './scoring';
import { generateWorld } from './terrain';

describe('loadout', () => {
  it('weighs the video loadout at 20,231 lb, under the limit', () => {
    expect(loadoutWeight(DEFAULT_LOADOUT)).toBe(20231);
    expect(loadoutWeight(DEFAULT_LOADOUT)).toBeLessThan(MAX_WEIGHT);
  });

  it('two full 19-rocket pods weigh 1,040 lb', () => {
    const without = { ...DEFAULT_LOADOUT, outer: 'empty' as const };
    expect(loadoutWeight(DEFAULT_LOADOUT) - loadoutWeight(without)).toBe(1040);
  });

  it('gives the video stores: 8 Hellfires, 38 rockets, 2 Sidewinders, 60 bursts', () => {
    expect(storesFor(DEFAULT_LOADOUT)).toEqual({ sidewinder: 2, rockets: 38, flechette: 0, hellfire: 8, starstreak: 0, cannon: 1200, chaff: 30, flares: 30 });
  });

  it('lifts less on a hot day', () => {
    expect(maxWeight(45)).toBe(MAX_WEIGHT);
    expect(maxWeight(59)).toBeGreaterThan(loadoutWeight(DEFAULT_LOADOUT));
    expect(maxWeight(75)).toBeLessThan(loadoutWeight(DEFAULT_LOADOUT));
  });

  it('can be overloaded', () => {
    expect(loadoutWeight({ ...DEFAULT_LOADOUT, inner: 'rockets19' })).toBeLessThan(MAX_WEIGHT);
    expect(loadoutWeight({ ...DEFAULT_LOADOUT, inner: 'rockets19', outer: 'rockets19' })).toBeGreaterThan(MAX_WEIGHT - 2000);
  });
});

describe('missions', () => {
  const world = generateWorld(42);
  const combat = createCombat(world, 42);

  it('picks two different objectives with grids and a password pair', () => {
    const m = generateMission(42, world, combat.groups, 3);
    expect(m.primary.group).not.toBe(m.secondary.group);
    expect(m.primary.grid).toMatch(/^\d\d-\d\d$/);
    expect(m.password).not.toBe(m.countersign);
    expect(generateMission(42, world, combat.groups, 3)).toEqual(m);
  });

  it('keeps the same targets and passwords whatever the time and weather settings', () => {
    const plain = generateMission(42, world, combat.groups, 3);
    const wet = generateMission(42, world, combat.groups, 3, { time: 'orders', weather: 'real' });
    expect(wet.primary).toEqual(plain.primary);
    expect(wet.password).toBe(plain.password);
    expect(wet.orderNo).toBe(plain.orderNo);
  });

  it('flies at night only when asked or ordered, with a night H-hour', () => {
    const seeds = Array.from({ length: 200 }, (_, i) => i + 1);
    const day = seeds.map((s) => generateMission(s, world, combat.groups, 3, { time: 'day' }));
    const night = seeds.map((s) => generateMission(s, world, combat.groups, 3, { time: 'night' }));
    const orders = seeds.map((s) => generateMission(s, world, combat.groups, 3, { time: 'orders' }));
    expect(day.every((m) => !m.night)).toBe(true);
    expect(night.every((m) => m.night)).toBe(true);
    for (const m of night) expect([21, 22, 23, 0, 1, 2, 3]).toContain(Number(m.hHour.slice(0, 2)));
    const share = orders.filter((m) => m.night).length / seeds.length;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.45);
  });

  it('keeps skies clear and winds light on the clear setting, and varies them on the real one', () => {
    const seeds = Array.from({ length: 200 }, (_, i) => i + 1);
    const clear = seeds.map((s) => generateMission(s, world, combat.groups, 3, { weather: 'clear' }));
    expect(clear.every((m) => m.sky === 'clear' && m.windKt <= 10 && m.visibility === 17000)).toBe(true);
    const real = seeds.map((s) => generateMission(s, world, combat.groups, 3, { weather: 'real' }));
    for (const sky of ['clear', 'haze', 'mist', 'gusty']) expect(real.some((m) => m.sky === sky)).toBe(true);
    expect(real.filter((m) => m.sky === 'mist').every((m) => m.visibility < 5000)).toBe(true);
  });

  it('counts an objective done at three quarters of its ground units', () => {
    const c = createCombat(world, 42);
    const g = c.groups[0].id;
    const units = c.units.filter((u) => u.group === g && !u.air);
    expect(objectiveDone(c, g)).toBe(false);
    units.slice(0, Math.ceil(units.length * 0.75)).forEach((u) => (u.alive = false));
    expect(objectiveDone(c, g)).toBe(true);
  });
});

describe('scoring', () => {
  it('rates by objectives, scales by risk, time and survival', () => {
    const base = { kills: [], elapsed: 600, ending: 'base' as const, risk: 1 };
    expect(scoreMission({ ...base, primary: true, secondary: true }).total).toBe(1600);
    expect(scoreMission({ ...base, primary: true, secondary: false }).rating).toBe('GOOD');
    expect(scoreMission({ ...base, primary: false, secondary: false, kills: ['tank'] }).total).toBe(50);
    expect(scoreMission({ ...base, primary: true, secondary: true, ending: 'crash' }).total).toBe(640);
    expect(scoreMission({ ...base, primary: true, secondary: true, ending: 'abort' }).total).toBe(0);
    expect(scoreMission({ ...base, primary: true, secondary: false, kills: ['tank'], friendlyKills: 1 }).total).toBe(800);
    expect(scoreMission({ ...base, primary: false, secondary: false, friendlyKills: 2 }).total).toBe(0);
  });

  it('loses credit after 20 minutes', () => {
    // 30 minutes' grace on the default 2x sector
    expect(timeFactor(30 * 60)).toBe(1);
    expect(timeFactor(40 * 60)).toBeCloseTo(0.7);
    expect(timeFactor(90 * 60)).toBe(0.5);
  });

  it('keeps risk between 0.5 and 2', () => {
    expect(riskFactor({ style: 'regular', realisticFlight: false, realisticLanding: false, line: 3 })).toBe(0.8);
    expect(riskFactor({ style: 'hazardous', realisticFlight: true, realisticLanding: true, line: 1 })).toBe(2);
    expect(riskFactor({ style: 'volunteer', realisticFlight: false, realisticLanding: false, line: 3, night: true })).toBe(1.2);
  });
});

describe('roster', () => {
  const memory = (): KeyValue => {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
  };

  it('saves and loads pilots', () => {
    const store = memory();
    const r = emptyRoster();
    r.slots[2] = newPilot('Ace Rimmer');
    recordMission(r.slots[2]!, 1200, 5);
    saveRoster(store, r);
    const back = loadRoster(store);
    expect(back.slots[2]).toMatchObject({ name: 'ACE RIMMER', score: 1200, missions: 1, kills: 5 });
    expect(back.slots.length).toBe(8);
  });

  it('starts empty on missing or broken saves', () => {
    const store = memory();
    expect(loadRoster(store).slots.every((s) => s === null)).toBe(true);
    store.setItem('lowlevel.roster', '{broken');
    expect(loadRoster(store).slots.length).toBe(8);
  });
});
