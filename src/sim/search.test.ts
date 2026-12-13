import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { pointAt } from './drive';
import { FLASH_GIVE_UP, FLASH_QUIET } from './flash';
import { createFlyingHeli, type Heli } from './flight';
import { RAID_FAR, RAID_MAX, RAID_NEAR, raidClock } from './raid';
import { setRegion } from './region';
import {
  CIRCLES, createSearch, ESCAPE_MARGIN, RAIDER_SPEED, REPORT_ERROR, REPORT_EVERY, REPORT_SPREAD, SCOUT_REPORT, SEARCH_EXTRA,
  searchCircle, searchPass, searchPlace, START_MARGIN, stepSearch, type Search,
} from './search';
import type { Team } from './team';
import { generateWorld, HALF, type World } from './terrain';
import { applyWar, enemySide, newWar } from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  applyWar(world, newWar(world, 0));
});

const STEP = 1 / 30;

/** A combat with only our Vulcans, and the helicopter somewhere a hunt can start from. */
function setup(): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.units = c.units.filter((u) => !u.enemy).map((u, id) => ({ ...u, id }));
  c.threats = c.threats.slice(0, c.units.length);
  c.los = c.units.map(() => false);
  c.stores.hellfire = 8;
  for (let x = -HALF + 2000; x < HALF; x += 1000) {
    for (let z = HALF - 2000; z > -HALF; z -= 1000) {
      if (!searchPlace(c, world, x, z)) continue;
      const h = createFlyingHeli(x, z, 0, 40);
      h.agl = 40;
      return { c, h };
    }
  }
  throw new Error('nowhere to hunt from');
}

function due(): Search {
  return { ...createSearch(1, true), dueAir: 0, retryAir: 0, quiet: FLASH_QUIET };
}

function start(f: Search, c: Combat, h: Heli) {
  const n = stepSearch(f, c, world, h, 1, STEP);
  expect(f.state).toBe('on');
  return n;
}

/** Hunt seconds go by with the helicopter out of their sight. */
function run(f: Search, c: Combat, h: Heli, seconds: number): string[] {
  const radio: string[] = [];
  for (let t = 0; t < seconds && f.state === 'on'; t += 0.5) radio.push(...stepSearch(f, c, world, h, 1, 0.5).radio);
  return radio;
}

describe('flash traffic: search and destroy', () => {
  it('needs the zones of a war', () => {
    const c = createCombat(world, 7);
    const saved = world.war;
    world.war = undefined;
    expect(searchPlace(c, world, 0, 0)).toBeNull();
    world.war = saved;
  });

  it('starts near the front and gets away 2.5 km into the enemy ground, when the clock runs out', () => {
    const { c, h } = setup();
    const p = searchPlace(c, world, h.x, h.z)!;
    expect(p.s).toBeGreaterThanOrEqual(0);
    expect(p.s).toBeLessThan(p.escapeS);
    expect((p.escapeS - p.s) / RAIDER_SPEED).toBeCloseTo(p.clock, 3);
    const zone = world.war!.layout.zones[p.zone];
    expect(p.clock).toBeLessThanOrEqual(Math.min(RAID_MAX, raidClock(Math.hypot(zone.x - h.x, zone.z - h.z))) + SEARCH_EXTRA + 1e-6);
    // in reach of where they start, wherever the road winds, and not already deep in the enemy's ground
    const start = pointAt(p.path, p.s);
    const d = Math.hypot(start.x - h.x, start.z - h.z);
    expect(d).toBeGreaterThanOrEqual(RAID_NEAR);
    expect(d).toBeLessThanOrEqual(RAID_FAR);
    expect(enemySide(world, start.x, start.z, START_MARGIN)).toBe(false);
    const home = pointAt(p.path, p.escapeS);
    if (p.escapeS < p.path.length) expect(enemySide(world, home.x, home.z, ESCAPE_MARGIN)).toBe(true);
    // the road home runs north
    expect(pointAt(p.path, p.path.length).z).toBeLessThan(pointAt(p.path, 0).z);
  });

  it('waits with nothing to kill a vehicle with, never in training or co-op, and gives up in the end', () => {
    const { c, h } = setup();
    const f = due();
    c.stores.hellfire = 0;
    c.stores.rockets = 0;
    c.stores.cannon = 50;
    stepSearch(f, c, world, h, 1, STEP);
    expect(f.state).toBe('pending');
    c.stores.cannon = 300;
    const t = due();
    stepSearch(t, c, world, h, 1, STEP, false);
    expect(t.state).toBe('pending');
    f.air = f.dueAir + FLASH_GIVE_UP + 1;
    stepSearch(f, c, world, h, 1, STEP);
    expect(f.state).toBe('dropped');
  });

  it('sends four raiders north and gives a 1.5 km circle round them, the INS on its centre', () => {
    const { c, h } = setup();
    const f = due();
    const n = start(f, c, h);
    expect(f.ids.map((id) => c.units[id].kind)).toEqual(['bmp', 'btr', 'btr', 'truck']);
    expect(c.groups[f.group].label).toBe('RAIDERS');
    expect(f.ids.every((id) => c.units[id].convoy)).toBe(true);
    const r = f.report!;
    expect(r.r).toBe(CIRCLES[0]);
    const lead = c.units[f.ids[0]];
    expect(Math.hypot(r.x - lead.x, r.z - lead.z)).toBeLessThanOrEqual(REPORT_ERROR * r.r + 1e-6);
    expect(n.ins).toEqual([r.x, r.z]);
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. ENEMY RAIDERS PULLING BACK NORTH\. WITHIN 1\.5 KM OF \d\d-\d\d\. INS SET$/);
    expect(searchCircle(f)).toMatchObject({ r: CIRCLES[0], age: 0 });
  });

  it('reports again every 60 to 90 s, the circle smaller each time down to 500 m', () => {
    const { c, h } = setup();
    const f = due();
    start(f, c, h);
    const radio = run(f, c, h, REPORT_EVERY + REPORT_SPREAD + 1);
    expect(radio.some((l) => /^HQ: RAIDERS WITHIN 1 KM OF \d\d-\d\d\. INS SET$/.test(l))).toBe(true);
    expect(f.reports).toBe(2);
    f.reports = 10;
    f.nextReport = f.time;
    run(f, c, h, 0.5);
    expect(f.report!.r).toBe(CIRCLES[CIRCLES.length - 1]);
  });

  it('reports faster and smaller with the scout flying', () => {
    const { c, h } = setup();
    c.team = { state: 'ready', scout: { mode: 'station' } } as unknown as Team;
    const f = due();
    start(f, c, h);
    expect(f.report!.r).toBe(CIRCLES[1]);
    expect(f.nextReport).toBeCloseTo(SCOUT_REPORT);
  });

  it('calls contact once and holds the reports while you have them in sight', () => {
    const { c, h } = setup();
    const f = due();
    start(f, c, h);
    const lead = c.units[f.ids[0]];
    h.x = lead.x + 1000;
    h.z = lead.z;
    c.los[lead.id] = true;
    const radio = run(f, c, h, REPORT_EVERY + REPORT_SPREAD + 1);
    expect(radio.filter((l) => l.startsWith('RAIDERS IN SIGHT')).length).toBe(1);
    expect(radio.some((l) => l.startsWith('HQ: RAIDERS WITHIN'))).toBe(false);
  });

  it('is beaten when all four are destroyed', () => {
    const { c, h } = setup();
    const f = due();
    start(f, c, h);
    for (const id of f.ids) c.units[id].alive = false;
    const n = stepSearch(f, c, world, h, 1, STEP);
    expect(f.state).toBe('beaten');
    expect(n.radio).toEqual(['HQ: RAIDERS DESTROYED. GOOD HUNTING']);
    expect(n.ins).toBe('restore');
    expect(searchCircle(f)).toBeNull();
  });

  it('gets away when the clock runs out, warned a minute before, and drives on to the edge', () => {
    const { c, h } = setup();
    const f = due();
    start(f, c, h);
    const radio = run(f, c, h, f.clock + 5);
    expect(f.state).toBe('escaped');
    expect(radio).toContain('HQ: RAIDERS 1 MINUTE FROM THEIR LINES');
    expect(radio[radio.length - 1]).toBe('HQ: RAIDERS HAVE MADE IT BACK. LET THEM GO');
    const s = f.s;
    stepSearch(f, c, world, h, 1, 10);
    expect(f.s).toBeGreaterThan(Math.min(s, f.path.length - 1));
    expect(f.ids.some((id) => c.units[id].alive)).toBe(true);
  });

  it('drives on while you are on the ground, with a fresh report on take-off', () => {
    const { c, h } = setup();
    const f = due();
    start(f, c, h);
    searchPass(f, c, world, 20);
    expect(f.state).toBe('on');
    expect(f.nextReport).toBe(f.time);
    searchPass(f, c, world, 20 * 60);
    expect(f.state).toBe('escaped');
  });
});
