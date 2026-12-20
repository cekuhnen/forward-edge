import { beforeAll, describe, expect, it } from 'vitest';
import { dropSpan, setBridges } from './bridges';
import { createCombat, killUnit, spanFalls, type Combat } from './combat';
import { pointAt } from './drive';
import { createFlyingHeli } from './flight';
import { generateMission, objectiveDone, theirEnd, type Mission } from './mission';
import { warOffers } from './offers';
import { setRegion } from './region';
import { CHARGE_TIME } from './sappers';
import { ROLL_AT, SEIZE_BEYOND, takeBridge } from './seize';
import { generateWorld, type World } from './terrain';
import { COLUMN_GROUP, stepTroops, troopNews } from './troops';
import { placeUnits } from './units';
import { applyWar, newWar, zoneAt } from './war';

// the rugged map: ALPHA and BERGHEIM face each other over one bridge, [3]
const ALPHA = 1, BERGHEIM = 4;
const SEED = 11;
const STEP = 0.25;
let w: World;

function setUp(owner: 'enemy' | 'contested' = 'enemy') {
  w ??= generateWorld(1986, 'rugged');
  const war = newWar(w, 0);
  war.zones[BERGHEIM] = { owner, us: owner === 'contested' ? 3 : 0, enemy: 4 };
  war.zones[ALPHA] = { owner: 'us', us: 6, enemy: 0 };
  war.plan = { enemy: null, ours: { from: ALPHA, to: BERGHEIM } };
  applyWar(w, war);
  setBridges(w, war.bridges);
  return placeUnits(w, SEED).groups;
}

function flight(line: 1 | 2 | 3 = 1): { m: Mission; c: Combat } {
  const groups = setUp();
  const offer = warOffers(w, SEED, groups).find((o) => o.kind === 'attack')!;
  const m = generateMission(SEED, w, groups, line, { aim: offer.aim });
  const c = createCombat(w, m.seed, m.umbrella, m.ground ?? null);
  c.line = line;
  c.troops.battery.next = 1e9;
  // just the column and the sappers: nobody else in the fight
  const keep = new Set([...c.troops.column!.ids, ...c.troops.column!.seize!.ids]);
  for (const u of c.units) if (!keep.has(u.id)) u.alive = false;
  return { m, c };
}

/** Run the battle with you over the column, so it moves out at once. */
function run(c: Combat, seconds: number, until?: () => boolean) {
  const v = c.troops.column!;
  for (let t = 0; t < seconds; t += STEP) {
    const lead = pointAt(v.path, v.s);
    c.time += STEP;
    stepTroops(c, w, createFlyingHeli(lead.x, lead.z, 0, 300), STEP);
    if (until?.()) return;
  }
}

describe('TAKE THE BRIDGE INTACT (PLAN.md 24.5)', () => {
  beforeAll(() => setRegion('europe'));

  it('replaces SUPPORT THE ATTACK when our attack crosses by the last bridge', () => {
    const groups = setUp();
    expect(takeBridge(w)).toBe(3);
    const offer = warOffers(w, SEED, groups).find((o) => o.kind === 'attack')!;
    expect(offer.title).toMatch(/^TAKE THE .* INTACT$/);
    expect(offer.aim.ground).toEqual({ task: 'attack', zone: BERGHEIM, bridge: 3 });
    expect(offer.stake).toContain('IF THEY BLOW IT');
    // with the river cut there, the attack is the ordinary one
    w.war!.bridges![3] = { state: 'down', turns: 0 };
    expect(takeBridge(w)).toBe(-1);
    expect(warOffers(w, SEED, groups).find((o) => o.kind === 'attack')?.title ?? '').not.toMatch(/INTACT/);
  });

  it('flies to the far bank, the sappers at the far end the secondary', () => {
    const { m, c } = flight();
    const b = w.bridges![3];
    const s = theirEnd(w, 3);
    const goal = [b.x + b.ux * s * (b.half + SEIZE_BEYOND), b.z + b.uz * s * (b.half + SEIZE_BEYOND)];
    expect(m.primary).toMatchObject({ group: COLUMN_GROUP, label: 'BRIDGE' });
    expect(m.primary.task).toMatch(/^TAKE THE .* INTACT$/);
    expect(Math.hypot(m.primary.x - goal[0], m.primary.z - goal[1])).toBeLessThan(1);
    expect(zoneAt(w.war!.layout, m.primary.x, m.primary.z)).toBe(BERGHEIM);
    expect(m.secondary.task).toBe('STOP THE SAPPERS AT THE BRIDGE');
    const sappers = c.units.filter((u) => u.group === m.secondary.group);
    expect(sappers.map((u) => u.kind)).toEqual(['btr', 'truck', 'truck']);
    for (const u of sappers) {
      // on the far bank, just past the end
      const along = (u.x - b.x) * b.ux * s + (u.z - b.z) * b.uz * s;
      expect(along).toBeGreaterThan(b.half);
      expect(along).toBeLessThan(b.half + 100);
    }
    // the route crosses the bridge
    const v = c.troops.column!;
    expect(v.seize!.far - v.seize!.near).toBeGreaterThan(b.half * 2);
    expect(objectiveDone(c, m.secondary.group)).toBe(false);
    for (const u of sappers) if (u.kind === 'truck') killUnit(c, u);
    expect(objectiveDone(c, m.secondary.group)).toBe(true);
    setBridges(w, undefined);
  });

  it('within 2 km they wire it; 45 s later it falls in front of the column, and the attack fails', () => {
    const { m, c } = flight(1);
    const v = c.troops.column!;
    const z = v.seize!;
    z.roll = 0;
    const b = w.bridges![3];
    run(c, 1200, () => z.state !== 'waiting');
    expect(z.state).toBe('charging');
    const lead = pointAt(v.path, v.s);
    expect(Math.hypot(lead.x - b.x, lead.z - b.z)).toBeLessThanOrEqual(ROLL_AT + 5);
    expect(c.troops.radio.some((r) => r.includes('WIRING THE BRIDGE'))).toBe(true);
    run(c, CHARGE_TIME - 1);
    expect(b.fallen ?? []).toEqual([]);
    run(c, 2);
    expect(z.state).toBe('blown');
    expect(b.fallen?.length).toBe(1);
    expect(v.state).toBe('failed');
    expect(objectiveDone(c, m.primary.group)).toBe(false);
    expect(troopNews(c)).toMatch(/^They blew the bridge near .* in front of /);
    setBridges(w, undefined);
  });

  it('kill the trucks while they wire it and the column takes the bridge intact', () => {
    const { m, c } = flight(1);
    const v = c.troops.column!;
    const z = v.seize!;
    z.roll = 0;
    run(c, 1200, () => z.state === 'charging');
    for (const id of z.ids) if (c.units[id].kind === 'truck') killUnit(c, c.units[id]);
    run(c, 1500, () => v.state === 'arrived' || v.state === 'failed');
    expect(z.state).toBe('stopped');
    expect(w.bridges![3].fallen ?? []).toEqual([]);
    expect(v.state).toBe('arrived');
    expect(objectiveDone(c, m.primary.group)).toBe(true);
    expect(troopNews(c)).toMatch(/took the bridge near .* intact .* Our supply crosses there\.$/);
    setBridges(w, undefined);
  });

  it('a poor army may leave it: the roll at 3rd line', () => {
    const { c } = flight(3);
    const v = c.troops.column!;
    v.seize!.roll = 0.5;
    run(c, 1500, () => v.state === 'arrived' || v.state === 'failed');
    expect(v.seize!.state).toBe('clear');
    expect(v.state).toBe('arrived');
    setBridges(w, undefined);
  });

  it('your own Hellfires drop it in front of the column: it stops at the river', () => {
    const { c } = flight(1);
    const v = c.troops.column!;
    expect(dropSpan(w, 3, 0)).toBe(true);
    spanFalls(c, w, { bridge: 3, span: 0 });
    run(c, 10);
    expect(v.state).toBe('failed');
    expect(c.troops.radio.some((r) => r.includes("CAN'T CROSS"))).toBe(true);
    setBridges(w, undefined);
  });

  it('down behind the lead: those on the near bank stay there, and half must be across', () => {
    const { c } = flight(1);
    const v = c.troops.column!;
    const z = v.seize!;
    z.roll = 0.99;
    // the lead just over, the rest behind
    run(c, 1500, () => v.s > z.far + 5);
    expect(dropSpan(w, 3, 0)).toBe(true);
    run(c, 1500, () => v.state === 'arrived' || v.state === 'failed');
    expect(z.held!.size).toBeGreaterThan(v.ids.length / 2);
    expect(v.state).toBe('failed');
    expect(c.troops.radio.some((r) => r.includes('TOO FEW OF US GOT ACROSS'))).toBe(true);
    setBridges(w, undefined);
  });
});
