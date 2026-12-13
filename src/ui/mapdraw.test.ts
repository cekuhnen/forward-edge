import { describe, expect, it } from 'vitest';
import { createCombat } from '../sim/combat';
import { generateWorld } from '../sim/terrain';
import { airFrom, MapLabels, spotsAround, troopsFrom } from './mapdraw';

describe('map troop symbols', () => {
  it('one gold mark per enemy group with its kinds of troops, white marks for ours, no helicopters', () => {
    const world = generateWorld(1986);
    const c = createCombat(world, 3);
    const troops = troopsFrom(c.units);
    const enemy = troops.filter((t) => !t.friendly);
    expect(enemy.length).toBe(c.groups.length);
    expect(enemy.every((t) => t.symbols.length > 0)).toBe(true);
    expect(troops.filter((t) => t.friendly).length).toBe(world.bases.length);
    // a wiped-out group drops off the map
    for (const u of c.units) if (u.group === 0) u.alive = false;
    expect(troopsFrom(c.units).filter((t) => !t.friendly).length).toBe(c.groups.length - 1);
  });
});

describe('enemy helicopters HQ reports', () => {
  it('only the ones asked for, alive, as Hind or Hip', () => {
    const world = generateWorld(1986);
    const c = createCombat(world, 3);
    const hind = c.units.find((u) => u.kind === 'hind')!;
    const ground = c.units.find((u) => !u.air)!;
    // a Hip, as the airmobile drop puts one in
    const hip = { ...hind, id: c.units.length, kind: 'hip' as const, air: { ...hind.air! } };
    c.units.push(hip);
    expect(airFrom(c.units, [])).toEqual([]);
    expect(airFrom(c.units, [hind.id, hip.id, ground.id, -1]).map((a) => a.kind)).toEqual(['hind', 'hip']);
    expect(airFrom(c.units, [hip.id])[0]).toEqual({ x: hip.x, z: hip.z, heading: hip.heading, kind: 'hip' });
    hind.alive = false;
    expect(airFrom(c.units, [hind.id, hip.id]).map((a) => a.kind)).toEqual(['hip']);
  });
});

describe('map labels', () => {
  const v = { x: 0, y: 0, w: 200, h: 200, cx: 0, cz: 0, scale: 1 };

  it('two markers on one spot: the first keeps its place under it, the second moves clear', () => {
    const labels = new MapLabels(v);
    labels.ask('PRI', '#fff', spotsAround('PRI', 100, 100, 5), 0);
    labels.ask('SEC', '#fff', spotsAround('SEC', 100, 100, 5), 0);
    const [pri, sec] = labels.place();
    expect(pri).toEqual(spotsAround('PRI', 100, 100, 5)[0]);
    expect(sec).not.toEqual(pri);
    // no overlap between the two backings, 7 high
    const apart = sec[1] + 7 <= pri[1] || sec[1] >= pri[1] + 7 || sec[0] + 14 <= pri[0] || sec[0] >= pri[0] + 14;
    expect(apart).toBe(true);
  });

  it('the higher rank wins its first spot, whatever the order asked', () => {
    const labels = new MapLabels(v);
    labels.ask('ALPHA', '#fff', spotsAround('ALPHA', 100, 100, 4), 3);
    labels.ask('PRI', '#fff', spotsAround('PRI', 100, 100, 5), 0);
    const [alpha, pri] = labels.place();
    expect(pri).toEqual(spotsAround('PRI', 100, 100, 5)[0]);
    expect(alpha).not.toEqual(spotsAround('ALPHA', 100, 100, 4)[0]);
  });

  it('stays inside the map at its edge', () => {
    const labels = new MapLabels(v);
    labels.ask('DAGGER 3', '#fff', spotsAround('DAGGER 3', 198, 197, 4), 1);
    const [[x, y]] = labels.place();
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y + 7).toBeLessThanOrEqual(200);
  });
});
