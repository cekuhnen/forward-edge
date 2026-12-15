import { afterEach, describe, expect, it } from 'vitest';
import { BARS, CLASSIC_PICKS, CLOCK_BOX, COAMING, NAV_BOX, setCockpitStyle, THREAT_BOX, windowBottom, type Rect } from './cockpitLayout';
import { textWidth } from './font';

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

afterEach(() => setCockpitStyle('modern'));

describe('the window edge (clicks below it are on the panel)', () => {
  it('modern: the coaming, level', () => {
    for (const x of [0, 100, 160, 300]) expect(windowBottom(x, 'modern')).toBe(COAMING.y);
  });

  it('classic: 113 in the middle, up to 106 at the shoulders, the same both sides', () => {
    expect(windowBottom(160, 'classic')).toBe(113);
    expect(windowBottom(10, 'classic')).toBe(106);
    expect(windowBottom(310, 'classic')).toBe(106);
    expect(windowBottom(45, 'classic')).toBeCloseTo(109);
    expect(windowBottom(275, 'classic')).toBeCloseTo(109);
  });
});

describe('the Classic panel\'s target pick buttons', () => {
  it('sit on the panel, apart, clear of the instruments, each label inside its button', () => {
    setCockpitStyle('classic');
    for (const p of CLASSIC_PICKS) {
      expect(p.box.y).toBeGreaterThan(windowBottom(p.box.x, 'classic'));
      for (const r of [CLOCK_BOX, BARS, NAV_BOX, THREAT_BOX]) expect(overlap(p.box, r), p.label).toBe(false);
      for (const q of CLASSIC_PICKS) if (q !== p) expect(overlap(p.box, q.box)).toBe(false);
      expect(textWidth(p.label, 'small')).toBeLessThan(p.box.w - 2);
    }
    expect(CLASSIC_PICKS.map((p) => p.code)).toEqual(['Slash', 'Comma', 'BracketLeft', 'BracketRight']);
  });
});
