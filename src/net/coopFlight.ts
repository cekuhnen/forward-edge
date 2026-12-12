// One co-op flight on one computer: what goes over the link while both fly, and what comes back
// (PLAN.md section 15). The host runs the battle; see sim/coop.ts for who owns what.
//
//   both:  'heli'  your helicopter, 20 times a second
//   host:  'units' units that moved, who sees the guest, the smoke; 10 times a second
//          'shots' enemy fire at the guest, and units that died
//   guest: 'shots' your hits on units
//   both:  'gone'  your flight is over (landed, down, or left)
//
// No three.js, no DOM, no network library: the Link is handed in, so tests run two of these
// against each other in memory.

import { damage, killUnit, type Combat } from '../sim/combat';
import { newMate, type EnemyFire, type Mate, type MateHit } from '../sim/coop';
import { enemyFire } from '../sim/enemy';
import type { Heli } from '../sim/flight';
import { SYS } from '../sim/damage';
import { alarmGroup } from '../sim/react';
import type { World } from '../sim/terrain';
import { unitName, type AirState, type Unit } from '../sim/units';

/** Seconds between your helicopter's reports, and the host's unit snapshots. */
const HELI_GAP = 1 / 20;
const UNIT_GAP = 1 / 10;
/** A unit that moved less than this (metres, radians) since the last snapshot is left out. */
const MOVED = 0.05;
/** The guest's units close on the host's positions at this rate (per second); past SNAP they jump. */
const CATCH_UP = 10;
const SNAP = 150;
const AIR_MODES: AirState['mode'][] = ['wait', 'attack', 'extend', 'return'];

export type Gone = 'landed' | 'down' | 'left';

export type FlightMsg =
  | { t: 'heli'; s: number[]; jam: number; chaff: number; fired: number; aft: number; kiowa?: 1; laser?: number }
  | { t: 'units'; u: number[]; see: number[]; smoke: number[] }
  | { t: 'shots'; fire?: EnemyFire[]; hits?: MateHit[]; deaths?: number[] }
  | { t: 'gone'; why: Gone; seed: number };

export function isFlightMsg(m: { t?: unknown }): m is FlightMsg {
  return m.t === 'heli' || m.t === 'units' || m.t === 'shots' || m.t === 'gone';
}

export class CoopFlight {
  private heliT = 0;
  private unitT = 0;
  /** Host: unit positions as last sent. */
  private sent: number[][];
  /** Guest: where the host last put each unit. */
  private goal = new Map<number, [number, number, number, number]>();
  /** Radio lines for the game to show. */
  readonly radio: string[] = [];
  /** The other flight has ended (or the link went): from here on the battle is yours alone. */
  over = false;

  constructor(
    readonly c: Combat,
    private world: World,
    private send: (m: FlightMsg) => void,
    readonly mateName: string,
    /** The mission's seed, so a late 'gone' from another flight is not taken for this one. */
    private seed = 0,
  ) {
    const co = c.coop!;
    co.mates = [newMate(mateName, c.units.length)];
    this.sent = c.units.map((u) => [u.x, u.y, u.z, u.heading]);
  }

  get role() {
    return this.c.coop?.role ?? null;
  }

  get mate(): Mate | null {
    return this.c.coop?.mates[0] ?? null;
  }

  /** A message from the other computer. */
  handle(m: FlightMsg, h: Heli) {
    const co = this.c.coop;
    if (!co) return;
    if (m.t === 'heli') this.takeHeli(m);
    else if (m.t === 'units' && co.role === 'guest') this.takeUnits(m);
    else if (m.t === 'shots') {
      if (co.role === 'guest') {
        for (const e of m.fire ?? []) if (!h.crashed) enemyFire(this.c, h, e);
        for (const id of m.deaths ?? []) {
          const u = this.c.units[id];
          if (!u?.alive) continue;
          killUnit(this.c, u, 'mate');
          this.killCall(u);
        }
      } else {
        for (const [id, kind, f] of m.hits ?? []) {
          const u = this.c.units[id];
          if (!u?.alive) continue;
          damage(this.c, u, kind, f, 'mate');
          if (u.enemy) alarmGroup(this.c, this.world, u.group);
          if (!u.alive) this.killCall(u);
        }
      }
    } else if (m.t === 'gone' && m.seed === this.seed) this.end(m.why);
  }

  /** The other pilot's kill, on the radio. */
  private killCall(u: Unit) {
    this.radio.push(`${this.mateName}: ${u.enemy ? '' : 'OUR '}${unitName(u.kind)} DESTROYED`);
  }

  /** The other side is gone: say so, and fight on alone. */
  end(why: Gone | 'lost') {
    if (this.over) return;
    this.over = true;
    const name = this.mateName;
    this.radio.push(why === 'landed' ? `${name} HAS LANDED` : why === 'down' ? `${name} IS DOWN` : why === 'left' ? `${name} HAS LEFT THE FLIGHT` : `CONTACT LOST WITH ${name}`);
    // the guest's enemy now runs here, from where the host last left it
    this.c.coop = null;
  }

  private takeHeli(m: Extract<FlightMsg, { t: 'heli' }>) {
    const mate = this.mate;
    if (!mate) return;
    const [x, y, z, heading, pitch, roll, vx, vy, vz, agl, crashed, rotor] = m.s;
    Object.assign(mate.h, { x, y, z, heading, pitch, roll, vx, vy, vz, agl, crashed: crashed === 1 });
    mate.rotor = rotor;
    mate.radarJam = (m.jam & 1) !== 0;
    mate.irJam = (m.jam & 2) !== 0;
    mate.chaffUntil = this.c.time + m.chaff;
    mate.firedAt = this.c.time - m.fired;
    mate.aft = m.aft;
    mate.h.frame = m.kiowa ? 'kiowa' : undefined;
    // a Kiowa's laser coming on: the Apache hears it, and can fire on it
    const laser = m.laser ?? null;
    if (m.kiowa && laser !== null && laser !== mate.laser && this.c.units[laser]?.alive) {
      this.radio.push(`${this.mateName}: LASER ON ${unitName(this.c.units[laser].kind)}`);
    }
    mate.laser = laser;
    mate.age = 0;
  }

  private takeUnits(m: Extract<FlightMsg, { t: 'units' }>) {
    const c = this.c;
    for (let i = 0; i + 5 < m.u.length; i += 6) {
      const [id, x, y, z, hdg, air] = m.u.slice(i, i + 6);
      const u = c.units[id];
      if (!u) continue;
      this.goal.set(id, [x, y, z, hdg]);
      if (u.air && air >= 0) u.air.mode = AIR_MODES[air];
    }
    // who of them has you in sight, for your warning receiver
    const seen = new Map<number, number>();
    for (let i = 0; i + 1 < m.see.length; i += 2) seen.set(m.see[i], m.see[i + 1]);
    c.threats.forEach((st, id) => {
      st.seen = seen.has(id);
      st.track = seen.get(id) ?? 0;
      st.mark = 0;
    });
    const smoke = [];
    for (let i = 0; i + 3 < m.smoke.length; i += 4) smoke.push({ x: m.smoke[i], y: m.smoke[i + 1], z: m.smoke[i + 2], age: m.smoke[i + 3] });
    this.world.smoke = smoke;
    c.react.smoke = smoke;
  }

  /** After the frame's steps: move things along, and send what is due. */
  step(dt: number, h: Heli) {
    const co = this.c.coop;
    if (!co || this.over) return;
    const mate = this.mate;
    // between reports the other helicopter carries on as it was going
    if (mate) {
      mate.age += dt;
      if (!mate.h.crashed) {
        mate.h.x += mate.h.vx * dt;
        mate.h.y += mate.h.vy * dt;
        mate.h.z += mate.h.vz * dt;
      }
    }
    if (co.role === 'guest') this.chase(dt);

    this.heliT -= dt;
    if (this.heliT <= 0) {
      this.heliT = HELI_GAP;
      const c = this.c;
      this.send({
        t: 'heli',
        s: [h.x, h.y, h.z, h.heading, h.pitch, h.roll, h.vx, h.vy, h.vz, h.agl, h.crashed ? 1 : 0, h.rotor].map(round2),
        jam: (c.radarJam ? 1 : 0) | (c.irJam ? 2 : 0),
        chaff: round2(Math.max(0, c.chaffUntil - c.time)),
        fired: round2(Math.min(99, c.time - c.firedAt)),
        aft: c.damage.systems[SYS.aftAvionics],
        ...(h.frame === 'kiowa' ? { kiowa: 1 as const } : {}),
        // what our sight is locked on is where our laser is, for the other's Hellfires
        ...(c.lock !== null ? { laser: c.lock } : {}),
      });
    }
    if (co.role === 'host') {
      this.unitT -= dt;
      if (this.unitT <= 0) {
        this.unitT = UNIT_GAP;
        this.send(this.snapshot());
      }
    }
    const shots: Extract<FlightMsg, { t: 'shots' }> = { t: 'shots' };
    if (co.fire.length) shots.fire = co.fire.splice(0);
    if (co.hits.length) shots.hits = co.hits.splice(0);
    if (co.deaths.length) shots.deaths = co.deaths.splice(0);
    if (shots.fire || shots.hits || shots.deaths) this.send(shots);
  }

  /** Your flight is over: tell the other side, which fights on alone. */
  leave(why: Gone) {
    if (!this.over) this.send({ t: 'gone', why, seed: this.seed });
    this.over = true;
    this.c.coop = null;
  }

  /** Host: the units that moved, who sees the guest, and the smoke. */
  private snapshot(): FlightMsg {
    const c = this.c;
    const u: number[] = [];
    c.units.forEach((unit, id) => {
      const last = this.sent[id];
      const moved = Math.abs(unit.x - last[0]) > MOVED || Math.abs(unit.y - last[1]) > MOVED || Math.abs(unit.z - last[2]) > MOVED || Math.abs(unit.heading - last[3]) > 0.01;
      if (!moved) return;
      this.sent[id] = [unit.x, unit.y, unit.z, unit.heading];
      u.push(id, round2(unit.x), round2(unit.y), round2(unit.z), round2(unit.heading), unit.air ? AIR_MODES.indexOf(unit.air.mode) : -1);
    });
    const see: number[] = [];
    c.threats.forEach((st, id) => {
      if (st.mark === 1 && st.seen && c.units[id].alive) see.push(id, round2(st.track));
    });
    const smoke: number[] = [];
    for (const s of this.world.smoke ?? []) smoke.push(round2(s.x), round2(s.y), round2(s.z), round2(s.age));
    return { t: 'units', u, see, smoke };
  }

  /** Guest: units close on where the host has them. */
  private chase(dt: number) {
    const k = Math.min(1, dt * CATCH_UP);
    for (const [id, g] of this.goal) {
      const u = this.c.units[id];
      const dx = g[0] - u.x, dy = g[1] - u.y, dz = g[2] - u.z;
      const far = Math.hypot(dx, dy, dz) > SNAP;
      u.x = far ? g[0] : u.x + dx * k;
      u.y = far ? g[1] : u.y + dy * k;
      u.z = far ? g[2] : u.z + dz * k;
      const turn = Math.atan2(Math.sin(g[3] - u.heading), Math.cos(g[3] - u.heading));
      u.heading = far ? g[3] : u.heading + turn * k;
      if (!far && Math.hypot(dx, dy, dz) < 0.01 && Math.abs(turn) < 0.001) this.goal.delete(id);
    }
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
