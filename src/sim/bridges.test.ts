import { beforeAll, describe, expect, it } from 'vitest';
import { bridgeDown, bridgesAfter, droppedIn, onSpan, PONTOON, setBridges, spanHits, spanInSight, spanMiddle, wearSpans } from './bridges';
import { createCombat, eyePos, stepCombat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli } from './flight';
import { setRegion } from './region';
import { deckAt, generateWorld, spanBounds, spanCount, terrainHeight, type Bridge, type World } from './terrain';
import { UNIT_TYPES } from './units';
import { applyWar, bridgeStates, droppedNews, newWar, zoneLayout } from './war';
import type { Vec3 } from './vec';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'rugged');
});

/** All standing, no wear: as a flight starts with no war. */
const fresh = () => setBridges(world, undefined);
/** A warhead bursting on span `k`'s deck. */
const onDeck = (b: Bridge, k: number): Vec3 => spanMiddle(b, k);

describe('spans (PLAN.md 24.2)', () => {
  it('split each bridge over its water, pier to pier', () => {
    for (const b of world.bridges!) {
      const n = spanCount(b);
      expect(n).toBeGreaterThanOrEqual(1);
      const w = Math.min(b.wet, b.half);
      expect(spanBounds(b, 0)[0]).toBeCloseTo(-w);
      expect(spanBounds(b, n - 1)[1]).toBeCloseTo(w);
      for (let k = 1; k < n; k++) expect(spanBounds(b, k)[0]).toBeCloseTo(spanBounds(b, k - 1)[1]);
    }
  });

  it('fall to two Hellfires, not one; the deck is gone there and the ground is the river', () => {
    fresh();
    const b = world.bridges![0];
    const k = spanCount(b) - 1;
    const p = onDeck(b, k);
    expect(deckAt(b, p[0], p[2])).not.toBeNull();
    expect(wearSpans(world, spanHits(world, p, 'hellfire'))).toEqual([]);
    expect(bridgeDown(b)).toBe(false);
    expect(wearSpans(world, spanHits(world, p, 'hellfire'))).toEqual([{ bridge: 0, span: k }]);
    expect(bridgeDown(b)).toBe(true);
    expect(deckAt(b, p[0], p[2])).toBeNull();
    expect(terrainHeight(world, p[0], p[2])).toBeLessThan(b.water + 0.5);
    // the rest of the deck stands
    const [u0] = spanBounds(b, 0);
    if (k > 0) expect(deckAt(b, b.x + b.ux * (u0 + 1), b.z + b.uz * (u0 + 1))).not.toBeNull();
    // the bank ends too
    expect(deckAt(b, b.x - b.ux * (b.half - 1), b.z - b.uz * (b.half - 1))).not.toBeNull();
    fresh();
  });

  it('fall to a dozen rockets, not eleven', () => {
    fresh();
    const b = world.bridges![0];
    const p = onDeck(b, 0);
    for (let i = 0; i < 11; i++) expect(wearSpans(world, spanHits(world, p, 'rocket'))).toEqual([]);
    expect(wearSpans(world, spanHits(world, p, 'rocket')).length).toBe(1);
    fresh();
  });

  it('take no wear from a burst well off the bridge, or high above it', () => {
    fresh();
    const b = world.bridges![0];
    const p = onDeck(b, 0);
    expect(spanHits(world, [p[0] - b.uz * 20, p[1], p[2] + b.ux * 20], 'hellfire')).toEqual([]);
    expect(spanHits(world, [p[0], p[1] + 15, p[2]], 'hellfire')).toEqual([]);
    // on a truck on the deck: in full
    expect(spanHits(world, [p[0], p[1] + 2, p[2]], 'hellfire')[0].f).toBe(0.5);
    // on the pier under the deck, at the water, it counts
    expect(spanHits(world, [p[0], b.water, p[2]], 'hellfire').length).toBeGreaterThan(0);
  });

  it('stand or lie as the war has them, each flight', () => {
    const b = world.bridges![1];
    const states = bridgeStates(world, null);
    states[1] = { state: 'down' };
    setBridges(world, states);
    expect(b.fallen).toEqual([Math.floor(spanCount(b) / 2)]);
    states[1] = { state: 'down', spans: [0] };
    setBridges(world, states);
    expect(b.fallen).toEqual([0]);
    // a war applied puts them as it has them, and no war stands them all up
    applyWar(world, { ...newWar(world, 0), bridges: states });
    expect(b.fallen).toEqual([0]);
    applyWar(world, null);
    expect(world.bridges!.every((x) => !x.fallen)).toBe(true);
  });

  it('dropped in a flight go into the war as down, with their spans', () => {
    fresh();
    const before = bridgeStates(world, null);
    const b = world.bridges![2];
    const p = onDeck(b, 0);
    wearSpans(world, [...spanHits(world, p, 'hellfire'), ...spanHits(world, p, 'hellfire')]);
    expect(droppedIn(world, before)).toEqual([2]);
    const after = bridgesAfter(world, before);
    expect(after[2]).toEqual({ state: 'down', turns: 0, spans: [0] });
    expect(after.filter((s) => s.state === 'down').length).toBe(1);
    // the debrief names it
    const news = droppedNews(world, [2], undefined, after);
    expect(news[0]).toMatch(/^You dropped \{blue:the .*bridge.*\}\.$/);
    fresh();
  });

  it('draws HQ\'s warning when the bridge was our attack\'s way across', () => {
    fresh();
    const layout = zoneLayout(world);
    const link = layout.rivers!.find((l) => l.bridges.length === 1)!;
    const states = bridgeStates(world, null);
    states[link.bridges[0]] = { state: 'down' };
    const plan = { enemy: null, ours: { from: link.a, to: link.b } };
    expect(droppedNews(world, [link.bridges[0]], plan, states).join(' ')).toContain('THAT WAS OUR WAY ACROSS');
    expect(droppedNews(world, [link.bridges[0]], { enemy: null, ours: null }, states).join(' ')).not.toContain('OUR WAY ACROSS');
  });

  it('a Hellfire with no lock goes for the span under the crosshair', () => {
    const b = world.bridges![0];
    const k = 0;
    const p = spanMiddle(b, k);
    const eye: Vec3 = [p[0] - b.uz * 2000, p[1] + 150, p[2] + b.ux * 2000];
    const dir = (q: Vec3): Vec3 => {
      const d: Vec3 = [q[0] - eye[0], q[1] - eye[1], q[2] - eye[2]];
      const l = Math.hypot(...d);
      return [d[0] / l, d[1] / l, d[2] / l];
    };
    expect(spanInSight(world, eye, dir(p), 7000, 0.026, () => true)).toMatchObject({ bridge: 0, span: k });
    // ten degrees off: nothing
    const off = dir([p[0] + b.ux * 400, p[1], p[2] + b.uz * 400]);
    expect(spanInSight(world, eye, off, 7000, 0.026, () => true)).toBeNull();
    // out of sight: nothing
    expect(spanInSight(world, eye, dir(p), 7000, 0.026, () => false)).toBeNull();
  });
});

describe('dropping a span in flight', () => {
  const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });

  it('two Hellfires fired at the bridge drop it, take down a truck on it, and HQ says so', () => {
    fresh();
    const c = createCombat(world, 7);
    const b = world.bridges![0];
    const k = 0;
    const p = spanMiddle(b, k);
    // one of our trucks on the span (Space would lock an enemy's), nothing else
    c.units = [{ id: 0, kind: 'm35', x: p[0], y: p[1] - 0.3, z: p[2], heading: 0, hp: UNIT_TYPES.m35.hp, alive: true, enemy: false, group: 0 }];
    c.los = [true];
    c.threats = createThreatStates(c.units);
    c.react.on = false;
    // hovering 2.5 km off across the river, on the bridge's own line, nose on the span
    const hx = p[0] - b.ux * 2500, hz = p[2] - b.uz * 2500;
    const h = createFlyingHeli(hx, hz, 0, terrainHeight(world, hx, hz) + 120);
    const aim = () => {
      const e = eyePos(h);
      h.heading = Math.atan2(p[0] - e[0], -(p[2] - e[2]));
      h.pitch = Math.atan2(p[1] - e[1], Math.hypot(p[0] - e[0], p[2] - e[2]));
    };
    aim();
    stepCombat(c, h, world, { ...idle(), select: 'hellfire' }, 1 / 60);
    for (let shot = 0; shot < 2; shot++) {
      aim();
      stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, 1 / 60);
      for (let t = 0; t < 12; t += 1 / 60) {
        aim();
        stepCombat(c, h, world, idle(), 1 / 60);
      }
    }
    expect(c.spent.hellfire).toBe(2);
    expect(onSpan(world, { bridge: 0, span: k }, c.units[0].x, c.units[0].z)).toBe(true);
    expect(bridgeDown(b)).toBe(true);
    expect(c.units[0].alive).toBe(false);
    expect(c.alert).toMatch(/^HQ: BRIDGE DOWN AT \d\d-\d\d$/);
    fresh();
  });
});

describe('a Longbow at a bridge', () => {
  const idle = (): CombatInput => ({ firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 });
  it('Easy: it takes the span like a laser Hellfire; Realistic: no, the radar finds no bridge', () => {
    for (const realistic of [false, true]) {
      fresh();
      const c = createCombat(world, 7);
      const b = world.bridges![0];
      const p = spanMiddle(b, 0);
      c.units = [];
      c.los = [];
      c.threats = createThreatStates(c.units);
      c.react.on = false;
      c.stores = { ...c.stores, hellfire: 4, longbow: 4 };
      const hx = p[0] - b.ux * 2500, hz = p[2] - b.uz * 2500;
      const h = createFlyingHeli(hx, hz, 0, terrainHeight(world, hx, hz) + 120);
      const e = eyePos(h);
      h.heading = Math.atan2(p[0] - e[0], -(p[2] - e[2]));
      h.pitch = Math.atan2(p[1] - e[1], Math.hypot(p[0] - e[0], p[2] - e[2]));
      stepCombat(c, h, world, { ...idle(), select: 'hellfire', realistic }, 1 / 60);
      stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true, realistic }, 1 / 60);
      expect(c.spent.longbow, realistic ? 'realistic' : 'easy').toBe(realistic ? 0 : 1);
      if (realistic) expect(c.note).toBe('LONGBOW NEEDS A LOCK');
    }
    fresh();
  });
});

describe('a pontoon in flight (PLAN.md 24.4)', () => {
  const withPontoon = () => {
    const states = bridgeStates(world, null);
    states[0] = { state: 'pontoon', spans: [0] };
    setBridges(world, states);
    return states;
  };

  it('lies beside its fallen bridge, the span still down', () => {
    withPontoon();
    const b = world.bridges![0];
    expect(b.pontoon).toBe(true);
    expect(b.fallen).toEqual([0]);
    expect(bridgeDown(b)).toBe(true);
    // its middle is on the water, off the bridge's side
    const p = spanMiddle(b, PONTOON);
    expect(p[1]).toBeLessThan(b.water + 1.5);
    expect(Math.hypot(p[0] - b.x, p[2] - b.z)).toBeGreaterThan(b.side + 5);
    fresh();
  });

  it('sinks to one Hellfire, or four rockets; then the river is cut and the war has it down', () => {
    const before = withPontoon();
    const b = world.bridges![0];
    const p = spanMiddle(b, PONTOON);
    for (let i = 0; i < 3; i++) expect(wearSpans(world, spanHits(world, p, 'rocket'))).toEqual([]);
    expect(wearSpans(world, spanHits(world, p, 'rocket'))).toEqual([{ bridge: 0, span: PONTOON }]);
    expect(b.pontoon).toBe(false);
    expect(droppedIn(world, before)).toEqual([0]);
    expect(bridgesAfter(world, before)[0]).toEqual({ state: 'down', turns: 0, spans: [0] });
    withPontoon();
    expect(wearSpans(world, spanHits(world, p, 'hellfire'))).toEqual([{ bridge: 0, span: PONTOON }]);
    fresh();
  });

  it('left afloat, it stays a pontoon in the war', () => {
    const before = withPontoon();
    expect(droppedIn(world, before)).toEqual([]);
    expect(bridgesAfter(world, before)[0].state).toBe('pontoon');
    fresh();
  });

  it('is what a Hellfire with no lock takes when the crosshair is on it', () => {
    withPontoon();
    const b = world.bridges![0];
    const p = spanMiddle(b, PONTOON);
    const eye: Vec3 = [p[0] - b.uz * 1500, p[1] + 100, p[2] + b.ux * 1500];
    const d: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
    const l = Math.hypot(...d);
    expect(spanInSight(world, eye, [d[0] / l, d[1] / l, d[2] / l], 7000, 0.026, () => true)).toMatchObject({ bridge: 0, span: PONTOON });
    fresh();
  });
});
