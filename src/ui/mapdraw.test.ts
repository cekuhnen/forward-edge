import { describe, expect, it } from 'vitest';
import { createCombat } from '../sim/combat';
import { generateWorld } from '../sim/terrain';
import { airFrom, troopsFrom } from './mapdraw';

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
