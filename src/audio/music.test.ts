import { describe, expect, it } from 'vitest';
import { midi, score } from './music';

describe('intro music', () => {
  it('names notes', () => {
    expect(midi('A4')).toBe(69);
    expect(midi('F#3')).toBe(54);
    expect(midi('B1')).toBe(35);
  });

  for (const hit of [12.2, 8]) {
    it(`fits an intro whose hit is at ${hit} s`, () => {
      const ev = score(hit);
      expect(Math.min(...ev.map((e) => e.t))).toBeGreaterThanOrEqual(0);
      // the theme is over before the hit, and the band lands on it together
      const theme = ev.filter((e) => e.voice === 'brass' && e.t < hit - 1e-6);
      expect(theme.length).toBe(30);
      for (const e of theme) expect(e.t + e.dur).toBeLessThanOrEqual(hit + 1e-6);
      const chord = ev.filter((e) => e.voice === 'brass' && Math.abs(e.t - hit) < 1e-6);
      expect(chord.length).toBe(6);
      // it comes in a second into the intro
      expect(theme[0].t).toBeCloseTo(1, 5);
      // it opens on the rising fourth F#–B
      expect(theme.slice(0, 2).map((e) => e.midi)).toEqual([54, 59]);
    });
  }
});
