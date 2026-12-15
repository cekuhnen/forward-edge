import { describe, expect, it } from 'vitest';
import { frontZ, newFront } from '../sim/front';
import { generateWorld, HALF } from '../sim/terrain';
import { newTheater } from '../sim/theater';
import { newWar, zoneLayout } from '../sim/war';
import { bottomRow, northOf, ourEdges, theaterColumns } from './theatermap';

const world = generateWorld(1986);

describe('the theater map (PLAN.md 21.3)', () => {
  it('five columns west to east, ours in the middle', () => {
    const t = newTheater(1);
    const cols = theaterColumns({ ...newFront(), sector: 2 }, t, 2.5, 60);
    expect(cols.map((c) => c.name)).toEqual(['4TH BDE', '1ST BDE', 'YOU', '2ND BDE', '5TH BDE']);
    expect(cols[2]).toMatchObject({ ours: true, sector: 2, km: 2.5, strength: 60 });
  });

  it('shows ours one row up from the bottom, or on it at the first sector', () => {
    const t = newTheater();
    expect(bottomRow(theaterColumns(newFront(), t, 0, 70))).toBe(0);
    expect(bottomRow(theaterColumns({ ...newFront(), sector: 3 }, t, 0, 70))).toBe(2);
  });

  it('our front meets the edges where our zones end; the straight line without a war', () => {
    expect(northOf(-HALF)).toBe(1);
    expect(northOf(HALF)).toBe(0);
    const [w, e] = ourEdges(world, undefined, 1);
    expect(w).toBe(frontZ(world, 1));
    expect(e).toBe(w);
    const war = newWar(world);
    const [ww, ee] = ourEdges(world, { layout: zoneLayout(world), zones: war.zones }, 0);
    // the home base's zones are ours, so the front is somewhere north of the south edge
    expect(ww).toBeLessThan(HALF);
    expect(ee).toBeLessThan(HALF);
  });
});
