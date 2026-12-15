import { afterEach, describe, expect, it } from 'vitest';
import { BARS, CLASSIC_PICKS, CLOCK_BOX, COAMING, DAMAGE_STRIP, KEYPAD_DISPLAY, NAV_BOX, setCockpitStyle, SHIELD_PICKS, SIDE, SIDE_PICKS, sillY, THREAT_BOX, windowBottom, type Rect } from './cockpitLayout';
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

describe('the hood\'s target pick buttons (modern Apache and Kiowa)', () => {
  it('sit on the glare shield either side of the damage lamps, apart, each label inside its button', () => {
    for (const p of SHIELD_PICKS) {
      expect(p.box.y).toBeGreaterThanOrEqual(COAMING.y);
      expect(p.box.y + p.box.h).toBeLessThanOrEqual(COAMING.y + COAMING.lip);
      expect(p.box.x).toBeGreaterThanOrEqual(COAMING.inner);
      expect(p.box.x + p.box.w).toBeLessThanOrEqual(320 - COAMING.inner);
      expect(overlap(p.box, { x: DAMAGE_STRIP.x - 1, y: DAMAGE_STRIP.y - 1, w: DAMAGE_STRIP.w + 2, h: DAMAGE_STRIP.h + 2 }), p.label).toBe(false);
      for (const q of SHIELD_PICKS) if (q !== p) expect(overlap(p.box, q.box)).toBe(false);
      expect(textWidth(p.label, 'small')).toBeLessThan(p.box.w - 2);
    }
    expect(SHIELD_PICKS.map((p) => p.code)).toEqual(CLASSIC_PICKS.map((p) => p.code));
  });
});

describe('the side views\' target pick buttons', () => {
  it('sit on the console below the sill, on screen, clear of the keyboard display, in key order', () => {
    for (const [cabin, sides] of Object.entries(SIDE_PICKS)) {
      for (const [side, picks] of Object.entries(sides)) {
        expect(picks.map((p) => p.code), `${cabin} ${side}`).toEqual(CLASSIC_PICKS.map((p) => p.code));
        for (const p of picks) {
          const { x, y, w, h } = p.box;
          expect(x >= 2 && x + w <= 318 && y + h <= 198, `${cabin} ${side} ${p.label}`).toBe(true);
          expect(overlap(p.box, KEYPAD_DISPLAY)).toBe(false);
          if (cabin !== 'kiowa') {
            // the Apache's sill falls towards the nose: left in the left view, right in the right one
            const sx = side === 'left' ? x + w : 320 - x;
            expect(y, `${cabin} ${side} ${p.label}`).toBeGreaterThan(sillY(sx) + SIDE.rail);
          }
        }
      }
    }
  });
});
