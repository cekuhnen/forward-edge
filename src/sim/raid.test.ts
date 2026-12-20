import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, killUnit, stepCombat, type Combat, type CombatInput } from './combat';
import { createFlyingHeli, type Heli } from './flight';
import { scoreMission } from './scoring';
import { lossValue } from './front';
import { FLASH_CHANCE, FLASH_DUE, FLASH_DUE_SPREAD, FLASH_GIVE_UP, FLASH_QUIET, flashKind, flashTimer } from './flash';
import { dropSpan, setBridges } from './bridges';
import { applyWar, newWar } from './war';
import { arrivalClock, ARRIVE_MAX, ARRIVE_MIN, baseOut, BRIDGE_HOLD, createRaid, meetPoint, raidBase, raidBridge, raidPlace, raidClock, raidEta, raidPass, raidReports, RAID_HOLD, RAID_MAX, RAID_MIN, RAID_REACH, REPORT_GAP, routeClear, stepRaid, VULCAN_REACH, type Raid } from './raid';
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

  it('launches two Hinds far out on the enemy side, timed to arrive on the clock, and sets the INS where you can meet them', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    const before = c.units.length;
    const r = due();
    const n = start(r, c, h);
    expect(r.base).toBe(i);
    expect(c.units.length).toBe(before + 2);
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. 2 HINDS INBOUND TO [A-Z]+\. ETA \d+ MINUTES?\. INS SET$/);
    expect(r.clock).toBeCloseTo(arrivalClock(4000));
    expect(arrivalClock(100)).toBe(ARRIVE_MIN);
    expect(arrivalClock(90000)).toBe(ARRIVE_MAX);
    for (const id of r.ids) {
      const u = c.units[id];
      expect(u.kind).toBe('hind');
      expect(u.air!.mode).toBe('raid');
      expect(u.air!.raidRoute!.length).toBe(1);
      // far out, and from the north
      expect(Math.hypot(u.x - b.x, u.z - b.z)).toBeGreaterThan(6000);
      expect(u.z).toBeLessThan(b.z);
      expect(c.groups[u.group].label).toBe('HIND RAID');
    }
    // their arrival: the clock, give or take the second one's spacing
    expect(raidEta(r, c, world)).toBeGreaterThan(r.clock - 10);
    expect(raidEta(r, c, world)).toBeLessThan(r.clock + 10);
    // the INS: on their way in, north of the base, a point you reach before them
    const [mx, mz] = n.ins as [number, number];
    expect(mz).toBeLessThan(b.z - 300);
    expect(meetPoint(r, c, world, h)).toEqual([mx, mz]);
    // from right by the base you can't get out to them: the base itself
    const late = createFlyingHeli(b.x, b.z + 60000, 0, 40);
    expect(meetPoint(r, c, world, late)).toEqual([b.x, b.z]);
    // HQ's first report is on the map
    expect(raidReports(r)).toHaveLength(1);
  });

  it('flies the route in, arrives about when the clock runs out, and wears the base down only while over it', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    // you, far off and low behind the home base: out of their sight
    const far = createFlyingHeli(world.home.x, world.home.z, 0, 5);
    const r = due();
    start(r, c, h);
    const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
    const dt = 1 / 15;
    let t = 0, arrived = -1;
    const radio: string[] = [];
    while (t < r.clock + 60) {
      stepCombat(c, far, world, idle, dt);
      radio.push(...stepRaid(r, c, world, far, 1, dt).radio);
      t += dt;
      if (arrived < 0 && r.ids.some((id) => Math.hypot(c.units[id].x - b.x, c.units[id].z - b.z) < RAID_REACH)) arrived = t;
      // keep the Vulcan from settling it: this is about the flight in
      for (const id of r.ids) c.units[id].hp = 8;
    }
    // RAID_REACH is 2 km short of the base: half a minute early at most
    expect(arrived).toBeGreaterThan(r.clock - 60);
    expect(arrived).toBeLessThan(r.clock + 20);
    expect(r.reached).toBe(true);
    expect(radio.some((l) => l.endsWith('HINDS ON US'))).toBe(true);
    // HQ reported on the way in, about every 45 s
    const reports = radio.filter((l) => l.startsWith('HQ: HINDS'));
    expect(reports.length).toBeGreaterThanOrEqual(Math.floor(arrived / REPORT_GAP) - 1);
    expect(r.strength).toBeLessThan(100);
    // away from the base, no harm
    const s = r.strength;
    for (const id of r.ids) c.units[id].x += 50000;
    stepRaid(r, c, world, far, 1, 1);
    expect(r.strength).toBe(s);
  });

  it('reports where they are until you have them in sight; then the map shows them as they are', () => {
    const [, i] = forward()[0];
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    const lead = c.units[r.ids[0]];
    lead.air!.raidHold = 0;
    lead.x += 300;
    let line = '';
    for (let t = 0; t <= REPORT_GAP + 1; t += 0.5) line = stepRaid(r, c, world, h, 1, 0.5).radio.find((l) => l.startsWith('HQ:')) ?? line;
    expect(line).toMatch(/^HQ: HINDS (ON THE GROUND AT GRID \d\d-\d\d|GRID \d\d-\d\d, HEADING \d{3}), \d+ MINUTES? FROM [A-Z]+$|^HQ: HINDS ON THE GROUND AT GRID \d\d-\d\d\. \d+ MINUTES? FROM [A-Z]+$/);
    const latest = r.reports.at(-1)!;
    expect(Math.hypot(latest.x - lead.x, latest.z - lead.z)).toBeLessThan(500);
    const map = raidReports(r);
    expect(map).toHaveLength(2);
    expect(map[1].fade).toBe(1);
    expect(map[0].fade).toBeLessThan(1);
    // in sight, close enough: no more reports, nothing from HQ on the map
    c.los[lead.id] = true;
    lead.x = h.x;
    lead.z = h.z - 3000;
    stepRaid(r, c, world, h, 1, 0.5);
    expect(r.contact).toBe(true);
    expect(raidReports(r)).toEqual([]);
    let more = 0;
    for (let t = 0; t < REPORT_GAP * 2; t += 0.5) more += stepRaid(r, c, world, h, 1, 0.5).radio.filter((l) => l.startsWith('HQ:')).length;
    expect(more).toBe(0);
  });

  it('splits when one turns on you: the other presses on to the base', () => {
    const [, i] = forward()[0];
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    c.units[r.ids[0]].air!.mode = 'attack';
    stepRaid(r, c, world, h, 1, STEP);
    expect(c.units[r.ids[1]].air!.raidPress).toBe(true);
    expect(c.units[r.ids[0]].air!.raidPress).toBeFalsy();
  });

  it('the base Vulcan fires on a raider in its reach; downed by it alone, the base held, no bonus', () => {
    const [[b, i]] = forward();
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    const gun = c.units.find((u) => u.base === i)!;
    const u = c.units[r.ids[0]];
    u.x = gun.x + VULCAN_REACH / 2;
    u.z = gun.z;
    u.y = gun.y + 40;
    c.troops.shots = [];
    stepRaid(r, c, world, h, 1, STEP);
    expect(c.troops.shots.length).toBe(1);
    expect(c.troops.shots[0].ours).toBe(true);
    for (const id of r.ids) killUnit(c, c.units[id], 'troops');
    const n = stepRaid(r, c, world, h, 1, STEP);
    expect(r.state).toBe('held');
    expect(r.clean).toBe(false);
    expect(n.ins).toBe('restore');
    expect(Math.hypot(b.x - gun.x, b.z - gun.z)).toBeLessThan(500);
  });

  it('is beaten when both raiders are down', () => {
    const [[, i]] = forward();
    const { c, h } = setup(i);
    const r = due();
    start(r, c, h);
    for (const id of r.ids) c.units[id].alive = false;
    const n = stepRaid(r, c, world, h, 1, STEP);
    expect(r.state).toBe('beaten');
    // neither got near the base: a clean intercept too
    expect(r.clean).toBe(true);
    expect(n.radio[0]).toContain('WE NEVER SAW THEM');
    expect(n.ins).toBe('restore');
    expect(scoreMission({ primary: true, secondary: false, kills: [], elapsed: 60, ending: 'base', risk: 1, quick: true }).bonus).toBe(300);
    expect(scoreMission({ primary: true, secondary: false, kills: [], elapsed: 60, ending: 'base', risk: 1, quick: true, clean: true }).bonus).toBe(500);
    // over the base first: beaten, but not clean
    const late = due();
    start(late, c, h);
    late.reached = true;
    for (const id of late.ids) c.units[id].alive = false;
    stepRaid(late, c, world, h, 1, STEP);
    expect(late.state).toBe('beaten');
    expect(late.clean).toBe(false);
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
    expect(t).toBeGreaterThan(1.5 * RAID_HOLD);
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
    const [[b]] = forward();
    const d0 = Math.hypot(c.units[r.ids[0]].x - b.x, c.units[r.ids[0]].z - b.z);
    const eta = raidEta(r, c, world);
    raidPass(r, c, world, 60);
    expect(r.state).toBe('on');
    expect(r.strength).toBe(100);
    expect(raidEta(r, c, world)).toBeCloseTo(eta - 60, 0);
    // still holding, or on its way in
    expect(Math.hypot(c.units[r.ids[0]].x - b.x, c.units[r.ids[0]].z - b.z)).toBeLessThanOrEqual(d0);
    raidPass(r, c, world, 20 * 60);
    expect(r.state).toBe('lost');
  });
});

describe('HOLD IT: the raid on a bridge we need (PLAN.md 24.5)', () => {
  // the rugged map: our attack from ALPHA on BERGHEIM crosses by one bridge, [3]
  const ALPHA = 1, BERGHEIM = 4;
  let w: World;

  /** Our attack planned over the bridge, a combat with only our side, you 4 km south of the bridge. */
  function bridgeSetup(rand: number): { c: Combat; h: Heli; r: Raid } {
    w ??= generateWorld(1986, 'rugged');
    const war = newWar(w, 0);
    war.zones[BERGHEIM] = { owner: 'enemy', us: 0, enemy: 4 };
    war.zones[ALPHA] = { owner: 'us', us: 6, enemy: 0 };
    war.plan = { enemy: null, ours: { from: ALPHA, to: BERGHEIM } };
    applyWar(w, war);
    const c = createCombat(w, 7);
    c.units = c.units.filter((u) => !u.enemy && !u.troop).map((u, id) => ({ ...u, id }));
    c.threats = c.threats.slice(0, c.units.length);
    c.los = c.units.map(() => false);
    c.stores.sidewinder = 2;
    c.rand = () => rand;
    const b = w.bridges![3];
    const h = createFlyingHeli(b.x, b.z + 4000, 0, 40);
    h.agl = 40;
    return { c, h, r: due() };
  }
  beforeAll(() => setRegion('europe'));

  it('goes for the bridge our attack needs half the time, the base otherwise', () => {
    const a = bridgeSetup(0.1);
    expect(raidBridge(a.c, w, a.h.x, a.h.z)).toBe(3);
    const n = stepRaid(a.r, a.c, w, a.h, 1, STEP);
    expect(a.r).toMatchObject({ state: 'on', bridge: 3, base: -1, tx: w.bridges![3].x, tz: w.bridges![3].z });
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. 2 HINDS INBOUND TO THE BRIDGE NEAR BERGHEIM\. ETA \d+ MINUTES?\. INS SET$/);
    expect(raidEta(a.r, a.c, w)).toBeGreaterThan(a.r.clock - 10);
    expect(raidEta(a.r, a.c, w)).toBeLessThan(a.r.clock + 10);
    expect(raidPlace(a.r)).toBe('the bridge near BERGHEIM');

    const b = bridgeSetup(0.9);
    stepRaid(b.r, b.c, w, b.h, 1, STEP);
    expect(b.r.bridge).toBe(-1);
    expect(b.r.base).toBeGreaterThanOrEqual(0);

    // no attack over it: never the bridge
    const d = bridgeSetup(0.1);
    w.war!.plan = { enemy: null, ours: null };
    expect(raidBridge(d.c, w, d.h.x, d.h.z)).toBe(-1);
    setBridges(w, undefined);
  });

  it('rocket runs over it drop its middle span in about 3 minutes; HQ speaks for it', () => {
    const { c, h, r } = bridgeSetup(0.1);
    start2(r, c, h);
    const b = w.bridges![3];
    const u = c.units[r.ids[0]];
    u.x = b.x + 800;
    u.z = b.z;
    c.units[r.ids[1]].alive = false;
    let t = 0;
    const radio: string[] = [];
    while (r.state === 'on' && t < 3000) {
      radio.push(...stepRaid(r, c, w, h, 1, 0.5).radio);
      t += 0.5;
    }
    expect(r.state).toBe('lost');
    // one raider: twice the time
    expect(t).toBeGreaterThan(1.5 * BRIDGE_HOLD);
    expect(t).toBeLessThan(2.5 * BRIDGE_HOLD);
    expect(b.fallen).toHaveLength(1);
    expect(radio).toContain('HQ: HINDS OVER THE BRIDGE NEAR BERGHEIM');
    expect(radio).toContain('HQ: THE BRIDGE NEAR BERGHEIM IS TAKING HITS. HURRY');
    expect(radio).toContain('HQ: HINDS DROPPED THE BRIDGE NEAR BERGHEIM. OUR ATTACK MUST CROSS WITHOUT IT');
    // no base lost, no Vulcan touched
    expect(c.units.filter((v) => v.base !== undefined).every((v) => v.alive)).toBe(true);
    expect(c.friendlyKills).toBe(0);
    expect(u.air!.mode).toBe('return');
    expect(baseOut(r, 0)).toBe(false);
    setBridges(w, undefined);
  });

  it('beaten: both raiders down and the bridge stands', () => {
    const { c, h, r } = bridgeSetup(0.1);
    start2(r, c, h);
    for (const id of r.ids) killUnit(c, c.units[id]);
    const n = stepRaid(r, c, w, h, 1, STEP);
    expect(r.state).toBe('beaten');
    expect(r.clean).toBe(true);
    expect(n.radio).toEqual(['HQ: HINDS DOWN. THE BRIDGE NEAR BERGHEIM STANDS. GOOD SHOOTING']);
    expect(w.bridges![3].fallen ?? []).toEqual([]);
    setBridges(w, undefined);
  });

  it('moot if the bridge falls some other way first: they go home', () => {
    const { c, h, r } = bridgeSetup(0.1);
    start2(r, c, h);
    expect(dropSpan(w, 3, 0)).toBe(true);
    const n = stepRaid(r, c, w, h, 1, STEP);
    expect(r.state).toBe('moot');
    expect(n.ins).toBe('restore');
    for (const id of r.ids) expect(c.units[id].air!.mode).toBe('return');
    setBridges(w, undefined);
  });

  it('goes on while you are on the ground, and the bridge falls', () => {
    const { c, h, r } = bridgeSetup(0.1);
    start2(r, c, h);
    raidPass(r, c, w, 60);
    expect(r.state).toBe('on');
    raidPass(r, c, w, 20 * 60);
    expect(r.state).toBe('lost');
    expect(w.bridges![3].fallen).toHaveLength(1);
    setBridges(w, undefined);
  });

  function start2(r: Raid, c: Combat, h: Heli) {
    stepRaid(r, c, w, h, 1, STEP);
    expect(r.state).toBe('on');
    expect(r.bridge).toBe(3);
  }
});
