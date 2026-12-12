import { describe, expect, it } from 'vitest';
import { DEG, KT } from '../sim/math';
import { relativeWind } from './hud';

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
