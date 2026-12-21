import { describe, expect, it } from 'vitest';
import { createCombat } from './combat';
import { createFlyingHeli } from './flight';
import {
  DEFAULT_KIOWA, DEFAULT_LOADOUT, fitMix, flechettesIn, KIOWA_PODS, loadoutWeight, mixesFor, mixName, PODS_1989, stationLoads, storesFor, type AnyLoadout, type KiowaLoadout, type Loadout,
} from './loadout';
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

  it('the Kiowa takes a 7-tube pod of either warhead on either side, weighing the same', () => {
    expect(KIOWA_PODS.left).toContain('flechette7');
    expect(KIOWA_PODS.right).toContain('flechette7');
    const he: KiowaLoadout = { ...DEFAULT_KIOWA, left: 'rockets7', right: 'rockets7' };
    const mixed: KiowaLoadout = { ...DEFAULT_KIOWA, left: 'rockets7', right: 'flechette7' };
    expect(storesFor(mixed).rockets).toBe(14);
    expect(storesFor(mixed).flechette).toBe(7);
    expect(storesFor({ ...mixed, left: 'flechette7' }).flechette).toBe(14);
    expect(loadoutWeight(mixed)).toBe(loadoutWeight(he));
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

describe('Starstreak loads', () => {
  it('two on the wingtips instead of the Sidewinders, six a pylon', () => {
    const tips: Loadout = { ...DEFAULT_LOADOUT, tipStarstreak: true };
    expect(storesFor(tips).starstreak).toBe(2);
    expect(storesFor(tips).sidewinder).toBe(0);
    const pods: Loadout = { ...DEFAULT_LOADOUT, outer: 'starstreak', inner: 'starstreak' };
    expect(storesFor(pods).starstreak).toBe(24);
    expect(storesFor(pods).sidewinder).toBe(2);
    expect(storesFor(DEFAULT_LOADOUT).starstreak).toBe(0);
    // lighter than the Hellfires they replace, lighter than the Sidewinders on the tips
    expect(loadoutWeight({ ...DEFAULT_LOADOUT, inner: 'starstreak' })).toBeLessThan(loadoutWeight(DEFAULT_LOADOUT));
    expect(loadoutWeight(tips)).toBeLessThan(loadoutWeight(DEFAULT_LOADOUT));
    expect(PODS_1989).not.toContain('starstreak');
  });
});

describe('what is left on each station', () => {
  const show = (l: AnyLoadout, st = storesFor(l)) => stationLoads(l, st).map((s) => `${s.kind}:${s.count}`);

  it('full: each station as loaded, left to right', () => {
    const l: Loadout = { ...DEFAULT_LOADOUT, inner: 'starstreak', outer: 'rockets19', tipStarstreak: true };
    expect(show(l)).toEqual(['starstreak:1', 'rockets19:19', 'starstreak:6', 'starstreak:6', 'rockets19:19', 'starstreak:1']);
  });

  it('the tips empty first, then outboard, then inboard; a pair shares what is left', () => {
    const l: Loadout = { ...DEFAULT_LOADOUT, inner: 'starstreak', outer: 'starstreak', tipStarstreak: true };
    const st = storesFor(l);
    expect(show(l, { ...st, starstreak: 13 })).toEqual(['starstreak:0', 'starstreak:1', 'starstreak:6', 'starstreak:6', 'starstreak:0', 'starstreak:0']);
    // two 19-pods and two 7-pods: the inboard 7s hold the last
    const r: Loadout = { ...DEFAULT_LOADOUT, inner: 'rockets7', outer: 'rockets19' };
    expect(show(r, { ...storesFor(r), rockets: 15 })).toEqual(['aim9:1', 'rockets19:1', 'rockets7:7', 'rockets7:7', 'rockets19:0', 'aim9:1']);
  });

  it('the Kiowa: two stations, flechette and HE pods apart', () => {
    const k: KiowaLoadout = { ...DEFAULT_KIOWA, left: 'rockets7', right: 'flechette7' };
    expect(show(k, { ...storesFor(k), rockets: 10, flechette: 3 })).toEqual(['rockets7:7', 'flechette7:3']);
    const g: KiowaLoadout = { ...DEFAULT_KIOWA, left: 'gun', right: 'stinger' };
    expect(stationLoads(g, storesFor(g)).map((s) => s.weapon)).toEqual(['cannon', 'sidewinder']);
  });
});

