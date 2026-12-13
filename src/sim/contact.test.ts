import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, killUnit, type Combat } from './combat';
import {
  CONTACT_KINDS, contactPass, contactPlace, createContact, OUT_MAX, OUT_MIN, POSITION_MIN, stepContact, type Contact,
} from './contact';
import { FLASH_QUIET } from './flash';
import { createFlyingHeli, type Heli } from './flight';
import { RAID_FAR, RAID_NEAR, raidClock } from './raid';
import { REGION, setRegion, type RegionId } from './region';
import { generateWorld, HALF, type World } from './terrain';
import { stepTroops, troopChange } from './troops';
import { applyWar, newWar, zoneAt } from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  applyWar(world, newWar(world, 0));
});

const STEP = 0.1;

/** A combat with only our side (Vulcans, positions, battery), and the helicopter somewhere a call can come from. */
function setup(w = world, seed = 7, skip = 0): { c: Combat; h: Heli } {
  const c = createCombat(w, seed);
  c.units.forEach((u) => {
    if (u.enemy) u.alive = false;
  });
  c.stores.hellfire = 8;
  for (let x = -HALF + 2000; x < HALF; x += 1500) {
    for (let z = -HALF + 2000; z < HALF; z += 1500) {
      if (!contactPlace(c, w, x, z) || skip-- > 0) continue;
      const h = createFlyingHeli(x, z, 0, 40);
      h.agl = 40;
      return { c, h };
    }
  }
  throw new Error('nowhere to call it from');
}

function due(seed = 1): Contact {
  return { ...createContact(seed, true), dueAir: 0, retryAir: 0, quiet: FLASH_QUIET };
}

function start(k: Contact, c: Combat, h: Heli, w = world) {
  const n = stepContact(k, c, w, h, 1, STEP);
  expect(k.state).toBe('on');
  return n;
}

/** The ground fight and the flash for `seconds`, the helicopter far off; the radio said. */
function run(k: Contact, c: Combat, h: Heli, seconds: number, w = world): string[] {
  const radio: string[] = [];
  const far = createFlyingHeli(1e6, 1e6, 0, 40);
  far.agl = 40;
  for (let t = 0; t < seconds && k.state === 'on'; t += STEP) {
    stepTroops(c, w, far, STEP);
    radio.push(...c.troops.radio.splice(0), ...stepContact(k, c, w, h, 1, STEP).radio);
  }
  return radio;
}

/** The position's units, standing or not. */
const position = (k: Contact, c: Combat) => c.units.filter((u) => u.group === k.position && u.troop);

describe('flash traffic: troops in contact', () => {
  it('needs the zones of a war, and our positions', () => {
    const c = createCombat(world, 7);
    const saved = world.war;
    world.war = undefined;
    expect(contactPlace(c, world, 0, 0)).toBeNull();
    world.war = saved;
  });

  it('picks a position in reach, the attack forming up in the enemy ground in front of it', () => {
    const { c, h } = setup();
    const p = contactPlace(c, world, h.x, h.z)!;
    const d = Math.hypot(p.x - h.x, p.z - h.z);
    expect(d).toBeGreaterThanOrEqual(RAID_NEAR);
    expect(d).toBeLessThanOrEqual(RAID_FAR);
    expect(p.clock).toBeCloseTo(raidClock(d), 6);
    const out = Math.hypot(p.from[0] - p.x, p.from[1] - p.z);
    expect(out).toBeGreaterThanOrEqual(OUT_MIN - 1);
    expect(out).toBeLessThanOrEqual(OUT_MAX + 1);
    const war = world.war!;
    expect(war.zones[zoneAt(war.layout, ...p.from)].owner).not.toBe('us');
    expect(c.units.filter((u) => u.alive && u.group === p.position && u.troop?.role === 'hold').length).toBeGreaterThanOrEqual(POSITION_MIN);
  });

  it('is not called while the mission\'s own attack is on, or without Hellfires or rockets', () => {
    const { c, h } = setup();
    c.stores.hellfire = 0;
    c.stores.rockets = 0;
    const k = due();
    stepContact(k, c, world, h, 1, STEP);
    expect(k.state).toBe('pending');
    c.stores.rockets = 19;
    c.troops.assault = { group: 99, ids: [], from: [], to: [], speed: 5, state: 'wait', startAt: 90, x: 0, z: 0, callsign: 'SABRE', dest: '' };
    expect(contactPlace(c, world, h.x, h.z)).toBeNull();
    c.troops.assault = null;
    // HQ tries again 30 s on
    k.retryAir = 0;
    start(k, c, h);
  });

  it('calls it, sets the INS on the position and sends the armour at it', () => {
    const { c, h } = setup();
    const k = due();
    const n = start(k, c, h);
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. TROOPS IN CONTACT (ON|AT) .+\. ENEMY ARMOR ATTACKING\. \d+ O'CLOCK \d+ KM\. INS SET$/);
    expect(n.ins).toEqual(k.at);
    expect(k.ids).toHaveLength(CONTACT_KINDS[REGION.id].length);
    expect(k.ids.map((id) => c.units[id].kind)).toEqual(CONTACT_KINDS[REGION.id]);
    expect(k.ids.every((id) => c.units[id].enemy && c.units[id].convoy && c.units[id].group === k.group)).toBe(true);
    expect(c.troops.assault?.group).toBe(k.group);
    expect(c.troops.assault?.state).toBe('move');
  });

  it('left alone and unhurt, it reaches the position when the clock runs out and cuts it down', () => {
    const { c, h } = setup();
    const k = due();
    start(k, c, h);
    // no fighting: only the drive
    c.troops.tick = 1e9;
    const friendly = c.friendlyKills;
    const radio = run(k, c, h, k.clock * 1.5);
    expect(k.state).toBe('overrun');
    expect(radio).toContain(`${k.callsign}: ENEMY ARMOR 2 MINUTES OUT. WE NEED YOU`);
    expect(radio).toContain(`${k.callsign}: ENEMY ARMOR 1 MINUTE OUT. WE NEED YOU`);
    expect(radio.at(-1)).toBe(`HQ: WE'VE LOST ${k.callsign} ${k.on}`);
    expect(position(k, c).every((u) => !u.alive && u.killer === 'troops')).toBe(true);
    expect(c.friendlyKills).toBe(friendly);
    expect(c.troops.assault).toBeNull();
    // the war takes what the position stood for
    const change = troopChange(c, world.war!).find((e) => e.zone === position(k, c)[0].troop!.zone);
    expect(change!.change).toBeLessThan(0);
  });

  it('arrives on the clock', () => {
    const { c, h } = setup();
    const k = due();
    start(k, c, h);
    c.troops.tick = 1e9;
    let t = 0;
    const far = createFlyingHeli(1e6, 1e6, 0, 40);
    while (k.state === 'on' && t < 1000) {
      stepTroops(c, world, far, STEP);
      stepContact(k, c, world, h, 1, STEP);
      t += STEP;
    }
    expect(t).toBeGreaterThan(k.clock * 0.95);
    expect(t).toBeLessThan(k.clock * 1.05);
  });

  it('half of them destroyed by you: beaten; by the position alone: held', () => {
    for (const by of [undefined, 'troops'] as const) {
      const { c, h } = setup();
      const k = due();
      start(k, c, h);
      for (const id of k.ids.slice(0, Math.ceil(k.ids.length / 2))) killUnit(c, c.units[id], by);
      const radio = run(k, c, h, 2);
      expect(k.state).toBe(by ? 'held' : 'beaten');
      expect(radio.at(-1)).toBe(by ? `HQ: ${k.callsign} HELD ON THEIR OWN` : `HQ: ATTACK ON ${k.callsign} BEATEN OFF. GOOD WORK`);
      expect(position(k, c).some((u) => u.alive)).toBe(true);
    }
  });

  it('on the ground meanwhile: the attackers drive on, and overrun the position if the time runs out', () => {
    const { c, h } = setup();
    const k = due();
    start(k, c, h);
    const lead = c.units[k.ids[0]];
    const d0 = Math.hypot(lead.x - k.at[0], lead.z - k.at[1]);
    expect(contactPass(k, c, world, 30).radio).toEqual([]);
    expect(Math.hypot(lead.x - k.at[0], lead.z - k.at[1])).toBeLessThan(d0 - 100);
    const n = contactPass(k, c, world, 20 * 60);
    expect(k.state).toBe('overrun');
    expect(n.radio).toEqual([`${k.callsign}: WE'RE BEING OVERRUN`, `HQ: WE'VE LOST ${k.callsign} ${k.on}`]);
    expect(n.ins).toBe('restore');
  });

  it('left alone in a real fight, the position mostly falls', () => {
    let overrun = 0, n = 0;
    for (const [region, seed] of [['europe', 3], ['europe', 11], ['seasia', 3], ['seasia', 11], ['mideast', 5], ['camerica', 5]] as [RegionId, number][]) {
      setRegion(region);
      const w = generateWorld(1986, 'classic');
      applyWar(w, newWar(w, 0));
      for (const skip of [0, 7]) {
        const { c, h } = setup(w, seed, skip);
        const k = due(seed);
        start(k, c, h, w);
        run(k, c, h, 900, w);
        expect(['overrun', 'held']).toContain(k.state);
        n++;
        if (k.state === 'overrun') overrun++;
      }
    }
    setRegion('europe');
    expect(overrun / n).toBeGreaterThanOrEqual(0.6);
  });
});
