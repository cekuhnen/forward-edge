// The scout helicopter: an OH-58D with a mast-mounted sight and a laser designator, the other
// kind of team (team.ts). It waits on the pad at the home base until J sends it forward.
//
// J: it flies low to a station on the near side of the primary objective, on the side facing
// you (so a Hellfire from where you are sees its spot), and once there stores the targets it
// can see, the most dangerous first. J again moves it to a new station facing where you are now.
// G lases as with a ground team. After each laser call it moves to a new station by itself.
//
// Risk: it shows only its mast sight while lasing, so the ground spots it half as readily as a
// team; when spotted it takes a hit and moves. Air defence close by and in sight of it on the
// way wears it down. A Hind that sees it hunts it, missiles first (enemy.ts): the scout drops everything and runs to you, and
// it is yours to kill the Hind (a Sidewinder's job) before it catches it. Lost, it counts as
// one of our own units destroyed.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { lineOfSight, MAX_STORED, suitsWeapon, TAB_PRIORITY, unitCentre } from './combat';
import type { Heli } from './flight';
import { clearPath } from './lowfly';
import { gridRef, solidHeight, terrainHeight, HALF, type World } from './terrain';
import { ATTACK_HELI, type Unit } from './units';
import { loseTeam, say, sees, type Team } from './team';
import type { Vec3 } from './vec';

export type ScoutMode = 'pad' | 'transit' | 'station' | 'evade' | 'down' | 'wreck';

export interface Scout {
  x: number;
  y: number;
  z: number;
  heading: number;
  mode: ScoutMode;
  /** Where it is flying to (transit) or watching from (station). */
  dest: [number, number];
  /** The objective it watches. */
  over: [number, number];
  /** The Hind hunting it. */
  hunter: number | null;
  /** Seconds with no Hind on it, while evading. */
  calm: number;
  /** Where you were last, for stations facing you and for running to you. */
  player: [number, number];
  /** Falling, metres a second. */
  vy: number;
}

// ---------------------------------------------------------------- numbers

export const SCOUT_SPEED = 40;
const EVADE_SPEED = 48;
const CRUISE_AGL = 20;
/** Over the hills: it climbs at most this fast, looks this far ahead, and slows to no less than this for a slope. */
const CLIMB = 15;
const LOOK = 300;
const SLOW_CLIMB = 6;
/** On station it hovers this low behind the crest; the sight is a few metres higher. */
const HOVER_AGL = 3;
const MAST = 3;
/** A Hind sees it from this far, with a clear line. */
export const HIND_SEES_SCOUT = 3500;
/** Air defence guns and missiles close by and in sight on the way: health lost per second each. */
const FLAK_RANGE = 1500;
const FLAK_RATE = 1.5;
const AIR_DEFENCE = new Set(['zsu', 's60', 'sa9']);
/** Each Hind burst that finds it. */
export const HIND_BURST = 35;
const HIND_HIT = 0.7;
/** Evading, it turns back once no Hind has been after it this long. */
const CALM = 8;
/** Stations: this far from the objective, within this angle of the line to you. */
const STATION_MIN = 1500;
const STATION_MORE = 1200;
const STATION_SPREAD = 50 * Math.PI / 180;
const ENEMY_CLEAR = 1000;
/** Moving from a station, at least this far. */
const MIN_HOP = 300;

// ---------------------------------------------------------------- set up

/** Parked this far west of the pad point you start on: you face north, the wingman and a co-op guest sit east. */
export const SCOUT_PAD_SIDE = 45;

/** On the pad at (x, z), where you start: parked beside you, not on you. */
export function createScout(world: World, x: number, z: number, over: [number, number]): Scout {
  const px = x - SCOUT_PAD_SIDE;
  return {
    x: px, y: terrainHeight(world, px, z), z, heading: Math.atan2(over[0] - px, -(over[1] - z)),
    mode: 'pad', dest: [px, z], over, hunter: null, calm: 0, player: [x, z], vy: 0,
  };
}

function eye(s: Scout): Vec3 {
  return [s.x, s.y + MAST, s.z];
}

/** Why it cannot lase now, or null when it is on station. */
export function scoutBusy(t: Team): string | null {
  const s = t.scout;
  if (!s) return null;
  switch (s.mode) {
    case 'pad': return 'ON THE PAD. {KeyJ} TO SEND ME FORWARD';
    case 'transit': return `EN ROUTE. ON STATION IN ${Math.ceil(eta(s))} SECONDS`;
    case 'evade': return 'HIND ON ME. CAN NOT LASE';
    default: return null;
  }
}

export function eta(s: Scout): number {
  return Math.hypot(s.dest[0] - s.x, s.dest[1] - s.z) / SCOUT_SPEED;
}

/** In the air and worth shooting at. */
export function scoutFlying(t: Team | null): t is Team & { scout: Scout } {
  return !!t?.scout && t.state !== 'lost' && t.scout.mode !== 'pad' && t.scout.mode !== 'down' && t.scout.mode !== 'wreck';
}

export function scoutPos(s: Scout): Vec3 {
  return [s.x, s.y + 1.5, s.z];
}

// ---------------------------------------------------------------- stations

/**
 * A spot 1.5 to 2.7 km from the objective on the side facing `toward`, with the sight clear to
 * the objective and no enemy close; the highest such. Away from `avoid` if it can.
 */
function station(c: Combat, world: World, s: Scout, toward: [number, number], avoid: Unit | null): [number, number] {
  const [ox, oz] = s.over;
  const base = Math.atan2(toward[0] - ox, -(toward[1] - oz));
  const target: Vec3 = [ox, terrainHeight(world, ox, oz) + 1.5, oz];
  let best: { x: number; z: number; score: number } | null = null;
  for (let k = 0; k < 60; k++) {
    const a = base + (c.rand() * 2 - 1) * STATION_SPREAD;
    const d = STATION_MIN + c.rand() * STATION_MORE;
    const x = ox + Math.sin(a) * d, z = oz - Math.cos(a) * d;
    if (Math.abs(x) > HALF - 300 || Math.abs(z) > HALF - 300) continue;
    // a new position is a new position
    if (s.mode === 'station' && Math.hypot(x - s.x, z - s.z) < MIN_HOP) continue;
    const y = terrainHeight(world, x, z);
    const sight: Vec3 = [x, y + HOVER_AGL + MAST, z];
    if (!lineOfSight(world, sight, target)) continue;
    let score = y;
    if (c.units.some((u) => u.alive && u.enemy && !u.air && Math.hypot(u.x - x, u.z - z) < ENEMY_CLEAR)) score -= 1000;
    if (avoid && lineOfSight(world, unitCentre(avoid), sight)) score -= 500;
    if (!best || score > best.score) best = { x, z, score };
  }
  if (best) return [best.x, best.z];
  // nowhere with a view: as close as the rules allow on your side
  return [ox + Math.sin(base) * STATION_MIN, oz - Math.cos(base) * STATION_MIN];
}

/** J: send the scout forward, or to a new station facing you. */
export function sendScout(c: Combat, world: World) {
  const t = c.team;
  if (!t?.scout) {
    c.note = 'NO SCOUT';
    c.noteAt = c.time;
    return;
  }
  const s = t.scout;
  if (t.state === 'lost') {
    c.note = `${t.callsign} IS LOST`;
    c.noteAt = c.time;
    return;
  }
  if (s.mode === 'evade') {
    say(c, t, 'HIND ON ME. GET IT OFF ME');
    return;
  }
  const lifting = s.mode === 'pad';
  // calling the scout forward costs points; moving it again costs less (scoring.ts); free when the mission sent it
  if (!t.free) {
    if (lifting) c.help.scoutLaunch++;
    else c.help.scoutMove++;
  }
  t.state = 'ready';
  t.target = null;
  s.dest = station(c, world, s, s.player, null);
  s.mode = 'transit';
  say(c, t, `${lifting ? 'LIFTING' : 'MOVING'}. ON STATION AT ${gridRef(s.dest[0], s.dest[1])} IN ${Math.ceil(eta(s))} SECONDS`);
}

/** Its laser time is up, or it was spotted: off to a new station near the old one. */
export function scoutHop(c: Combat, t: Team, world: World, from: Unit | null) {
  const s = t.scout;
  if (!s) return;
  s.dest = station(c, world, s, s.player, from);
  s.mode = 'transit';
  if (!from) say(c, t, `LASER OFF. NEW POSITION IN ${Math.ceil(eta(s))} SECONDS`);
}

/** Damage; at nothing left it goes down. */
export function scoutHit(c: Combat, t: Team, dmg: number) {
  const s = t.scout;
  if (!s || t.state === 'lost') return;
  t.hp -= dmg;
  if (t.hp > 0) return;
  loseTeam(c, t);
  c.alert = `${t.callsign} IS GOING DOWN`;
  s.mode = 'down';
  s.vy = 0;
  s.hunter = null;
}

/** A Hind's burst at it: most find it, and three bring it down. */
export function hindBurst(c: Combat) {
  const t = c.team;
  if (t && scoutFlying(t) && c.rand() < HIND_HIT) {
    scoutHit(c, t, HIND_BURST);
    if (t.state !== 'lost') say(c, t, `HIT. ${Math.round(t.hp)} PERCENT`);
  }
}

// ---------------------------------------------------------------- flight

function fly(s: Scout, world: World, to: [number, number], speed: number, agl: number, dt: number): number {
  const dx = to[0] - s.x, dz = to[1] - s.z;
  const d = Math.hypot(dx, dz);
  if (d > 1) s.heading = Math.atan2(dx, -dz);
  // over the hills and trees ahead, slower toward a steep one, settling down to the hover at the end
  const path = clearPath(world, s.x, s.z, s.y, s.heading, agl, d > 150 ? LOOK : 0, CLIMB, SLOW_CLIMB, solidHeight);
  const step = Math.min(d, Math.min(speed, path.maxSpeed) * dt);
  if (d > 1) {
    s.x += (dx / d) * step;
    s.z += (dz / d) * step;
  }
  s.y += Math.max(-8 * dt, Math.min(CLIMB * dt, path.wantY - s.y));
  s.y = Math.max(s.y, terrainHeight(world, s.x, s.z));
  return d;
}

function hindOnIt(c: Combat, world: World, s: Scout): Unit | null {
  const p = scoutPos(s);
  let best: Unit | null = null;
  let bestD = HIND_SEES_SCOUT;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || !ATTACK_HELI.has(u.kind) || u.air!.falling) continue;
    const d = Math.hypot(u.x - s.x, u.z - s.z);
    if (d < bestD && lineOfSight(world, [u.x, u.y + 2, u.z], p)) {
      best = u;
      bestD = d;
    }
  }
  return best;
}

/** On arrival: store what it sees, the most dangerous first. */
function storeTargets(c: Combat, t: Team, world: World): number {
  const range = (u: Unit) => Math.hypot(u.x - t.p[0], u.z - t.p[2]);
  const seen = c.units.filter((u) => suitsWeapon('hellfire', u) && sees(t, u, world) && !c.stored.some((e) => e.id === u.id))
    .sort((a, b) => TAB_PRIORITY[a.kind] - TAB_PRIORITY[b.kind] || range(a) - range(b));
  let n = 0;
  for (const u of seen) {
    if (c.stored.length >= MAX_STORED) break;
    c.stored.push({ id: u.id, p: unitCentre(u) });
    n++;
  }
  return n;
}

export function stepScout(c: Combat, t: Team, h: Heli, world: World, dt: number) {
  const s = t.scout!;
  if (!h.crashed) s.player = [h.x, h.z];
  if (s.mode === 'wreck' || s.mode === 'pad') {
    t.p = eye(s);
    return;
  }
  if (s.mode === 'down') {
    s.vy += 9.8 * dt;
    s.y -= s.vy * dt;
    s.heading += 3 * dt;
    const ground = terrainHeight(world, s.x, s.z);
    if (s.y <= ground) {
      s.y = ground;
      s.mode = 'wreck';
      c.blasts.push({ kind: 'kill', p: [s.x, ground + 2, s.z], age: 0, life: 2.5 });
      c.events.push({ sound: 'explosion', p: [s.x, ground, s.z] });
    }
    t.p = eye(s);
    return;
  }

  // a Hind after it: drop everything and run to you
  const hind = hindOnIt(c, world, s);
  if (hind && s.mode !== 'evade') {
    s.mode = 'evade';
    s.calm = 0;
    t.state = 'ready';
    t.target = null;
    say(c, t, 'HIND ON ME. RUNNING TO YOU');
  }
  if (s.mode === 'evade') {
    if (hind) {
      s.hunter = hind.id;
      s.calm = 0;
    } else s.calm += dt;
    if (s.calm >= CALM) {
      const dead = s.hunter !== null && !c.units[s.hunter].alive;
      s.hunter = null;
      s.dest = station(c, world, s, s.player, null);
      s.mode = 'transit';
      say(c, t, `${dead ? 'THANKS FOR THE SAVE' : 'LOST THE HIND'}. ON STATION IN ${Math.ceil(eta(s))} SECONDS`);
    } else {
      // close to you it holds off to your side
      const d = Math.hypot(s.player[0] - s.x, s.player[1] - s.z);
      if (d > 250) fly(s, world, s.player, EVADE_SPEED, CRUISE_AGL, dt);
    }
  } else if (s.mode === 'transit') {
    if (fly(s, world, s.dest, SCOUT_SPEED, CRUISE_AGL, dt) < 20) {
      s.mode = 'station';
      t.p = eye(s);
      const n = storeTargets(c, t, world);
      say(c, t, `ON STATION. ${n ? `${n} TARGET${n > 1 ? 'S' : ''} STORED` : 'NO NEW TARGETS'}. {KeyG} FOR LASER`);
    }
  } else if (s.mode === 'station') {
    fly(s, world, s.dest, SCOUT_SPEED, HOVER_AGL, dt);
    // face the objective, sight over the crest
    s.heading = Math.atan2(s.over[0] - s.x, -(s.over[1] - s.z));
  }
  t.p = eye(s);

  // guns and missiles that see it on the move wear it down
  if (s.mode !== 'station') {
    const p = scoutPos(s);
    const flak = c.units.filter((u) => u.alive && u.enemy && !u.air && AIR_DEFENCE.has(u.kind)
      && Math.hypot(u.x - s.x, u.z - s.z) < FLAK_RANGE && lineOfSight(world, unitCentre(u), p)).length;
    if (flak) {
      const was = t.hp;
      scoutHit(c, t, FLAK_RATE * flak * dt);
      if (t.state !== 'lost' && Math.floor(was / 25) !== Math.floor(t.hp / 25)) say(c, t, `TAKING FIRE. ${Math.round(t.hp)} PERCENT`);
    }
  }
}
