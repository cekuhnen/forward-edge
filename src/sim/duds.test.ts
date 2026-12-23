import { describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { SYS } from './damage';
import { DUD_ATTACK, DUD_LAND_CHANCE, DUD_RADIUS, DUD_TURNS, dudFields, dudLanding, dudsForWar, inDuds, liveDuds } from './duds';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { callForFire, RANGING_AFTER, stepRedleg } from './redleg';
import { setRegion } from './region';
import { generateWorld, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { newWar, settleWar, zoneLayout, type Battle } from './war';

const DT = 1 / 60;

/** You hover at (0, 0); an APC 3 km north (group 0); our three M109s 8 km south. */
function setup(): { c: Combat; h: Heli; world: World } {
  setRegion('europe');
  const world = { ...generateWorld(1986), hills: [], grid: new Map() };
  const c = createCombat(world, 7);
  let s = 7;
  c.rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const specs: [UnitKind, number, number, boolean][] = [['bmp', 0, -3000, false], ...[-60, 0, 60].map((x): [UnitKind, number, number, boolean] => ['m109', x, 8000, true])];
  c.units = specs.map(([kind, x, z, ours], id): Unit => ({
    id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: !ours, group: ours ? 9 : 0,
    ...(ours ? { troop: { role: 'guns', zone: 0, value: 0 } as Unit['troop'] } : {}),
  }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.alerted = c.units.map(() => -99);
  const h = createFlyingHeli(0, 0, 0, 30);
  return { c, h, world };
}

function run(c: Combat, h: Heli, world: World, seconds: number) {
  for (let t = 0; t < seconds; t += DT) {
    c.time += DT;
    c.events = [];
    stepRedleg(c, h, world);
  }
}

describe('DPICM duds (section 39.3)', () => {
  it('an ICM mission leaves one dud field where its effect fell; HE leaves none', () => {
    const { c, h, world } = setup();
    c.lock = 0;
    c.redleg.shell = 'icm';
    expect(callForFire(c, h, world, 'guns', null, false)).toBe(true);
    // the HE ranging round: no duds yet
    run(c, h, world, RANGING_AFTER.easy + 0.1);
    expect(c.redleg.duds).toHaveLength(0);
    run(c, h, world, 60);
    expect(c.redleg.mission).toBeNull();
    expect(c.redleg.duds).toHaveLength(1);
    const [x, z] = c.redleg.duds[0];
    // where the effect was aimed once adjusted: on the APC, give or take the battery's error
    expect(Math.hypot(x - 0, z + 3000)).toBeLessThan(150);
    expect(dudFields(c, world)).toEqual([{ x, z, r: DUD_RADIUS }]);
    // an HE mission after it adds none
    const next = setup();
    next.c.lock = 0;
    callForFire(next.c, next.h, next.world, 'guns', null, false);
    run(next.c, next.h, next.world, 90);
    expect(next.c.redleg.duds).toHaveLength(0);
  });

  it('landing inside one may set a dud off under you: the tail rotor or the aft tank; outside, never', () => {
    const { c, world } = setup();
    c.redleg.duds.push([500, 500]);
    c.rand = () => 0.01;
    expect(dudLanding(c, world, 2000, 2000)).toBe(false);
    expect(c.damage.systems.every((s) => s === 0)).toBe(true);
    expect(dudLanding(c, world, 520, 490)).toBe(true);
    expect(c.damage.systems[SYS.tailRotor]).toBe(1);
    expect(c.alert).toBe('DUD! TAIL ROTOR DAMAGED');
    // most landings there come off clean
    c.rand = () => DUD_LAND_CHANCE + 0.01;
    expect(dudLanding(c, world, 520, 490)).toBe(false);
    // the war's fields count too
    world.war = { ...(world.war ?? { layout: zoneLayout(world), zones: [] }), duds: [{ x: -900, z: 0, r: DUD_RADIUS, turn: 0 }] };
    expect(inDuds(dudFields(c, world), -900, 20)).toBe(true);
  });

  it('they slow attacks for DUD_TURNS war turns, then only lie on the map', () => {
    const fields = dudsForWar([[0, 0]], 4);
    expect(fields[0]).toEqual({ x: 0, z: 0, r: DUD_RADIUS, turn: 4 });
    expect(liveDuds(fields, 4)).toHaveLength(1);
    expect(liveDuds(fields, 4 + DUD_TURNS - 1)).toHaveLength(1);
    expect(liveDuds(fields, 4 + DUD_TURNS)).toHaveLength(0);
  });

  it('our attack into a zone with live duds goes in weaker: contested without them, held with them', () => {
    setRegion('europe');
    const world = generateWorld(1986, 'classic');
    const L = zoneLayout(world);
    const quiet = (over: Partial<Battle> = {}): Battle => ({ kills: [], losses: [], objectives: [], strength: 70, ...over });
    const base = newWar(world, 0);
    const target = L.zones.find((z) => base.zones[z.id].owner === 'enemy' && z.id !== L.hq && z.neighbours.some((n) => base.zones[n].owner === 'us'))!;
    const tanks = Array.from({ length: 4 }, () => ({ kind: 'tank' as const, x: target.x, z: target.z }));
    // four tanks there: our 7 against 5.5 is 1.27, contested (war.test.ts)
    const clean = newWar(world, 0);
    settleWar(world, clean, quiet({ kills: tanks }));
    expect(clean.zones[target.id].owner).toBe('contested');
    // with duds in it, 7 x DUD_ATTACK against 5.5 is short of CONTEST: held
    expect(7 * DUD_ATTACK / 5.5).toBeLessThan(1.2);
    const dud = newWar(world, 0);
    dud.duds = dudsForWar([[target.x, target.z]], dud.turn ?? 0);
    settleWar(world, dud, quiet({ kills: tanks }));
    expect(dud.zones[target.id].owner).toBe('enemy');
    // old ones no longer count
    const old = newWar(world, 0);
    old.turn = DUD_TURNS;
    old.duds = dudsForWar([[target.x, target.z]], 0);
    settleWar(world, old, quiet({ kills: tanks }));
    expect(old.zones[target.id].owner).toBe('contested');
    // and the field stays in the war
    expect(old.duds).toHaveLength(1);
  });
});
