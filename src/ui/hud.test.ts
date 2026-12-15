import { describe, expect, it } from 'vitest';
import { DEG, KT } from '../sim/math';
import { markBox, relativeWind } from './hud';

// wind 20 kt from the north: the air moves south, toward +z
const north = { windX: 0, windZ: 20 * KT };

describe('relativeWind', () => {
  it('reads a headwind as blowing straight at the nose', () => {
    const w = relativeWind({ heading: 0 }, north);
    expect(w.kt).toBeCloseTo(20);
    expect(Math.abs(w.toward)).toBeCloseTo(Math.PI);
  });

  it('reads a tailwind as blowing ahead', () => {
    expect(relativeWind({ heading: 180 * DEG }, north).toward).toBeCloseTo(0);
  });

  it('heading east, a north wind blows across from left to right', () => {
    expect(relativeWind({ heading: 90 * DEG }, north).toward).toBeCloseTo(90 * DEG);
  });
});

describe('unit boxes (what a click or tap must land in)', () => {
  it('modern: about square on screen, 3 to 12 wide', () => {
    expect(markBox({ x: 0, y: 0, r: 1 })).toEqual({ w: 3, h: 2.5 });
    expect(markBox({ x: 0, y: 0, r: 30 }).w).toBe(12);
  });

  it('classic 1989 sight: wide and flat as its lock box, 5 to 16 wide', () => {
    const far = markBox({ x: 0, y: 0, r: 1 }, true);
    expect(far.w).toBe(5);
    expect(far.h).toBeCloseTo(3);
    const near = markBox({ x: 0, y: 0, r: 30 }, true);
    expect(near.w).toBe(16);
    expect(near.h).toBeLessThan(near.w);
  });
});
