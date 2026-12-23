import { describe, expect, it } from 'vitest';
import {
  answerChallenge, challengeDue, CHALLENGE_RANGE, createClearance, forgetDistant, rearm, reinforce, repair,
} from './bases';
import { createCombat, stepCombat, type CombatInput } from './combat';
import { createFlyingHeli } from './flight';
import { DEPOT_START } from './company';
import { DEFAULT_LOADOUT, paired, storesFor } from './loadout';
import { objectiveDone } from './mission';
import { STINGERS } from './enemy';
import { generateWorld, terrainHeight } from './terrain';

const DT = 1 / 60;
const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };

describe('forward bases', () => {
  it('two forward bases on flat ground, no enemy group within 2 km', () => {
    for (const seed of [1986, 7, 42]) {
      const world = generateWorld(seed);
      const fwd = world.bases.filter((b) => b.forward);
      expect(fwd).toHaveLength(2);
      for (const b of fwd) {
        expect(terrainHeight(world, b.x, b.z)).toBe(0);
        const c = createCombat(world, seed);
        for (const g of c.groups) expect(Math.hypot(g.x - b.x, g.z - b.z)).toBeGreaterThanOrEqual(2000);
      }
    }
  });

  it('puts one of our Vulcans at every base', () => {
    const world = generateWorld(1986);
    const c = createCombat(world, 3);
    const vulcans = c.units.filter((u) => u.kind === 'vulcan');
    expect(vulcans).toHaveLength(world.bases.length);
    expect(vulcans.every((u) => !u.enemy && u.base !== undefined)).toBe(true);
  });
});

describe('countersign', () => {
  const world = generateWorld(1986);
  const alphaIndex = world.bases.findIndex((b) => b.forward);
  const alpha = world.bases[alphaIndex];

  it('challenges in the air near a base, not on the ground, and knows you at home', () => {
    const clearance = createClearance(world);
    const h = createFlyingHeli(alpha.x, alpha.z + CHALLENGE_RANGE - 100, 0, 40);
    expect(challengeDue(world, clearance, h)).toBe(alphaIndex);
    h.onGround = true;
    expect(challengeDue(world, clearance, h)).toBe(-1);
    const home = createFlyingHeli(world.home.x, world.home.z, 0, 40);
    expect(challengeDue(world, clearance, home)).toBe(-1);
  });

  it('a wrong answer turns the base guns on you; the right one does not', () => {
    for (const reply of ['nonsense', 'right']) {
      const c = createCombat(world, 3);
      const clearance = createClearance(world);
      const vulcan = c.units.find((u) => u.base === alphaIndex)!;
      const h = createFlyingHeli(vulcan.x, vulcan.z + 900, 0, 30);
      const ok = answerChallenge(c, clearance, alphaIndex, reply === 'right' ? ' granite ' : reply, 'GRANITE');
      expect(ok).toBe(reply === 'right');
      for (let t = 0; t < 12; t += DT) stepCombat(c, h, world, idle, DT);
      const firing = c.enemyRounds.length > 0 || c.hitAt > 0;
      expect(firing).toBe(reply !== 'right');
    }
  });

  it('a wrong answer brings the Stinger team out too, never on a cleared helicopter', () => {
    for (const reply of ['nonsense', 'GRANITE']) {
      const c = createCombat(world, 3);
      const clearance = createClearance(world);
      const vulcan = c.units.find((u) => u.base === alphaIndex)!;
      const st = c.threats[vulcan.id];
      expect(st.sam).toBe(STINGERS);
      const h = createFlyingHeli(vulcan.x, vulcan.z + 900, 0, 30);
      answerChallenge(c, clearance, alphaIndex, reply, 'GRANITE');
      for (let t = 0; t < 12; t += DT) stepCombat(c, h, world, idle, DT);
      expect(st.sam < STINGERS).toBe(reply !== 'GRANITE');
    }
  });

  it('a base that forgives has its Stingers back', () => {
    const c = createCombat(world, 3);
    const clearance = createClearance(world);
    const vulcan = c.units.find((u) => u.base === alphaIndex)!;
    answerChallenge(c, clearance, alphaIndex, '', 'GRANITE');
    c.threats[vulcan.id].sam = 0;
    forgetDistant(world, clearance, c, createFlyingHeli(alpha.x + 3500, alpha.z, 0, 40));
    expect(c.threats[vulcan.id].sam).toBe(STINGERS);
  });

  it('a base forgets you once you are well away, and forgives', () => {
    const c = createCombat(world, 3);
    const clearance = createClearance(world);
    answerChallenge(c, clearance, alphaIndex, '', 'GRANITE');
    expect(c.hostileBases).toContain(alphaIndex);
    forgetDistant(world, clearance, c, createFlyingHeli(alpha.x + 3500, alpha.z, 0, 40));
    expect(clearance[alphaIndex]).toBeNull();
    expect(c.hostileBases).not.toContain(alphaIndex);
  });
});

describe('ground crew', () => {
  const world = generateWorld(1986);

  it('rearm and refuel restore the arming choice; a lost wing carries nothing', () => {
    const c = createCombat(world, 3);
    const h = createFlyingHeli(0, 0, 0, 0);
    c.stores = { sidewinder: 0, rockets: 0, flechette: 0, hellfire: 1, longbow: 0, starstreak: 0, cannon: 3, chaff: 0, flares: 2 };
    h.fuel = [10, 10];
    rearm(c, h, DEFAULT_LOADOUT);
    expect(c.stores).toEqual(storesFor(DEFAULT_LOADOUT));
    expect(h.fuel[0] + h.fuel[1]).toBeCloseTo(DEFAULT_LOADOUT.fuel);
    c.damage.wingLost = [true, false];
    rearm(c, h, DEFAULT_LOADOUT);
    expect(c.stores.hellfire).toBe(4);
    expect(c.stores.cannon).toBe(storesFor(DEFAULT_LOADOUT).cannon);
  });

  it('a hot rearm loads half the missiles and rockets, never fewer than you have; gun, decoys and fuel full', () => {
    const c = createCombat(world, 3);
    const h = createFlyingHeli(0, 0, 0, 0);
    const full = storesFor(DEFAULT_LOADOUT);
    c.stores = { sidewinder: 0, rockets: 0, flechette: 0, hellfire: 1, longbow: 0, starstreak: 0, cannon: 3, chaff: 0, flares: 2 };
    h.fuel = [10, 10];
    rearm(c, h, DEFAULT_LOADOUT, true);
    expect(c.stores.hellfire).toBe(Math.floor(full.hellfire / 2));
    expect(c.stores.rockets).toBe(Math.floor(full.rockets / 2));
    expect(c.stores.cannon).toBe(full.cannon);
    expect(c.stores.chaff).toBe(full.chaff);
    expect(h.fuel[0] + h.fuel[1]).toBeCloseTo(DEFAULT_LOADOUT.fuel);
    // more aboard than half: kept
    c.stores.hellfire = full.hellfire - 1;
    rearm(c, h, DEFAULT_LOADOUT, true);
    expect(c.stores.hellfire).toBe(full.hellfire - 1);
  });

  it('loads only what the depot has left after what you fired (section 37)', () => {
    const c = createCombat(world, 3);
    const h = createFlyingHeli(0, 0, 0, 0);
    const l = paired('starstreak', 'hellfire');
    const depot = { ...DEPOT_START, hellfire: 13 };
    c.stores = { ...storesFor(l), starstreak: 2, hellfire: 0 };
    c.spent.starstreak = 10;
    c.spent.hellfire = 8;
    expect(rearm(c, h, l, false, depot)).toBe(true);
    // 12 Starstreaks, 10 fired: the 2 aboard are the last; 13 Hellfires, 8 fired: 5 more
    expect(c.stores.starstreak).toBe(2);
    expect(c.stores.hellfire).toBe(5);
    expect(c.stores.cannon).toBe(l.rounds);
    // all fired: nothing comes
    c.stores.starstreak = 0;
    c.spent.starstreak = 12;
    rearm(c, h, l, false, depot);
    expect(c.stores.starstreak).toBe(0);
    // Longbows are counted apart from the laser ones
    const lb = paired('longbow', 'hellfire');
    c.stores = { ...storesFor(lb), hellfire: 0, longbow: 0 };
    c.spent.longbow = 6;
    rearm(c, h, lb, false, depot);
    expect([c.stores.longbow, c.stores.hellfire]).toEqual([2, 2 + 5]);
    // plenty: a full load, and no company, no limit
    c.spent.starstreak = c.spent.hellfire = c.spent.longbow = 0;
    expect(rearm(c, h, l, false, depot)).toBe(false);
    expect(c.stores).toEqual(storesFor(l));
    c.spent.starstreak = 50;
    expect(rearm(c, h, l)).toBe(false);
    expect(c.stores).toEqual(storesFor(l));
  });

  it('repair fixes everything, and the enemy reinforces groups not yet beaten', () => {
    const c = createCombat(world, 3);
    c.damage.systems[7] = 2;
    c.damage.hits = 3;
    repair(c);
    expect(c.damage.systems.every((s) => s === 0)).toBe(true);
    // wipe out group 0, and one unit of group 1
    for (const u of c.units) if (u.group === 0) u.alive = false;
    const lone = c.units.find((u) => u.group === 1)!;
    lone.alive = false;
    let back = 0;
    for (let i = 0; i < 20 && !lone.alive; i++) back += reinforce(c, (g) => objectiveDone(c, g));
    expect(lone.alive).toBe(true);
    expect(back).toBeGreaterThan(0);
    expect(c.units.filter((u) => u.group === 0).every((u) => !u.alive)).toBe(true);
  });
});
