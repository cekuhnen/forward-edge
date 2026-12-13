import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { COLUMN_SPEED, createDigIn, digInPass, digInPlace, stepDigIn, type DigIn } from './digin';
import { FLASH_GIVE_UP, FLASH_QUIET } from './flash';
import { createFlyingHeli, type Heli } from './flight';
import { RAID_FAR, RAID_NEAR } from './raid';
import { setRegion } from './region';
import { generateWorld, HALF, type World } from './terrain';
import { UNIT_TYPES } from './units';
import { applyWar, DUG_IN, frontZones, newWar, settleWar, zoneAt, zoneLayout, type War } from './war';

let world: World;
let war: War;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  war = newWar(world, 0);
  applyWar(world, war);
});

const STEP = 1 / 30;

/** A combat with only our Vulcans and the helicopter 4 km south of a front zone that qualifies. */
function setup(): { c: Combat; h: Heli; zone: number } {
  const c = createCombat(world, 7);
  c.units = c.units.filter((u) => !u.enemy).map((u, id) => ({ ...u, id }));
  c.threats = c.threats.slice(0, c.units.length);
  c.los = c.units.map(() => false);
  c.stores.rockets = 19;
  const { layout } = world.war!;
  for (const id of frontZones(world.war!)) {
    const z = layout.zones[id];
    for (const dz of [4000, 3000, 5000, -4000]) {
      const x = z.x, hz = Math.max(-HALF + 200, Math.min(HALF - 200, z.z + dz));
      const p = digInPlace(c, world, x, hz);
      if (p && p.zone === id) {
        const h = createFlyingHeli(x, hz, 0, 40);
        h.agl = 40;
        return { c, h, zone: id };
      }
    }
  }
  throw new Error('no zone to dig in');
}

/** A dig-in race that is due now. */
function due(): DigIn {
  return { ...createDigIn(1, true), dueAir: 0, retryAir: 0, quiet: FLASH_QUIET };
}

function start(d: DigIn, c: Combat, h: Heli) {
  const n = stepDigIn(d, c, world, h, 1, STEP);
  expect(d.state).toBe('on');
  return n;
}

/** Drive the column on until it is no longer racing, or `limit` seconds. */
function run(d: DigIn, c: Combat, h: Heli, limit = 2000): string[] {
  const radio: string[] = [];
  for (let t = 0; t < limit && d.state === 'on'; t += 0.5) radio.push(...stepDigIn(d, c, world, h, 1, 0.5).radio);
  return radio;
}

describe('flash traffic: the dig-in race', () => {
  it('needs the zones of a war', () => {
    const c = createCombat(world, 7);
    const saved = world.war;
    world.war = undefined;
    expect(digInPlace(c, world, 0, 0)).toBeNull();
    world.war = saved;
  });

  it('picks a zone in the contested band, in reach, with the column timed to the clock', () => {
    const { c, h, zone } = setup();
    const p = digInPlace(c, world, h.x, h.z)!;
    const { layout } = world.war!;
    expect(frontZones(world.war!)).toContain(zone);
    expect(layout.zones[zone].kind).not.toBe('base');
    expect(zone).not.toBe(layout.hq);
    const d = Math.hypot(layout.zones[zone].x - h.x, layout.zones[zone].z - h.z);
    expect(d).toBeGreaterThanOrEqual(RAID_NEAR);
    expect(d).toBeLessThanOrEqual(RAID_FAR);
    // it arrives when the clock runs out
    expect((p.path.length - p.s) / COLUMN_SPEED).toBeCloseTo(p.clock, 3);
    expect(p.s).toBeGreaterThanOrEqual(0);
  });

  it('waits without rockets or rounds for the gun, never in training or co-op, and gives up in the end', () => {
    const { c, h } = setup();
    const d = due();
    c.stores.rockets = 0;
    c.stores.cannon = 50;
    stepDigIn(d, c, world, h, 1, STEP);
    expect(d.state).toBe('pending');
    c.stores.cannon = 300;
    const t = due();
    stepDigIn(t, c, world, h, 1, STEP, false);
    expect(t.state).toBe('pending');
    d.air = d.dueAir + FLASH_GIVE_UP + 1;
    stepDigIn(d, c, world, h, 1, STEP);
    expect(d.state).toBe('dropped');
  });

  it('sends a BTR and three trucks for the zone, sets the INS and tells you on the radio', () => {
    const { c, h, zone } = setup();
    const before = c.units.length;
    const d = due();
    const n = start(d, c, h);
    const z = world.war!.layout.zones[zone];
    expect(c.units.length).toBe(before + 4);
    expect(d.ids.map((id) => c.units[id].kind)).toEqual(['btr', 'truck', 'truck', 'truck']);
    expect(c.groups[c.units[d.ids[0]].group].label).toBe('COLUMN');
    expect(d.ids.every((id) => c.units[id].convoy)).toBe(true);
    expect(n.ins).toEqual([z.x, z.z]);
    expect(n.radio[0]).toMatch(new RegExp(`^HQ: FLASH\\. ENEMY COLUMN TO DIG IN (ON|AT) ${z.name}\\. \\d+ O'CLOCK \\d+ KM\\. INS SET$`));
  });

  it('drives on at its speed, and halts while a vehicle is off to cover', () => {
    const { c, h } = setup();
    const d = due();
    start(d, c, h);
    const s0 = d.s;
    stepDigIn(d, c, world, h, 1, 10);
    expect(d.s - s0).toBeCloseTo(COLUMN_SPEED * 10);
    c.react.moves.set(d.ids[1], { phase: 'out', tx: 0, tz: 0, homeX: 0, homeZ: 0, homeHeading: 0, wait: 5 });
    const s1 = d.s;
    stepDigIn(d, c, world, h, 1, 10);
    expect(d.s).toBe(s1);
  });

  it('calls the time left at two minutes and one', () => {
    const { c, h } = setup();
    const d = due();
    start(d, c, h);
    const radio = run(d, c, h);
    expect(radio).toContain(`HQ: COLUMN 2 MINUTES FROM ${d.name}`);
    expect(radio).toContain(`HQ: COLUMN 1 MINUTE FROM ${d.name}`);
  });

  it('is beaten when every truck is down, whatever the BTR does', () => {
    const { c, h } = setup();
    const d = due();
    start(d, c, h);
    for (const id of d.ids) if (c.units[id].kind === 'truck') c.units[id].alive = false;
    const n = stepDigIn(d, c, world, h, 1, STEP);
    expect(d.state).toBe('beaten');
    expect(n.radio).toEqual(['HQ: COLUMN STOPPED. GOOD WORK']);
    expect(n.ins).toBe('restore');
  });

  it('digs in with the trucks still running: two infantry each, and a bunker from two', () => {
    const { c, h } = setup();
    const d = due();
    start(d, c, h);
    c.units[d.ids[3]].alive = false;
    const radio = run(d, c, h);
    expect(d.state).toBe('dug');
    expect(radio[radio.length - 1]).toBe(`HQ: ENEMY DUG IN ${d.on}. SHOULDER SAMS`);
    const kinds = d.dug.map((id) => c.units[id].kind).sort();
    expect(kinds).toEqual(['bunker', 'infantry', 'infantry', 'infantry', 'infantry']);
    expect(c.groups[d.group].label).toBe('DUG IN');
    for (const id of d.dug) {
      const u = c.units[id];
      expect(Math.hypot(u.x - d.at[0], u.z - d.at[1])).toBeLessThan(80);
      expect(u.hp).toBe(UNIT_TYPES[u.kind].hp);
    }
    // one truck left: two infantry, no bunker
    const one = setup();
    const e = due();
    start(e, one.c, one.h);
    one.c.units[e.ids[2]].alive = one.c.units[e.ids[3]].alive = false;
    run(e, one.c, one.h);
    expect(e.dug.map((id) => one.c.units[id].kind)).toEqual(['infantry', 'infantry']);
  });

  it('drives on while you are on the ground', () => {
    const { c, h } = setup();
    const d = due();
    start(d, c, h);
    digInPass(d, c, world, 30);
    expect(d.state).toBe('on');
    const n = digInPass(d, c, world, 20 * 60);
    expect(d.state).toBe('dug');
    expect(n.radio[0]).toContain('DUG IN');
  });

  it('makes its zone stronger for the enemy in the war', () => {
    const { c, h } = setup();
    const d = due();
    start(d, c, h);
    const battle = { kills: [], losses: [], objectives: [], strength: 70 };
    const a: War = JSON.parse(JSON.stringify(war)), b: War = JSON.parse(JSON.stringify(war));
    const i = zoneAt(zoneLayout(world), d.at[0], d.at[1]);
    a.zones[i] = { owner: 'contested', us: 6, enemy: 3 };
    b.zones[i] = { owner: 'contested', us: 6, enemy: 3 };
    settleWar(world, a, battle);
    settleWar(world, b, { ...battle, dugIn: [d.at] });
    // without the column we take it (6 >= 1.5 x 3); with it, 6 < 1.5 x 5 and it stays a fight
    expect(a.zones[i].owner).toBe('us');
    expect(b.zones[i].owner).toBe('contested');
    expect(b.zones[i].enemy).toBe(3 + DUG_IN);
  });
});
