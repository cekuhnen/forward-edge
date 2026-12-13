import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, stepCombat, type Combat, type CombatInput } from './combat';
import { createFlyingHeli, type Heli } from './flight';
import { scoreMission } from './scoring';
import { lossValue } from './front';
import { FLASH_CHANCE, FLASH_DUE, FLASH_DUE_SPREAD, FLASH_GIVE_UP, FLASH_QUIET, flashKind, flashTimer } from './flash';
import { createRaid, raidBase, raidClock, raidPass, RAID_MAX, RAID_MIN, RAID_REACH, routeClear, stepRaid, type Raid } from './raid';
import { setRegion } from './region';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES } from './units';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = { ...generateWorld(1986), hills: [], grid: new Map() };
});

const STEP = 1 / 30;
const forward = () => world.bases.map((b, i) => [b, i] as const).filter(([b]) => b.forward);

/** A combat with only our Vulcans, the helicopter flying 4 km south of base `i`. */
function setup(i: number): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.units = c.units.filter((u) => !u.enemy).map((u, id) => ({ ...u, id }));
  c.threats = c.threats.slice(0, c.units.length);
  c.los = c.units.map(() => false);
  c.stores.sidewinder = 2;
  const b = world.bases[i];
  const h = createFlyingHeli(b.x, b.z + 4000, 0, 40);
  h.agl = 40;
  return { c, h };
}

/** A raid that is due now. */
function due(): Raid {
  const r = createRaid(1, true);
  return { ...r, state: 'pending', dueAir: 0, retryAir: 0, quiet: FLASH_QUIET };
}

/** Run the raid with the helicopter where it is until it starts. */
function start(r: Raid, c: Combat, h: Heli) {
  const n = stepRaid(r, c, world, h, 1, STEP);
  expect(r.state).toBe('on');
  return n;
}

describe('flash traffic: the Hind raid', () => {
  it('flash traffic comes on about 40% of flights, a sixth each kind (a fifth without Hips), due 5 to 15 minutes of flying in', () => {
    let on = 0, raids = 0, searches = 0, contacts = 0, drops = 0, supplies = 0, noWarRaids = 0;
    for (let s = 1; s <= 800; s++) {
      const k = flashKind(s, true);
      if (k) on++;
      if (k === 'raid') raids++;
      if (k === 'search') searches++;
      if (k === 'contact') contacts++;
      if (k === 'airmobile') drops++;
      if (k === 'supply') supplies++;
      // without zones there is no dig-in race: the raid instead
      if (flashKind(s, false) === 'raid') noWarRaids++;
      expect(flashKind(s, false) !== null).toBe(k !== null);
      const t = flashTimer(s);
      expect(t.dueAir).toBeGreaterThanOrEqual(FLASH_DUE);
      expect(t.dueAir).toBeLessThanOrEqual(FLASH_DUE + FLASH_DUE_SPREAD);
    }
    expect(on / 800).toBeGreaterThan(FLASH_CHANCE - 0.06);
    expect(on / 800).toBeLessThan(FLASH_CHANCE + 0.06);
    for (const n of [raids, searches, contacts, drops, supplies]) {
      expect(n / on).toBeGreaterThan(0.1);
      expect(n / on).toBeLessThan(0.24);
    }
    // where the enemy has no helicopters, no airmobile drop
    setRegion('seasia');
    for (let s = 1; s <= 200; s++) expect(flashKind(s, true)).not.toBe('airmobile');
    setRegion('europe');
    expect(noWarRaids).toBe(on);
    expect(createRaid(5, true)).toEqual(createRaid(5, true));
    expect(createRaid(5, false).state).toBe('none');
  });

  it('sets the clock from the trip, within its limits', () => {
    expect(raidClock(500)).toBe(RAID_MIN);
    expect(raidClock(6000)).toBeGreaterThan(raidClock(3000));
    expect(raidClock(6000)).toBeCloseTo((1.5 * 6000) / 62 + 120);
    expect(raidClock(40000)).toBe(RAID_MAX);
  });

  it('picks the nearest forward base in reach, with a clear route and its Vulcan standing', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    expect(raidBase(c, world, h.x, h.z)).toBe(i);
    // its Vulcan gone: not that one
    const vulcan = c.units.find((u) => u.base === i)!;
    vulcan.alive = false;
    expect(raidBase(c, world, h.x, h.z)).not.toBe(i);
    vulcan.alive = true;
    // turned its guns on us: not that one
    c.hostileBases.push(i);
    expect(raidBase(c, world, h.x, h.z)).not.toBe(i);
    c.hostileBases = [];
    // too near
    expect(raidBase(c, world, b.x, b.z + 500)).not.toBe(i);
  });

  it('is not called over a live air defence unit on the route', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    const id = c.units.length;
    c.units.push({ id, kind: 'zsu', x: b.x + 200, y: 0, z: b.z + 2000, heading: 0, hp: UNIT_TYPES.zsu.hp, alive: true, enemy: true, group: 0 });
    c.threats.push({ ...c.threats[0] });
    c.los.push(false);
    expect(routeClear(c, h.x, h.z, b.x, b.z)).toBe(false);
    expect(raidBase(c, world, h.x, h.z)).not.toBe(i);
    c.units[id].alive = false;
    expect(routeClear(c, h.x, h.z, b.x, b.z)).toBe(true);
  });

  it('waits while you are seen, on the ground or unarmed, and gives up in the end', () => {
    const [[, i]] = forward();
    const { c, h } = setup(i);
    const r = due();
    c.stores.sidewinder = 0;
    c.stores.cannon = 50;
    stepRaid(r, c, world, h, 1, STEP);
    expect(r.state).toBe('pending');
    c.stores.cannon = 300;
    // low on fuel
    r.retryAir = 0;
    stepRaid(r, c, world, h, 0.2, STEP);
    expect(r.state).toBe('pending');
    // just seen
    r.retryAir = 0;
    r.quiet = 5;
    stepRaid(r, c, world, h, 1, STEP);
    expect(r.state).toBe('pending');
    // never in training or co-op
    const t = due();
    stepRaid(t, c, world, h, 1, STEP, false);
    expect(t.state).toBe('pending');
    // and dropped once long past due
    r.air = r.dueAir + FLASH_GIVE_UP + 1;
    stepRaid(r, c, world, h, 1, STEP);
    expect(r.state).toBe('dropped');
  });

  it('sends two Hinds at the base, sets the INS and tells you on the radio', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    const before = c.units.length;
    const r = due();
    const n = start(r, c, h);
    expect(r.base).toBe(i);
    expect(c.units.length).toBe(before + 2);
    expect(n.ins).toEqual([b.x, b.z]);
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. 2 HINDS INBOUND TO [A-Z]+\. \d+ O'CLOCK 4 KM\. INS SET$/);
    for (const id of r.ids) {
      const u = c.units[id];
      expect(u.kind).toBe('hind');
      expect(u.air!.mode).toBe('raid');
      expect(Math.hypot(u.x - b.x, u.z - b.z)).toBeGreaterThan(3000);
      expect(c.groups[u.group].label).toBe('HIND RAID');
    }
    expect(r.clock).toBeCloseTo(raidClock(4000));
  });

  it('flies in and wears the base down only while the raiders are over it', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    // you, far off and low behind the home base: out of their sight
    const far = createFlyingHeli(world.home.x, world.home.z, 0, 5);
    const r = due();
    start(r, c, h);
    const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
    let t = 0;
    while (t < 90) {
      stepCombat(c, far, world, idle, STEP);
      stepRaid(r, c, world, far, 1, STEP);
      t += STEP;
    }
    const near = r.ids.filter((id) => Math.hypot(c.units[id].x - b.x, c.units[id].z - b.z) < RAID_REACH);
    expect(near.length).toBe(2);
    expect(r.strength).toBeLessThan(100);
    // away from the base, no harm
    const s = r.strength;
    for (const id of r.ids) c.units[id].x += 50000;
    stepRaid(r, c, world, far, 1, 1);
    expect(r.strength).toBe(s);
  });

  it('is beaten when both raiders are down', () => {
    const [[, i]] = forward();
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    for (const id of r.ids) c.units[id].alive = false;
    const n = stepRaid(r, c, world, h, 1, STEP);
    expect(r.state).toBe('beaten');
    expect(n.ins).toBe('restore');
    expect(scoreMission({ primary: true, secondary: false, kills: [], elapsed: 60, ending: 'base', risk: 1, quick: true }).bonus).toBe(300);
  });

  it('loses the base at 0: the Vulcan goes, not as your friendly fire, and the raiders go home', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    // one raider over the base for the whole clock
    const u = c.units[r.ids[0]];
    u.x = b.x + 800;
    u.z = b.z;
    c.units[r.ids[1]].alive = false;
    let t = 0;
    let lostLine = '';
    while (r.state === 'on' && t < r.clock * 3) {
      const n = stepRaid(r, c, world, h, 1, 0.5);
      lostLine = n.radio.find((l) => l.includes('PAD IS HIT')) ?? lostLine;
      t += 0.5;
    }
    expect(r.state).toBe('lost');
    // one raider left takes twice the time
    expect(t).toBeGreaterThan(1.5 * (r.clock - 45));
    expect(lostLine).toContain('NO FUEL OR AMMO');
    expect(c.units.find((v) => v.base === i)!.alive).toBe(false);
    expect(c.friendlyKills).toBe(0);
    expect(u.air!.mode).toBe('return');
    expect(u.air!.raidX).toBeUndefined();
    expect(lossValue(['base'])).toBe(5);
  });

  it('goes on while you are on the ground', () => {
    const [[, i]] = forward();
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    raidPass(r, c, world, 60);
    expect(r.state).toBe('on');
    raidPass(r, c, world, 20 * 60);
    expect(r.state).toBe('lost');
  });
});
