// The AI wingman: a second AH-64A, WOLF 2, flown by code. You choose to take it before the
// flight (it costs points: scoring.ts). It waits on the pad beside you and lifts when you do.
//
// Orders (. then a number; on a pad, hold BACK then UP, LEFT, RIGHT, DOWN or Y):
//   1 FOLLOW ME   holds 320 m off your right side, a little behind and lower; fights only Hinds
//   2 HOLD HERE   hovers low in the nearest cover and stays there
//   3 ENGAGE      your lock, or your first stored target: it closes until it sees it and fires
//   4 FREE HUNT   engages what it sees, the most dangerous first, and goes looking when it sees nothing
//   5 RETURN      flies home and lands: out of the fight
//
// It flies a simple path (no flight model): toward a point at up to 70 m/s, turning at a set rate,
// over hills and trees like the scout. Hellfires (fire and forget) for armour and air defence,
// the gun for soft targets close in and for Hinds. Air defence that sees it while it flies or
// hovers high wears it down; Hinds go for it as they go for the scout, missiles and all (enemy.ts). Lost, it counts
// as one of our own units destroyed. Its kills count for the objectives but give half points.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { clearHeight, GUN_DUST_LIFE, gunAnySide, gunBites, gunHit, lineOfSight, suitsWeapon, TAB_PRIORITY, unitCentre } from './combat';
import type { Heli } from './flight';
import { clearPath } from './lowfly';
import { HALF, solidHeight, terrainHeight, type World } from './terrain';
import { threatOf, unitName, type Unit } from './units';
import { add, len, norm, sub, type Vec3 } from './vec';

export type WingOrder = 'follow' | 'hold' | 'engage' | 'hunt' | 'home';
export const WING_ORDERS: WingOrder[] = ['follow', 'hold', 'engage', 'hunt', 'home'];
export const ORDER_NAMES: Record<WingOrder, string> = { follow: 'FOLLOW', hold: 'HOLD', engage: 'ENGAGE', hunt: 'HUNT', home: 'RTB' };

export type WingMode = 'pad' | 'fly' | 'landed' | 'down' | 'wreck';

export interface Wingman {
  callsign: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Ground speed, m/s (for the Hind's aim and the model's nose-down). */
  speed: number;
  hp: number;
  mode: WingMode;
  order: WingOrder;
  /** HOLD: the spot it holds. */
  dest: [number, number];
  /** Unit it is after, or null. */
  target: number | null;
  hellfires: number;
  /** 30 mm bursts left. */
  bursts: number;
  /** Seconds to the next shot. */
  cool: number;
  /** Seconds to the next look round for targets. */
  think: number;
  /** Falling, m/s. */
  vy: number;
}

// ---------------------------------------------------------------- numbers

export const WING_CALLSIGN = 'WOLF 2';
const SPEED = 70;
const TURN = 0.9; // rad/s
const CRUISE_AGL = 25;
/** Over the hills: it climbs at most this fast, looks this far ahead, and slows to no less than this for a slope. */
const CLIMB = 15;
const LOOK = 400;
const SLOW_CLIMB = 6;
const HOVER_AGL = 5;
/** FOLLOW: where it holds, from you: a little behind, and out to the right (in sight from the right window). */
const BEHIND = 120;
const OUT = 320;
/** Hellfires from this far, the gun from this close. */
const HELLFIRE_RANGE = 6000;
const HELLFIRE_MIN = 700;
const GUN_RANGE = 1400;
/** It sees and picks targets out to here. */
const SIGHT = 6000;
const HELLFIRE_GAP = 4;
const BURST_GAP = 2.5;
const ROUNDS = 20;
/** Air defence that can see it: health lost per second each, while it is not hiding low. */
const FLAK = { gun: 1.2, flak: 1, sam: 0.5 };
/** A Hind burst that finds it. */
export const WING_BURST = 30;
const BURST_HIT = 0.6;
/** Hinds come for it from this far. */
export const HIND_SEES_WING = 3500;

// ---------------------------------------------------------------- set up

/** On the pad beside you, facing as you do. */
export function createWingman(world: World, h: Heli): Wingman {
  const x = h.x + Math.cos(h.heading) * 45, z = h.z + Math.sin(h.heading) * 45;
  return {
    callsign: WING_CALLSIGN, x, y: terrainHeight(world, x, z), z, heading: h.heading, speed: 0, hp: 100,
    mode: 'pad', order: 'follow', dest: [x, z], target: null, hellfires: 8, bursts: 12, cool: 0, think: 0, vy: 0,
  };
}

/** In the air and in the fight: something the enemy can shoot at. */
export function wingFlying(w: Wingman | null): w is Wingman {
  return !!w && w.mode === 'fly';
}

export function wingPos(w: Wingman): Vec3 {
  return [w.x, w.y + 2, w.z];
}

function say(c: Combat, w: Wingman, msg: string) {
  c.alert = `${w.callsign}: ${msg}`;
  c.alertAt = c.time;
}

// ---------------------------------------------------------------- orders

/** An order from you. */
export function orderWing(c: Combat, w: Wingman, order: WingOrder, world: World) {
  if (w.mode === 'down' || w.mode === 'wreck') {
    c.note = `${w.callsign} IS LOST`;
    c.noteAt = c.time;
    return;
  }
  if (w.order === 'home' && w.mode === 'landed') {
    say(c, w, 'ON THE GROUND AT HOME. OUT OF THE FIGHT');
    return;
  }
  w.target = null;
  switch (order) {
    case 'follow':
      say(c, w, 'ON YOUR WING');
      break;
    case 'hold':
      w.dest = cover(c, w, world);
      say(c, w, 'HOLDING IN COVER');
      break;
    case 'engage': {
      const id = c.lock ?? c.stored.find((e) => c.units[e.id].alive)?.id ?? null;
      if (id === null) {
        say(c, w, 'NO TARGET. LOCK OR STORE ONE FIRST');
        return;
      }
      w.target = id;
      say(c, w, `ENGAGING ${unitName(c.units[id].kind)}`);
      break;
    }
    case 'hunt':
      say(c, w, 'WEAPONS FREE. HUNTING');
      break;
    case 'home':
      say(c, w, 'RETURNING TO BASE');
      break;
  }
  w.order = order;
  w.think = 0;
}

/** The lowest spot close by that no enemy it knows of can see. */
function cover(c: Combat, w: Wingman, world: World): [number, number] {
  const enemies = c.units.filter((u) => u.alive && u.enemy && !u.air && !u.post && Math.hypot(u.x - w.x, u.z - w.z) < SIGHT);
  let best: [number, number] = [w.x, w.z];
  let bestScore = Infinity;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, d = k === 0 ? 0 : 150 + (k % 3) * 150;
    const x = w.x + Math.sin(a) * d, z = w.z - Math.cos(a) * d;
    if (Math.abs(x) > HALF - 200 || Math.abs(z) > HALF - 200) continue;
    const y = terrainHeight(world, x, z);
    const p: Vec3 = [x, y + HOVER_AGL + 2, z];
    const seen = enemies.filter((u) => lineOfSight(world, unitCentre(u), p)).length;
    const score = seen * 1000 + y;
    if (score < bestScore) {
      bestScore = score;
      best = [x, z];
    }
  }
  return best;
}

// ---------------------------------------------------------------- flight

/** Toward a point at up to `speed`, turning at a set rate; returns the distance left. */
function fly(w: Wingman, world: World, to: [number, number], speed: number, agl: number, dt: number): number {
  const dx = to[0] - w.x, dz = to[1] - w.z;
  const d = Math.hypot(dx, dz);
  // over the hills and trees ahead, slower toward a steep one
  const path = clearPath(world, w.x, w.z, w.y, w.heading, agl, w.speed > 10 ? LOOK : 0, CLIMB, SLOW_CLIMB, solidHeight);
  // slow down on the way in, so it settles on the point instead of circling it
  const want = Math.min(speed, d * 0.6);
  w.speed += Math.max(-10 * dt, Math.min(6 * dt, want - w.speed));
  // a hill coming up: it flares harder
  if (w.speed > path.maxSpeed) w.speed = Math.max(path.maxSpeed, w.speed - 25 * dt);
  if (d > 8) {
    let diff = Math.atan2(dx, -dz) - w.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    // turning on the spot when slow, a wide turn when fast
    const rate = w.speed < 15 ? TURN * 2 : TURN;
    w.heading += Math.max(-rate * dt, Math.min(rate * dt, diff));
    // most of the speed goes where it is heading, so it does not crab sideways at speed
    const along = Math.cos(Math.min(Math.PI / 2, Math.abs(diff)));
    w.x += Math.sin(w.heading) * w.speed * along * dt;
    w.z -= Math.cos(w.heading) * w.speed * along * dt;
  }
  w.y += Math.max(-8 * dt, Math.min(CLIMB * dt, path.wantY - w.y));
  w.y = Math.max(w.y, terrainHeight(world, w.x, w.z));
  return d;
}

/** Turn the nose toward a point, hovering. */
function face(w: Wingman, p: [number, number], dt: number) {
  let diff = Math.atan2(p[0] - w.x, -(p[1] - w.z)) - w.heading;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  w.heading += Math.max(-TURN * 2 * dt, Math.min(TURN * 2 * dt, diff));
}

/** FOLLOW: its spot off your wing. */
export function wingSpot(h: Heli): [number, number] {
  const s = Math.sin(h.heading), co = Math.cos(h.heading);
  return [h.x - s * BEHIND + co * OUT, h.z + co * BEHIND + s * OUT];
}

// ---------------------------------------------------------------- fighting

function sees(w: Wingman, u: Unit, world: World): boolean {
  return u.alive && Math.hypot(u.x - w.x, u.z - w.z) < SIGHT && lineOfSight(world, [w.x, w.y + 3, w.z], unitCentre(u));
}

/** A Hind close and in sight: in any order, it is the first thing to shoot. */
function hindNear(c: Combat, w: Wingman, world: World): Unit | null {
  let best: Unit | null = null;
  let bestD = GUN_RANGE * 1.3;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || !u.air || u.air.falling) continue;
    const d = Math.hypot(u.x - w.x, u.z - w.z);
    if (d < bestD && sees(w, u, world)) {
      best = u;
      bestD = d;
    }
  }
  return best;
}

/** FREE HUNT: the most dangerous thing it can see, then the nearest. */
function huntTarget(c: Combat, w: Wingman, world: World): Unit | null {
  const range = (u: Unit) => Math.hypot(u.x - w.x, u.z - w.z);
  // out of Hellfires it looks only for what the gun can hurt
  const seen = c.units.filter((u) => u.alive && u.enemy && !u.post && range(u) < SIGHT && (w.hellfires > 0 || gunAnySide(u)) && sees(w, u, world));
  seen.sort((a, b) => TAB_PRIORITY[a.kind] - TAB_PRIORITY[b.kind] || range(a) - range(b));
  return seen[0] ?? null;
}

/** The nearest enemy it knows of, to go looking toward. */
function nearestEnemy(c: Combat, w: Wingman): Unit | null {
  let best: Unit | null = null;
  let bestD = Infinity;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air || u.post) continue;
    const d = Math.hypot(u.x - w.x, u.z - w.z);
    if (d < bestD) {
      best = u;
      bestD = d;
    }
  }
  return best;
}

/** A Hellfire already on its way to this unit. */
function inFlightAt(c: Combat, id: number): boolean {
  return c.missiles.some((m) => m.kind === 'hellfire' && m.target === id);
}

/** Shoot at u if it can: a Hellfire for armour and air defence, the gun close in. True if it fired or is waiting to. */
function engage(c: Combat, w: Wingman, u: Unit, world: World, dt: number): boolean {
  const d = Math.hypot(u.x - w.x, u.z - w.z);
  if (!sees(w, u, world)) return false;
  face(w, [u.x, u.z], dt);
  if (w.cool > 0) return true;
  const p: Vec3 = [w.x, w.y + 1.5, w.z];
  const tc = unitCentre(u);
  const hard = suitsWeapon('hellfire', u) && u.kind !== 'truck' && u.kind !== 'infantry';
  if (!u.air && hard && w.hellfires > 0 && d > HELLFIRE_MIN && d < HELLFIRE_RANGE) {
    if (inFlightAt(c, u.id)) return true;
    w.hellfires--;
    w.cool = HELLFIRE_GAP;
    const dir = norm(add(norm(sub(tc, p)), [0, 0.12, 0]));
    c.missiles.push({
      kind: 'hellfire', p, v: [dir[0] * 60, dir[1] * 60, dir[2] * 60], life: 22, travelled: 0, trail: 0,
      target: u.id, aim: tc, laser: false, code: 'own', by: 'wing', ...clearHeight(world, p, tc),
    });
    c.events.push({ sound: 'hellfire', p });
    return true;
  }
  // the gun is no use on concrete, or on a tank it has already done all it can to
  const line = sub(tc, p);
  if (d < GUN_RANGE && w.bursts > 0 && gunBites(u, line)) {
    w.bursts--;
    w.cool = BURST_GAP;
    // hits out of the burst: most close in, few at the far end; Hinds are harder
    const p0 = Math.max(0.05, 0.6 * (1 - d / GUN_RANGE)) * (u.air ? 0.5 : 1);
    let hits = 0;
    for (let i = 0; i < ROUNDS; i++) if (c.rand() < p0) hits++;
    for (let i = 0; i < hits && u.alive; i++) gunHit(c, u, line, null, 'wing');
    c.events.push({ sound: 'cannon', p });
    c.blasts.push({ kind: hits ? 'spark' : 'dust', p: tc, age: 0, life: hits ? 0.4 : GUN_DUST_LIFE });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- damage

/** Damage; at nothing left it goes down, and counts as one of ours lost. */
export function hurtWing(c: Combat, w: Wingman, dmg: number) {
  if (w.mode !== 'fly' && w.mode !== 'landed' && w.mode !== 'pad') return;
  const was = w.hp;
  w.hp -= dmg;
  if (w.hp <= 0) {
    w.hp = 0;
    w.mode = 'down';
    w.vy = 0;
    c.friendlyKills++;
    c.alert = `${w.callsign} IS GOING DOWN`;
    c.alertAt = c.time;
    return;
  }
  // a call each time it drops below 75, 50 and 25 percent
  if (Math.ceil(was / 25) !== Math.ceil(w.hp / 25)) say(c, w, `TAKING FIRE. ${Math.floor(w.hp)} PERCENT`);
}

/** A Hind's burst at it. */
export function wingBurst(c: Combat) {
  const w = c.wing;
  if (wingFlying(w) && c.rand() < BURST_HIT) hurtWing(c, w, WING_BURST);
}

// ---------------------------------------------------------------- step

export function stepWingman(c: Combat, w: Wingman, h: Heli, world: World, dt: number) {
  if (w.mode === 'wreck') return;
  if (w.mode === 'down') {
    w.vy += 9.8 * dt;
    w.y -= w.vy * dt;
    w.heading += 3 * dt;
    const ground = terrainHeight(world, w.x, w.z);
    if (w.y <= ground) {
      w.y = ground;
      w.mode = 'wreck';
      c.blasts.push({ kind: 'kill', p: [w.x, ground + 2, w.z], age: 0, life: 2.5 });
      c.events.push({ sound: 'explosion', p: [w.x, ground, w.z] });
    }
    return;
  }
  // on the pad until you lift
  if (w.mode === 'pad') {
    if (h.agl > 4) {
      w.mode = 'fly';
      say(c, w, 'LIFTING. ON YOUR WING');
    }
    return;
  }
  if (w.mode === 'landed') {
    // landed with you: up again when you lift (not once home for good)
    if (w.order !== 'home' && h.agl > 4) w.mode = 'fly';
    return;
  }
  w.cool -= dt;
  w.think -= dt;

  // a Hind close by: shoot it whatever the order
  const hind = w.order === 'home' ? null : hindNear(c, w, world);
  let busy = hind ? engage(c, w, hind, world, dt) : false;

  switch (w.order) {
    case 'follow': {
      if (h.onGround && Math.hypot(h.x - w.x, h.z - w.z) < 600) {
        // you landed: it sets down beside you
        const spot = wingSpot(h);
        if (fly(w, world, spot, SPEED * 0.5, 0, dt) < 10 && w.y - terrainHeight(world, w.x, w.z) < 1) {
          w.mode = 'landed';
          w.speed = 0;
        }
        break;
      }
      if (!busy) fly(w, world, wingSpot(h), SPEED, Math.max(12, Math.min(CRUISE_AGL, h.agl - 5)), dt);
      else w.speed = Math.max(0, w.speed - 10 * dt);
      break;
    }
    case 'hold':
      fly(w, world, w.dest, SPEED, HOVER_AGL, dt);
      break;
    case 'engage': {
      const u = w.target !== null ? c.units[w.target] : null;
      if (!u || !u.alive) {
        say(c, w, u ? 'TARGET DESTROYED. BACK ON YOUR WING' : 'BACK ON YOUR WING');
        w.order = 'follow';
        w.target = null;
        break;
      }
      if (!busy && w.hellfires === 0 && !gunAnySide(u)) {
        say(c, w, 'NO HELLFIRES FOR THAT ONE. BACK ON YOUR WING');
        w.order = 'follow';
        w.target = null;
        break;
      }
      if (!busy) busy = engage(c, w, u, world, dt);
      if (!busy) {
        if (w.hellfires === 0 && w.bursts === 0) {
          say(c, w, 'WINCHESTER. BACK ON YOUR WING');
          w.order = 'follow';
          break;
        }
        fly(w, world, [u.x, u.z], SPEED, CRUISE_AGL, dt);
      } else w.speed = Math.max(0, w.speed - 10 * dt);
      break;
    }
    case 'hunt': {
      if (w.hellfires === 0 && w.bursts === 0) {
        say(c, w, 'WINCHESTER. BACK ON YOUR WING');
        w.order = 'follow';
        break;
      }
      if (w.think <= 0) {
        w.think = 1;
        w.target = huntTarget(c, w, world)?.id ?? null;
      }
      const u = w.target !== null ? c.units[w.target] : null;
      if (!busy && u && u.alive) busy = engage(c, w, u, world, dt);
      if (!busy) {
        const go = u && u.alive ? u : nearestEnemy(c, w);
        if (go) fly(w, world, [go.x, go.z], SPEED, CRUISE_AGL, dt);
        else fly(w, world, wingSpot(h), SPEED, CRUISE_AGL, dt);
      } else w.speed = Math.max(0, w.speed - 10 * dt);
      break;
    }
    case 'home': {
      const home = world.home;
      const d = fly(w, world, [home.x + 60, home.z], SPEED, Math.hypot(home.x - w.x, home.z - w.z) > 300 ? CRUISE_AGL : 0, dt);
      if (d < 15 && w.y - terrainHeight(world, w.x, w.z) < 1) {
        w.mode = 'landed';
        w.speed = 0;
        say(c, w, 'ON THE GROUND AT HOME');
      }
      break;
    }
  }

  // air defence that can see it, while it is flying or hovering high, wears it down
  const p = wingPos(w);
  const agl = w.y - terrainHeight(world, w.x, w.z);
  if (w.mode === 'fly' && (agl > HOVER_AGL + 3 || w.speed > 15)) {
    let rate = 0;
    for (const u of c.units) {
      if (!u.alive || !u.enemy || u.air || u.post) continue;
      const t = threatOf(u.kind, c.line);
      if (!t) continue;
      // eyes reach less far at night and in haze; radar does not care
      const reach = t.range * (t.track === 'radar' ? 1 : c.airSight * (c.night ? 0.5 : 1));
      if (Math.hypot(u.x - w.x, u.z - w.z) < reach && lineOfSight(world, unitCentre(u), p)) rate += FLAK[t.weapon];
    }
    if (rate) hurtWing(c, w, rate * dt);
  }
}

/** How many Hellfires and bursts it has left, for the status line. */
export function wingStatus(w: Wingman): string {
  if (w.mode === 'down' || w.mode === 'wreck') return `${w.callsign} LOST`;
  return `${w.callsign} ${ORDER_NAMES[w.order]} ${Math.round(w.hp)}% HF ${w.hellfires}`;
}

/** Ground distance to it, for the radio. */
export function wingRange(w: Wingman, h: Heli): number {
  return len([w.x - h.x, 0, w.z - h.z]);
}
