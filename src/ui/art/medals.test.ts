import { describe, expect, it } from 'vitest';
import { RIBBONS, stripePixels } from './medals';

describe('ribbon stripes on the pixel grid', () => {
  it('every ribbon mirrors about its middle, as the pixel widths assume', () => {
    for (const s of Object.values(RIBBONS)) {
      expect(s.length % 2).toBe(1);
      expect([...s].reverse()).toEqual(s);
    }
  });

  it('fill the width exactly, the same on both sides, no stripe lost', () => {
    // the widths the game shows: ribbon bars 9 and 18 across, medals 22 to 28
    for (const total of [16, 34, 36, 38, 44, 48]) {
      for (const [name, s] of Object.entries(RIBBONS)) {
        const px = stripePixels(s, total);
        expect(px.reduce((a, v) => a + v, 0), `${name} ${total}`).toBe(total);
        expect([...px].reverse()).toEqual(px);
        expect(Math.min(...px)).toBeGreaterThanOrEqual(1);
        expect(px.every(Number.isInteger)).toBe(true);
      }
    }
  });
});
