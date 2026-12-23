// The ground team: a forward observer team on high ground overlooking the primary objective,
// with a laser designator. A standoff strike assigns one (free); on other missions the player
// may ask for one on the transit screen (it costs points). See mission.ts.
//
// G calls them. They lase the player's lock if they can see it (and it is worth a Hellfire),
// else the first stored target they can see, else the most dangerous armour in their sight.
// Finding it takes 6 to 10 seconds; then the laser stays on for 25 seconds in all, moving to
// the next target (3 s) each time one is destroyed. After that they go quiet and move to a
// new spot for 40 seconds before they can lase again. G while they work turns the laser off.
//
// A Hellfire fired at the team's target rides the team's laser code: it homes on their spot,
// not ours, so you can fire from behind cover and never show yourself. In Realistic flight
// the seeker only sees their spot from within 60 degrees of the team's own line to the
// target (the green arc on the map); from further round the side it misses.
//
// Risk: each second of lasing, every armed enemy that can see the team may spot them. Then
// they are pinned down by the two nearest, named on the radio, until those are destroyed;
// left for about 40 seconds the team is lost, which counts as one of our own units destroyed. A Hind within 1.5 km
// makes them go quiet (laser off) until it has gone. A Hind that sees them pinned down, or catches
// them lasing, makes rocket and gun runs on them (enemy.ts) until it is shot down or they are lost.
// It goes for a helicopter first; once they move off, it has lost them.
//
// The OH-58D scout helicopter is the other kind of support (scout.ts): it lases the same way,
// but flies where it is sent (J), finds and stores targets itself, and Hinds hunt it.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import type { Heli } from './flight';
import { createScout, scoutBusy, scoutHit, scoutHop, stepScout, type Scout } from './scout';
import { lineOfSight, suitsWeapon, TAB_PRIORITY, unitCentre } from './combat';
import { rng } from './math';
import { inDuds } from './duds';
import { gridRef, terrainHeight, HALF, type World } from './terrain';
import { REGION } from './region';
import { ATTACK_HELI, THREATS, UNIT_TYPES, unitName, type Unit, type UnitGroup } from './units';
import type { Vec3 } from './vec';

/** Where the orders put the team. */
export interface TeamPlan {
  /** A ground team on a hill (the default), or a scout helicopter starting at home. */
  kind?: 'ground' | 'scout';
  callsign: string;
  /** The objective a scout watches (x, z). */
  over?: [number, number];
  /** Part of the mission (a standoff strike): its laser and flights cost no points. */
  assigned?: boolean;
  x: number;
  z: number;
  grid: string;
}

export type TeamState = 'ready' | 'acquiring' | 'lasing' | 'moving' | 'pinned' | 'lost';

export interface Team {
  kind: 'ground' | 'scout';
  callsign: string;
  /** Assigned by the mission: asking it for help costs nothing. */
  free: boolean;
  /** The scout helicopter's flight, for kind 'scout'. */
  scout?: Scout;
  /** The team's eyes and laser, a little above the ground. */
  p: Vec3;
  state: TeamState;
  /** The unit they are finding or lasing. */
  target: number | null;
  /** Seconds left in this state (acquiring, moving). */
  timer: number;
  /** Seconds of laser left in this call. */
  window: number;
  /** A Hind is close: laser off, heads down. */
  quiet: boolean;
  /** 0 to 100; 0 is lost. */
  hp: number;
  /** Enemy units firing on them while pinned. */
  attackers: number[];
}

// ---------------------------------------------------------------- numbers

export const TEAM_SIGHT = 4500;
const ACQUIRE_MIN = 6;
const ACQUIRE_MORE = 4;
const REACQUIRE = 3;
export const TEAM_WINDOW = 25;
export const TEAM_MOVE = 40;
/** After being pinned down and freed, they move before lasing again. */
const REGROUP = 20;
/** Enemy eyes that can find a lasing team. */
const SPOT_RANGE = 3000;
/** Chance per second, per enemy in sight of them, that a lasing team is spotted: with a group of five watching, about one call in three. */
const SPOT_RATE = 0.003;
/** Spotted, the nearest few open fire on them. */
const MAX_ATTACKERS = 2;
/** Health lost per second for each enemy firing on them: two take about 40 s. */
const FIRE_RATE = 1.2;
const HIND_QUIET = 1500;
/** A Hind finds a team in a fire fight in its sight this far off, and one lasing at this chance a second. */
export const HIND_SEES_TEAM = 2500;
const HIND_FIND_RATE = 0.12;
/** A rocket salvo that lands on them, and a gun burst: how much they take and how often. */
export const TEAM_ROCKETS = 25;
const ROCKET_HIT = 0.65;
const TEAM_BURST = 12;
const TEAM_BURST_HIT = 0.5;
/** Realistic: the seeker sees their spot only within this angle of the team's line to the target. */
export const TEAM_ANGLE = 60 * Math.PI / 180;
const EYE = 2;

const CALLSIGNS = ['SABRE', 'GHOST', 'DAGGER', 'RANGER', 'TALON', 'VIKING'];
const SCOUT_CALLSIGNS = ['KIOWA', 'WARRIOR', 'COUGAR', 'SHADOW'];

// ---------------------------------------------------------------- placement

/** What the player can ask for on a mission: a team on a hill if one overlooks the primary, and the scout. */
export interface SupportOffers {
  ground: TeamPlan | null;
  scout: TeamPlan;
}

/** The primary has at least two kinds worth a Hellfire (not a supply column or a mostly infantry position). */
export function armouredPrimary(primary: UnitGroup): boolean {
  // the group's kinds, as units.ts deals them out
  const kinds = REGION.themes[primary.id % REGION.themes.length].kinds;
  return kinds.filter((k) => UNIT_TYPES[k].armor !== 'soft').length >= 2;
}

/**
 * The support a mission can have: a ground team on high ground 1.5 to 2.8 km from the primary,
 * on our side of it, with a clear view of it and well away from every other enemy group (null
 * when no hill fits), and a scout helicopter waiting at the home base. Their own random streams,
 * so the rest of the orders stay the same.
 */
export function supportOffers(world: World, seed: number, primary: UnitGroup, groups: UnitGroup[]): SupportOffers {
  const rand = rng(seed * 19 + 7);
  const home = world.home;
  const callsign = `${SCOUT_CALLSIGNS[Math.floor(rand() * SCOUT_CALLSIGNS.length)]} ${1 + Math.floor(rand() * 4)}`;
  return {
    ground: placeGround(world, seed, primary, groups),
    scout: { kind: 'scout', callsign, x: home.x, z: home.z, grid: gridRef(home.x, home.z), over: [primary.x, primary.z] },
  };
}

function placeGround(world: World, seed: number, primary: UnitGroup, groups: UnitGroup[]): TeamPlan | null {
  const rand = rng(seed * 17 + 5);
  rand(); // once drawn to decide whether the mission had a team: kept so the hills stay the same
  const home = world.home;
  const toHome = Math.atan2(home.x - primary.x, -(home.z - primary.z));
  const target: Vec3 = [primary.x, terrainHeight(world, primary.x, primary.z) + 1.5, primary.z];
  let best: { x: number; z: number; y: number } | null = null;
  for (let k = 0; k < 80; k++) {
    const a = toHome + (rand() - 0.5) * (140 * Math.PI / 180);
    const d = 1500 + rand() * 1300;
    const x = primary.x + Math.sin(a) * d, z = primary.z - Math.cos(a) * d;
    if (Math.abs(x) > HALF - 300 || Math.abs(z) > HALF - 300) continue;
    if (groups.some((g) => g.id !== primary.id && Math.hypot(g.x - x, g.z - z) < 2000)) continue;
    if (world.bases.some((b) => Math.hypot(b.x - x, b.z - z) < 800)) continue;
    // never in a dud field (duds.ts, 39.3)
    if (inDuds(world.war?.duds ?? [], x, z, 30)) continue;
    const y = terrainHeight(world, x, z);
    if (!lineOfSight(world, [x, y + EYE, z], target)) continue;
    if (!best || y > best.y) best = { x, z, y };
  }
  if (!best) return null;
  const callsign = `${CALLSIGNS[Math.floor(rand() * CALLSIGNS.length)]} ${1 + Math.floor(rand() * 4)}`;
  return { callsign, x: best.x, z: best.z, grid: gridRef(best.x, best.z) };
}

export function createTeam(world: World, plan: TeamPlan): Team {
  const scout = plan.kind === 'scout' ? createScout(world, plan.x, plan.z, plan.over ?? [plan.x, plan.z]) : undefined;
  return {
    kind: scout ? 'scout' : 'ground',
    callsign: plan.callsign,
    free: plan.assigned === true,
    scout,
    p: [plan.x, terrainHeight(world, plan.x, plan.z) + EYE, plan.z],
    state: 'ready', target: null, timer: 0, window: 0, quiet: false, hp: 100, attackers: [],
  };
}

// ---------------------------------------------------------------- behaviour

export function say(c: Combat, t: Team, msg: string) {
  c.alert = `${t.callsign}: ${msg}`;
  c.alertAt = c.time;
}

export function sees(t: Team, u: Unit, world: World): boolean {
  if (!u.alive || !u.enemy || u.air) return false;
  const p = unitCentre(u);
  return Math.hypot(p[0] - t.p[0], p[2] - t.p[2]) < TEAM_SIGHT && lineOfSight(world, t.p, p);
}

/** What they lase: the lock, then the stored targets, then the most dangerous armour they see. */
export function pickTarget(c: Combat, t: Team, world: World): number | null {
  const fits = (id: number) => suitsWeapon('hellfire', c.units[id]) && sees(t, c.units[id], world);
  if (c.lock !== null && fits(c.lock)) return c.lock;
  const stored = c.stored.find((e) => fits(e.id));
  if (stored) return stored.id;
  const range = (u: Unit) => Math.hypot(u.x - t.p[0], u.z - t.p[2]);
  const own = c.units.filter((u) => suitsWeapon('hellfire', u) && sees(t, u, world))
    .sort((a, b) => TAB_PRIORITY[a.kind] - TAB_PRIORITY[b.kind] || range(a) - range(b));
  return own.length ? own[0].id : null;
}

/** G: call the team, or stand them down. */
export function callTeam(c: Combat, world: World) {
  const t = c.team;
  if (!t) {
    c.note = 'NO GROUND TEAM';
    c.noteAt = c.time;
    return;
  }
  // a scout lases only on station
  const busy = t.state !== 'lost' ? scoutBusy(t) : null;
  if (busy) {
    say(c, t, busy);
    return;
  }
  switch (t.state) {
    case 'lost':
      c.note = `${t.callsign} IS LOST`;
      c.noteAt = c.time;
      return;
    case 'pinned':
      say(c, t, 'PINNED DOWN. CLEAR THEM OFF US');
      return;
    case 'moving':
      say(c, t, `MOVING. READY IN ${Math.ceil(t.timer)} SECONDS`);
      return;
    case 'acquiring':
    case 'lasing':
      t.state = 'ready';
      t.target = null;
      say(c, t, 'LASER OFF');
      return;
    case 'ready': {
      const id = pickTarget(c, t, world);
      if (id === null) {
        say(c, t, 'NO TARGETS IN SIGHT');
        return;
      }
      t.target = id;
      t.state = 'acquiring';
      // asking for a laser is asking for help: it costs points (scoring.ts), unless the mission sent them
      if (!t.free) c.help.lase++;
      t.timer = ACQUIRE_MIN + c.rand() * ACQUIRE_MORE;
      t.window = TEAM_WINDOW;
      say(c, t, `WILCO. LASER ON ${unitName(c.units[id].kind)} IN ${Math.ceil(t.timer)} SECONDS`);
    }
  }
}

/** The team's laser spot: the unit it is on, or null when the laser is off. */
export function teamSpot(c: Combat): Unit | null {
  const t = c.team;
  if (!t || t.state !== 'lasing' || t.quiet || t.target === null) return null;
  const u = c.units[t.target];
  return u.alive ? u : null;
}

/** The team is finding or lasing this target: a Hellfire at it rides their laser code. */
export function teamOn(c: Combat, id: number): boolean {
  const t = c.team;
  return !!t && (t.state === 'acquiring' || t.state === 'lasing') && t.target === id;
}

/** Armed enemy ground units that can see the team. A standoff umbrella's crews watch the sky: they find a scout, not a team on a hill. */
function watchers(c: Combat, t: Team, world: World): Unit[] {
  return c.units.filter((u) => u.alive && u.enemy && !u.air && !u.post && !(u.umbrella && !t.scout) && (THREATS[u.kind] || u.kind === 'tank' || u.kind === 'btr')
    && Math.hypot(u.x - t.p[0], u.z - t.p[2]) < SPOT_RANGE && lineOfSight(world, unitCentre(u), t.p));
}

export function stepTeam(c: Combat, h: Heli, world: World, dt: number) {
  const t = c.team;
  if (!t) return;
  // a scout that went down still falls
  if (t.scout) stepScout(c, t, h, world, dt);
  if ((t.state as TeamState) === 'lost') return;
  // a Hind about: heads down, laser off (the scout deals with Hinds its own way)
  const near = !t.scout ? c.units.find((u) => u.alive && u.enemy && ATTACK_HELI.has(u.kind) && !u.air!.falling && Math.hypot(u.x - t.p[0], u.z - t.p[2]) < HIND_QUIET) : undefined;
  const hind = !!near;
  if (hind !== t.quiet) {
    t.quiet = hind;
    if (t.state === 'lasing' || t.state === 'acquiring') say(c, t, hind ? `${near!.kind === 'hokum' ? 'HOKUM' : 'HIND'} OVERHEAD. GOING QUIET` : 'HELICOPTER GONE. LASER BACK ON');
  }
  switch (t.state) {
    case 'acquiring':
      if (t.target === null || !c.units[t.target].alive) {
        next(c, t, world);
        break;
      }
      if (t.quiet) break;
      t.timer -= dt;
      if (t.timer <= 0) {
        t.state = 'lasing';
        say(c, t, `LASER ON ${unitName(c.units[t.target].kind)}`);
      }
      break;
    case 'lasing': {
      if (t.target === null || !c.units[t.target].alive) {
        next(c, t, world);
        break;
      }
      if (t.quiet) break;
      t.window -= dt;
      if (t.window <= 0) {
        t.target = null;
        if (t.scout) {
          t.state = 'ready';
          scoutHop(c, t, world, null);
          break;
        }
        t.state = 'moving';
        t.timer = TEAM_MOVE;
        say(c, t, `LASER OFF. MOVING. READY IN ${TEAM_MOVE} SECONDS`);
        break;
      }
      // lasing gives them away, a little each second (a scout shows only its mast sight)
      const eyes = watchers(c, t, world);
      const rate = SPOT_RATE * (t.scout ? 0.5 : 1);
      if (eyes.length && c.rand() < 1 - Math.pow(1 - rate * dt, eyes.length)) {
        if (t.scout) {
          // a helicopter takes the hit and gets out of sight
          t.state = 'ready';
          t.target = null;
          const u = eyes[0];
          say(c, t, `TAKING FIRE FROM ${unitName(u.kind)}. DISPLACING`);
          scoutHit(c, t, 25);
          if ((t.state as TeamState) !== 'lost') scoutHop(c, t, world, u);
          break;
        }
        t.state = 'pinned';
        t.target = null;
        const range = (u: Unit) => Math.hypot(u.x - t.p[0], u.z - t.p[2]);
        const near = [...eyes].sort((a, b) => range(a) - range(b)).slice(0, MAX_ATTACKERS);
        t.attackers = near.map((u) => u.id);
        const u = near[0];
        say(c, t, `UNDER FIRE FROM ${unitName(u.kind)}, ${bearingName(t, u)}`);
      }
      break;
    }
    case 'pinned': {
      t.attackers = t.attackers.filter((id) => c.units[id].alive);
      if (t.attackers.length === 0) {
        t.state = 'moving';
        t.timer = REGROUP;
        say(c, t, `THANKS. MOVING. READY IN ${REGROUP} SECONDS`);
        break;
      }
      t.hp -= FIRE_RATE * t.attackers.length * dt;
      if (t.hp <= 0) loseTeam(c, t);
      break;
    }
    case 'moving':
      t.timer -= dt;
      if (t.timer <= 0) {
        t.state = 'ready';
        say(c, t, 'IN POSITION. READY TO LASE');
      }
      break;
  }
}

/** A ground team a Hind can go after: not the scout, not lost, and not on the move (then it has lost them). */
export function teamHuntable(t: Team | null): t is Team {
  return !!t && !t.scout && t.state !== 'lost' && t.state !== 'moving';
}

/** Does a Hind at `from` find the team now? Pinned down they are plain to see; lasing, in a while. */
export function hindFindsTeam(c: Combat, t: Team, world: World, from: Vec3, dt: number): boolean {
  if (Math.hypot(t.p[0] - from[0], t.p[2] - from[2]) > HIND_SEES_TEAM || !lineOfSight(world, from, t.p)) return false;
  const found = t.state === 'pinned' || ((t.state === 'lasing' || t.state === 'acquiring') && !t.quiet && c.rand() < HIND_FIND_RATE * dt);
  if (found) say(c, t, 'HIND ON US. WE NEED HELP');
  return found;
}

/** Hurt by a Hind; a call each time they drop below 75, 50 and 25 percent. */
function hindHit(c: Combat, t: Team, dmg: number, what: string) {
  if (t.state === 'lost') return;
  const was = t.hp;
  t.hp -= dmg;
  if (t.hp <= 0) loseTeam(c, t);
  else if (Math.ceil(was / 25) !== Math.ceil(t.hp / 25)) say(c, t, `${what}. ${Math.round(t.hp)} PERCENT`);
}

/** A Hind's rocket salvo lands round them. */
export function teamRockets(c: Combat) {
  const t = c.team;
  if (t && !t.scout && c.rand() < ROCKET_HIT) hindHit(c, t, TEAM_ROCKETS, 'ROCKETS ON US');
}

/** A Hind's gun burst at them. */
export function teamBurst(c: Combat) {
  const t = c.team;
  if (t && !t.scout && c.rand() < TEAM_BURST_HIT) hindHit(c, t, TEAM_BURST, 'TAKING FIRE FROM THE HIND');
}

/** Lost: counts as one of our own units destroyed. */
export function loseTeam(c: Combat, t: Team) {
  t.hp = 0;
  t.state = 'lost';
  t.target = null;
  t.attackers = [];
  c.friendlyKills++;
  c.alert = `CONTACT LOST WITH ${t.callsign}`;
  c.alertAt = c.time;
}

/** Their target is gone: on to the next one while the laser time lasts. */
function next(c: Combat, t: Team, world: World) {
  const id = t.window > REACQUIRE ? pickTarget(c, t, world) : null;
  if (id === null && t.scout) {
    t.state = 'ready';
    t.target = null;
    say(c, t, 'TARGET DOWN. NO MORE IN SIGHT');
    return;
  }
  if (id === null) {
    t.state = t.window > 0 ? 'ready' : 'moving';
    t.timer = t.state === 'moving' ? TEAM_MOVE : 0;
    t.target = null;
    say(c, t, t.state === 'ready' ? 'TARGET DOWN. NO MORE IN SIGHT' : `TARGET DOWN. MOVING. READY IN ${TEAM_MOVE} SECONDS`);
    return;
  }
  t.target = id;
  t.state = 'acquiring';
  t.timer = REACQUIRE;
  say(c, t, `TARGET DOWN. NEXT, ${unitName(c.units[id].kind)}`);
}

function bearingName(t: Team, u: Unit): string {
  const deg = ((Math.atan2(u.x - t.p[0], -(u.z - t.p[2])) * 180) / Math.PI + 360) % 360;
  const dirs = ['NORTH', 'NORTHEAST', 'EAST', 'SOUTHEAST', 'SOUTH', 'SOUTHWEST', 'WEST', 'NORTHWEST'];
  const km = (Math.hypot(u.x - t.p[0], u.z - t.p[2]) / 1000).toFixed(1);
  return `${km} KM ${dirs[Math.round(deg / 45) % 8]}`;
}

/** Realistic: a missile at `from` sees the team's spot on `target` (angle at the target under TEAM_ANGLE). */
export function teamAngleOk(t: Team, target: Vec3, from: Vec3): boolean {
  const a = Math.atan2(from[0] - target[0], from[2] - target[2]);
  const b = Math.atan2(t.p[0] - target[0], t.p[2] - target[2]);
  const d = Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  return d <= TEAM_ANGLE;
}
