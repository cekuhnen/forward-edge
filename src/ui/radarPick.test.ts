import { describe, expect, it } from 'vitest';
import { MFD_SCREEN } from './cockpitLayout';
import { AGAIN_TIME, onRadarScreen, radarBlipAt, radarScreenPos } from './radarPick';

describe('picking on the radar page', () => {
  it('places the nose up, apex at the foot of the screen, 8 km at the top', () => {
    const [x0, y0] = radarScreenPos(0, 0);
    expect(x0).toBe(MFD_SCREEN.x + MFD_SCREEN.w / 2);
    expect(y0).toBe(MFD_SCREEN.y + MFD_SCREEN.h - 2);
    expect(radarScreenPos(8000, 0)[1]).toBeCloseTo(MFD_SCREEN.y + 2);
    expect(radarScreenPos(4000, 1000)[0]).toBeGreaterThan(x0);
  });

  it('takes the nearest contact in reach, and nothing on a miss', () => {
    const blips = [{ id: 3, ahead: 4000, right: 0 }, { id: 5, ahead: 4000, right: 600 }];
    const [x, y] = radarScreenPos(4000, 100);
    expect(radarBlipAt(blips, x, y, 5, 0, null)).toBe(3);
    const [mx, my] = radarScreenPos(1000, -2000);
    expect(radarBlipAt(blips, mx, my, 5, 0, null)).toBeNull();
  });

  it('steps through a bunch when clicked again on the same spot soon after', () => {
    const blips = [{ id: 1, ahead: 5000, right: 0 }, { id: 2, ahead: 5100, right: 50 }, { id: 4, ahead: 4900, right: -80 }];
    const [x, y] = radarScreenPos(5000, 0);
    const first = radarBlipAt(blips, x, y, 8, 0, null)!;
    expect(first).toBe(1);
    const second = radarBlipAt(blips, x, y, 8, 1, { x, y, at: 0, id: first })!;
    const third = radarBlipAt(blips, x, y, 8, 2, { x, y, at: 1, id: second })!;
    expect(new Set([first, second, third]).size).toBe(3);
    expect(radarBlipAt(blips, x, y, 8, 3, { x, y, at: 2, id: third })).toBe(first);
    // too late, or somewhere else: the nearest again
    expect(radarBlipAt(blips, x, y, 8, AGAIN_TIME + 1, { x, y, at: 0, id: first })).toBe(1);
  });

  it('counts only the picture, not the title line', () => {
    expect(onRadarScreen(MFD_SCREEN.x + 10, MFD_SCREEN.y + 10)).toBe(true);
    expect(onRadarScreen(MFD_SCREEN.x + 10, MFD_SCREEN.y - 4)).toBe(false);
  });
});
