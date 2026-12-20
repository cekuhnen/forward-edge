import { describe, expect, it } from 'vitest';
import { createCombat } from './combat';
import { createFlyingHeli } from './flight';
import { DEFAULT_KIOWA, DEFAULT_LOADOUT, fitMix, flechettesIn, mixesFor, mixName, storesFor, type Loadout } from './loadout';
import { rearm } from './bases';
import { generateWorld } from './terrain';

describe('rocket warheads', () => {
  it('the 19-tube pod splits 12 and 7 by its zones; the 7-tube pod takes one or the other', () => {
    expect(mixesFor('rockets19')).toEqual(['he', 'he12', 'fl12', 'fl']);
    expect(mixesFor('rockets7')).toEqual(['he', 'fl']);
    expect(flechettesIn('rockets19', 'he12')).toBe(7);
    expect(flechettesIn('rockets19', 'fl12')).toBe(12);
    expect(flechettesIn('rockets19', 'fl')).toBe(19);
    expect(flechettesIn('rockets7', 'fl')).toBe(7);
    // a split asked of a 7-tube pod goes to its main warhead
    expect(fitMix('rockets7', 'he12')).toBe('he');
    expect(fitMix('rockets7', 'fl12')).toBe('fl');
    expect(flechettesIn('hellfire', 'fl')).toBe(0);
    expect(mixName('rockets19', 'he12')).toBe('12 HE 7 FLE');
    expect(mixName('rockets19', 'fl12')).toBe('12 FLE 7 HE');
    expect(mixName('rockets7', 'fl')).toBe('7 FLE');
    expect(mixName('rockets19', 'he')).toBe('19 HE');
  });

  it('the stores count the flechettes among the rockets, both pods of a pair', () => {
    const l: Loadout = { ...DEFAULT_LOADOUT, inner: 'rockets7', innerMix: 'fl', outer: 'rockets19', outerMix: 'he12' };
    const s = storesFor(l);
    expect(s.rockets).toBe(52);
    expect(s.flechette).toBe(14 + 14);
    expect(storesFor(DEFAULT_LOADOUT).flechette).toBe(0);
    expect(storesFor(DEFAULT_KIOWA).flechette).toBe(0);
  });

  it('a rearm brings the flechettes back; a hot one half, never fewer than aboard', () => {
    const world = generateWorld(1986);
    const c = createCombat(world, 3);
    const h = createFlyingHeli(0, 0, 0, 0);
    const l: Loadout = { ...DEFAULT_LOADOUT, outerMix: 'fl12' };
    c.stores = { ...storesFor(l), rockets: 4, flechette: 1 };
    rearm(c, h, l);
    expect(c.stores.rockets).toBe(38);
    expect(c.stores.flechette).toBe(24);
    c.stores = { ...storesFor(l), rockets: 4, flechette: 1 };
    rearm(c, h, l, true);
    expect(c.stores.rockets).toBe(19);
    expect(c.stores.flechette).toBe(12);
    expect(c.stores.flechette).toBeLessThanOrEqual(c.stores.rockets);
  });
});
