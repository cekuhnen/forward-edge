import { describe, expect, it } from 'vitest';
import { createCombat, damage, stepCombat, type Combat, type CombatInput } from '../sim/combat';
import { createCoop } from '../sim/coop';
import { createThreatStates } from '../sim/enemy';
import { createFlyingHeli, type Heli } from '../sim/flight';
import { generateWorld, type World } from '../sim/terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from '../sim/units';
import { CoopFlight, type FlightMsg } from './coopFlight';
import { memoryPair } from './transport';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

function unit(id: number, kind: UnitKind, x: number, z: number): Unit {
  return { id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0 };
}

interface Side {
  c: Combat;
  h: Heli;
  world: World;
  flight: CoopFlight;
}

/** A host and a guest over an in-memory link; the same units on both, as one seed gives. */
function pair(kinds: [UnitKind, number, number][], hostAt: [number, number, number], guestAt: [number, number, number]): { host: Side; guest: Side } {
  const [a, b] = memoryPair();
  const make = (role: 'host' | 'guest', at: [number, number, number], link: typeof a, name: string): Side => {
    const world = flatWorld();
    const c = createCombat(world, 3);
    c.units = kinds.map(([k, x, z], i) => unit(i, k, x, z));
    c.los = c.units.map(() => true);
    c.threats = createThreatStates(c.units);
    c.coop = createCoop(role);
    const h = createFlyingHeli(at[0], at[2], 0, at[1]);
    h.agl = at[1];
    const flight = new CoopFlight(c, world, (m) => link.send(m), name);
    link.onMessage = (m) => flight.handle(m as FlightMsg, h);
    link.onClose = () => flight.end('lost');
    return { c, h, world, flight };
  };
  return { host: make('host', hostAt, a, 'GUEST'), guest: make('guest', guestAt, b, 'HOST') };
}

function run(s: { host: Side; guest: Side }, seconds: number) {
  for (let t = 0; t < seconds; t += DT) {
    for (const side of [s.host, s.guest]) {
      stepCombat(side.c, side.h, side.world, idle(), DT);
      side.flight.step(DT, side.h);
    }
    // the host's eyes on the guest: as if its line-of-sight pass had found every unit in view
    s.host.c.coop?.mates.forEach((m) => m.los.fill(true));
  }
}

describe('co-op flight', () => {
  it('each side sees the other helicopter where it is', () => {
    const s = pair([['truck', 0, -3000]], [0, 40, 0], [500, 60, 200]);
    run(s, 0.2);
    const onHost = s.host.flight.mate!.h;
    expect(onHost.x).toBeCloseTo(500, 0);
    expect(onHost.z).toBeCloseTo(200, 0);
    expect(s.guest.flight.mate!.h.y).toBeGreaterThan(30);
  });

  it('the enemy shoots at the guest, and the rounds fly on the guest computer', () => {
    // a gun that only the guest is near enough to be seen by
    const s = pair([['zsu', 0, -1200]], [0, 40, 9000], [0, 40, 0]);
    run(s, 8);
    expect(s.host.c.threats[0].mark).toBe(1);
    expect(s.guest.c.damage.hits + s.guest.c.enemyRounds.length).toBeGreaterThan(0);
    // nothing flew at the host
    expect(s.host.c.damage.hits).toBe(0);
    expect(s.host.c.enemyRounds.length).toBe(0);
  });

  it("the guest's kill reaches the host, credited to the guest", () => {
    const s = pair([['tank', 0, -3000], ['truck', 100, -3000]], [0, 40, 0], [200, 40, 0]);
    damage(s.guest.c, s.guest.c.units[0], 'hellfire', 1);
    expect(s.guest.c.units[0].alive).toBe(false);
    expect(s.guest.c.kills).toBe(1);
    run(s, 0.1);
    expect(s.host.c.units[0].alive).toBe(false);
    expect(s.host.c.units[0].killer).toBe('mate');
    expect(s.host.c.kills).toBe(0);
  });

  it("the host's kill reaches the guest", () => {
    const s = pair([['tank', 0, -3000]], [0, 40, 0], [200, 40, 0]);
    damage(s.host.c, s.host.c.units[0], 'hellfire', 1);
    run(s, 0.1);
    expect(s.guest.c.units[0].alive).toBe(false);
    expect(s.guest.c.kills).toBe(0);
    expect(s.host.c.kills).toBe(1);
  });

  it('units the host moves move on the guest', () => {
    const s = pair([['tank', 0, -3000]], [0, 40, 0], [200, 40, 0]);
    s.host.c.units[0].x = 60;
    run(s, 1);
    expect(s.guest.c.units[0].x).toBeCloseTo(60, 0);
  });

  it("the Apache fires on the Kiowa's laser and the Hellfire rides it to the target", () => {
    // the target 3 km north of both; the Kiowa (guest) locks it, the Apache (host) has no lock
    const s = pair([['tank', 0, -3000]], [0, 60, 0], [150, 60, 0]);
    s.guest.h.frame = 'kiowa';
    s.guest.c.lock = 0;
    run(s, 0.3);
    expect(s.host.flight.mate!.h.frame).toBe('kiowa');
    expect(s.host.flight.mate!.laser).toBe(0);
    expect(s.host.flight.radio.some((r) => r.includes('LASER ON'))).toBe(true);
    s.host.c.selected = 'hellfire';
    expect(s.host.c.lock).toBe(null);
    stepCombat(s.host.c, s.host.h, s.host.world, { ...idle(), firePressed: true, realistic: true }, DT);
    const m = s.host.c.missiles.find((x) => x.kind === 'hellfire');
    expect(m?.code).toBe('mate');
    // the guest keeps lasing; the missile flies its 3 km
    for (let t = 0; t < 20 && s.host.c.units[0].alive; t += DT) {
      s.guest.c.lock = 0;
      stepCombat(s.host.c, s.host.h, s.host.world, { ...idle(), realistic: true }, DT);
      stepCombat(s.guest.c, s.guest.h, s.guest.world, idle(), DT);
      s.host.flight.step(DT, s.host.h);
      s.guest.flight.step(DT, s.guest.h);
    }
    expect(s.host.c.units[0].alive).toBe(false);
    expect(s.guest.c.units[0].alive).toBe(false);
  });

  it('when the host leaves, the guest fights on alone', () => {
    const s = pair([['zsu', 0, -1200]], [0, 40, 9000], [0, 40, 0]);
    s.host.flight.leave('landed');
    expect(s.guest.c.coop).toBe(null);
    expect(s.guest.flight.radio).toContain('HOST HAS LANDED');
    // its own enemy now: the gun opens up on the guest from this computer
    for (let t = 0; t < 8; t += DT) stepCombat(s.guest.c, s.guest.h, s.guest.world, idle(), DT);
    expect(s.guest.c.damage.hits + s.guest.c.enemyRounds.length).toBeGreaterThan(0);
  });
});
