import { beforeAll, describe, expect, it } from 'vitest';
import { HIP_AGL, UNLOAD } from './airmobile';
import { createCombat, killUnit, type Combat } from './combat';
import { FLASH_QUIET } from './flash';
import { createFlyingHeli, type Heli } from './flight';
import { objectiveDone } from './mission';
import { RAID_FAR, RAID_NEAR, raidClock } from './raid';
import { setRegion } from './region';
import { generateWorld, HALF, terrainHeight, type World } from './terrain';
import {
  carriersFor, createSupply, stepSupply, SUPPLY_HIPS, SUPPLY_LOSSES, SUPPLY_TRUCKS, supplyPass, supplyPlace, type Carrier, type Supply,
} from './supply';
import { applyWar, newWar } from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  applyWar(world, newWar(world, 0));
});

const STEP = 0.1;

/** Armed for one kind of carrier only. */
function arm(c: Combat, carrier: Carrier) {
  c.stores.cannon = 0;
  c.stores.sidewinder = carrier === 'hips' ? 2 : 0;
  c.stores.rockets = carrier === 'trucks' ? 19 : 0;
}

/** The dead of a group that can come back. */
const dead = (c: Combat, g: number) => c.units.filter((u) => u.group === g && u.enemy && !u.alive && !u.air && !u.post && !u.umbrella && !u.convoy);

/** A combat with one group hit `losses` times, and the helicopter somewhere a supply run to it can be called from. */
function setup(carrier: Carrier, losses = SUPPLY_LOSSES): { c: Combat; h: Heli; g: number } {
  for (const g of new Set(createCombat(world, 7).units.filter((u) => u.enemy && !u.air && !u.post).map((u) => u.group))) {
    const c = createCombat(world, 7);
    arm(c, carrier);
    const ground = c.units.filter((u) => u.group === g && u.enemy && !u.air && !u.post && !u.umbrella);
    if (ground.length < 4) continue;
    for (const u of ground.slice(0, losses)) killUnit(c, u);
    for (let x = -HALF + 2000; x < HALF; x += 1500) {
      for (let z = HALF - 2000; z > -HALF; z -= 1500) {
        const p = supplyPlace(c, world, x, z);
        if (p?.to !== g) continue;
        const h = createFlyingHeli(x, z, 0, 40);
        h.agl = 40;
        return { c, h, g };
      }
    }
  }
  throw new Error('nowhere to call it from');
}

function due(): Supply {
  return { ...createSupply(1, true), dueAir: 0, retryAir: 0, quiet: FLASH_QUIET };
}

function start(v: Supply, c: Combat, h: Heli) {
  const n = stepSupply(v, c, world, h, 1, STEP);
  expect(v.state).toBe('on');
  return n;
}

function run(v: Supply, c: Combat, h: Heli, seconds: number, until: () => boolean = () => false): { radio: string[]; t: number } {
  const radio: string[] = [];
  let t = 0;
  for (; t < seconds && !until(); t += STEP) radio.push(...stepSupply(v, c, world, h, 1, STEP).radio);
  return { radio, t };
}

describe('flash traffic: the supply run', () => {
  it('only for a group with two or more of its units destroyed, by you or the wingman', () => {
    const { c, h, g } = setup('trucks');
    const back = dead(c, g)[0];
    back.alive = true;
    expect(supplyPlace(c, world, h.x, h.z)?.to).not.toBe(g);
    back.alive = false;
    back.killer = 'wing';
    expect(supplyPlace(c, world, h.x, h.z)?.to).toBe(g);
    // the ground fight's kills are not yours
    back.killer = 'troops';
    expect(supplyPlace(c, world, h.x, h.z)?.to).not.toBe(g);
  });

  it('picks a hit group in reach, not yet beaten', () => {
    const { c, h, g } = setup('hips');
    const p = supplyPlace(c, world, h.x, h.z)!;
    expect(p.to).toBe(g);
    const d = Math.hypot(p.at[0] - h.x, p.at[1] - h.z);
    expect(d).toBeGreaterThanOrEqual(RAID_NEAR);
    expect(d).toBeLessThanOrEqual(RAID_FAR);
    expect(objectiveDone(c, g)).toBe(false);
    expect(p.clock).toBeCloseTo(raidClock(d), 6);
  });

  it('Hips only where the enemy has helicopters, and only what you are armed for', () => {
    const c = createCombat(world, 7);
    arm(c, 'hips');
    expect(carriersFor(c)).toEqual(['hips']);
    arm(c, 'trucks');
    expect(carriersFor(c)).toEqual(['trucks']);
    c.stores.rockets = 0;
    expect(carriersFor(c)).toEqual([]);
    c.stores.cannon = 300;
    setRegion('seasia');
    expect(carriersFor(c)).toEqual(['trucks']);
    setRegion('europe');
    expect(carriersFor(c)).toEqual(['hips', 'trucks']);
  });

  it('Hips: called, the INS on the group; they touch down on the clock and bring the dead back', () => {
    const { c, h, g } = setup('hips', 3);
    const v = due();
    const n = start(v, c, h);
    expect(v.carrier).toBe('hips');
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. 2 HIPS FLYING SUPPLIES TO THE .+ YOU HIT AT \d\d-\d\d\. \d+ O'CLOCK \d+ KM\. INS SET$/);
    expect(n.ins).toEqual(v.at);
    expect(v.ids.map((id) => c.units[id].kind)).toEqual(Array(SUPPLY_HIPS).fill('hip'));
    expect(v.quota).toBe(Math.ceil(3 / SUPPLY_HIPS));
    const down = run(v, c, h, v.clock * 2, () => v.hips.every((f) => f.leg === 'down'));
    expect(down.t).toBeGreaterThan(v.clock * 0.98);
    expect(down.t).toBeLessThan(v.clock * 1.02);
    expect(down.radio).toContain(`HQ: SUPPLIES 1 MINUTE FROM ${v.grid}`);
    const out = run(v, c, h, UNLOAD + 1);
    expect(v.state).toBe('delivered');
    expect(v.back).toBe(3);
    expect(dead(c, g)).toEqual([]);
    expect(out.radio.at(-1)).toBe(`HQ: SUPPLIES DELIVERED. 3 OF THE ${v.label} BACK IN ACTION`);
    run(v, c, h, v.clock * 1.2);
    expect(v.hips.every((f) => f.leg === 'home')).toBe(true);
  });

  it('trucks: down the road on the clock, every one that arrives brings its share', () => {
    const { c, h, g } = setup('trucks', 3);
    const v = due();
    const n = start(v, c, h);
    expect(v.carrier).toBe('trucks');
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. SUPPLY TRUCKS HEADING FOR THE .+ YOU HIT AT \d\d-\d\d\./);
    expect(v.ids).toHaveLength(SUPPLY_TRUCKS);
    // one truck lost on the way: two of the three shares
    killUnit(c, c.units[v.ids[2]]);
    const { t } = run(v, c, h, v.clock * 2, () => v.state !== 'on');
    expect(t).toBeGreaterThan(v.clock * 0.98);
    expect(t).toBeLessThan(v.clock * 1.02);
    expect(v.state).toBe('delivered');
    expect(v.back).toBe(2);
    expect(dead(c, g)).toHaveLength(1);
  });

  it('every carrier destroyed first: beaten, and the dead stay dead', () => {
    const { c, h, g } = setup('hips');
    const v = due();
    start(v, c, h);
    for (const id of v.ids) killUnit(c, c.units[id]);
    const friendly = c.friendlyKills;
    const { radio } = run(v, c, h, 2);
    expect(v.state).toBe('beaten');
    expect(radio).toEqual(['HQ: SUPPLY RUN STOPPED. GOOD WORK']);
    expect(dead(c, g)).toHaveLength(SUPPLY_LOSSES);
    expect(c.friendlyKills).toBe(friendly);
  });

  it('the group beaten before they arrive: beaten, nothing to bring back', () => {
    const { c, h, g } = setup('trucks');
    const v = due();
    start(v, c, h);
    for (const u of c.units.filter((u) => u.group === g && u.alive && !u.air)) killUnit(c, u);
    run(v, c, h, 2);
    expect(v.state).toBe('beaten');
    expect(v.back).toBe(0);
  });

  it('from the map\'s edge or the road\'s start, they load up first and still arrive on the clock', () => {
    const { c, h } = setup('hips');
    const p = supplyPlace(c, world, h.x, h.z)!;
    expect(p.hipWait).toBeGreaterThanOrEqual(0);
    expect(p.truckWait).toBeGreaterThanOrEqual(0);
    expect(Math.max(Math.abs(p.hipFrom[0]), Math.abs(p.hipFrom[1]))).toBeLessThanOrEqual(HALF);
    // a Hip loading sits on the ground, then climbs out
    const v = due();
    start(v, c, h);
    v.wait = 20;
    const u = c.units[v.ids[0]];
    u.y = terrainHeight(world, u.x, u.z);
    u.air!.mode = 'wait';
    v.hips.forEach((f) => (f.fromGround = true));
    run(v, c, h, 10);
    expect(u.y).toBeCloseTo(terrainHeight(world, u.x, u.z), 3);
    expect(u.air!.mode).toBe('wait');
    run(v, c, h, 15);
    expect(u.air!.mode).toBe('lift');
    expect(u.y - terrainHeight(world, u.x, u.z)).toBeGreaterThan(0);
    expect(u.y - terrainHeight(world, u.x, u.z)).toBeLessThan(HIP_AGL);
  });

  it('on the ground meanwhile: they deliver', () => {
    const { c, h, g } = setup('hips');
    const v = due();
    start(v, c, h);
    const n = supplyPass(v, c, world, v.clock + UNLOAD + 30);
    expect(v.state).toBe('delivered');
    expect(n.ins).toBe('restore');
    expect(dead(c, g)).toEqual([]);
  });
});
