import { describe, expect, it } from 'vitest';
import { firstOnMap, mapPickOrder, stepOnMap, type MapPoint } from './mapPicks';

const P = (x: number, z: number, side: MapPoint['side'], label: string): MapPoint => ({ x, z, side, label });
const points = [
  P(3000, 0, 'enemy', 'PRIMARY'),
  P(-2000, 500, 'enemy', 'DF FIX'),
  P(500, 0, 'ours', 'OUR TROOPS'),
  P(0, 0, 'ours', 'OWN SHIP'),
  P(1000, 1000, 'enemy', 'HIND'),
];
const labels = (ps: MapPoint[]) => ps.map((p) => p.label);

/** Press a pick n times from a cross in quick succession, as the game does within MAP_PICK_AGAIN. */
function walk(code: Parameters<typeof mapPickOrder>[0], cross: [number, number], n: number): string[] {
  const order = mapPickOrder(code, points, cross, [0, 0]);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i === 0 ? firstOnMap(order, cross) : stepOnMap(order, cross))!;
    out.push(p.label);
    cross = [p.x, p.z];
  }
  return out;
}

describe('the map picks', () => {
  it('AHEAD: the nearest to the cross, then on outward from where the run began', () => {
    expect(walk('Slash', [600, 100], 3)).toEqual(['OUR TROOPS', 'OWN SHIP', 'HIND']);
    // with the cross on something, the first press goes to the nearest other
    expect(walk('Slash', [3000, 0], 1)).toEqual(['HIND']);
  });

  it('L-R: west to east, round again at the end', () => {
    expect(labels(mapPickOrder('Comma', points, [0, 0], [0, 0]))).toEqual(['DF FIX', 'OWN SHIP', 'OUR TROOPS', 'HIND', 'PRIMARY']);
    expect(walk('Comma', [-2000, 500], 2)).toEqual(['OWN SHIP', 'OUR TROOPS']);
  });

  it('ENEMY and OURS: only that side, nearest the helicopter first', () => {
    expect(walk('BracketLeft', [9000, 9000], 4)).toEqual(['HIND', 'DF FIX', 'PRIMARY', 'HIND']);
    // a new run starts nearest the helicopter even with the cross on the primary (where a mission puts it)
    expect(walk('BracketLeft', [3000, 0], 2)).toEqual(['HIND', 'DF FIX']);
    expect(walk('BracketRight', [9000, 9000], 2)).toEqual(['OWN SHIP', 'OUR TROOPS']);
  });

  it('things of a side on one spot are one stop, under the first one\'s name', () => {
    const more = [...points, P(3090, 40, 'enemy', 'ENEMY'), P(3000, 0, 'ours', 'WINGMAN')];
    expect(labels(mapPickOrder('BracketLeft', more, [0, 0], [0, 0]))).toEqual(['HIND', 'DF FIX', 'PRIMARY']);
    expect(labels(mapPickOrder('BracketRight', more, [0, 0], [0, 0]))).toEqual(['OWN SHIP', 'OUR TROOPS', 'WINGMAN']);
  });

  it('nothing to pick: null', () => {
    expect(stepOnMap(mapPickOrder('BracketLeft', points.filter((p) => p.side === 'ours'), [0, 0], [0, 0]), [0, 0])).toBeNull();
  });
});
