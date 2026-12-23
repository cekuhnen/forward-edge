// The Hokum (Ka-50), PLAN.md section 33: the enemy's helicopter hunter, in the 1997 cockpit and in
// Western Europe only. One a sector, a pair on hazardous duty; none once the war's has been shot down.
//
// It hunts helicopters (our scout first, then you, the other player, the wingman) and leaves the
// air assaults and raids to the Hinds. It patrols behind the front from one lookout spot to the
// next, waits there and looks; scrambled to a post's grid it goes before a Hind; and its warning
// receiver hears our Longbow radar sweep, so a sweep over it tells it where you are.
//
// It flies no faster than a Hind but turns twice as hard, and its coaxial rotors let it stop and
// swing its nose round on the spot: it doesn't charge past like a Hind, it stands off and shoots.
// After a shot it slides sideways for a few seconds.
//
// Its weapon is the Vikhr: a laser beam rider like our Starstreak. It ranges you with the laser
// for a moment first (the LASER warning in the cockpit), then the missile rides the beam from the
// Hokum to you. Flares do nothing to it: get the ground or smoke between you and the Hokum, or
// kill it, and the missile goes off the beam and flies on. Close in, a fixed 30 mm cannon that it
// aims by turning. At our troops only when there is no helicopter to hunt: a couple of Vikhrs at
// armour, and its rockets at our ground team. It defends itself as a Hind does (flares, breaks,
// ducks from Starstreaks, goes home crippled), and its cockpit is armoured against our gun.

import type { Combat, Vec3 } from './combat';
import { lineOfSight, unitCentre } from './combat';
import type { Heli } from './flight';
import type { Body } from './coop';
import {
  BASE_COVER, CLUTTER_AGL, CLUTTER_RANGE, CRIPPLED_AGL, CRIPPLED_SPEED, DUCK_SINK, DUCK_TURN, HIND_BREAK_AGL, HIND_BREAK_OFF, HIND_CLIMB, HIND_EYES, HIND_FLOOR,
  HIND_LOOK, HIND_SIGHT, HIND_SPEED, SALVO_SPREAD, clockBearing, cripple, defend, duck, fireRound, heliCentre, hindPath, hurt, shoot, visualRange, type Mark, type ThreatState,
} from './enemy';
import { heardBeam } from './radar';
import { searchEyes, searchHeading } from './scramble';
import { SEARCH_RANGE } from './react';
import { HIND_SEES_SCOUT, hindBurst, scoutFlying, scoutHit, scoutPos } from './scout';
import { hindFindsTeam, say, teamBurst, teamHuntable } from './team';
import { armoured, hindTroopTarget, troopBurst } from './troops';
import { HIND_SEES_WING, hurtWing, WING_CALLSIGN, wingBurst, wingFlying, wingPos } from './wingman';
import { blast } from './combat';
import { clamp, G, gauss } from './math';
import { inTreeCover, solidHeight, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit } from './units';
import { add, dot, len, norm, sub, turnToward } from './vec';

/** Vikhrs aboard: six a side would be twelve; the game gives it six. */
export const HOKUM_VIKHR = 6;
/** Of them, at most this many go at our armour in a sortie (the rest are for helicopters). */
export const HOKUM_GROUND_VIKHR = 2;
/** Rocket salvos (S-8), only at our ground team. */
export const HOKUM_SALVOS = 2;
/** It fires a Vikhr from this far, metres: no nearer (the missile must gather) nor farther. */
export const VIKHR_MIN = 1000;
export const VIKHR_MAX = 6000;
/** The Vikhr's top speed, m/s, the speed it leaves the tube at, and how fast it gets there. */
export const VIKHR_SPEED = 600;
const VIKHR_START = 120;
const VIKHR_ACCEL = 1000;
/** It steers for a point on the beam this far ahead of itself, metres, and turns this hard, rad/s. */
const VIKHR_LEAD = 250;
const VIKHR_TURN = 5;
/** The beam's aim wanders this much round the target, metres (times the line's spread). */
const VIKHR_WANDER = 1.2;
/** Proximity fuse against a helicopter, metres: full harm within VIKHR_CORE, falling off to the fuse. */
export const VIKHR_FUSE = 4;
const VIKHR_CORE = 2;
/** Seconds of laser on its prey before it fires (times the line's reload). */
export const LASE_TIME = 2.5;
/** The laser warning stays lit this long after the last step it was on you, seconds. */
export const LASE_HOLD = 0.4;
/** It lases only with its nose this close on its prey, radians: it aims the whole helicopter. */
const LASE_CONE = 0.06;
/** Between any two Vikhrs from the sector's Hokums, seconds: a pair never fires two at once. */
export const VIKHR_GAP = 10;
/** Top speed (a Hind's), turn rate in forward flight and on the spot (rad/s), and how fast it stops. */
export const HOKUM_SPEED = HIND_SPEED;
const HOKUM_TURN = 0.6;
export const PEDAL_TURN = 1.6;
const HOKUM_BRAKE = 15;
/** Sliding sideways after a shot: this fast, m/s, this long, seconds. */
const SLIP_SPEED = 10;
const SLIP_TIME = 4;
/** On patrol: this fast, this low, holding at each spot this long (and as much again at random), seconds. */
const PATROL_SPEED = 35;
const PATROL_AGL = 15;
const PATROL_HOLD = 10;
/** It lifts off for its first patrol this long after the flight starts (and as much again at random). */
const PATROL_START = 20;
/** Its lookout spots: this many, this far from home, metres. */
const SPOTS = 4;
const SPOT_NEAR = 1500;
const SPOT_FAR = 3000;
/** Stand-off hover, metres over the ground. */
const HOVER_AGL = 15;
/** Its prey out of sight this long, seconds, it gives up and goes back to its patrol. */
const LOST_TIME = 10;
/** The second of a pair keeps this far off its lead, metres. */
const PAIR_OFF = 400;
/** Its cannon: in reach, nose this close on, rounds a burst, seconds between bursts. */
const GUN_RANGE = 2500;
const GUN_CONE = 0.1;
const GUN_BURST = 18;
const GUN_GAP = 2;
/** Rockets at our ground team: from this range, this fast (m/s), so often. */
const ROCKET_MIN = 500;
const ROCKET_MAX = 2500;
const ROCKET_CONE = 0.15;
const ROCKET_SPEED = 550;
const ROCKET_GAP = 6;
const SALVO = 4;
/** Our scout counts as this much nearer (it's what a hunter is for), a Kiowa as half. */
const SCOUT_PULL = 0.4;
const KIOWA_PULL = 0.5;
/** Its hit sphere is slimmer than a Hind's: our eyes find it this much later (spotting.ts). */
export const HOKUM_SEEN = 0.8;
/** Our 30 mm does this share of its damage: the cockpit is armoured (combat.ts damage). */
export const HOKUM_GUN_ARMOUR = 2 / 3;

/** A Vikhr in flight: from which Hokum, at whom, and whether it has lost the beam. */
export interface Vikhr {
  p: Vec3;
  v: Vec3;
  firer: number;
  at: 'you' | 'wing' | 'scout';
  /** Where on the target the beam is held, off its centre, metres. */
  wander: Vec3;
  life: number;
  trail: number;
  closest: number;
  lost: boolean;
}

/** Hokums for a flight: 1997 cockpit, Western Europe, a pair on hazardous duty, none once the war's is down. */
export function hokumsFor(region: string, cockpit: string, style: string, down: boolean): number {
  if (region !== 'europe' || cockpit === 'classic' || down) return 0;
  return style === 'hazardous' ? 2 : 1;
}

/** The laser is on helicopter `h` from `from`: the warning lights, the first time with a call. */
export function lasedBy(c: Combat, h: Body, from: Vec3) {
  if (c.time >= c.lasedUntil + 1) {
    c.alert = wingAbout(c) ? `${WING_CALLSIGN}: HOKUM LASING YOU, ${clockBearing(h, from[0], from[2])}` : `LASER WARNING ${clockBearing(h, from[0], from[2])}`;
    c.alertAt = c.time;
  }
  c.lasedUntil = c.time + LASE_HOLD;
  c.laseFrom = [from[0], from[1], from[2]];
}

function wingAbout(c: Combat): boolean {
  return wingFlying(c.wing);
}

/** A Vikhr leaves the tube of Hokum `firer` at `at`. */
export function launchVikhr(c: Combat, h: Body, firer: number, from: Vec3, at: Vikhr['at']) {
  const to = at === 'you' ? heliCentre(h) : at === 'wing' && c.wing ? wingPos(c.wing) : c.team?.scout ? scoutPos(c.team.scout) : heliCentre(h);
  const dir = norm(sub(to, from));
  const w = VIKHR_WANDER * c.skill.spread;
  c.vikhrs.push({ p: [...from] as Vec3, v: [dir[0] * VIKHR_START, dir[1] * VIKHR_START, dir[2] * VIKHR_START], firer, at, wander: [gauss(c.rand) * w, gauss(c.rand) * w * 0.6, gauss(c.rand) * w], life: VIKHR_MAX / VIKHR_SPEED + 3, trail: 0, closest: Infinity, lost: false });
  c.events.push({ sound: 'launch', p: from });
  const km = (len(sub(to, from)) / 1000).toFixed(1);
  if (at === 'you') {
    c.alert = `VIKHR LAUNCH ${clockBearing(h, from[0], from[2])} ${km} KM`;
    c.alertAt = c.time;
  } else if (at === 'wing') {
    c.alert = `${WING_CALLSIGN}: LASED, MISSILE IN THE AIR`;
    c.alertAt = c.time;
  } else if (c.team) say(c, c.team, 'LASER ON US. MISSILE INBOUND');
}

/** Where a Vikhr's target is now, or null once it is down or landed. */
function vikhrAim(c: Combat, h: Heli, at: Vikhr['at']): Vec3 | null {
  if (at === 'you') return h.crashed ? null : heliCentre(h);
  if (at === 'wing') return wingFlying(c.wing) ? wingPos(c.wing) : null;
  return scoutFlying(c.team) ? scoutPos(c.team.scout) : null;
}

/** The closest a step's path came to `p`: the distance and where. */
function closest(a: Vec3, b: Vec3, p: Vec3): { d: number; at: Vec3 } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0;
  const at = add(a, ab, t);
  return { d: len(sub(p, at)), at };
}

/**
 * Vikhrs in flight. Each rides the beam from its Hokum to its target, steering for a point on
 * that line ahead of itself; the beam is gone for good once the Hokum is down or the ground or
 * smoke comes between, and then it flies on under gravity and misses. On a co-op guest the
 * Vikhrs at the guest fly here, against the Hokum as the host last sent it.
 */
export function stepVikhrs(c: Combat, h: Heli, world: World, dt: number) {
  if (!c.vikhrs.length) return;
  const keep: Vikhr[] = [];
  for (const m of c.vikhrs) {
    const tc = vikhrAim(c, h, m.at);
    const f = c.units[m.firer];
    const eye: Vec3 | null = f && f.alive ? [f.x, f.y + 2, f.z] : null;
    if (!m.lost && (!tc || !eye || !lineOfSight(world, eye, tc))) m.lost = true;
    const speed = Math.min(VIKHR_SPEED, len(m.v) + VIKHR_ACCEL * dt);
    if (!m.lost && tc && eye) {
      const aim = add(tc, m.wander);
      const beam = norm(sub(aim, eye));
      const along = Math.min(len(sub(aim, eye)), dot(sub(m.p, eye), beam) + VIKHR_LEAD);
      const dir = turnToward(norm(m.v), norm(sub(add(eye, beam, along), m.p)), VIKHR_TURN * dt);
      m.v = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
    } else {
      const dir = norm(m.v);
      m.v = [dir[0] * speed, dir[1] * speed - G * dt, dir[2] * speed];
    }
    const p1 = add(m.p, m.v, dt);
    m.trail -= dt;
    if (m.trail <= 0) {
      c.blasts.push({ kind: 'trail', p: [...m.p] as Vec3, age: 0, life: 1.2 });
      m.trail = 0.03;
    }
    m.life -= dt;
    if (tc) {
      const near = closest(m.p, p1, tc);
      m.closest = Math.min(m.closest, near.d);
      // the fuse: a burst at the closest point, harm by how close
      if (near.d < VIKHR_FUSE) {
        c.blasts.push({ kind: 'rocket', p: near.at, age: 0, life: 0.8 });
        c.events.push({ sound: 'explosion', p: near.at });
        vikhrHits(c, m.at, near.d);
        continue;
      }
    }
    m.p = p1;
    const passed = m.closest < 60 && tc !== null && len(sub(tc, m.p)) > m.closest + 30;
    if (m.life <= 0 || passed || m.p[1] <= solidHeight(world, m.p[0], m.p[2])) {
      c.blasts.push({ kind: 'dud', p: [...m.p] as Vec3, age: 0, life: 0.4 });
      continue;
    }
    keep.push(m);
  }
  c.vikhrs = keep;
}

/** A Vikhr bursts `d` metres from its target: a warhead's harm close in, splinters farther out. */
function vikhrHits(c: Combat, at: Vikhr['at'], d: number) {
  const full = d <= VIKHR_CORE || c.rand() < 1 - (d - VIKHR_CORE) / (2 * (VIKHR_FUSE - VIKHR_CORE));
  if (at === 'wing') {
    if (c.wing) hurtWing(c, c.wing, full ? 50 : 20);
    return;
  }
  if (at === 'scout') {
    if (!c.team) return;
    scoutHit(c, c.team, full ? 60 : 25);
    if (c.team.state !== 'lost') say(c, c.team, `HIT. ${Math.round(c.team.hp)} PERCENT`);
    return;
  }
  hurt(c, full ? 'missile' : 'gun');
}

/** Lookout spots round home: the highest of a few tries in each quarter, clear of our bases' cover. */
function lookouts(world: World, u: Unit, homeX: number, homeZ: number): [number, number][] {
  const out: [number, number][] = [];
  // its own stream from its id, so the same sector patrols the same way
  let seed = (u.id * 9301 + 49297) % 233280;
  const rand = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (let k = 0; k < SPOTS; k++) {
    let best: [number, number] | null = null, bestY = -Infinity;
    for (let t = 0; t < 8; t++) {
      const a = ((k + rand()) / SPOTS) * Math.PI * 2, d = SPOT_NEAR + rand() * (SPOT_FAR - SPOT_NEAR);
      const x = homeX + Math.sin(a) * d, z = homeZ - Math.cos(a) * d;
      if (world.bases.some((b) => b.friendly && Math.hypot(x - b.x, z - b.z) < BASE_COVER + 1500)) continue;
      const y = terrainHeight(world, x, z);
      if (y > bestY) {
        bestY = y;
        best = [x, z];
      }
    }
    if (best) out.push(best);
  }
  if (!out.length) out.push([homeX, homeZ]);
  return out;
}

interface Prey {
  p: Vec3;
  v: Vec3;
  dist: number;
  who: 'you' | 'mate' | 'wing' | 'scout' | 'team' | 'troop';
  mark?: Mark;
  troop?: number;
}

/** Turn `u` toward `want` at no more than `rate` rad/s. */
function turn(u: Unit, want: number, rate: number, dt: number) {
  let diff = want - u.heading;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  u.heading += clamp(diff, -rate * dt, rate * dt);
}

const headingTo = (u: Unit, x: number, z: number) => Math.atan2(x - u.x, -(z - u.z));

export function stepHokum(c: Combat, h: Heli, marks: Mark[], world: World, u: Unit, st: ThreatState, dt: number) {
  const a = u.air!;
  if (a.homeX === undefined || a.homeZ === undefined) {
    a.homeX = u.x;
    a.homeZ = u.z;
  }
  const pos: Vec3 = [u.x, u.y + 2, u.z];
  const hc = heliCentre(h);
  const dist = len(sub(hc, pos));
  if (!u.crippled && u.hp <= UNIT_TYPES.hokum.hp * HIND_BREAK_OFF) cripple(c, u);
  if (u.crippled) {
    a.smoke = (a.smoke ?? 0) - dt;
    if (a.smoke <= 0) {
      a.smoke = 0.15;
      blast(c, 'smoke', [u.x, u.y + 2.5, u.z]);
    }
  }
  const lead = a.lead !== undefined ? c.units[a.lead] : undefined;
  const withLead = !!lead && lead.alive && !lead.crippled;

  // whom it can see: you, the other player, the wingman, our scout (the Hind's eyes)
  const sight = Math.min(HIND_SIGHT, visualRange(c, h) * HIND_EYES * (inTreeCover(world, h.x, h.y, h.z) ? 0.5 : 1)) * searchEyes(u, h.x, h.z, SEARCH_RANGE);
  st.seen = !h.crashed && c.los[u.id] && dist < sight && !(h.agl < CLUTTER_AGL && dist > CLUTTER_RANGE);
  const pull = (b: Body) => (b.frame === 'kiowa' ? KIOWA_PULL : 1);
  let prey: Prey | null = null, score = Infinity;
  const take = (p: Prey, s: number) => {
    if (s < score) {
      prey = p;
      score = s;
    }
  };
  if (st.seen) take({ p: hc, v: [h.vx, h.vy, h.vz], dist, who: 'you' }, dist * pull(h));
  let mateSeen = false;
  for (const m of marks) {
    if (!m.out || !m.alive) continue;
    const md = len(sub(m.hc, pos));
    if (!m.los[u.id] || md > Math.min(HIND_SIGHT, m.range * HIND_EYES) * searchEyes(u, m.h.x, m.h.z, SEARCH_RANGE) || (m.h.agl < CLUTTER_AGL && md > CLUTTER_RANGE)) continue;
    mateSeen = true;
    take({ p: m.hc, v: m.hv, dist: md, who: 'mate', mark: m }, md * pull(m.h));
  }
  if (wingFlying(c.wing)) {
    const wp = wingPos(c.wing);
    const wd = len(sub(wp, pos));
    if (wd < HIND_SEES_WING && lineOfSight(world, pos, wp)) take({ p: wp, v: [Math.sin(c.wing.heading) * c.wing.speed, 0, -Math.cos(c.wing.heading) * c.wing.speed], dist: wd, who: 'wing' }, wd);
  }
  if (scoutFlying(c.team)) {
    const sp = scoutPos(c.team.scout);
    const sd = len(sub(sp, pos));
    if (sd < HIND_SEES_SCOUT && lineOfSight(world, pos, sp)) take({ p: sp, v: [0, 0, 0], dist: sd, who: 'scout' }, sd * SCOUT_PULL);
  }
  // nothing in the air: our ground team with its rockets, our armour with a couple of Vikhrs
  const fit = !u.crippled;
  const vikhrs = a.vikhr ?? HOKUM_VIKHR;
  const groundVikhrs = Math.min(vikhrs, a.atgm ?? HOKUM_GROUND_VIKHR);
  const rockets = fit && (a.salvos ?? HOKUM_SALVOS) > 0;
  const team = c.team;
  if (!rockets || !teamHuntable(team)) a.teamHunt = false;
  else if (!a.teamHunt && hindFindsTeam(c, team, world, pos, dt)) a.teamHunt = true;
  if (!prey && a.teamHunt && teamHuntable(team)) prey = { p: team.p, v: [0, 0, 0], dist: len(sub(team.p, pos)), who: 'team' };
  const troop = !prey && fit && groundVikhrs > 0 ? hindTroopTarget(c, world, u, a.troopHunt, true, true) : null;
  a.troopHunt = troop ?? undefined;
  if (!prey && troop !== null) {
    const tp = unitCentre(c.units[troop]);
    prey = { p: tp, v: [0, 0, 0], dist: len(sub(tp, pos)), who: 'troop', troop };
  }
  const P = prey as Prey | null;
  if (P && (P.who === 'you' || P.who === 'mate' || P.who === 'wing' || P.who === 'scout')) c.hokumMet = true;
  if (c.spot.known.has(u.id)) c.hokumMet = true;

  // our missiles at it: flares and a break, or a dive for cover from a Starstreak (enemy.ts)
  const busy = !!P && P.who !== 'you';
  defend(c, u, a, { seen: st.seen, busy }, { seen: mateSeen, busy: !!P && P.who !== 'mate' });
  duck(c, u, a, world, { seen: st.seen, busy }, { seen: mateSeen, busy: !!P && P.who !== 'mate' });
  const breaking = a.breakUntil !== undefined && c.time < a.breakUntil;
  if (!breaking) a.duck = undefined;

  // what to do: home when crippled, after prey it sees, after where it last saw it, or on patrol
  a.modeTime += dt;
  a.gunCool -= dt;
  a.rocketCool = (a.rocketCool ?? 0) - dt;
  a.atgmCool = (a.atgmCool ?? 0) - dt;
  const covered = !!P && world.bases.some((b, i) => b.friendly && !c.hostileBases.includes(i) && Math.hypot(P.p[0] - b.x, P.p[2] - b.z) < BASE_COVER);
  const heard = !P && !u.crippled && heardBeam(c).includes(u.id);
  if (u.crippled) {
    if (a.mode !== 'wait' && a.mode !== 'return') {
      a.mode = 'return';
      a.modeTime = 0;
    }
  } else if (P && !covered && a.mode !== 'attack' && !(a.mode === 'search' && P.who === 'troop')) {
    if (a.mode === 'wait' && P.who === 'you') {
      c.alert = 'HOKUM IS AIRBORNE';
      c.alertAt = c.time;
    }
    a.mode = 'attack';
    a.modeTime = 0;
  } else if (heard && (a.mode === 'wait' || a.mode === 'patrol')) {
    // its warning receiver heard our radar: off to look where it came from
    a.mode = 'search';
    a.modeTime = 0;
    a.searchX = h.x;
    a.searchZ = h.z;
    a.lookUntil = undefined;
  }
  if (P && !covered) {
    a.searchX = P.p[0];
    a.searchZ = P.p[2];
    a.holdUntil = c.time + LOST_TIME;
  }
  if (a.mode === 'attack' && !P && (a.holdUntil === undefined || c.time > a.holdUntil)) {
    a.mode = 'patrol';
    a.modeTime = 0;
    a.lase = 0;
  }
  if (a.mode === 'attack' && covered) {
    a.mode = 'patrol';
    a.modeTime = 0;
  }
  if (a.mode === 'wait' && !u.crippled && (withLead ? lead!.air!.mode !== 'wait' : a.modeTime > PATROL_START * (1 + ((u.id * 7) % 10) / 10))) {
    a.mode = 'patrol';
    a.modeTime = 0;
  }
  if (a.mode === 'return' && Math.hypot(a.homeX - u.x, a.homeZ - u.z) < 120) {
    a.mode = 'wait';
    a.modeTime = 0;
  }
  const sortie = a.mode === 'search' ? searchHeading(c, u) : null;
  if (sortie?.done) {
    a.mode = 'patrol';
    a.modeTime = 0;
  }

  // flying
  let vx = 0, vz = 0;
  let wantY = terrainHeight(world, u.x, u.z) + HOVER_AGL;
  let fwdSpeed = 0;
  const ground = terrainHeight(world, u.x, u.z);
  if (breaking && a.duck) {
    // diving for cover from a Starstreak, quicker on the pedals than a Hind
    const dx = a.duck[0] - u.x, dz = a.duck[1] - u.z;
    const d = Math.hypot(dx, dz);
    if (d > 8) {
      turn(u, Math.atan2(dx, -dz), DUCK_TURN * 1.5, dt);
      fwdSpeed = Math.min(HOKUM_SPEED, d * 1.5);
    }
    wantY = ground + HIND_FLOOR;
  } else if (breaking) {
    turn(u, a.breakHeading!, HOKUM_TURN * 2, dt);
    ({ wantY, speed: fwdSpeed } = hindPath(world, u, HOKUM_SPEED, HIND_BREAK_AGL, HIND_LOOK / 2));
  } else if (a.mode === 'search' && sortie) {
    if (sortie.fly) {
      turn(u, sortie.heading, HOKUM_TURN, dt);
      ({ wantY, speed: fwdSpeed } = hindPath(world, u, HOKUM_SPEED, PATROL_AGL + 10, HIND_LOOK));
    }
  } else if (a.mode === 'return') {
    turn(u, headingTo(u, a.homeX, a.homeZ), HOKUM_TURN, dt);
    ({ wantY, speed: fwdSpeed } = hindPath(world, u, HOKUM_SPEED * (u.crippled ? CRIPPLED_SPEED : 1), u.crippled ? CRIPPLED_AGL : PATROL_AGL, HIND_LOOK));
  } else if (a.mode === 'patrol') {
    // the second of a pair keeps off its lead's flank; the lead hops between its lookouts
    let tx: number, tz: number, hold = false;
    if (withLead) {
      tx = lead!.x + Math.cos(lead!.heading) * PAIR_OFF;
      tz = lead!.z + Math.sin(lead!.heading) * PAIR_OFF;
    } else {
      a.spots ??= lookouts(world, u, a.homeX, a.homeZ);
      a.spot ??= 0;
      [tx, tz] = a.spots[a.spot % a.spots.length];
      if (Math.hypot(tx - u.x, tz - u.z) < 80) {
        hold = true;
        a.holdUntil ??= c.time + PATROL_HOLD * (1 + c.rand());
        if (c.time >= a.holdUntil) {
          a.spot++;
          a.holdUntil = undefined;
        }
      } else a.holdUntil = undefined;
    }
    const d = Math.hypot(tx - u.x, tz - u.z);
    if (!hold && d > 30) {
      turn(u, headingTo(u, tx, tz), HOKUM_TURN, dt);
      ({ wantY, speed: fwdSpeed } = hindPath(world, u, Math.min(PATROL_SPEED, d * 0.5), PATROL_AGL, HIND_LOOK));
    }
  } else if (a.mode === 'attack') {
    const target = P ? P.p : [a.searchX ?? u.x, 0, a.searchZ ?? u.z] as Vec3;
    const d = Math.hypot(target[0] - u.x, target[2] - u.z);
    const reach = P?.who === 'team' ? ROCKET_MAX * 0.8 : P?.who === 'troop' ? VIKHR_MAX * 0.6 : vikhrs > 0 ? VIKHR_MAX * 0.85 : GUN_RANGE * 0.8;
    if (!P || d > reach) {
      // closing in, or going to where it last saw its prey
      const lead2 = P ? add(P.p, [P.v[0], 0, P.v[2]], d / 400) : target;
      turn(u, headingTo(u, lead2[0], lead2[2]), HOKUM_TURN, dt);
      ({ wantY, speed: fwdSpeed } = hindPath(world, u, HOKUM_SPEED, PATROL_AGL, HIND_LOOK));
      if (!P && d < 150) a.holdUntil = Math.min(a.holdUntil ?? c.time, c.time);
    } else {
      // in reach: stop, swing the nose onto it on the spot, and stand off
      turn(u, headingTo(u, P.p[0], P.p[2]), PEDAL_TURN, dt);
      wantY = Math.max(ground + HOVER_AGL, Math.min(P.p[1] - 2, ground + 40));
    }
  }
  // speed eases toward what it wants (it can stop on the spot), plus the sideways slide
  const along = Math.max(0, a.vx * Math.sin(u.heading) - a.vz * Math.cos(u.heading));
  const speed = fwdSpeed > along ? Math.min(fwdSpeed, along + HOKUM_BRAKE * dt * 1.5) : Math.max(fwdSpeed, along - HOKUM_BRAKE * dt);
  vx = Math.sin(u.heading) * speed;
  vz = -Math.cos(u.heading) * speed;
  if (a.slipUntil !== undefined && c.time < a.slipUntil && !breaking) {
    const s = (a.slip ?? 1) * SLIP_SPEED;
    vx += Math.cos(u.heading) * s;
    vz += Math.sin(u.heading) * s;
  }
  a.vx = vx;
  a.vz = vz;
  a.vy = clamp((wantY - u.y) * 0.8, a.duck && breaking ? -DUCK_SINK : -8, HIND_CLIMB * 1.2);
  if (a.mode === 'wait') a.vx = a.vz = a.vy = 0;
  u.x += a.vx * dt;
  u.y += a.vy * dt;
  u.z += a.vz * dt;
  const floor = terrainHeight(world, u.x, u.z) + HIND_FLOOR;
  if (u.y < floor) {
    u.y = floor;
    a.vy = Math.max(a.vy, 0);
  }

  // weapons: all off the nose
  if (!P || breaking || a.mode !== 'attack') {
    a.lase = 0;
    return;
  }
  const fwd: Vec3 = [Math.sin(u.heading), 0, -Math.cos(u.heading)];
  const to = sub(P.p, pos);
  const off = Math.acos(clamp(dot(fwd, norm([to[0], 0, to[2]])), -1, 1));
  const from = add(pos, fwd, 6);
  const air = P.who === 'you' || P.who === 'mate' || P.who === 'wing' || P.who === 'scout';
  const inFlight = c.vikhrs.some((m) => m.firer === u.id);
  // the Vikhr: lase, then fire; the laser stays on while the missile flies
  const canVikhr = air ? vikhrs > 0 : P.who === 'troop' && groundVikhrs > 0 && !a.guided && armoured(c.units[P.troop!]);
  const ready = c.time - c.vikhrAt >= VIKHR_GAP * c.skill.reload;
  if (canVikhr && P.dist > VIKHR_MIN && P.dist < VIKHR_MAX && off < LASE_CONE && (ready || inFlight || (a.lase ?? 0) > 0)) {
    a.lase = Math.max(0, a.lase ?? 0) + dt;
    a.laseOn = P.who;
    if (P.who === 'you') lasedBy(c, h, pos);
    else if (P.who === 'mate' && P.mark) {
      // the guest's warning: a fresh word every few steps
      if (Math.floor((a.lase - dt) / 0.2) !== Math.floor(a.lase / 0.2)) shoot(c, P.mark, { k: 'lase', from: pos });
    }
    if (!inFlight && ready && a.lase >= LASE_TIME * c.skill.reload) {
      a.vikhr = vikhrs - 1;
      c.vikhrAt = c.time;
      a.slipUntil = c.time + 1.5 + SLIP_TIME;
      a.slip = c.rand() < 0.5 ? 1 : -1;
      if (P.who === 'troop') {
        a.atgm = groundVikhrs - 1;
        a.guided = { p: [...from] as [number, number, number], v: [fwd[0] * VIKHR_SPEED, 0, fwd[2] * VIKHR_SPEED], target: P.troop!, hit: c.rand() < 0.85, lost: false, life: VIKHR_MAX / VIKHR_SPEED + 3, trail: 0, speed: VIKHR_SPEED };
        c.events.push({ sound: 'launch', p: from });
        c.troops.radio.push('GROUND: MISSILE FROM THE HOKUM, INCOMING');
      } else if (P.who === 'mate' && P.mark) shoot(c, P.mark, { k: 'vikhr', firer: u.id, from });
      else launchVikhr(c, h, u.id, from, P.who as Vikhr['at']);
      a.lase = 0;
    }
  } else a.lase = 0;
  // rockets at our ground team
  if (P.who === 'team' && rockets && !a.salvo && a.rocketCool <= 0 && P.dist > ROCKET_MIN && P.dist < ROCKET_MAX && off < ROCKET_CONE) {
    a.rocketCool = ROCKET_GAP * c.skill.reload;
    a.salvos = (a.salvos ?? HOKUM_SALVOS) - 1;
    const hits = Array.from({ length: SALVO }, (): [number, number, number] => [P.p[0] + gauss(c.rand) * SALVO_SPREAD, P.p[1], P.p[2] + gauss(c.rand) * SALVO_SPREAD]);
    a.salvo = { from: [...from] as [number, number, number], hits, t0: c.time, t1: c.time + P.dist / ROCKET_SPEED, trail: 0, on: 'team' };
    c.events.push({ sound: 'rocket', p: from });
  }
  // the cannon: close in, nose on
  if (P.dist < GUN_RANGE && off < GUN_CONE && a.gunCool <= 0 && P.who !== 'troop') {
    a.gunCool = GUN_GAP * c.skill.reload;
    st.burst = GUN_BURST;
    a.onScout = P.who !== 'you' && P.who !== 'mate';
    a.onMate = P.mark?.id;
    c.events.push({ sound: 'enemyGun', p: pos });
    if (P.mark) shoot(c, P.mark, { k: 'sound', sound: 'enemyGun', p: pos });
    if (P.who === 'scout') hindBurst(c);
    if (P.who === 'wing') wingBurst(c);
    if (P.who === 'team') teamBurst(c);
  } else if (P.who === 'troop' && P.dist < GUN_RANGE && off < GUN_CONE && a.gunCool <= 0) {
    a.gunCool = GUN_GAP * c.skill.reload;
    c.events.push({ sound: 'enemyGun', p: pos });
    troopBurst(c, P.troop!);
  }
  if (st.burst > 0) {
    st.burst--;
    const mate = a.onMate ? marks.find((m) => m.id === a.onMate) : undefined;
    if (mate) mate.out!.push({ k: 'round', from: add(pos, fwd, 8), sigma: 0.01 * c.skill.spread });
    else if (!a.onMate) fireRound(c, add(pos, fwd, 8), a.onScout ? P.p : hc, a.onScout ? P.v : [h.vx, h.vy, h.vz], 0.01 * c.skill.spread);
  }
}
