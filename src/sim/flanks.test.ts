import { beforeAll, describe, expect, it } from 'vitest';
import { newFront } from './front';
import { warOffers } from './offers';
import { setRegion } from './region';
import { generateWorld, type World } from './terrain';
import { FLANK_GAP, FLANK_HIT, FLANK_MISS, flanksOf, markFlanks, newTheater, theaterTurn, type Flanks } from './theater';
import { placeUnits } from './units';
import { applyWar, COVER_REGROW, edgeZones, enemyRear, ensurePlan, GARRISON, newWar, supplied, WAVE_EVERY, zoneLayout, type Battle, type War } from './war';
import { settleWar } from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
});

const quiet = (over: Partial<Battle> = {}): Battle => ({ kills: [], losses: [], objectives: [], strength: 70, ...over });
const flanks = (west: 'open' | 'covered' | 'even', east: 'open' | 'covered' | 'even' = 'even'): Flanks => ({
  west: { state: west, name: '1ST BDE', gap: 0 }, east: { state: east, name: '2ND BDE', gap: 0 },
});
const fresh = (): War => {
  const w = newWar(world, 0);
  ensurePlan(world, w);
  return w;
};

describe('flanks (PLAN.md 21.4)', () => {
  it('a brigade far enough behind leaves the flank open; far enough ahead covers it; whole sectors count', () => {
    const t = newTheater(2);
    t[1].km = 2 - FLANK_GAP;
    t[2].km = 2 + FLANK_GAP;
    const f = flanksOf(t, 0, 2);
    expect(f.west).toMatchObject({ state: 'open', name: '1ST BDE', gap: -FLANK_GAP });
    expect(f.east.state).toBe('covered');
    expect(flanksOf(newTheater(2), 0, 2).west.state).toBe('even');
    // a brigade a sector on, at its start: 8 km ahead of us at ours
    const u = newTheater(0);
    u[2].sector = 1;
    expect(flanksOf(u, 0, 0).east.state).toBe('covered');
  });

  it('markFlanks puts them on the war, and applyWar keeps them', () => {
    const war = fresh();
    applyWar(world, war);
    markFlanks(world, newFront());
    expect(world.war!.flanks!.west.state).toBe('even');
    applyWar(world, war);
    expect(world.war!.flanks).toBeDefined();
  });

  it('an open flank feeds the enemy from that edge', () => {
    const layout = zoneLayout(world);
    const war = fresh();
    const west = edgeZones(layout, 'west');
    expect(west.length).toBeGreaterThan(0);
    // a west-edge zone of theirs cut off from the north: ours all round it but for the edge
    const rear = new Set(enemyRear(layout));
    const i = west.find((z) => !rear.has(z) && z !== layout.hq)!;
    expect(i).toBeDefined();
    const zs = war.zones.map((s, j) => (j === i ? { owner: 'enemy' as const, us: 0, enemy: 4 } : j === layout.hq ? s : { owner: 'us' as const, us: 5, enemy: 0 }));
    expect(supplied(layout, zs, 'enemy')[i]).toBe(false);
    expect(supplied(layout, zs, 'enemy', ['west'])[i]).toBe(true);
    expect(supplied(layout, zs, 'enemy', ['east'])[i]).toBe(edgeZones(layout, 'east').includes(i));
  });

  it('with a flank open, their fresh formations come in from that edge, into our zones there too', () => {
    const layout = zoneLayout(world);
    const west = new Set(edgeZones(layout, 'west'));
    let contestedOurs = 0;
    for (let k = 0; k < WAVE_EVERY[1]; k++) {
      const war = fresh();
      war.turn = WAVE_EVERY[1] - 1;
      const s = settleWar(world, war, quiet({ line: 1, flanks: flanks('open') }));
      expect(s.openFlanks).toEqual(['west']);
      contestedOurs += [...west].filter((j) => s.frames.attacks[j].owner === 'us' && s.frames.supply[j].owner === 'contested').length;
      if (s.wave.strength) break;
    }
    expect(contestedOurs).toBeGreaterThan(0);
  });

  it('a covered flank: our zones on that edge regrow faster', () => {
    const layout = zoneLayout(world);
    const east = edgeZones(layout, 'east');
    const run = (f?: Flanks) => {
      const war = fresh();
      for (const i of east) if (war.zones[i].owner === 'us' && i !== layout.home) war.zones[i].us = 1;
      const s = settleWar(world, war, quiet({ flanks: f }));
      return { war, s };
    };
    const plain = run(), cover = run(flanks('even', 'covered'));
    expect(cover.s.coveredFlanks).toEqual(['east']);
    const ours = east.filter((i) => plain.war.zones[i].owner === 'us' && plain.war.zones[i].us < GARRISON && cover.war.zones[i].owner === 'us');
    expect(ours.length).toBeGreaterThan(0);
    for (const i of ours) expect(cover.war.zones[i].us - plain.war.zones[i].us).toBeCloseTo(COVER_REGROW);
  });

  it('an open flank offers a mission there in place of deep', () => {
    const war = fresh();
    applyWar(world, war);
    world.war!.flanks = flanks('open');
    const groups = placeUnits(world, 11).groups;
    const offers = warOffers(world, 11, groups);
    const f = offers.find((o) => o.kind === 'flank');
    world.war!.flanks = flanks('even');
    const plain = warOffers(world, 11, groups);
    expect(plain.some((o) => o.kind === 'flank')).toBe(false);
    if (f) {
      expect(edgeZones(zoneLayout(world), 'west')).toContain(f.zone);
      expect(f.title).toMatch(/^LEFT FLANK/);
      expect(offers.some((o) => o.kind === 'deep')).toBe(false);
    } else {
      // no group of theirs on the west edge to strike: nothing in its place but the usual offers
      expect(offers.length).toBeGreaterThan(0);
    }
  });

  it('a flank mission hit helps the brigade on that side; one not flown costs it', () => {
    const layout = zoneLayout(world);
    const westZone = edgeZones(layout, 'west')[0];
    const turn = (t: Partial<Parameters<typeof theaterTurn>[2]>) => {
      const front = { ...newFront(), theater: newTheater() };
      theaterTurn(world, front, { taken: [], lost: [], basesLost: [], ...t }, 2, () => 0.99);
      return front.theater!;
    };
    const base = turn({});
    expect(turn({ flown: { side: 'west', hit: true } })[1].km - base[1].km).toBeCloseTo(FLANK_HIT);
    expect(turn({ flown: { side: 'west', hit: false } })[1].km).toBe(base[1].km);
    expect(base[1].km - turn({ unflown: [westZone] })[1].km).toBeCloseTo(FLANK_MISS);
    expect(turn({ unflown: [westZone] })[2].km).toBe(base[2].km);
  });
});
