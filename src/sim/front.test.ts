import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyFront, attritionKm, destroyedValue, frontNews, frontStrength, frontTag, frontZ, FRONT_MIN, FRONT_WIN, groupShare, MAX_STEP, moveFront, moveNews,
  newFront, NO_MANS_LAND, REGROW, START_STRENGTH, STRONG, WEAR,
} from './front';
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
    expect(f).toEqual({ km: 0, won: 1, strength: START_STRENGTH });
    expect(moveNews(m)[0]).toMatch(/won/);
    expect(frontNews(f)).toMatch(/NEW SECTOR/);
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

describe('enemy strength and attrition', () => {
  const tanks = (n: number) => Array.from({ length: n }, () => 'tank' as const);

  it('values what was destroyed, air defence most', () => {
    expect(destroyedValue(['sa9', 'tank', 'truck', 'infantry'])).toBe(4 + 3 + 1 + 1);
    expect(destroyedValue(['hind'])).toBeGreaterThan(destroyedValue(['tank']));
    expect(destroyedValue(['vulcan'])).toBe(0);
  });

  it('kills push the line north and our losses let it slip, half a km at a time', () => {
    expect(attritionKm({ destroyed: tanks(3), losses: [] })).toBe(0); // 9 points: not yet
    expect(attritionKm({ destroyed: tanks(4), losses: [] })).toBe(0.5);
    expect(attritionKm({ destroyed: tanks(7), losses: [] })).toBe(1);
    expect(attritionKm({ destroyed: [], losses: ['wingman'] })).toBe(-0.5);
    expect(attritionKm({ destroyed: tanks(4), losses: ['team', 'scout'] })).toBe(0); // 12 and 7
  });

  it('adds attrition to the objectives, up to the cap either way', () => {
    const f = newFront();
    const m = moveFront(f, world, true, true, { destroyed: tanks(7), losses: [] });
    expect(m).toMatchObject({ km: 3, objectives: 2, attrition: 1 });
    const g = newFront();
    expect(moveFront(g, world, true, true, { destroyed: tanks(30), losses: [] }).km).toBe(MAX_STEP);
    const h = { km: 2, won: 0 };
    expect(moveFront(h, world, false, false, { destroyed: [], losses: ['wingman', 'scout', 'team', 'own'] }).km).toBe(-2.5);
    const j = { km: 2, won: 0 };
    expect(moveFront(j, world, false, false, { destroyed: [], losses: Array.from({ length: 5 }, () => 'wingman' as const) }).km).toBe(-MAX_STEP);
  });

  it('takes what was destroyed off the enemy, then regrows it, less for trucks destroyed', () => {
    const f = newFront();
    const m = moveFront(f, world, true, false, { destroyed: tanks(5), losses: [] });
    expect(f.strength).toBe(START_STRENGTH - 15 * WEAR + REGROW);
    expect(m.strengthChange).toBe(-15 * WEAR + REGROW);
    const g = newFront();
    moveFront(g, world, false, false, { destroyed: ['truck', 'truck', 'truck', 'truck', 'truck', 'truck'], losses: [] });
    expect(g.strength).toBeCloseTo(START_STRENGTH - 6 * WEAR + REGROW - 2);
    // nothing destroyed: it grows, but not past 100
    const h = { km: 0, won: 0, strength: 98 };
    moveFront(h, world, false, false);
    expect(h.strength).toBe(100);
  });

  it('old saves have the start strength, and a won region starts again full', () => {
    expect(frontStrength({ km: 1, won: 0 })).toBe(START_STRENGTH);
    const f = { km: FRONT_WIN - 1, won: 0, strength: 12 };
    moveFront(f, world, true, true);
    expect(f.strength).toBe(START_STRENGTH);
  });

  it('says it in the orders and the debrief', () => {
    expect(frontTag({ km: 2.5, won: 0 })).toBe('FRONT +2.5 KM');
    const f = newFront();
    const news = moveNews(moveFront(f, world, true, true, { destroyed: tanks(7), losses: [] })).join(' ');
    expect(news).toMatch(/3 km north/);
    expect(news).toMatch(/Of that, enemy losses \{green:\+1 km\}\./);
    const g = newFront();
    const both = moveNews(moveFront(g, world, true, false, { destroyed: tanks(4), losses: ['wingman'] })).join(' ');
    expect(both).toMatch(/enemy losses \{green:\+0.5 km\}, our losses \{red:-0.5 km\}/);
    // 7 tanks: 70 - 8.4 + 4
    expect(news).toMatch(/Enemy strength is \{green:66\} \(down 4\)/);
  });

  it('a weak enemy fields fewer groups; a strong one an extra air defence group and Hind', () => {
    expect(groupShare(START_STRENGTH)).toBe(1);
    expect(groupShare(0)).toBe(0.5);
    // a map with room for the whole enemy (on 1986 the usual groups already run short of open ground)
    const world = generateWorld(1988, 'rugged');
    applyFront(world, 0);
    expect(world.enemyStrength).toBeUndefined();
    const usual = placeUnits(world, 77);
    applyFront(world, 0, 0);
    expect(world.enemyStrength).toBe(0);
    const weak = placeUnits(world, 77);
    expect(weak.groups.length).toBeLessThan(usual.groups.length);
    expect(weak.groups.length).toBeGreaterThanOrEqual(2);
    applyFront(world, 0, STRONG + 5);
    const strong = placeUnits(world, 77);
    const count = (r: typeof usual, f: (u: (typeof usual.units)[number]) => boolean) => r.units.filter(f).length;
    expect(strong.groups.filter((g) => g.label === 'AIR DEFENSE').length).toBe(usual.groups.filter((g) => g.label === 'AIR DEFENSE').length + 1);
    expect(count(strong, (u) => u.kind === 'hind')).toBe(count(usual, (u) => u.kind === 'hind') + 1);
    applyFront(world, null, 50);
    expect(world.enemyStrength).toBeUndefined();
  });
});
