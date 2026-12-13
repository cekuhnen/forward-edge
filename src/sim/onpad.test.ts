import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, stepCombat, unitCentre, type Combat, type CombatInput } from './combat';
import { makePath, pointAt, routeFromNorth } from './drive';
import { BASE_COVER, createThreatStates } from './enemy';
import { createFlyingHeli } from './flight';
import { createLog, mark, sample } from './flightlog';
import {
  busiestSighting, CONVOY_GAP, CONVOY_SPEED, enemyTurn, HIND_OUTSIDE, RELOCATE_FAR, RESTAGE_REACH, sightingsOf, stepConvoy,
  type PadTurn, type Sighting,
} from './onpad';
import { setRegion } from './region';
import { generateWorld, HALF, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

let world: World;
beforeAll(() => {
  setRegion('europe');
});

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

/** Units as [kind, x, z, group, alive]. */
function setup(w: World, kinds: [UnitKind, number, number, number, boolean?][]): Combat {
  const c = createCombat(w, 7);
  c.units = kinds.map(([kind, x, z, group, alive], id): Unit => ({
    id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: alive ?? true, enemy: true, group,
    ...(kind === 'hind' ? { air: { vx: 0, vy: 0, vz: 0, mode: 'wait' as const, modeTime: 0, gunCool: 0, falling: false } } : {}),
  }));
  c.los = c.units.map(() => false);
  c.threats = createThreatStates(c.units);
  return c;
}

const seen = (x: number, z: number, t = 100): Sighting => ({ t, x, z, agl: 20 });

function turn(w: World, minutes: number, sightings: Sighting[], now = 200): PadTurn {
  return { minutes, sightings, at: [w.home.x, w.home.z], base: 'HOME', now };
}

const dist = (u: { x: number; z: number }, x: number, z: number) => Math.hypot(u.x - x, u.z - z);

describe('driving', () => {
  it('finds a point along a path and faces along it', () => {
    const p = makePath([[0, 0], [0, -100], [100, -100]]);
    expect(p.length).toBe(200);
    const a = pointAt(p, 50);
    expect(a.x).toBeCloseTo(0);
    expect(a.z).toBeCloseTo(-50);
    expect(a.heading).toBeCloseTo(0); // north
    const b = pointAt(p, 150);
    expect(b.x).toBeCloseTo(50);
    expect(b.heading).toBeCloseTo(Math.PI / 2); // east
    expect(pointAt(p, 999).x).toBeCloseTo(100);
  });

  it('comes in from the north edge and ends at the spot', () => {
    world = flatWorld();
    const { path } = routeFromNorth(world, [1000, -6000]);
    expect(path.pts[0][1]).toBeLessThan(-HALF + 1600);
    const end = path.pts[path.pts.length - 1];
    expect(end).toEqual([1000, -6000]);
  });
});

describe('sightings', () => {
  it('are where the helicopter was when a unit first saw it', () => {
    const log = createLog();
    for (let t = 0; t <= 10; t++) sample(log, { t, x: t * 100, z: 0, agl: 30, kt: 80 });
    mark(log, { t: 4.2, x: 9999, z: 9999, kind: 'spotted', label: 'SEEN BY ZSU' });
    mark(log, { t: 8, x: 9999, z: 9999, kind: 'kill', label: 'X' });
    const s = sightingsOf(log);
    expect(s).toHaveLength(1);
    expect(s[0].x).toBe(400);
    expect(s[0].agl).toBe(30);
  });

  it('the busiest place is where most of them were', () => {
    const b = busiestSighting([seen(0, 0), seen(5000, 0), seen(5100, 100), seen(4900, -50)]);
    expect(b!.x).toBeGreaterThan(4000);
  });
});

describe('the enemy on your time on the ground', () => {
  it('does nothing in a quiet sector', () => {
    const w = flatWorld();
    const c = setup(w, [['tank', 0, -11000, 0], ['sa9', 50, -11000, 0]]);
    const r = enemyTurn(c, w, turn(w, 6, []));
    expect(r).toMatchObject({ moved: 0, restaged: false, convoy: null, hinds: 0, intel: '' });
    expect(c.units[0].x).toBe(0);
  });

  it('moves the survivors of a group you hit, away from where they saw you, and their stored marks go stale', () => {
    const w = flatWorld();
    const c = setup(w, [['sa9', 0, -11000, 0], ['tank', 60, -11000, 0], ['tank', -60, -11000, 0, false]]);
    c.stored = [{ id: 0, p: unitCentre(c.units[0]) }];
    const r = enemyTurn(c, w, turn(w, 6, [seen(0, -8000)]));
    const sa9 = c.units[0];
    expect(r.moved).toBeGreaterThanOrEqual(1);
    expect(dist(sa9, 0, -11000)).toBeGreaterThan(250);
    expect(dist(sa9, 0, -11000)).toBeLessThan(RELOCATE_FAR + 100);
    expect(dist(sa9, 0, -8000)).toBeGreaterThan(3000 - 100);
    expect(c.stored[0].stale).toBe(true);
    expect(r.intel).toBe('HQ: ENEMY UNITS ON THE MOVE');
    // seen again by TADS, the mark is fresh
    c.los = c.units.map(() => true);
    const h = createFlyingHeli(sa9.x, sa9.z + 3000, 0, 30);
    const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
    stepCombat(c, h, w, idle, 1 / 60);
    expect(c.stored[0].stale).toBe(false);
  });

  it('finishes reactions under way and ends the alarms', () => {
    const w = flatWorld();
    const c = setup(w, [['truck', 0, -11000, 0]]);
    c.react.moves.set(0, { phase: 'wait', tx: 200, tz: -11000, homeX: 0, homeZ: -11000, homeHeading: 1, wait: 30 });
    c.units[0].x = 200;
    c.react.groups.set(0, { until: 999, from: [0, 0, 0] });
    enemyTurn(c, w, turn(w, 6, []));
    expect(c.react.moves.size).toBe(0);
    expect(c.react.groups.size).toBe(0);
    expect(c.units[0].x).toBe(0);
    expect(c.units[0].heading).toBe(1);
  });

  it('moves air defence of an untouched group to cover the place you were seen most, on a full rearm only', () => {
    const w = flatWorld();
    const make = () => setup(w, [['sa9', 3000, -11000, 1], ['tank', 3060, -11000, 1]]);
    const route = [seen(3000, -8000, 50), seen(3100, -8100, 60), seen(-6000, -2000, 70)];
    const hot = make();
    expect(enemyTurn(hot, w, turn(w, 3, route)).restaged).toBe(false);
    const c = make();
    const r = enemyTurn(c, w, turn(w, 6, route));
    expect(r.restaged).toBe(true);
    const sa9 = c.units[0];
    expect(dist(sa9, 3000, -11000)).toBeGreaterThan(300);
    expect(dist(sa9, 3000, -11000)).toBeLessThanOrEqual(RESTAGE_REACH + 1);
    const toRoute = dist(sa9, 3000, -8000);
    expect(toRoute).toBeGreaterThanOrEqual(800 - 150);
    expect(toRoute).toBeLessThanOrEqual(3000 + 150);
    // the tank stays where it was
    expect(c.units[1].x).toBe(3060);
  });

  describe('a convoy', () => {
    const lossy = (w: World) => setup(w, [
      ['tank', 0, -9000, 0], ['tank', 40, -9000, 0], ['tank', 80, -9000, 0],
      ['tank', 0, -9040, 0, false], ['tank', 40, -9040, 0, false], ['tank', 80, -9040, 0, false],
    ]);

    it('sets off from the north after three losses and drives on while you wait', () => {
      const w = flatWorld();
      const c = lossy(w);
      const r = enemyTurn(c, w, turn(w, 6, []));
      expect(r.convoy).toBe('new');
      expect(r.intel).toMatch(/^HQ: ENEMY TRAFFIC/);
      expect(c.units).toHaveLength(10);
      const v = c.convoy!;
      expect(v.ids.map((id) => c.units[id].kind)).toEqual(['btr', 'truck', 'truck', 'truck']);
      expect(c.units[v.ids[0]].convoy).toBe(true);
      expect(c.groups[v.own].label).toBe('CONVOY');
      expect(v.s).toBeCloseTo(3 * CONVOY_GAP + 6 * 60 * CONVOY_SPEED);
      expect(c.threats).toHaveLength(10);
      expect(c.los).toHaveLength(10);
      expect(c.unitsVersion).toBeGreaterThan(0);
    });

    it('brings the dead back when it arrives, in proportion to the trucks that made it', () => {
      const w = flatWorld();
      const c = lossy(w);
      enemyTurn(c, w, turn(w, 6, []));
      const v = c.convoy!;
      // two of three trucks destroyed on the way
      c.units[v.ids[1]].alive = false;
      c.units[v.ids[2]].alive = false;
      const back = stepConvoy(c, w, v.path.length / CONVOY_SPEED + 60);
      expect(back).toBe(1);
      expect(v.over).toBe(true);
      expect(c.units.filter((u) => u.group === 0 && u.alive)).toHaveLength(4);
      const lead = c.units[v.ids[0]];
      const [ex, ez] = v.path.pts[v.path.pts.length - 1];
      expect(dist(lead, ex, ez)).toBeLessThan(5);
    });

    it('brings nothing if it is destroyed, or if you have beaten the group by then', () => {
      const w = flatWorld();
      const c = lossy(w);
      enemyTurn(c, w, turn(w, 6, []));
      for (const id of c.convoy!.ids) c.units[id].alive = false;
      expect(stepConvoy(c, w, 1e6)).toBe(0);
      expect(c.convoy!.over).toBe(true);
      const c2 = lossy(w);
      enemyTurn(c2, w, turn(w, 6, []));
      c2.units[0].alive = c2.units[1].alive = false; // 5 of 6: beaten
      expect(stepConvoy(c2, w, 1e6)).toBe(0);
    });

    it('waits while one of its vehicles is off to cover', () => {
      const w = flatWorld();
      const c = lossy(w);
      enemyTurn(c, w, turn(w, 3, []));
      const v = c.convoy!;
      const before = v.s;
      c.react.moves.set(v.ids[1], { phase: 'wait', tx: 0, tz: 0, homeX: 0, homeZ: 0, homeHeading: 0, wait: 30 });
      stepConvoy(c, w, 10);
      expect(v.s).toBe(before);
      c.react.moves.clear();
      stepConvoy(c, w, 10);
      expect(v.s).toBeCloseTo(before + 10 * CONVOY_SPEED);
    });
  });

  it('sends Hinds to wait outside the base when you were seen near it just before landing', () => {
    const w = flatWorld();
    const c = setup(w, [['hind', 0, -12000, 0], ['hind', 500, -12000, 0], ['tank', 0, -11000, 0]]);
    const near = seen(w.home.x + 500, w.home.z - 3000, 150);
    const r = enemyTurn(c, w, turn(w, 6, [near], 200));
    expect(r.hinds).toBeGreaterThanOrEqual(1);
    expect(r.intel).toBe('HQ: HINDS REPORTED NORTH OF HOME');
    const moved = c.units.filter((u) => u.air && dist(u, w.home.x, w.home.z) < BASE_COVER + HIND_OUTSIDE + 1200);
    expect(moved.length).toBe(r.hinds);
    for (const u of moved) {
      expect(u.z).toBeLessThan(w.home.z); // on the enemy's side
      expect(u.air!.mode).toBe('wait');
      for (const b of w.bases.filter((b) => b.friendly)) expect(dist(u, b.x, b.z)).toBeGreaterThan(BASE_COVER);
    }
  });

  it('sends no Hinds when you were seen long before, or far away', () => {
    const w = flatWorld();
    const old = setup(w, [['hind', 0, -12000, 0]]);
    expect(enemyTurn(old, w, turn(w, 6, [seen(w.home.x, w.home.z - 3000, 100)], 1000)).hinds).toBe(0);
    const far = setup(w, [['hind', 0, -12000, 0]]);
    expect(enemyTurn(far, w, turn(w, 6, [seen(w.home.x, w.home.z - 9000, 150)], 200)).hinds).toBe(0);
  });
});
