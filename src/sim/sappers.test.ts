import { beforeAll, describe, expect, it } from 'vitest';
import { bridgeDown, dropSpan, setBridges } from './bridges';
import { createCombat, type Combat } from './combat';
import { FLASH_QUIET, flashKind } from './flash';
import { createFlyingHeli, type Heli } from './flight';
import { theirEnd } from './mission';
import { setRegion } from './region';
import { CHARGE_TIME, createSappers, sappersBridge, sappersPass, stepSappers, type Sappers } from './sappers';
import { generateWorld, HALF, type World } from './terrain';
import { applyWar, bridgeStates, newWar, type War } from './war';

let world: World;
let war: War;
// the rugged map: ALPHA and BERGHEIM face each other over one bridge, [3]
const ALPHA = 1, BERGHEIM = 4, BRIDGE = 3;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'rugged');
});

/** Our attack from ALPHA on BERGHEIM planned for next turn, every bridge standing. */
function plan(bridges = bridgeStates(world, null)) {
  war = newWar(world, 0);
  war.zones[BERGHEIM] = { owner: 'enemy', us: 0, enemy: 4 };
  war.zones[ALPHA] = { owner: 'us', us: 6, enemy: 0 };
  war.plan = { enemy: null, ours: { from: ALPHA, to: BERGHEIM } };
  war.bridges = bridges;
  applyWar(world, war);
  setBridges(world, war.bridges);
}

const STEP = 1 / 30;

/** A combat with only our own units, and the helicopter 5 km south of the bridge, armed with rockets. */
function setup(): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.units = c.units.filter((u) => !u.enemy).map((u, id) => ({ ...u, id }));
  c.threats = c.threats.slice(0, c.units.length);
  c.los = c.units.map(() => false);
  c.stores.rockets = 19;
  const b = world.bridges![BRIDGE];
  const h = createFlyingHeli(b.x, Math.min(HALF - 200, b.z + 5000), 0, 40);
  h.agl = 40;
  return { c, h };
}

const due = (): Sappers => ({ ...createSappers(1, true), dueAir: 0, retryAir: 0, quiet: FLASH_QUIET });

/** Step on until they are neither driving nor setting charges, or `limit` seconds. */
function run(p: Sappers, c: Combat, h: Heli, limit = 3000): string[] {
  const radio: string[] = [];
  for (let t = 0; t < limit && (p.state === 'on' || p.state === 'charging'); t += 0.5) radio.push(...stepSappers(p, c, world, h, 1, 0.5).radio);
  return radio;
}

describe('flash traffic: sappers at the bridge (PLAN.md 24.5)', () => {
  it('go for the last bridge on the river our attack crosses, and only that', () => {
    plan();
    expect(sappersBridge(world)).toBe(BRIDGE);
    // no attack planned: nothing to stop
    expect(sappersBridge(world, { ...world.war!, plan: { enemy: null, ours: null } })).toBe(-1);
    // the bridge already down: nothing to drop
    plan(bridgeStates(world, null).map((s, i) => (i === BRIDGE ? { state: 'down' as const, turns: 0 } : s)));
    expect(sappersBridge(world)).toBe(-1);
  });

  it('join the flash traffic draw only when there is such a bridge', () => {
    const drawn = (sappers: boolean) => Array.from({ length: 400 }, (_, s) => flashKind(s, true, sappers)).filter((k) => k === 'sappers').length;
    expect(drawn(false)).toBe(0);
    expect(drawn(true)).toBeGreaterThan(10);
  });

  it('drive from the north to the bridge\'s end on their bank, set charges, and drop it', () => {
    plan();
    const { c, h } = setup();
    const p = due();
    const first = stepSappers(p, c, world, h, 1, STEP);
    expect(p.state).toBe('on');
    expect(first.radio[0]).toMatch(/^HQ: FLASH\. SAPPERS GOING TO DROP THE /);
    expect(p.ids.map((id) => c.units[id].kind)).toEqual(['btr', 'truck', 'truck']);
    const b = world.bridges![BRIDGE];
    const s = theirEnd(world, BRIDGE);
    const end = p.path.pts[p.path.pts.length - 1];
    expect(Math.hypot(end[0] - (b.x + b.ux * s * b.half), end[1] - (b.z + b.uz * s * b.half))).toBeLessThan(5);
    const radio = run(p, c, h);
    expect(radio).toContain(`HQ: SAPPERS AT THE BRIDGE. CHARGES IN ${CHARGE_TIME} SECONDS`);
    expect(p.state).toBe('blown');
    expect(bridgeDown(b)).toBe(true);
    expect(radio[radio.length - 1]).toMatch(/^HQ: SAPPERS DROPPED THE .*OUR ATTACK MUST CROSS WITHOUT IT$/);
    setBridges(world, undefined);
  });

  it('are beaten when both engineer trucks die, even while they set the charges', () => {
    plan();
    const { c, h } = setup();
    const p = due();
    stepSappers(p, c, world, h, 1, STEP);
    while (p.state === 'on') stepSappers(p, c, world, h, 1, 0.5);
    expect(p.state).toBe('charging');
    for (const id of p.ids) if (c.units[id].kind === 'truck') c.units[id].alive = false;
    const n = stepSappers(p, c, world, h, 1, 0.5);
    expect(p.state).toBe('beaten');
    expect(n.radio[0]).toMatch(/SAPPERS STOPPED/);
    expect(bridgeDown(world.bridges![BRIDGE])).toBe(false);
  });

  it('go on while you rearm, and leave it to you if you drop it first', () => {
    plan();
    const { c, h } = setup();
    const p = due();
    stepSappers(p, c, world, h, 1, STEP);
    sappersPass(p, c, world, 3600);
    expect(p.state).toBe('blown');
    setBridges(world, undefined);

    plan();
    const q = due();
    const s2 = setup();
    stepSappers(q, s2.c, world, s2.h, 1, STEP);
    dropSpan(world, BRIDGE, 0);
    stepSappers(q, s2.c, world, s2.h, 1, 0.5);
    expect(q.state).toBe('moot');
    setBridges(world, undefined);
  });
});
