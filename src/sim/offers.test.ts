import { beforeAll, describe, expect, it } from 'vitest';
import { generateMission } from './mission';
import { shortName, warOffers } from './offers';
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
