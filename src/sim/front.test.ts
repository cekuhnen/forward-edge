import { beforeAll, describe, expect, it } from 'vitest';
import { applyFront, frontNews, frontZ, FRONT_MIN, FRONT_WIN, moveFront, moveNews, newFront, NO_MANS_LAND } from './front';
import { generateWorld, type World } from './terrain';
import { placeUnits } from './units';
import { setRegion } from './region';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'rugged');
});

describe('front line', () => {
  it('starts with every base ours and the enemy north of the line', () => {
    applyFront(world, 0);
    expect(world.bases.every((b) => b.friendly)).toBe(true);
    const { groups } = placeUnits(world, 77);
    expect(groups.length).toBeGreaterThanOrEqual(6);
    for (const g of groups) expect(g.z).toBeLessThan(world.front! - NO_MANS_LAND);
  });

  it('moves north on success and south on failure, but not past the floor', () => {
    const f = newFront();
    expect(moveFront(f, world, true, true).km).toBe(2);
    expect(moveFront(f, world, true, false).km).toBe(1);
    expect(moveFront(f, world, false, false).km).toBe(-1);
    expect(f.km).toBe(2);
    for (let i = 0; i < 10; i++) moveFront(f, world, false, false);
    expect(f.km).toBe(FRONT_MIN);
  });

  it('overruns forward bases when the line falls back past them, and retakes them', () => {
    const f = newFront();
    let lost: string[] = [];
    for (let i = 0; i < 3; i++) lost = lost.concat(moveFront(f, world, false, false).lost);
    expect(lost.length).toBeGreaterThan(0);
    applyFront(world, f.km);
    expect(world.bases.some((b) => b.forward && !b.friendly)).toBe(true);
    expect(world.bases.find((b) => !b.forward)!.friendly).toBe(true);
    let retaken: string[] = [];
    for (let i = 0; i < 3; i++) retaken = retaken.concat(moveFront(f, world, true, true).retaken);
    expect(retaken.sort()).toEqual(lost.sort());
  });

  it('wins the region at the far line and starts again', () => {
    const f = { km: FRONT_WIN - 1, won: 0 };
    const m = moveFront(f, world, true, true);
    expect(m.broke).toBe(true);
    expect(f).toEqual({ km: 0, won: 1 });
    expect(moveNews(m)[0]).toMatch(/won/);
    expect(frontNews(f)).toMatch(/NEW OFFENSIVE/);
  });

  it('north is a smaller z, and training has no line', () => {
    expect(frontZ(world, 3)).toBeLessThan(frontZ(world, 0));
    applyFront(world, null);
    expect(world.front).toBeUndefined();
    expect(world.bases.every((b) => b.friendly)).toBe(true);
  });

  it('always leaves two groups for a mission', () => {
    setRegion('seasia');
    const w = generateWorld(1966, 'rugged');
    applyFront(w, FRONT_WIN - 1);
    for (const s of [1, 2, 3]) expect(placeUnits(w, s).groups.length).toBeGreaterThanOrEqual(2);
    setRegion('europe');
  });
});
