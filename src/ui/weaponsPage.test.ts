import { describe, expect, it } from 'vitest';
import { copyLoadout, DEFAULT_KIOWA, DEFAULT_LOADOUT, paired, storesFor, type AnyLoadout, type Loadout } from '../sim/loadout';
import { MFD_SCREEN } from './cockpitLayout';
import { weaponsPick, type WeaponsPageState } from './weaponsPage';

const page = (loadout: AnyLoadout, kiowa = false): WeaponsPageState => ({ loadout, stores: storesFor(loadout), selected: 'cannon', warhead: 'he', hellfireKind: 'laser', kiowa });
const r = MFD_SCREEN;
/** The list's rows start this far down the screen (weaponsPage.ts LIST_DY), 6.5 apart, two columns. */
const row = (i: number): [number, number] => [r.x + 3 + (i % 2) * (r.w / 2), r.y + 24 + Math.floor(i / 2) * 6.5 + 2];

describe('the weapons page', () => {
  it('a click on a line picks that weapon and warhead', () => {
    const l: Loadout = paired('rockets19', 'starstreak', { mixes: ['he12', 'he', 'he', 'he12'] });
    const p = page(l);
    // GUN, HE, FLE, AIM9, STRK, CHF, FLR (no Hellfires aboard)
    expect(weaponsPick(p, ...row(0))).toEqual({ weapon: 'cannon' });
    expect(weaponsPick(p, ...row(1))).toEqual({ weapon: 'rockets', warhead: 'he' });
    expect(weaponsPick(p, ...row(2))).toEqual({ weapon: 'rockets', warhead: 'flechette' });
    expect(weaponsPick(p, ...row(3))).toEqual({ weapon: 'sidewinder' });
    expect(weaponsPick(p, ...row(4))).toEqual({ weapon: 'starstreak' });
    // chaff and flares are only shown
    expect(weaponsPick(p, ...row(5))).toBeNull();
  });

  it('a click on a station picks what hangs there', () => {
    const p = page(copyLoadout(DEFAULT_LOADOUT));
    const cx = r.x + r.w / 2, wy = r.y + 9;
    expect(weaponsPick(p, cx - 10, wy)?.weapon).toBe('hellfire');
    expect(weaponsPick(p, cx + 19, wy)?.weapon).toBe('rockets');
    expect(weaponsPick(p, cx + 29, wy)?.weapon).toBe('sidewinder');
  });

  it('the Kiowa: its gun and its two stations', () => {
    const p = page({ ...DEFAULT_KIOWA, left: 'gun', right: 'flechette7' }, true);
    const cx = r.x + r.w / 2, wy = r.y + 9;
    expect(weaponsPick(p, cx - 15, wy)).toEqual({ weapon: 'cannon' });
    expect(weaponsPick(p, cx + 15, wy)).toEqual({ weapon: 'rockets', warhead: 'flechette' });
    // .50, FLE, CHF, FLR
    expect(weaponsPick(p, ...row(1))).toEqual({ weapon: 'rockets', warhead: 'flechette' });
  });
});
