// PLAN.md 20.6: the enemy line's air defence in layers, and more of it where you hurt them.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { evolveOrbat, seedOrbat } from './orbat';
import { rng } from './math';
import { setRegion } from './region';
import { generateWorld, type World } from './terrain';
import { AIR_DEFENCE, boosted, layered, layoutGroup, placeUnits, TEAM_FAR, TEAM_NEAR, type UnitKind } from './units';
import { AD_GROW, AD_MAX, applyWar, ensurePlan, newWar, settleWar, zoneAt, zoneLayout, type Battle, type War } from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
});
afterEach(() => {
  world.enemyLine = undefined;
  world.war = undefined;
});

const ad = (kinds: UnitKind[]) => kinds.filter((k) => AIR_DEFENCE.has(k)).length;
const quiet = (over: Partial<Battle> = {}): Battle => ({ kills: [], losses: [], objectives: [], strength: 70, ...over });

describe('air defence by enemy line', () => {
  it('1st line pairs a lone air defence vehicle and adds a SAM team to a vehicle group, once', () => {
    const armour: UnitKind[] = ['tank', 'tank', 'btr', 'btr', 'zsu'];
    const one = layered(armour, 1);
    expect(ad(one)).toBe(2);
    expect(one).toContain('sa9');
    expect(one).toContain('infantry');
    expect(layered(one, 1)).toEqual(one);
    // no air defence: nothing to pair; infantry already there: no extra team
    expect(ad(layered(['tank', 'tank', 'tank', 'bmp', 'bmp'], 1))).toBe(0);
    expect(layered(['infantry', 'infantry', 'bunker', 'truck', 'truck'], 1)).toEqual(['infantry', 'infantry', 'bunker', 'truck', 'truck']);
  });

  it('2nd line fields the groups as they are; 3rd line has one air defence vehicle fewer', () => {
    const air: UnitKind[] = ['zsu', 's60', 'sa9', 'truck', 'btr'];
    expect(layered(air, 2)).toEqual(air);
    expect(layered(air, undefined)).toEqual(air);
    expect(ad(layered(air, 3))).toBe(2);
    expect(ad(layered(['tank', 'zsu'], 3))).toBe(1);
  });

  it('extra air defence comes as SA-9s and ZSUs by turns', () => {
    expect(boosted(['tank'], 3)).toEqual(['tank', 'sa9', 'zsu', 'sa9']);
    expect(boosted(['tank'], 0)).toEqual(['tank']);
  });

  it('a 1st line group sets its SAM teams out from its vehicles', () => {
    const kinds = layered(['tank', 'tank', 'btr', 'btr', 'zsu'], 1);
    const out = layoutGroup(kinds, 0, 0, false, rng(5), true);
    for (const u of out) {
      const r = Math.hypot(u.x, u.z);
      if (u.kind === 'infantry') {
        expect(r).toBeGreaterThanOrEqual(TEAM_NEAR);
        expect(r).toBeLessThanOrEqual(TEAM_FAR);
      } else expect(r).toBeLessThan(100);
    }
    // without teams, the same draws: everyone close
    expect(layoutGroup(kinds, 0, 0, false, rng(5)).every((u) => Math.hypot(u.x, u.z) < 100)).toBe(true);
  });

  it('places 1st line groups layered, and their Hinds in pairs', () => {
    world.enemyLine = 2;
    const usual = placeUnits(world, 7);
    world.enemyLine = 1;
    const first = placeUnits(world, 7);
    const hinds = (u: typeof first.units) => u.filter((x) => x.kind === 'hind');
    expect(hinds(first.units).length % 2).toBe(0);
    expect(hinds(first.units).length).toBeGreaterThanOrEqual(hinds(usual.units).length);
    const h = hinds(first.units);
    for (let i = 0; i < h.length; i += 2) expect(Math.hypot(h[i].x - h[i + 1].x, h[i].z - h[i + 1].z)).toBeLessThan(200);
    // every group with air defence has a pair of it
    for (const g of first.groups) {
      const n = ad(first.units.filter((u) => u.group === g.id && !u.air && !u.post).map((u) => u.kind));
      expect(n === 0 || n >= 2).toBe(true);
    }
    expect(ad(first.units.map((u) => u.kind))).toBeGreaterThan(ad(usual.units.map((u) => u.kind)));
  });
});

describe('more air defence where you hurt them', () => {
  const start = (): War => {
    const war = newWar(world, 0);
    ensurePlan(world, war);
    applyWar(world, war);
    war.orbat = seedOrbat(world, 11);
    applyWar(world, war);
    return war;
  };

  it(`${AD_GROW} kill points in a zone bring it and its neighbours more, to at most ${AD_MAX}`, () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    ensurePlan(world, war);
    const z = L.zones.find((zz) => war.zones[zz.id].owner === 'enemy' && zz.id !== L.hq)!;
    const tanks = (n: number) => Array.from({ length: n }, () => ({ kind: 'tank' as const, x: z.x, z: z.z }));
    // three tanks, 9 points: not enough
    expect(settleWar(world, war, quiet({ kills: tanks(3) })).thickened).toEqual([]);
    expect(war.adBoost?.[z.id] ?? 0).toBe(0);
    const s = settleWar(world, war, quiet({ kills: tanks(4) }));
    expect(s.thickened).toEqual([z.name]);
    expect(war.adBoost![z.id]).toBe(1);
    for (const n of z.neighbours) if (war.zones[n].owner !== 'us') expect(war.adBoost![n]).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 5; i++) settleWar(world, war, quiet({ kills: tanks(4) }));
    expect(Math.max(...war.adBoost!)).toBeLessThanOrEqual(AD_MAX);
    // our zones take none
    war.zones.forEach((zz, i) => zz.owner === 'us' && expect(war.adBoost![i]).toBe(0));
  });

  it('the groups in a boosted zone rebuild towards more air defence; a 1st line group layers', () => {
    world.enemyLine = 2;
    const war = start();
    const o = war.orbat!;
    const g = o.groups[0];
    const zi = zoneAt(zoneLayout(world), g.x, g.z);
    war.adBoost = war.zones.map(() => 0);
    war.adBoost[zi] = 2;
    const before = ad(g.full);
    evolveOrbat(world, war, 70, rng(3));
    const after = war.orbat!.groups.find((x) => x.label === g.label && zoneAt(zoneLayout(world), x.x, x.z) === zi)!;
    expect(ad(after.full)).toBe(before + 2);
    expect(after.boost).toBe(2);
    // a second turn adds nothing more
    evolveOrbat(world, war, 70, rng(4));
    expect(ad(after.full)).toBe(before + 2);
    // a 1st line war: lone air defence pairs up, SAM teams set out
    world.enemyLine = 1;
    const first = start();
    evolveOrbat(world, first, 70, rng(5));
    for (const sg of first.orbat!.groups) {
      expect(sg.teams).toBe(true);
      const n = ad(sg.full);
      expect(n === 0 || n >= 2).toBe(true);
    }
  });
});
