import { beforeAll, describe, expect, it } from 'vitest';
import {
  airmobilePass, createAirmobile, DESCENT, flyLeg, HIP_AGL, HIP_SPEED, HIPS, landingZone, LZ_CLEAR, stepAirmobile, TROOPS_PER_HIP, UNLOAD, type Airmobile, type HipFlight,
} from './airmobile';
import { createCombat, killUnit, type Combat } from './combat';
import { stepEnemies } from './enemy';
import { FLASH_QUIET } from './flash';
import { createFlyingHeli, type Heli } from './flight';
import { CRUISE, RAID_FAR, RAID_NEAR, raidClock } from './raid';
import { setRegion } from './region';
import { generateWorld, HALF, makeHill, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit } from './units';
import { applyWar, newWar, zoneAt } from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  applyWar(world, newWar(world, 0));
});

const STEP = 0.1;

/** A combat with only our side, and the helicopter somewhere a drop can be called from. */
function setup(): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.units.forEach((u) => {
    if (u.enemy) u.alive = false;
  });
  for (let x = -HALF + 2000; x < HALF; x += 1500) {
    for (let z = -HALF + 2000; z < HALF; z += 1500) {
      if (!landingZone(c, world, x, z)) continue;
      const h = createFlyingHeli(x, z, 0, 40);
      h.agl = 40;
      return { c, h };
    }
  }
  throw new Error('nowhere to call it from');
}

function due(): Airmobile {
  return { ...createAirmobile(1, true), dueAir: 0, retryAir: 0, quiet: FLASH_QUIET };
}

function start(m: Airmobile, c: Combat, h: Heli) {
  const n = stepAirmobile(m, c, world, h, 1, STEP);
  expect(m.state).toBe('on');
  return n;
}

/** `seconds` of the drop, the radio said. Stops early once `until` holds. */
function run(m: Airmobile, c: Combat, h: Heli, seconds: number, until: () => boolean = () => false): { radio: string[]; t: number } {
  const radio: string[] = [];
  let t = 0;
  for (; t < seconds && !until(); t += STEP) radio.push(...stepAirmobile(m, c, world, h, 1, STEP).radio);
  return { radio, t };
}

describe('flash traffic: the airmobile drop', () => {
  it('a Hip climbs a steep ridge in good time instead of jumping up it, and sinks onto the LZ', () => {
    const w: World = { ...generateWorld(1986), hills: [], grid: new Map() };
    // a 250 m ridge with 40 degree sides square across its way, 2 km short of the LZ
    const hill = makeHill(0, -2000, 250, 300, 4, 0, 1, 0);
    w.hills.push(hill);
    for (let ix = -2; ix <= 2; ix++) for (let iz = -7; iz <= 1; iz++) w.grid.set(ix * 10007 + iz, [hill]);
    expect(terrainHeight(w, 0, -2000)).toBeGreaterThan(200);
    const u: Unit = { id: 0, kind: 'hip', x: 0, y: HIP_AGL, z: 0, heading: Math.PI, hp: UNIT_TYPES.hip.hp, alive: true, enemy: true, group: 0,
      air: { vx: 0, vy: 0, vz: 0, mode: 'lift', modeTime: 0, gunCool: 0, falling: false } };
    const f: HipFlight = { id: 0, from: [0, 0], to: [0, -4000], s: 0, ground: 0, leg: 'in' };
    const dt = 1 / 60;
    let t = 0, fastest = 0, lowest = Infinity, last = 0;
    for (; t < 200; t += dt) {
      const y = u.y;
      if (flyLeg(u, f, w, dt)) break;
      fastest = Math.max(fastest, (u.y - y) / dt);
      last = u.y - terrainHeight(w, u.x, u.z);
      if (f.s < 4000 - DESCENT) lowest = Math.min(lowest, last);
    }
    expect(t).toBeCloseTo(4000 / HIP_SPEED, 0); // on time: HQ's calls go by its speed
    expect(fastest).toBeLessThan(16);
    expect(lowest).toBeGreaterThan(5);
    expect(last).toBeLessThan(1); // down onto the LZ, not dropped onto it
  });

  it('needs the zones of a war', () => {
    const c = createCombat(world, 7);
    const saved = world.war;
    world.war = undefined;
    expect(landingZone(c, world, 0, 0)).toBeNull();
    world.war = saved;
  });

  it('picks an LZ in our ground clear of our troops, the Hips starting in the enemy ground on the map', () => {
    const { c, h } = setup();
    const p = landingZone(c, world, h.x, h.z)!;
    const war = world.war!;
    expect(war.zones[zoneAt(war.layout, ...p.lz)].owner).toBe('us');
    expect(war.zones[zoneAt(war.layout, ...p.from)].owner).not.toBe('us');
    expect(c.units.filter((u) => u.alive && u.troop).every((u) => Math.hypot(u.x - p.lz[0], u.z - p.lz[1]) >= LZ_CLEAR)).toBe(true);
    const d = Math.hypot(p.lz[0] - h.x, p.lz[1] - h.z);
    expect(d).toBeGreaterThanOrEqual(RAID_NEAR);
    expect(d).toBeLessThanOrEqual(RAID_FAR);
    // the raid's clock, or shorter from the map's edge, still in time
    expect(p.clock).toBeLessThanOrEqual(raidClock(d) + 1e-6);
    expect(p.clock).toBeGreaterThanOrEqual((1.2 * d) / CRUISE + 60);
    expect(Math.hypot(p.from[0] - p.lz[0], p.from[1] - p.lz[1])).toBeCloseTo(HIP_SPEED * p.clock, 3);
    expect(Math.max(Math.abs(p.from[0]), Math.abs(p.from[1]))).toBeLessThanOrEqual(HALF);
  });

  it('is not called without Sidewinders or the gun', () => {
    const { c, h } = setup();
    c.stores.sidewinder = 0;
    c.stores.cannon = 0;
    const m = due();
    stepAirmobile(m, c, world, h, 1, STEP);
    expect(m.state).toBe('pending');
    c.stores.cannon = 300;
    m.retryAir = 0;
    start(m, c, h);
  });

  it('calls it, sets the INS on the LZ and sends two Hips low', () => {
    const { c, h } = setup();
    const m = due();
    const n = start(m, c, h);
    expect(n.radio[0]).toMatch(/^HQ: FLASH\. 2 HIPS( AND A HIND)? INBOUND TO AN LZ NEAR .+\. \d+ O'CLOCK \d+ KM\. INS SET$/);
    expect(n.ins).toEqual(m.lz);
    expect(m.hips).toHaveLength(HIPS);
    for (const f of m.hips) {
      const u = c.units[f.id];
      expect(u.kind).toBe('hip');
      expect(u.enemy && u.convoy && u.air?.mode === 'lift').toBe(true);
      expect(u.y - terrainHeight(world, u.x, u.z)).toBeCloseTo(HIP_AGL, 3);
    }
    // a Hind with them or not: never counted as a Hip
    if (m.escort >= 0) expect(c.units[m.escort].kind).toBe('hind');
  });

  it('left alone, they touch down on the clock and unload; then fly home and wait there', () => {
    const { c, h } = setup();
    const m = due();
    start(m, c, h);
    const down = run(m, c, h, m.clock * 2, () => m.hips.every((f) => f.leg === 'down'));
    expect(down.t).toBeGreaterThan(m.clock * 0.98);
    expect(down.t).toBeLessThan(m.clock * 1.02);
    expect(down.radio).toContain('HQ: HIPS 2 MINUTES FROM THE LZ');
    expect(down.radio).toContain('HQ: HIPS 1 MINUTE FROM THE LZ');
    for (const f of m.hips) expect(Math.hypot(c.units[f.id].x - m.lz[0], c.units[f.id].z - m.lz[1])).toBeLessThan(100);
    expect(m.troops).toEqual([]);
    const out = run(m, c, h, UNLOAD + 1);
    expect(m.state).toBe('landed');
    expect(m.landed).toBe(HIPS);
    expect(out.radio).toContain(`HQ: ENEMY TROOPS ON THE GROUND NEAR ${m.name}`);
    expect(m.troops).toHaveLength(HIPS * TROOPS_PER_HIP);
    expect(m.troops.every((id) => c.units[id].kind === 'infantry' && c.units[id].alive && Math.hypot(c.units[id].x - m.lz[0], c.units[id].z - m.lz[1]) < 200)).toBe(true);
    run(m, c, h, m.clock * 1.2);
    for (const f of m.hips) {
      const u = c.units[f.id];
      expect(f.leg).toBe('home');
      expect(u.air!.mode).toBe('wait');
      expect(u.y).toBeCloseTo(terrainHeight(world, u.x, u.z), 3);
    }
  });

  it('comes down over the last stretch', () => {
    const { c, h } = setup();
    const m = due();
    start(m, c, h);
    const f = m.hips[0];
    const len = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]);
    run(m, c, h, m.clock, () => len - f.s <= DESCENT / 2);
    const u = c.units[f.id];
    expect(u.y - terrainHeight(world, u.x, u.z)).toBeCloseTo(HIP_AGL / 2, 0);
  });

  it('both shot down before they unload: beaten; one gets through: landed with its troops', () => {
    for (const get of [0, 1]) {
      const { c, h } = setup();
      const m = due();
      start(m, c, h);
      const friendly = c.friendlyKills;
      for (const f of m.hips.slice(get)) killUnit(c, c.units[f.id]);
      const { radio } = run(m, c, h, m.clock + UNLOAD + 5);
      expect(c.friendlyKills).toBe(friendly);
      if (get === 0) {
        expect(m.state).toBe('beaten');
        expect(radio).toContain('HQ: HIPS DOWN. AIR ASSAULT STOPPED');
        expect(m.troops).toEqual([]);
      } else {
        expect(m.state).toBe('landed');
        expect(m.landed).toBe(1);
        expect(m.troops).toHaveLength(TROOPS_PER_HIP);
      }
    }
  });

  it('a Hip destroyed on the LZ before its troops are out takes them with it', () => {
    const { c, h } = setup();
    const m = due();
    start(m, c, h);
    run(m, c, h, m.clock * 2, () => m.hips.every((f) => f.leg === 'down'));
    for (const f of m.hips) killUnit(c, c.units[f.id]);
    run(m, c, h, UNLOAD + 2);
    expect(m.state).toBe('beaten');
    expect(m.troops).toEqual([]);
  });

  it('the Hind logic leaves a live Hip alone, and a shot-down one falls', () => {
    const { c, h } = setup();
    const m = due();
    start(m, c, h);
    const u = c.units[m.hips[0].id];
    const at = [u.x, u.y, u.z];
    stepEnemies(c, h, world, STEP);
    expect([u.x, u.y, u.z]).toEqual(at);
    u.air!.vx = 30;
    killUnit(c, u);
    for (let t = 0; t < 10 && u.air!.falling; t += STEP) stepEnemies(c, h, world, STEP);
    expect(u.air!.falling).toBe(false);
    expect(u.y).toBeCloseTo(terrainHeight(world, u.x, u.z), 3);
  });

  it('on the ground meanwhile: they land and unload', () => {
    const { c, h } = setup();
    const m = due();
    start(m, c, h);
    const n = airmobilePass(m, c, world, m.clock + UNLOAD + 30);
    expect(m.state).toBe('landed');
    expect(n.radio).toEqual([`HQ: ENEMY TROOPS ON THE GROUND NEAR ${m.name}`]);
    expect(n.ins).toBe('restore');
    expect(m.troops).toHaveLength(HIPS * TROOPS_PER_HIP);
  });
});
