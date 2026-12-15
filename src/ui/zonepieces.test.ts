import { describe, expect, it } from 'vitest';
import { generateWorld } from '../sim/terrain';
import { newWar, zoneAt, zoneLayout, type WarMap } from '../sim/war';
import { mixOf, zonePieces, zoneSlots } from './zonepieces';

const world = generateWorld(1986);
const layout = zoneLayout(world);
const GAP = 1000;

function mapOf(): WarMap {
  const war = newWar(world);
  return { layout, zones: war.zones.map((z) => ({ ...z })) };
}

describe('zone pieces (PLAN.md 21.1)', () => {
  it('slots stay inside their zone and are the same every time', () => {
    for (const zone of layout.zones) {
      const slots = zoneSlots(layout, zone, GAP);
      expect(slots.length).toBe(20);
      // the filled ones (the first ten) are in the zone they belong to
      for (const [x, z] of slots.slice(0, 10)) expect(zoneAt(layout, x, z)).toBe(zone.id);
      expect(zoneSlots(layout, zone, GAP)).toEqual(slots);
    }
  });

  it('one piece per strength in a zone in sight; a strength lost takes the last away and moves nothing', () => {
    const map = mapOf();
    const ours = layout.zones.find((z) => map.zones[z.id].owner === 'us' && z.id !== layout.home)!;
    map.zones[ours.id].us = 6;
    const before = zonePieces(map, { gap: GAP }).filter((p) => zoneAt(layout, p.x, p.z) === ours.id && p.side === 'us');
    expect(before.length).toBe(6);
    map.zones[ours.id].us = 5;
    const after = zonePieces(map, { gap: GAP }).filter((p) => zoneAt(layout, p.x, p.z) === ours.id && p.side === 'us');
    expect(after.map((p) => [p.x, p.z])).toEqual(before.slice(0, 5).map((p) => [p.x, p.z]));
    // a small map: one piece for every 2
    map.zones[ours.id].us = 6;
    expect(zonePieces(map, { gap: GAP, per: 2 }).filter((p) => zoneAt(layout, p.x, p.z) === ours.id && p.side === 'us').length).toBe(3);
  });

  it('a contested zone shows both sides; an enemy zone out of sight is grey and rounded to 2', () => {
    const map = mapOf();
    const zone = layout.zones.find((z) => z.id !== layout.home && z.id !== layout.hq)!;
    map.zones[zone.id] = { owner: 'contested', us: 3, enemy: 4 };
    const here = zonePieces(map, { gap: GAP }).filter((p) => zoneAt(layout, p.x, p.z) === zone.id);
    expect(here.filter((p) => p.side === 'us').length).toBe(3);
    expect(here.filter((p) => p.side === 'enemy').length).toBe(4);
    // the HQ, far from ours
    const hq = layout.zones[layout.hq];
    expect(hq.neighbours.every((n) => map.zones[n].owner === 'enemy')).toBe(true);
    map.zones[hq.id].enemy = 7;
    const deep = zonePieces(map, { gap: GAP }).filter((p) => zoneAt(layout, p.x, p.z) === hq.id);
    expect(deep.every((p) => p.faded && p.side === 'enemy')).toBe(true);
    expect(deep.length % 2).toBe(0);
  });

  it('mixes kinds in proportion, every kind shown while there is room', () => {
    expect(mixOf(['tank', 'tank', 'tank', 'zsu'], 4)).toEqual(['armor', 'armor', 'armor', 'aa']);
    expect(mixOf(['tank', 'tank', 'tank', 'tank', 'tank', 'zsu', 'infantry'], 3).sort()).toEqual(['aa', 'armor', 'infantry']);
    expect(mixOf([], 2)).toEqual(['armor', 'armor']);
    expect(mixOf(['tank'], 0)).toEqual([]);
  });
});
