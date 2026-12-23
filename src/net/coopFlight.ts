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

import { damage, killUnit, pinUnit, spanFalls, wearSights, type Blast, type BlastKind, type Combat, type CombatEvent, type CombatSound, type Missile } from '../sim/combat';
import { newMate, type EnemyFire, type Mate, type MateHit, type MateLaunch } from '../sim/coop';
import { enemyFire } from '../sim/enemy';
import type { Heli } from '../sim/flight';
import { SYS } from '../sim/damage';
import { alarmGroup } from '../sim/react';
import type { World } from '../sim/terrain';
import { dropSpan, wearSpans, type SpanDrop, type SpanHit } from '../sim/bridges';
import { unitName, type AirState, type Unit } from '../sim/units';

/** Seconds between your helicopter's reports, and the host's unit snapshots. */
const HELI_GAP = 1 / 20;
const UNIT_GAP = 1 / 10;
/** How often the flying things are pictured for the other computer. */
const FX_GAP = 1 / 10;
/** A picture not followed by another this long is stale: the things in it have landed or gone. */
const FX_STALE = 0.35;
/**
 * Bursts and puffs that go across. Not 'kill': a kill blows up on both computers already, as the
 * kill itself goes across. The order is the wire code.
 */
const FX_BLASTS: BlastKind[] = ['darts', 'spark', 'dust', 'rocket', 'hellfire', 'smoke', 'trail', 'dud', 'flare', 'chaff', 'flash', 'flak', 'earth', 'shell', 'pall', 'hedp'];
/** Weapon sounds that go across, heard by distance. Not 'explosion', which comes with the kill. */
const FX_SOUNDS: CombatSound[] = ['cannon', 'rocket', 'hellfire', 'sidewinder', 'impact'];
const MISSILE_KINDS: Missile['kind'][] = ['rocket', 'hellfire', 'sidewinder'];
/** A unit that moved less than this (metres, radians) since the last snapshot is left out. */
const MOVED = 0.05;
/** The guest's units close on the host's positions at this rate (per second); past SNAP they jump. */
const CATCH_UP = 10;
const SNAP = 150;
const AIR_MODES: AirState['mode'][] = ['wait', 'attack', 'extend', 'return', 'search', 'patrol'];

export type Gone = 'landed' | 'down' | 'left';

export type FlightMsg =
  | { t: 'heli'; s: number[]; jam: number; chaff: number; fired: number; aft: number; kiowa?: 1; laser?: number }
  | { t: 'units'; u: number[]; see: number[]; smoke: number[]; gun?: number[]; shot?: number[] }
  | { t: 'shots'; fire?: EnemyFire[]; hits?: MateHit[]; deaths?: number[]; launches?: MateLaunch[]; spanHits?: SpanHit[]; spanDrops?: SpanDrop[] }
  | { t: 'gone'; why: Gone; seed: number }
  /** One pause for both: either player pauses the flight, and either continues it. */
  | { t: 'pause'; on: boolean }
  /**
   * What is flying round this pilot, flat: our rounds and enemy rounds at us (p, v; enemy ones
   * with an mg flag), shells (p, v), our missiles (kind, p, v), enemy missiles (p, v), new
   * bursts (kind, p, age, life) and our weapon sounds (kind, p).
   */
  | { t: 'fx'; r: number[]; e: number[]; s: number[]; m: number[]; em: number[]; b: number[]; snd: number[] };

export function isFlightMsg(m: { t?: unknown }): m is FlightMsg {
  return m.t === 'heli' || m.t === 'units' || m.t === 'shots' || m.t === 'gone' || m.t === 'pause' || m.t === 'fx';
}

export class CoopFlight {
  private heliT = 0;
  private unitT = 0;
  /** Host: unit positions as last sent. */
  private sent: number[][];
  /** Host: each gun's last shell time as sent, so each shot's flash goes once. */
  private sentShot = new Map<number, number>();
  /** Guest: where the host last put each unit. */
  private goal = new Map<number, [number, number, number, number]>();
  /** Radio lines for the game to show. */
  readonly radio: string[] = [];
  /** The other flight has ended (or the link went): from here on the battle is yours alone. */
  over = false;
  /** The other player has paused the flight, and nobody has continued it yet. */
  matePaused = false;
  /** Pauses (true) and continues (false) from the other player, for the game to act on. */
  readonly pauses: boolean[] = [];
  /** The other pilot's weapon sounds, and (guest) the host's enemy guns, for the game to play by distance. */
  readonly sounds: CombatEvent[] = [];
  private fxT = 0;
  /** Bursts already sent. */
  private sentBlasts = new WeakSet<Blast>();
  /** The last picture was empty: no need to send another. */
  private fxEmpty = false;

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
        for (const e of m.fire ?? []) {
          // gun sounds go straight to the game: the next combat step would clear them from its events
          if (e.k === 'sound') this.sounds.push({ sound: e.sound, p: e.p });
          else if (!h.crashed) enemyFire(this.c, h, e);
        }
        for (const d of m.deaths ?? []) {
          // -1 - id: destroyed in the ground fight (troops.ts), nobody's kill and no call
          const ground = d < 0;
          const u = this.c.units[ground ? -1 - d : d];
          if (!u?.alive) continue;
          killUnit(this.c, u, ground ? 'troops' : 'mate');
          if (!ground) this.killCall(u);
        }
        // bridge spans the host has seen fall, ours or theirs (PLAN.md 24.2)
        for (const d of m.spanDrops ?? []) if (dropSpan(this.world, d.bridge, d.span)) spanFalls(this.c, this.world, d);
      } else {
        // the guest's missiles at a Hind: it may see them coming (enemy.ts defend)
        for (const l of m.launches ?? []) co.aams.push({ ...l, at: this.c.time });
        for (const [id, kind, f, effect] of m.hits ?? []) {
          const u = this.c.units[id];
          if (!u?.alive) continue;
          if (effect === 1) pinUnit(this.c, u, 'mate');
          if (effect === 2) wearSights(this.c, u, f, 'mate');
          if (effect) continue;
          damage(this.c, u, kind, f, 'mate');
          if (u.enemy) alarmGroup(this.c, this.world, u.group, [u.x, u.y, u.z]);
          if (!u.alive) this.killCall(u);
        }
        // the guest's warheads on a bridge: the host's spans are the ones that fall
        for (const d of wearSpans(this.world, m.spanHits ?? [])) spanFalls(this.c, this.world, d, 'mate');
      }
    } else if (m.t === 'gone' && m.seed === this.seed) this.end(m.why);
    else if (m.t === 'fx') this.takeFx(m);
    else if (m.t === 'pause') {
      this.matePaused = m.on;
      this.pauses.push(m.on);
    }
  }

  /** You paused (true) or continued (false): the other game does the same. */
  setPause(on: boolean) {
    // continuing ends their pause too
    if (!on) this.matePaused = false;
    if (!this.over) this.send({ t: 'pause', on });
  }

  /** The other pilot's kill, on the radio. */
  private killCall(u: Unit) {
    this.radio.push(`${this.mateName}: ${u.enemy ? '' : 'OUR '}${unitName(u.kind)} DESTROYED`);
  }

  /** The other side is gone: say so, and fight on alone. */
  end(why: Gone | 'lost') {
    if (this.over) return;
    this.over = true;
    this.matePaused = false;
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
    const co = c.coop!;
    co.guns.clear();
    const gun = m.gun ?? [];
    for (let i = 0; i + 1 < gun.length; i += 2) co.guns.set(gun[i], gun[i + 1]);
    for (const id of m.shot ?? []) co.gunShotAt.set(id, c.time);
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
  step(dt: number, h: Heli, held = false) {
    const co = this.c.coop;
    if (!co || this.over) return;
    const mate = this.mate;
    // between reports the other helicopter carries on as it was going; not while the flight is paused
    if (mate) {
      mate.age += dt;
      if (!mate.h.crashed && !held) {
        mate.h.x += mate.h.vx * dt;
        mate.h.y += mate.h.vy * dt;
        mate.h.z += mate.h.vz * dt;
      }
    }
    if (co.role === 'guest') this.chase(dt);
    this.moveGhosts(dt, held);
    this.fxT -= dt;
    if (this.fxT <= 0) {
      this.fxT = FX_GAP;
      this.sendFx();
    }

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
    if (co.launches.length) shots.launches = co.launches.splice(0);
    if (co.deaths.length) shots.deaths = co.deaths.splice(0);
    if (co.spanHits.length) shots.spanHits = co.spanHits.splice(0);
    if (co.spanDrops.length) shots.spanDrops = co.spanDrops.splice(0);
    if (shots.fire || shots.hits || shots.deaths || shots.launches || shots.spanHits || shots.spanDrops) this.send(shots);
  }

  /** Your flight is over: tell the other side, which fights on alone. */
  leave(why: Gone) {
    if (!this.over) this.send({ t: 'gone', why, seed: this.seed });
    this.over = true;
    this.c.coop = null;
  }

  /** Our weapon sounds, as the game plays them, to go across with the next picture. */
  heard(events: CombatEvent[]) {
    const co = this.c.coop;
    if (!co || this.over) return;
    for (const e of events) if (FX_SOUNDS.includes(e.sound)) co.heard.push(e);
  }

  /** The picture of what flies round us: our weapons and the enemy fire at us. */
  private sendFx() {
    const c = this.c;
    const co = c.coop!;
    const pv = (out: number[], p: number[], v: number[]) => out.push(...p.map(round1), ...v.map(round1));
    const r: number[] = [], e: number[] = [], s: number[] = [], m: number[] = [], em: number[] = [], b: number[] = [], snd: number[] = [];
    for (const x of c.rounds) pv(r, x.p, x.v);
    for (const x of c.enemyRounds) {
      if (x.dark) continue;
      pv(e, x.p, x.v);
      e.push(x.mg ? 1 : 0);
    }
    for (const x of c.shells) pv(s, x.p, x.v);
    for (const x of c.missiles) {
      m.push(MISSILE_KINDS.indexOf(x.kind));
      pv(m, x.p, x.v);
    }
    for (const x of c.enemyMissiles) pv(em, x.p, x.v);
    for (const x of c.blasts) {
      if (this.sentBlasts.has(x)) continue;
      this.sentBlasts.add(x);
      const k = FX_BLASTS.indexOf(x.kind);
      if (k >= 0) b.push(k, ...x.p.map(round1), round2(x.age), round2(x.life));
    }
    for (const x of co.heard.splice(0)) snd.push(FX_SOUNDS.indexOf(x.sound), ...x.p.map(round1));
    const empty = !r.length && !e.length && !s.length && !m.length && !em.length && !b.length && !snd.length;
    if (empty && this.fxEmpty) return;
    this.fxEmpty = empty;
    this.send({ t: 'fx', r, e, s, m, em, b, snd });
  }

  /** The other computer's picture: it replaces what was flying, and adds its new bursts. */
  private takeFx(m: Extract<FlightMsg, { t: 'fx' }>) {
    const g = this.c.coop?.ghosts;
    if (!g) return;
    const vec = (a: number[], i: number): [number, number, number] => [a[i], a[i + 1], a[i + 2]];
    g.rounds = [];
    for (let i = 0; i + 5 < m.r.length; i += 6) g.rounds.push({ p: vec(m.r, i), v: vec(m.r, i + 3), life: 1 });
    g.enemyRounds = [];
    for (let i = 0; i + 6 < m.e.length; i += 7) g.enemyRounds.push({ p: vec(m.e, i), v: vec(m.e, i + 3), life: 1, mg: m.e[i + 6] === 1 });
    g.shells = [];
    for (let i = 0; i + 5 < m.s.length; i += 6) g.shells.push({ p: vec(m.s, i), v: vec(m.s, i + 3), fuse: 1 });
    g.missiles = [];
    for (let i = 0; i + 6 < m.m.length; i += 7) {
      g.missiles.push({ kind: MISSILE_KINDS[m.m[i]] ?? 'rocket', p: vec(m.m, i + 1), v: vec(m.m, i + 4), life: 1, travelled: 0, trail: 0 });
    }
    g.enemyMissiles = [];
    for (let i = 0; i + 5 < m.em.length; i += 6) g.enemyMissiles.push({ p: vec(m.em, i), v: vec(m.em, i + 3) });
    for (let i = 0; i + 5 < m.b.length; i += 6) {
      const kind = FX_BLASTS[m.b[i]];
      if (kind) g.blasts.push({ kind, p: vec(m.b, i + 1), age: m.b[i + 4], life: m.b[i + 5] });
    }
    for (let i = 0; i + 3 < m.snd.length; i += 4) {
      const sound = FX_SOUNDS[m.snd[i]];
      if (sound) this.sounds.push({ sound, p: vec(m.snd, i + 1) });
    }
    g.age = 0;
  }

  /** Between pictures the other side's shots fly on as they were going; bursts grow old and go. */
  private moveGhosts(dt: number, held: boolean) {
    const g = this.c.coop?.ghosts;
    if (!g || held) return;
    g.age += dt;
    if (g.age > FX_STALE) {
      g.rounds = [];
      g.enemyRounds = [];
      g.shells = [];
      g.missiles = [];
      g.enemyMissiles = [];
    }
    for (const list of [g.rounds, g.enemyRounds, g.shells, g.missiles, g.enemyMissiles]) {
      for (const x of list) {
        x.p[0] += x.v[0] * dt;
        x.p[1] += x.v[1] * dt;
        x.p[2] += x.v[2] * dt;
      }
    }
    for (const b of g.blasts) b.age += dt;
    g.blasts = g.blasts.filter((b) => b.age < b.life);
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
    // the guns firing, at either of us, for the guest's muzzle flashes
    const gun: number[] = [], shot: number[] = [];
    c.threats.forEach((st, id) => {
      if (!c.units[id].alive) return;
      const flags = (st.stream > 0 ? 1 : 0) | (st.burst > 0 ? 2 : 0);
      if (flags) gun.push(id, flags);
      if (st.shotAt > (this.sentShot.get(id) ?? -99)) {
        this.sentShot.set(id, st.shotAt);
        shot.push(id);
      }
    });
    return { t: 'units', u, see, smoke, ...(gun.length ? { gun } : {}), ...(shot.length ? { shot } : {}) };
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

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
