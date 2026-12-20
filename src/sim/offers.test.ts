import { beforeAll, describe, expect, it } from 'vitest';
import { BRIDGE_GROUP, dropSpan, setBridges } from './bridges';
import { createCombat, spanFalls } from './combat';
import { BRIDGE_GUARD, generateMission, objectiveDone } from './mission';
import { dropOffer, shortName, warOffers } from './offers';
import { setRegion } from './region';
import { generateWorld, type World } from './terrain';
import { placeUnits, type UnitGroup } from './units';
import { applyWar, ensurePlan, newWar, zoneAt, zoneLayout, type War } from './war';

let world: World;
let war: War;
let groups: UnitGroup[];
const SEED = 11;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  war = newWar(world, 0);
  ensurePlan(world, war);
  applyWar(world, war);
  groups = placeUnits(world, SEED).groups;
});

const line = { z: 0 } as never;

describe('missions offered on the war map', () => {
  it('sends the first groups where the plans point: the enemy massing, the zone we mean to take', () => {
    const L = zoneLayout(world);
    expect(zoneAt(L, groups[0].x, groups[0].z)).toBe(war.plan!.enemy!.from);
    expect(zoneAt(L, groups[1].x, groups[1].z)).toBe(war.plan!.ours!.to);
  });

  it('offers three: our attack, theirs to spoil and one deep, each with its zone and stake', () => {
    const L = zoneLayout(world);
    const offers = warOffers(world, SEED, groups);
    expect(offers.map((o) => o.kind)).toEqual(['attack', 'spoil', 'deep']);
    const [attack, spoil, deep] = offers;
    expect(attack.zone).toBe(war.plan!.ours!.to);
    expect(attack.title).toContain(shortName(L.zones[attack.zone].name));
    expect(attack.stake).toMatch(/TAKE/);
    expect(spoil.zone).toBe(war.plan!.enemy!.from);
    const massing = groups[spoil.aim.group!];
    expect(zoneAt(L, massing.x, massing.z)).toBe(war.plan!.enemy!.from);
    expect(spoil.title).toMatch(/MASSING AT/);
    expect(spoil.stake).toMatch(/IF IT GOES IN|SHOULD HOLD|IN RANGE/);
    // deep: behind the front, or their supply
    expect(deep.aim.group).not.toBeNull();
    expect(new Set(offers.map((o) => o.aim.group ?? -1)).size).toBe(3);
    for (const o of offers) expect(L.zones[o.zone]).toBeDefined();
  });

  it('flies the one chosen: its group as the primary, or the ground attack on its zone', () => {
    const offers = warOffers(world, SEED, groups);
    const spoil = offers.find((o) => o.kind === 'spoil')!;
    const m = generateMission(SEED, world, groups, line, { aim: spoil.aim });
    expect(m.primary.group).toBe(spoil.aim.group);
    expect(m.ground).toBeNull();
    const attack = offers.find((o) => o.kind === 'attack')!;
    const a = generateMission(SEED, world, groups, line, { aim: attack.aim });
    if (attack.aim.ground) {
      expect(a.ground?.task).toBe('attack');
      expect(a.ground?.dest).toBe(zoneLayout(world).zones[attack.zone].name);
    } else expect(a.primary.group).toBe(attack.aim.group);
  });

  it('offers nothing without the war', () => {
    const w = generateWorld(1986, 'classic');
    expect(warOffers(w, SEED, placeUnits(w, SEED).groups)).toEqual([]);
  });
});

describe('DROP THE BRIDGE (PLAN.md 24.5)', () => {
  let rugged: World;
  // the rugged map: ALPHA and BERGHEIM face each other over one bridge, [3]
  const ALPHA = 1, BERGHEIM = 4;
  const setUp = (enemy: number, us: number) => {
    const w = (rugged ??= generateWorld(1986, 'rugged'));
    const war = newWar(w, 0);
    war.zones[BERGHEIM] = { owner: 'enemy', us: 0, enemy };
    war.zones[ALPHA] = { owner: 'us', us, enemy: 0 };
    war.plan = { enemy: { from: BERGHEIM, to: ALPHA }, ours: null };
    applyWar(w, war);
    setBridges(w, war.bridges);
    return { w, groups: placeUnits(w, SEED).groups };
  };
  beforeAll(() => setRegion('europe'));

  it('takes spoil\'s place when the last bridge carries an attack that would go worse at half', () => {
    const { w, groups } = setUp(6, 3);
    const offers = warOffers(w, SEED, groups);
    expect(offers.some((o) => o.kind === 'spoil')).toBe(false);
    const drop = offers.find((o) => o.kind === 'bridge')!;
    expect(drop.aim.bridge).toBe(3);
    expect(drop.title).toMatch(/^DROP THE /);
    expect(drop.stake).toContain('ALPHA} SHOULD HOLD');
    expect(drop.stake).toContain('AT HALF TOO');
    const massing = groups[drop.aim.group!];
    expect(zoneAt(w.war!.layout, massing.x, massing.z)).toBe(BERGHEIM);
  });

  it('leaves the spoil when the attack wins across a cut river all the same', () => {
    const { w, groups } = setUp(12, 3);
    expect(warOffers(w, SEED, groups).map((o) => o.kind)).toContain('spoil');
    expect(dropOffer(w.war!, BERGHEIM, ALPHA)).toBeNull();
  });

  it('flies the bridge as the primary, the massing group the secondary, a ZSU pair on their bank at 1st line', () => {
    const { w, groups } = setUp(6, 3);
    const drop = warOffers(w, SEED, groups).find((o) => o.kind === 'bridge')!;
    const m = generateMission(SEED, w, groups, 1, { aim: drop.aim });
    const b = w.bridges![3];
    expect(m.bridge).toBe(3);
    expect(m.primary).toMatchObject({ group: BRIDGE_GROUP, label: 'BRIDGE', x: b.x, z: b.z });
    expect(m.primary.task).toBe(drop.title);
    expect(m.secondary.group).toBe(drop.aim.group);
    expect(m.standoff).toBe(false);
    expect(m.umbrella.map((u) => u.kind)).toEqual(BRIDGE_GUARD[1]);
    for (const u of m.umbrella) {
      const d = Math.hypot(u.x - b.x, u.z - b.z);
      expect(d).toBeGreaterThan(b.half + 140);
      expect(d).toBeLessThan(b.half + 460);
      expect(w.war!.zones[zoneAt(w.war!.layout, u.x, u.z)].owner).not.toBe('us');
    }
    expect(generateMission(SEED, w, groups, 3, { aim: drop.aim }).umbrella).toEqual([]);

    // in flight: done when a span of it falls
    const c = createCombat(w, m.seed, m.umbrella);
    c.bridgeGoal = { bridge: 3, done: false };
    expect(objectiveDone(c, m.primary.group)).toBe(false);
    expect(dropSpan(w, 3, 0)).toBe(true);
    spanFalls(c, w, { bridge: 3, span: 0 });
    expect(objectiveDone(c, m.primary.group)).toBe(true);
    setBridges(w, undefined);
  });
});
