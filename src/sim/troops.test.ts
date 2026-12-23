import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, killUnit, lineOfSight, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates, HIND_SALVOS } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { rng, wrapPi } from './math';
import { generateMission, objectiveDone } from './mission';
import { GUN_REACH } from './redleg';
import { setRegion } from './region';
import { generateWorld, onLowland, terrainHeight, type World, type XZ } from './terrain';
import {
  AMBUSH_OPEN, batteryPlace, COVER_MARGIN, borderZones, COLUMN_GROUP, DUEL_PACE, GROUP_CLEAR, GUNS_BACK_MAX, GUNS_BACK_MIN, HALT_FOR, hitChance, LINE_MAX,
  placeTroops, planGround, positions, roadRoute, SPOT_STILL, stepTroops, troopChange, type GroundPlan,
} from './troops';
import { placeUnits, type Unit, type UnitGroup, type UnitKind } from './units';
import { applyWar, newWar, settleWar, zoneAt, type War, type WarMap } from './war';

let world: World;
let war: War;
let map: WarMap;
let groups: UnitGroup[];
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
  war = newWar(world, 0);
  applyWar(world, war);
  map = world.war!;
  groups = placeUnits(world, 7).groups;
});

const STEP = 0.1;

/** Two open spots `d` metres apart, east and west, with a clear line of sight: somewhere to fight. */
function arena(d: number): [XZ, XZ] {
  for (let z = 6000; z > -6000; z -= 250) {
    for (let x = -9000; x < 9000 - d; x += 250) {
      const a: XZ = [x, z], b: XZ = [x + d, z];
      if (!onLowland(world, ...a) || !onLowland(world, ...b)) continue;
      if (lineOfSight(world, [a[0], terrainHeight(world, ...a) + 3, a[1]], [b[0], terrainHeight(world, ...b) + 2, b[1]])) return [a, b];
    }
  }
  throw new Error('no arena');
}

/** A battle with only the units given: ours (a troop on hold unless said) and theirs. */
function battle(ours: { kind: UnitKind; at: XZ; role?: 'hold' | 'column' }[], theirs: { kind: UnitKind; at: XZ }[]): Combat {
  const c = createCombat(world, 7);
  const mk = (kind: UnitKind, [x, z]: XZ, enemy: boolean, role?: 'hold' | 'column'): Unit => ({
    id: 0, kind, x, y: terrainHeight(world, x, z), z, heading: 0, hp: 10, alive: true, enemy, group: enemy ? 0 : 1000,
    ...(enemy ? {} : { troop: { role: role ?? 'hold', zone: 0, value: 1 } }),
  });
  c.units = [...ours.map((o) => mk(o.kind, o.at, false, o.role)), ...theirs.map((t) => mk(t.kind, t.at, true))].map((u, id) => ({ ...u, id }));
  c.los = c.units.map(() => false);
  c.troops.battery.next = 1e9;
  return c;
}

const far = (): Heli => createFlyingHeli(0, 14000, 0, 300);

function run(c: Combat, seconds: number, h: Heli = far(), each?: () => void) {
  for (let t = 0; t < seconds; t += STEP) {
    c.time += STEP;
    stepTroops(c, world, h, STEP);
    each?.();
  }
}

describe('our positions', () => {
  it('stand only in our zones on the border, facing the enemy, clear of his groups', () => {
    const units = placeTroops(world, map, 7, groups, 0);
    const holds = units.filter((u) => u.troop!.role === 'hold');
    expect(holds.length).toBeGreaterThan(0);
    const border = new Set(borderZones(world, map));
    for (const u of holds) {
      const zi = zoneAt(map.layout, u.x, u.z);
      expect(zi).toBe(u.troop!.zone);
      expect(map.zones[zi].owner).toBe('us');
      expect(border.has(zi)).toBe(true);
      expect(u.enemy).toBe(false);
      // facing one of the zone's enemy neighbours, straight at it
      const z0 = map.layout.zones[zi];
      const foes = z0.neighbours.filter((n) => map.zones[n].owner !== 'us').map((n) => map.layout.zones[n]);
      const off = Math.min(...foes.map((f) => Math.abs(wrapPi(Math.atan2(f.x - z0.x, -(f.z - z0.z)) - u.heading))));
      expect(off).toBeLessThan(0.01);
      // the line spreads a little either side of its spot, which keeps GROUP_CLEAR
      expect(groups.every((g) => Math.hypot(g.x - u.x, g.z - u.z) > GROUP_CLEAR - 250)).toBe(true);
    }
  });

  it('are as many as the zone is strong, and share its strength', () => {
    const zone = positions(world, map, 7, groups)[0].zone;
    const weak: WarMap = { layout: map.layout, zones: map.zones.map((s) => ({ ...s })) };
    weak.zones[zone].us = 3.5;
    const at = (m: WarMap) => placeTroops(world, m, 7, groups, 0).filter((u) => u.troop!.role === 'hold' && u.troop!.zone === zone);
    expect(at(map)).toHaveLength(LINE_MAX);
    expect(at(weak)).toHaveLength(3);
    const sum = (us: Unit[]) => us.reduce((a, u) => a + u.troop!.value, 0);
    expect(sum(at(map))).toBeCloseTo(map.zones[zone].us);
    expect(sum(at(weak))).toBeCloseTo(3.5);
    weak.zones[zone].us = 0.4;
    expect(at(weak)).toHaveLength(0);
  });

  it('have a battery 3 to 5 km behind the middle of the line, in our ground', () => {
    const ps = positions(world, map, 7, groups);
    const b = batteryPlace(world, map, ps, 7)!;
    expect(b).not.toBeNull();
    const cx = ps.reduce((a, p) => a + p.x, 0) / ps.length, cz = ps.reduce((a, p) => a + p.z, 0) / ps.length;
    const fx = Math.sin(b.heading), fz = -Math.cos(b.heading);
    const back = -((b.x - cx) * fx + (b.z - cz) * fz);
    expect(back).toBeGreaterThanOrEqual(GUNS_BACK_MIN - 1);
    expect(back).toBeLessThanOrEqual(GUNS_BACK_MAX + 1);
    expect(map.zones[zoneAt(map.layout, b.x, b.z)].owner).toBe('us');
    expect(placeTroops(world, map, 7, groups, 0).filter((u) => u.kind === 'm109')).toHaveLength(3);
  });

  it('put every position within the guns\' reach, with room to shoot past it', () => {
    let worst = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const ps = positions(world, map, seed, groups);
      const b = batteryPlace(world, map, ps, seed);
      if (!b) continue;
      for (const p of ps) worst = Math.max(worst, Math.hypot(p.x - b.x, p.z - b.z));
    }
    // a target a couple of km past the farthest position is still in reach
    expect(worst).toBeLessThan(GUN_REACH.europe - 2000);
  });

  it('move the battery to range the mission\'s primary when the middle of the line leaves it out', () => {
    const ps = positions(world, map, 7, groups);
    const mid = batteryPlace(world, map, ps, 7)!;
    // a primary in reach from the middle: the battery stays there
    expect(batteryPlace(world, map, ps, 7, [mid.x, mid.z - 5000])).toEqual(mid);
    // one deep past the farthest position: the battery moves to bring it in
    const far = ps.reduce((a, p) => (Math.hypot(p.x - mid.x, p.z - mid.z) > Math.hypot(a.x - mid.x, a.z - mid.z) ? p : a));
    const reach = GUN_REACH.europe - COVER_MARGIN;
    const dm = Math.hypot(far.x - mid.x, far.z - mid.z);
    const out = reach + 1000 - dm;
    const deep: [number, number] = [far.x + ((far.x - mid.x) / dm) * out, far.z + ((far.z - mid.z) / dm) * out];
    expect(Math.hypot(deep[0] - mid.x, deep[1] - mid.z)).toBeGreaterThan(reach);
    const moved = batteryPlace(world, map, ps, 7, deep)!;
    expect(Math.hypot(deep[0] - moved.x, deep[1] - moved.z)).toBeLessThanOrEqual(reach);
    expect(map.zones[zoneAt(map.layout, moved.x, moved.z)].owner).toBe('us');
  });

  it('come with the war: none without it, the same for the briefing and the flight', () => {
    const a = createCombat(world, 7).units.filter((u) => u.troop);
    const b = createCombat(world, 7).units.filter((u) => u.troop);
    expect(a.length).toBeGreaterThan(0);
    expect(b.map((u) => [u.kind, u.x, u.z])).toEqual(a.map((u) => [u.kind, u.x, u.z]));
    applyWar(world, null);
    try {
      expect(createCombat(world, 7).units.some((u) => u.troop)).toBe(false);
    } finally {
      applyWar(world, war);
    }
  });
});

describe('the ground fight', () => {
  it('goes by weapon, armour and range: tank on tank 8% a second at 2 km, at the pace', () => {
    expect(hitChance('m1', 'tank', 2000)).toBeCloseTo(0.08 * DUEL_PACE);
    expect(hitChance('m1', 'tank', 1000)).toBeCloseTo(0.08 * DUEL_PACE);
    expect(hitChance('m1', 'tank', 2500)).toBeCloseTo(0.04 * DUEL_PACE);
    expect(hitChance('m1', 'tank', 3100)).toBe(0);
    expect(hitChance('tank', 'm1', 2000)).toBeLessThan(hitChance('m1', 'tank', 2000));
    // a truck has no gun; a machine gun does nothing to a tank
    expect(hitChance('m35', 'tank', 500)).toBe(0);
    expect(hitChance('m113', 'tank', 500)).toBe(0);
    expect(hitChance('m113', 'infantry', 500)).toBeGreaterThan(0);
  });

  it('leaves units standing still past SPOT_STILL alone; movement gives them away', () => {
    const [a, b] = arena(SPOT_STILL + 500);
    const c = battle([{ kind: 'm1', at: a }], [{ kind: 'tank', at: b }]);
    run(c, 60);
    expect(c.troops.shots).toHaveLength(0);
    expect(c.units.every((u) => u.alive)).toBe(true);
    // the tank moves about: now our tank sees it, and fires
    let fired = false;
    run(c, 120, far(), () => {
      c.units[1].x += c.time % 2 < 1 ? 0.3 : -0.3;
      fired ||= c.troops.shots.some((s) => s.target === 1);
    });
    expect(fired).toBe(true);
  });

  it('is fought out close in, and the kills are nobody\'s score', () => {
    const [a, b] = arena(800);
    const c = battle([{ kind: 'm1', at: a }, { kind: 'm2', at: [a[0], a[1] + 90] }], [{ kind: 'bmp', at: b }, { kind: 'bmp', at: [b[0], b[1] + 60] }]);
    run(c, 600);
    expect(c.units.some((u) => !u.alive)).toBe(true);
    expect(c.units.filter((u) => !u.alive).every((u) => u.killer === 'troops')).toBe(true);
    expect(c.kills).toBe(0);
    expect(c.friendlyKills).toBe(0);
  });

  it('a tank blinded by the gun still fires, but hits far less often', () => {
    const [a, b] = arena(1200);
    const hits = (blind: boolean) => {
      let fired = 0, hit = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const c = battle([{ kind: 'm1', at: a }], [{ kind: 'tank', at: b }]);
        c.rand = rng(seed);
        // ours cannot be hurt: the count is the tank's aim alone
        c.units[0].hp = 1e9;
        c.units[1].hp = 1e9;
        c.units[1].blind = blind;
        run(c, 300, far(), () => {
          for (const s of c.troops.shots) if (!s.ours && !(s as { counted?: boolean }).counted) {
            (s as { counted?: boolean }).counted = true;
            fired++;
            if (s.hit) hit++;
          }
        });
      }
      return { fired, hit };
    };
    const seeing = hits(false), blind = hits(true);
    expect(blind.fired).toBeGreaterThan(0);
    expect(blind.hit / blind.fired).toBeLessThan((seeing.hit / seeing.fired) * 0.6);
  });

  it('a Hind that sees ours makes rocket runs on them; they call it', () => {
    const [a, b] = arena(1000);
    // trucks, with nothing to shoot back
    const c = battle([{ kind: 'm35', at: a }, { kind: 'm35', at: [a[0], a[1] + 40] }, { kind: 'm35', at: [a[0], a[1] - 40] }], []);
    const hind: Unit = { id: 3, kind: 'hind', x: b[0], y: terrainHeight(world, ...b) + 40, z: b[1], heading: -Math.PI / 2, hp: 8, alive: true, enemy: true, group: 0,
      air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false } };
    c.units.push(hind);
    c.los.push(false);
    c.threats = createThreatStates(c.units);
    const h = far();
    let rockets = 0;
    const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
    for (let t = 0; t < 60; t += 1 / 30) {
      c.events = [];
      stepCombat(c, h, world, idle, 1 / 30);
      rockets += c.events.filter((e) => e.sound === 'rocket').length;
    }
    expect(rockets).toBeGreaterThan(0);
    expect(c.troops.radio.some((r) => r.startsWith('GROUND: HIND MAKING RUNS ON US'))).toBe(true);
    expect(c.units.slice(0, 3).some((u) => !u.alive)).toBe(true);
    expect(c.friendlyKills).toBe(0);
  });

  it('a Hind cannot wipe out a column: its rockets run out and it goes home; hurt, it leaves ours alone', () => {
    for (const hurt of [false, true]) {
      const [a, b] = arena(1000);
      // a line of trucks with nothing to shoot back
      const c = battle(Array.from({ length: 8 }, (_, i) => ({ kind: 'm35' as UnitKind, at: [a[0], a[1] + (i - 4) * 40] as XZ })), []);
      const hind: Unit = { id: 8, kind: 'hind', x: b[0], y: terrainHeight(world, ...b) + 40, z: b[1], heading: -Math.PI / 2, hp: hurt ? 3 : 8, alive: true, enemy: true, group: 0,
        air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false } };
      c.units.push(hind);
      c.los.push(false);
      c.threats = createThreatStates(c.units);
      const h = far();
      const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
      let salvos = 0;
      for (let t = 0; t < 240; t += 1 / 20) {
        c.events = [];
        stepCombat(c, h, world, idle, 1 / 20);
        salvos += c.events.filter((e) => e.sound === 'rocket').length;
      }
      const lost = c.units.slice(0, 8).filter((u) => !u.alive).length;
      if (hurt) {
        expect(salvos).toBe(0);
        expect(lost).toBe(0);
      } else {
        expect(salvos).toBe(HIND_SALVOS);
        expect(lost).toBeLessThan(8);
        expect(['return', 'wait']).toContain(hind.air!.mode);
      }
    }
  });

  it('a Hind goes for our armour first with its anti-tank missiles, one at a time', () => {
    const [a, b] = arena(1900);
    // an M1 that gave itself away 1.9 km off, and a truck nearer the Hind
    const c = battle([{ kind: 'm1', at: a, role: 'column' }, { kind: 'm35', at: [b[0] - 1100, b[1]] }], []);
    const hind: Unit = { id: 2, kind: 'hind', x: b[0], y: terrainHeight(world, ...b) + 40, z: b[1], heading: -Math.PI / 2, hp: 99, alive: true, enemy: true, group: 0,
      air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false } };
    c.units.push(hind);
    c.los.push(false);
    c.threats = createThreatStates(c.units);
    c.troops.seen.set(0, 1e9);
    const h = far();
    const idle: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
    let inFlight = 0;
    for (let t = 0; t < 90 && c.units[0].alive; t += 1 / 30) {
      stepCombat(c, h, world, idle, 1 / 30);
      if (t < 1) expect(hind.air!.troopHunt).toBe(0);
      inFlight = Math.max(inFlight, hind.air!.guided ? 1 : 0);
    }
    expect(c.troops.radio).toContain('GROUND: MISSILE FROM THE HIND, INCOMING');
    expect(hind.air!.atgm).toBeLessThan(4);
    expect(inFlight).toBe(1);
    expect(c.units[0].alive).toBe(false);
    expect(c.units[0].killer).toBe('troops');
  });

  it('ours fight a Hind: Stingers and guns bring it down, nobody\'s score', () => {
    const [a, b] = arena(1500);
    const c = battle([{ kind: 'gi', at: a }, { kind: 'gi', at: [a[0], a[1] + 60] }, { kind: 'm2', at: [a[0], a[1] - 60] }], []);
    c.units.push({ id: 3, kind: 'hind', x: b[0], y: terrainHeight(world, ...b) + 40, z: b[1], heading: 0, hp: 8, alive: true, enemy: true, group: 0,
      air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false } });
    run(c, 60);
    expect(c.troops.radio).toContain('GROUND: STINGER AWAY ON THE HIND');
    expect(c.units[3].alive).toBe(false);
    expect(c.units[3].killer).toBe('troops');
    expect(c.kills).toBe(0);
  });

  it('has no Stingers in 1966', () => {
    setRegion('seasia');
    try {
      const [a, b] = arena(1500);
      const c = battle([{ kind: 'gi', at: a }, { kind: 'gi', at: [a[0], a[1] + 60] }], []);
      c.units.push({ id: 2, kind: 'hind', x: b[0], y: terrainHeight(world, ...b) + 40, z: b[1], heading: 0, hp: 8, alive: true, enemy: true, group: 0,
        air: { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false } });
      run(c, 60);
      expect(c.troops.radio).not.toContain('GROUND: STINGER AWAY ON THE HIND');
      // and rifles do nothing at 1.5 km
      expect(c.units[2].alive).toBe(true);
    } finally {
      setRegion('europe');
    }
  });

  it('has an ambush hold its fire until AMBUSH_OPEN', () => {
    const [a, b] = arena(AMBUSH_OPEN + 150);
    const c = battle([{ kind: 'm35', at: a, role: 'column' }], [{ kind: 'bmp', at: b }]);
    c.troops.ambush = 0;
    let fired = false;
    // the truck creeps about, seen but out of the ambush's reach
    run(c, 60, far(), () => {
      c.units[0].z += c.time % 2 < 1 ? 0.3 : -0.3;
      fired ||= c.troops.shots.length > 0;
    });
    expect(fired).toBe(false);
    c.troops.ambush = null;
    run(c, 60, far(), () => {
      c.units[0].z += c.time % 2 < 1 ? 0.3 : -0.3;
      fired ||= c.troops.shots.length > 0;
    });
    expect(fired).toBe(true);
  });
});

/** A column of `kinds` on a straight route across open ground, as SUPPORT THE ATTACK. */
function columnPlan(kinds: UnitKind[], route: XZ[], halts = true): GroundPlan {
  return {
    task: halts ? 'attack' : 'escort', column: { kinds, route, speed: 5, halts }, enemy: [], group: { id: groups.length, x: 0, z: 0, label: 'AMBUSH' },
    position: null, callsign: 'SABRE', dest: 'TEST', x: route[route.length - 1][0], z: route[route.length - 1][1],
  };
}

describe('a column', () => {
  it('takes the road where the road helps', () => {
    const road = world.roads[0].pts;
    const from: XZ = [road[1][0] + 150, road[1][1]], to: XZ = [road[road.length - 3][0] - 150, road[road.length - 3][1]];
    const route = roadRoute(world, from, to);
    expect(route[0]).toEqual(from);
    expect(route[route.length - 1]).toEqual(to);
    const inner = route.slice(1, -1);
    expect(inner.length).toBeGreaterThan(2);
    expect(inner.every((p) => road.some((q) => q[0] === p[0] && q[1] === p[1]))).toBe(true);
    // straight across where no road is near
    expect(roadRoute(world, [-14000, -14000], [-13900, -14000])).toHaveLength(2);
  });

  it('sets off when you come near, drives the route and halts under fire', () => {
    const [a, b] = arena(1600);
    const plan = columnPlan(['m1', 'm2', 'm1'], [a, b]);
    const c = createCombat(world, 7, [], plan);
    const v = c.troops.column!;
    const lead = () => c.units[v.ids[0]];
    const x0 = lead().x;
    run(c, 30);
    expect(v.state).toBe('wait');
    const near = createFlyingHeli(a[0], a[1] + 2000, 0, 300);
    run(c, 20, near);
    expect(v.state).toBe('move');
    expect(lead().x - x0).toBeGreaterThan(80);
    // on the route: the straight line between the ends
    for (const id of v.ids) expect(Math.abs(c.units[id].z - a[1])).toBeLessThan(1);
    // fired on from close: it halts, holds HALT_FOR, then goes on
    v.firedAt = c.time;
    run(c, 1, near);
    expect(v.state).toBe('halt');
    const held = lead().x;
    run(c, HALT_FOR - 2, near);
    expect(lead().x).toBe(held);
    run(c, 5, near);
    expect(v.state).toBe('move');
    expect(lead().x).toBeGreaterThan(held);
  });

  it('achieves its objective arriving with half or more, and fails with less', () => {
    const [a, b] = arena(1000);
    const near = createFlyingHeli(a[0], a[1], 0, 300);
    const c = createCombat(world, 7, [], columnPlan(['m1', 'm2', 'm1', 'm2'], [a, b]));
    killUnit(c, c.units[c.troops.column!.ids[3]], 'troops');
    run(c, 300, near);
    expect(c.troops.column!.state).toBe('arrived');
    expect(objectiveDone(c, COLUMN_GROUP)).toBe(true);
    const d = createCombat(world, 7, [], columnPlan(['m1', 'm2', 'm1', 'm2'], [a, b]));
    for (const id of d.troops.column!.ids.slice(1, 4)) killUnit(d, d.units[id], 'troops');
    run(d, 300, near);
    expect(d.troops.column!.state).toBe('failed');
    expect(objectiveDone(d, COLUMN_GROUP)).toBe(false);
  });
});

describe('troops in contact', () => {
  /** A seed whose orders are TROOPS IN CONTACT. */
  function contact(): { plan: GroundPlan; seed: number } {
    for (let seed = 1; seed < 400; seed++) {
      const plan = planGround(world, seed, placeUnits(world, seed).groups);
      if (plan?.task === 'contact') return { plan, seed };
    }
    throw new Error('no contact mission');
  }

  it('comes from the enemy side at one of our positions', () => {
    const { plan, seed } = contact();
    expect(map.zones[zoneAt(map.layout, plan.x, plan.z)].owner).not.toBe('us');
    const ps = positions(world, map, seed, placeUnits(world, seed).groups);
    expect(ps.some((p) => p.x === plan.position!.x && p.z === plan.position!.z)).toBe(true);
    expect(plan.enemy.every((e) => e.group === plan.group.id)).toBe(true);
  });

  it('blinded attackers back off to where they set out from, and never overrun the position', () => {
    const { plan, seed } = contact();
    const c = createCombat(world, seed, [], plan);
    const a = c.troops.assault!;
    c.units = c.units.map((u) => (u.troop ? { ...u, alive: false } : u));
    for (const id of a.ids) c.units[id].blind = true;
    run(c, 12 * 60);
    expect(a.state).not.toBe('arrived');
    a.ids.forEach((id, i) => {
      const u = c.units[id];
      expect(Math.hypot(u.x - a.from[i][0], u.z - a.from[i][1])).toBeLessThan(5);
    });
  });

  it('is stopped once half of the attackers are destroyed, and overruns the position if not', () => {
    const { plan, seed } = contact();
    const c = createCombat(world, seed, [], plan);
    const a = c.troops.assault!;
    expect(a.ids).toHaveLength(plan.enemy.length);
    expect(objectiveDone(c, plan.group.id)).toBe(false);
    for (const id of a.ids.slice(0, Math.ceil(a.ids.length / 2))) killUnit(c, c.units[id]);
    run(c, 1);
    expect(a.state).toBe('back');
    expect(objectiveDone(c, plan.group.id)).toBe(true);
    // left alone and unhurt (our position gone), it drives onto the position in about 8 minutes
    const d = createCombat(world, seed, [], plan);
    d.units = d.units.map((u) => (u.troop ? { ...u, alive: false } : u));
    run(d, 12 * 60);
    expect(d.troops.assault!.state).toBe('arrived');
  });
});

describe('after the mission', () => {
  it('the survivors of a position are its zone\'s strength', () => {
    const c = createCombat(world, 7);
    const zone = positions(world, map, 7, groups)[0].zone;
    const here = c.units.filter((u) => u.troop?.role === 'hold' && u.troop.zone === zone);
    for (const u of here.slice(0, here.length / 2)) killUnit(c, u, 'troops');
    const change = troopChange(c, map);
    expect(change).toEqual([{ zone, change: -Math.round((map.zones[zone].us / 2) * 10) / 10 }]);
    const w: War = { key: war.key, zones: war.zones.map((s) => ({ ...s })) };
    const before = w.zones[zone].us;
    settleWar(world, w, { kills: [], losses: [], objectives: [], strength: 70, troops: change });
    // half of it left, unless the enemy took the zone from them
    if (w.zones[zone].owner === 'us') expect(w.zones[zone].us).toBeCloseTo(before / 2, 0);
    else expect(w.zones[zone].owner).not.toBe('us');
  });

  it('a column\'s survivors in the enemy\'s ground make a fight of it, if there are enough of them', () => {
    const enemyZone = map.layout.zones.find((z) => map.zones[z.id].owner === 'enemy' && z.id !== map.layout.hq)!;
    const after = (change: number) => {
      const w: War = { key: war.key, zones: war.zones.map((s) => ({ ...s })) };
      settleWar(world, w, { kills: [], losses: [], objectives: [], strength: 70, troops: [{ zone: enemyZone.id, change }] });
      return w.zones[enemyZone.id];
    };
    expect(map.zones[enemyZone.id].enemy).toBe(7);
    expect(after(6)).toMatchObject({ owner: 'contested', us: 6 });
    expect(after(3).owner).toBe('enemy');
  });
});

describe('the ground missions', () => {
  it('are planned the same every time, with the enemy group next in line', () => {
    const tasks = new Set<string>();
    for (let seed = 1; seed < 200; seed++) {
      const gs = placeUnits(world, seed).groups;
      const plan = planGround(world, seed, gs);
      expect(planGround(world, seed, gs)).toEqual(plan);
      if (!plan) continue;
      tasks.add(plan.task);
      expect(plan.group.id).toBe(gs.length);
      const c = createCombat(world, seed, [], plan);
      expect(c.groups[plan.group.id].label).toBe(plan.group.label);
      expect(c.units.filter((u) => u.group === plan.group.id)).toHaveLength(plan.enemy.length);
      if (plan.task !== 'contact') {
        // the ambush keeps clear of our positions, so the fight starts with the column
        const ps = positions(world, map, seed, gs);
        expect(plan.enemy.filter((e) => e.kind !== 'hind').every((e) => ps.every((p) => Math.hypot(p.x - e.x, p.z - e.z) > GROUP_CLEAR - 200))).toBe(true);
      }
      if (plan.task === 'attack') {
        // and the column sets off out of the enemy's reach, as the positions stand
        const [[sx, sz]] = plan.column!.route;
        expect(gs.every((g) => Math.hypot(g.x - sx, g.z - sz) >= GROUP_CLEAR)).toBe(true);
      }
    }
    expect(tasks).toEqual(new Set(['contact', 'escort', 'attack']));
  });

  it('fit rugged ground too: positions further back where the border is all hills, every task', () => {
    // how many border zones have room depends on the map: take the best of a few
    const maps = [1986, 1987, 1988].map((seed) => {
      const world = generateWorld(seed, 'rugged');
      applyWar(world, newWar(world, 0));
      return { world, ps: positions(world, world.war!, 1, placeUnits(world, 7).groups) };
    });
    const { world: rugged, ps } = maps.reduce((a, b) => (b.ps.length > a.ps.length ? b : a));
    expect(ps.length).toBeGreaterThanOrEqual(3);
    // each unit on open ground in its position's zone, apart from the others
    for (const p of ps) {
      expect(p.spots).toHaveLength(p.count);
      for (const [x, z] of p.spots) {
        expect(onLowland(rugged, x, z)).toBe(true);
        expect(zoneAt(rugged.war!.layout, x, z)).toBe(p.zone);
      }
    }
    const tasks = new Set<string>();
    for (let seed = 1; seed < 80 && tasks.size < 3; seed++) {
      const plan = planGround(rugged, seed, placeUnits(rugged, seed).groups);
      if (plan) tasks.add(plan.task);
    }
    expect(tasks).toEqual(new Set(['contact', 'escort', 'attack']));
  });

  it('give the orders: our column or the attack to stop as the primary, no standoff', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 200 && seen.size < 3; seed++) {
      const m = generateMission(seed, world, placeUnits(world, seed).groups, 2);
      if (!m.ground) continue;
      seen.add(m.ground.task);
      expect(m.standoff).toBe(false);
      expect(m.umbrella).toEqual([]);
      if (m.ground.task === 'attack') expect(m.primary.task).toMatch(/^SUPPORT THE ATTACK ON /);
      if (m.ground.task === 'escort') expect(m.primary.task).toMatch(/^ESCORT THE CONVOY TO /);
      if (m.ground.task === 'contact') expect(m.primary.task).toMatch(/^TROOPS IN CONTACT AT .*: STOP THE ATTACK$/);
      if (m.ground.task !== 'contact') expect(m.secondary.group).toBe(m.ground.group.id);
    }
    expect(seen.size).toBe(3);
  });
});
