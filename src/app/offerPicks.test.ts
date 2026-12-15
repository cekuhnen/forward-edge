import { describe, expect, it } from 'vitest';
import type { Offer } from '../sim/offers';
import type { WarPlan, Zone, ZoneLayout, ZoneState } from '../sim/war';
import { frontDepth, offerPick, offerPickOrder } from './offerPicks';

// four zones in a row, south to north: 0 home and 1 ours, 2 and 3 theirs; 4 theirs off 3
const zone = (id: number, neighbours: number[]): Zone => ({ id, name: `Z${id}`, kind: 'hill', x: 0, z: -id * 1000, poly: [], neighbours } as unknown as Zone);
const layout: ZoneLayout = { zones: [zone(0, [1]), zone(1, [0, 2]), zone(2, [1, 3]), zone(3, [2, 4]), zone(4, [3])], home: 0, hq: 4, forward: [], key: 't' };
const S = (owner: ZoneState['owner']): ZoneState => ({ owner, us: owner === 'enemy' ? 0 : 5, enemy: owner === 'us' ? 0 : 5 });
const zones = [S('us'), S('us'), S('enemy'), S('enemy'), S('enemy')];
const offer = (kind: Offer['kind'], z: number, x: number): Offer => ({ kind, zone: z, title: kind, stake: '', aim: { group: null, ground: null }, x, z: -z * 1000 });

describe('the war map\'s target picks (the mission offers)', () => {
  it('measure the front in zone steps', () => {
    expect(frontDepth(layout, zones)).toEqual([1, 0, 0, 1, 2]);
    // a contested zone is the front, and so is ours beside it; theirs behind it is a step back
    expect(frontDepth(layout, [S('us'), S('us'), S('us'), S('contested'), S('enemy')])).toEqual([2, 1, 0, 0, 1]);
  });

  const offers = [offer('deep', 4, 300), offer('attack', 2, 100), offer('spoil', 3, -50)];
  const plan: WarPlan = { enemy: { from: 3, to: 2 }, ours: { from: 1, to: 2 } };

  it('AHEAD nearest the front, L-R west to east', () => {
    expect(offerPickOrder('Slash', offers, layout, zones, plan)).toEqual([1, 2, 0]);
    expect(offerPickOrder('Comma', offers, layout, zones, plan)).toEqual([2, 1, 0]);
  });

  it('ENEMY: the spoiling attack first, then what touches their plan; OURS: our attack first', () => {
    expect(offerPickOrder('BracketLeft', offers, layout, zones, plan)).toEqual([2, 1]);
    expect(offerPickOrder('BracketRight', offers, layout, zones, plan)).toEqual([1]);
    // nothing for their plan or ours
    const deepOnly = [offer('deep', 4, 0)];
    expect(offerPickOrder('BracketLeft', deepOnly, layout, zones, { enemy: null, ours: null })).toEqual([]);
    expect(offerPickOrder('BracketRight', deepOnly, layout, zones, { enemy: null, ours: null })).toEqual([]);
  });

  it('a new run starts at the first (the second when it is chosen); again steps on', () => {
    expect(offerPick([2, 1, 0], 0, false)).toBe(2);
    expect(offerPick([2, 1, 0], 2, false)).toBe(1);
    expect(offerPick([2, 1, 0], 1, true)).toBe(0);
    expect(offerPick([2, 1, 0], 0, true)).toBe(2);
    expect(offerPick([1], 1, false)).toBe(1);
    expect(offerPick([], 0, false)).toBeNull();
  });
});
