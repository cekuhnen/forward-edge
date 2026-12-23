// How the enemy reacts to being hit (an option on the reality page; on by default).
//
// Period first: 1980s Soviet vehicles mostly carried smoke grenade launchers but no laser
// warning receivers, so crews react to a hit or a missile bursting near them, not to the laser.
//
// When a unit of a group is hit, or a missile or rocket bursts within ALARM_RANGE of one:
// - Smoke, sometimes: by SMOKE_CHANCE (higher for the better-drilled enemy lines) one or two of
//   the group's tanks and BMPs, the ones nearest the hit, fire a salvo (two each) after a crew
//   reaction of SMOKE_DELAY. It makes a cloud about 25 m in front of the vehicle, toward where they
//   think the shot came from (smoke.ts): a screen for that vehicle, not a wall for the group.
//   Thick smoke blocks every line of sight, so your lock on a target behind it is lost and a
//   Realistic Hellfire loses the spot. Trucks and the rest carry no launchers.
// - Scatter: vehicles and infantry drive to cover nearby, out of sight of where they think the
//   shot came from (behind a rise, in a wood) or else away from it; they wait there, then go back.
// - Search: the group's air defence looks hard toward where the shot came from for SEARCH_TIME:
//   they see you farther and track you faster inside that cone. Firing twice from one spot is riskier.
//
// Their guess of where you are is your true position with an error of about GUESS_ERROR.
//
// Spotted by an observation post (enemy.ts): the post radios a grid, where you are give or take
// REPORT_ERROR, and every group with a unit within SHARE_RANGE of it searches there for
// SPOT_SEARCH seconds: inside AREA_RADIUS of the grid they see you farther and track you faster,
// as in the cone. While the post keeps you in sight it sends a fresh grid every POST_UPDATE
// seconds; once it has lost you, they search where you were. Its battery fires on the grid too
// (artillery.ts).
//
// A radar jammer left on is located the same way (direction finding, enemy.ts): a grid off by
// about JAM_FIX_ERROR, searched and shelled like a post's.
//
// Pure simulation: no three.js, no DOM.

import type { PostFix } from './postfix';
import { lineOfSight, type Combat } from './combat';
import { stepSmoke, type SmokeCloud } from './smoke';
import { mineHeld } from './mines';
import { onLowland, terrainHeight, type World } from './terrain';
import type { EnemyLine } from './mission';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import type { Vec3 } from './vec';

export interface GroupReaction {
  /** Combat time the alarm ends. */
  until: number;
  /** Where they think the shot came from. */
  from: Vec3;
}

/** An observation post's grid: the groups near it search there. */
export interface AreaSearch {
  until: number;
  at: Vec3;
}

export interface UnitMove {
  phase: 'out' | 'wait' | 'back';
  /** Where it is going now. */
  tx: number;
  tz: number;
  /** Where it stood before, to go back to. */
  homeX: number;
  homeZ: number;
  homeHeading: number;
  /** Seconds left waiting in cover. */
  wait: number;
  /** Backing into a hull-down spot, facing where they think you are (20.7). */
  hull?: { faceX: number; faceZ: number };
  /** Driving off from our shells (36.2): at SHELLED_MOVES speed. */
  shelled?: boolean;
}

/** A spot a group's guns are laid on: show yourself near it and they need no time to track (20.7). */
export interface LaidOn {
  at: Vec3;
  until: number;
}

/** A burst this close to a unit alarms its group, metres. */
export const ALARM_RANGE = 150;
/** How long the group stays alarmed after the last alarm, seconds. */
export const SEARCH_TIME = 30;
/** Their guess of the shooter's position is off by about this much, metres. */
const GUESS_ERROR = 250;
/** Smoke is fired this far in front of the vehicle, toward the shooter. */
const SMOKE_AHEAD = 25;
/** Chance a group's alarm has any of its vehicles pop smoke, by enemy line. */
export const SMOKE_CHANCE: Record<EnemyLine, number> = { 1: 0.3, 2: 0.4, 3: 0.55 };
/** Chance two vehicles smoke rather than one, when two can. */
const SMOKE_TWO = 0.35;
/** Seconds from the alarm until the salvo goes off: the crew reacting. */
export const SMOKE_DELAY: [number, number] = [2, 4];
/** Salvos of smoke each vehicle that carries launchers has. */
const SALVOS = 2;
const CARRIES_SMOKE: ReadonlySet<UnitKind> = new Set(['tank', 'bmp']);
/** Who drives off, and how fast (m/s) and how far (metres). */
const MOVES: Partial<Record<UnitKind, { speed: number; near: number; far: number }>> = {
  tank: { speed: 6, near: 120, far: 300 },
  bmp: { speed: 7, near: 120, far: 300 },
  btr: { speed: 7, near: 120, far: 300 },
  truck: { speed: 8, near: 150, far: 300 },
  infantry: { speed: 2, near: 50, far: 110 },
};
/** Seconds in cover before going back. */
const COVER_WAIT = 60;
// 36.2: our shells give themselves away. The ranging round (or any burst of ours) within
// ALARM_RANGE alerts a group: after SHELLED_DELAY its vehicles drive a short way to new spots and
// stay there; its infantry go to ground. Towed guns (S-60) and bunkers cannot run.
/** Who drives off from our shells, how fast (m/s) and how far (metres). */
const SHELLED_MOVES: Partial<Record<UnitKind, { speed: number; near: number; far: number }>> = {
  tank: { speed: 6, near: 60, far: 150 },
  bmp: { speed: 7, near: 60, far: 150 },
  btr: { speed: 7, near: 60, far: 150 },
  zsu: { speed: 6, near: 60, far: 150 },
  sa9: { speed: 7, near: 60, far: 150 },
  truck: { speed: 8, near: 60, far: 150 },
};
/** Seconds from the burst until they drive off: crews mount and start up. */
export const SHELLED_DELAY: [number, number] = [4, 8];
/** Infantry go to ground this long after a burst near them, and a shell then reaches only PRONE_REACH of its usual killing distance. */
export const PRONE_DELAY = 1.5;
export const PRONE_TIME = 60;
export const PRONE_REACH = 0.5;
/** Inside this angle of the guessed bearing the search sees you better. */
export const SEARCH_CONE = 30 * (Math.PI / 180);
/** In the cone, their eyes reach this much farther and they track this much faster. */
export const SEARCH_RANGE = 1.5;
export const SEARCH_TRACK = 1.5;
/** A post's grid is off by about this much, metres. */
export const REPORT_ERROR = 120;
/** Groups with a unit this near the grid search there too, metres. */
export const SHARE_RANGE = 3000;
/** Within this distance of the grid they search as hard as in the cone, metres. */
export const AREA_RADIUS = 700;
/** How long they search a grid, seconds. */
export const SPOT_SEARCH = 90;
/** A post that still sees you sends a fresh grid this often, seconds. */
export const POST_UPDATE = 10;

// 20.7: a group fights back as a group, by enemy line
/** Lines whose tanks and BMPs go hull-down when one of them is killed. */
export const HULL_LINES: ReadonlySet<EnemyLine> = new Set([1, 2]);
const HULL_KINDS: ReadonlySet<UnitKind> = new Set(['tank', 'bmp']);
/** How far they back up looking for a hull-down spot, metres; and how fast, m/s. */
const HULL_NEAR = 30;
const HULL_FAR = 150;
const HULL_SPEED = 4;
/** Hit hull-down, a tank or BMP takes this much of the harm (troops.ts HULL_DOWN). */
export const HULL_DOWN_HIT = 0.6;
/** Their hull hides below this height, their turret shows above it, metres. */
const HULL_LOW = 1.0;
/** Seconds they stay hull-down before going back. */
const HULL_WAIT = 120;
/** Lines whose air defence lies in wait on a spot it took rockets or Hellfires from. */
export const LAID_LINES: ReadonlySet<EnemyLine> = new Set([1, 2]);
/** How long the guns stay laid on that spot, seconds. */
export const LAID_TIME = 180;
/** Show yourself this near the spot and they are already on you, metres. */
export const LAID_RADIUS = 250;
/** Firing positions: in Realistic, against the 1st line, a shot this near one they searched is seen at once, metres. */
export const FIRING_RADIUS = 200;
/** How long a group remembers where it searched for you, seconds. */
export const FIRING_MEMORY = 300;

/** Per-flight state for reactions, made with the combat. */
export function createReactions() {
  return {
    on: true,
    /** Groups on the alert, by group id. */
    groups: new Map<number, GroupReaction>(),
    /** Groups searching a post's grid, by group id. */
    searches: new Map<number, AreaSearch>(),
    /** When each observation post last sent a grid, by unit id. */
    reportedAt: new Map<number, number>(),
    /** Our fixes on posts that have transmitted, by unit id (postfix.ts). */
    fixes: new Map<number, PostFix>(),
    /** When a Hind was last scrambled to a grid (scramble.ts). */
    scrambledAt: -999,
    /** Seconds the enemy has heard each helicopter's radar jammer without a break, by mark id (0 you, 1 the other player). */
    jamHeard: new Map<number, number>(),
    /** When each helicopter's jammer was last located (a grid sent), by mark id. */
    jamFixAt: new Map<number, number>(),
    /** Units driving to cover, waiting there or driving back, by unit id. */
    moves: new Map<number, UnitMove>(),
    /** Smoke salvos fired or about to be, by unit id. */
    salvosUsed: new Map<number, number>(),
    /** Salvos the crews are about to fire: unit id, combat time it goes off, toward where. */
    pendingSmoke: [] as { id: number; at: number; from: Vec3 }[],
    /** The helicopter's eye, kept up to date each step: what the enemy guesses from. */
    shooter: [0, 0, 0] as Vec3,
    wind: [0, 0] as [number, number],
    /** Groups that lost a tank or BMP this step: their armour goes hull-down (20.7). */
    hullPending: new Set<number>(),
    /** Groups whose guns are laid on a spot, by group id (20.7). */
    laid: new Map<number, LaidOn>(),
    /** Where each group last searched for you after a shot: the true spot, by group id (20.7). */
    searched: new Map<number, LaidOn>(),
    /** Units about to drive off from our shells: unit id, when, and away from where (36.2). */
    pendingShelled: [] as { id: number; at: number; from: Vec3 }[],
    /** Infantry lying flat under our shells: from when, until when, by unit id (36.2). */
    prone: new Map<number, { from: number; until: number }>(),
    /** Last "smoke" and "moving" radio calls. */
    calledAt: -99,
    /** The clouds on the world, for the drawing (the same list as world.smoke, as of the last step). */
    smoke: [] as SmokeCloud[],
  };
}
export type Reactions = ReturnType<typeof createReactions>;

/**
 * A burst at `at`: every enemy group with a ground unit within ALARM_RANGE reacts. A rocket or
 * Hellfire of ours (`from`, where it was fired) has their air defence lie in wait there (20.7).
 */
export function alarmAt(c: Combat, world: World, at: Vec3, from?: Vec3) {
  if (!c.react.on) return;
  const hit = new Set<number>();
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air || u.post) continue;
    if (Math.hypot(u.x - at[0], u.z - at[2]) < ALARM_RANGE) hit.add(u.group);
  }
  for (const g of hit) {
    alarmGroup(c, world, g, at);
    if (from && LAID_LINES.has(c.line)) c.react.laid.set(g, { at: [...from] as Vec3, until: c.time + LAID_TIME });
  }
}

/**
 * A shell or bomb of ours bursts at `at` (36.2): every enemy group with a ground unit within
 * ALARM_RANGE gets ready to drive off, and its infantry go to ground.
 */
export function shelledAt(c: Combat, at: Vec3) {
  const r = c.react;
  if (!r.on) return;
  const hit = new Set<number>();
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air || u.post) continue;
    if (Math.hypot(u.x - at[0], u.z - at[2]) < ALARM_RANGE) hit.add(u.group);
  }
  if (!hit.size) return;
  const waiting = new Set(r.pendingShelled.map((p) => p.id));
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air || u.post || !hit.has(u.group)) continue;
    if (u.kind === 'infantry') {
      const was = r.prone.get(u.id);
      r.prone.set(u.id, { from: was && was.until > c.time ? was.from : c.time + PRONE_DELAY, until: c.time + PRONE_TIME });
    } else if (SHELLED_MOVES[u.kind] && !u.immobile && !waiting.has(u.id) && !r.moves.has(u.id)) {
      r.pendingShelled.push({ id: u.id, at: c.time + SHELLED_DELAY[0] + c.rand() * (SHELLED_DELAY[1] - SHELLED_DELAY[0]), from: [...at] as Vec3 });
    }
  }
}

/** Is this infantry lying flat under our shells (36.2)? */
export function proneNow(c: Combat, u: Unit): boolean {
  const p = c.react.prone.get(u.id);
  return !!p && p.from <= c.time && p.until > c.time;
}

/** The vehicles whose crews have mounted drive a short way off from our shells, and stay there. */
function driveOffShells(c: Combat, world: World) {
  const r = c.react;
  if (!r.pendingShelled.length) return;
  const wait: typeof r.pendingShelled = [];
  let moved = false;
  for (const p of r.pendingShelled) {
    if (p.at > c.time) {
      wait.push(p);
      continue;
    }
    const u = c.units[p.id];
    if (!u?.alive || u.immobile || r.moves.has(u.id)) continue;
    const to = pickCover(c, world, u, p.from, SHELLED_MOVES[u.kind]);
    if (!to) continue;
    // a new spot to hold: it does not go back to where the shells fell
    r.moves.set(u.id, { phase: 'out', tx: to[0], tz: to[1], homeX: to[0], homeZ: to[1], homeHeading: Math.atan2(to[0] - p.from[0], -(to[1] - p.from[2])), wait: 0, shelled: true });
    moved = true;
  }
  r.pendingShelled = wait;
  if (moved) call(c, "THEY'RE MOVING");
}

/** A tank or BMP of this group was killed: the rest go hull-down at the next step (20.7). */
export function armourLost(c: Combat, u: Unit) {
  if (c.react.on && u.enemy && HULL_KINDS.has(u.kind) && HULL_LINES.has(c.line)) c.react.hullPending.add(u.group);
}

/**
 * We fired from `at` (gun, rockets, Hellfire, Starstreak). In Realistic against the 1st line, every group that
 * searched within FIRING_RADIUS of it sees the second shot at once: the guns are laid on you (20.7).
 */
export function shotFrom(c: Combat, at: Vec3, realistic: boolean) {
  const r = c.react;
  if (!r.on || !realistic || c.line !== 1) return;
  for (const [g, s] of r.searched) {
    if (s.until <= c.time || Math.hypot(at[0] - s.at[0], at[2] - s.at[2]) > FIRING_RADIUS) continue;
    r.laid.set(g, { at: [...at] as Vec3, until: c.time + SEARCH_TIME });
    r.groups.set(g, { until: c.time + SEARCH_TIME, from: [...at] as Vec3 });
    c.alerted[g] = Math.max(c.alerted[g] ?? -99, c.time + SEARCH_TIME);
  }
}

/** Is the helicopter at (hx, hz) where this unit's group has its guns laid? Then it is tracked at once. */
export function laidOn(c: Combat, u: Unit, hx: number, hz: number): boolean {
  const l = c.react.laid.get(u.group);
  return !!l && l.until > c.time && Math.hypot(hx - l.at[0], hz - l.at[2]) < LAID_RADIUS;
}

/** Is this unit sitting hull-down: only its turret shows (20.7)? */
export function hullDown(c: Combat, u: Unit): boolean {
  const mv = c.react.moves.get(u.id);
  return !!mv?.hull && mv.phase === 'wait';
}

/** A unit of this group was hit, or a burst near it at `at`: smoke (sometimes), scatter, search. */
export function alarmGroup(c: Combat, world: World, group: number, at?: Vec3) {
  const r = c.react;
  if (!r.on) return;
  const now = c.time;
  const was = r.groups.get(group);
  if (was && was.until > now) {
    // already on the alert: keep searching, no new salvo until the smoke has gone
    was.until = now + SEARCH_TIME;
    return;
  }
  const e = () => (c.rand() + c.rand() + c.rand() - 1.5) * GUESS_ERROR * 1.4;
  const from: Vec3 = [r.shooter[0] + e(), r.shooter[1], r.shooter[2] + e()];
  r.groups.set(group, { until: now + SEARCH_TIME, from });
  c.alerted[group] = Math.max(c.alerted[group] ?? -99, now + SEARCH_TIME);
  // they will know this spot again (firing positions, 20.7)
  r.searched.set(group, { at: [...r.shooter] as Vec3, until: now + FIRING_MEMORY });

  // smoke, sometimes: the one or two launcher vehicles nearest the hit, after the crew reacts
  const members = c.units.filter((u) => u.group === group && u.alive && u.enemy && !u.air && !u.post);
  if (c.rand() < SMOKE_CHANCE[c.line]) {
    const centre = at ?? [members.reduce((s, u) => s + u.x, 0) / (members.length || 1), 0, members.reduce((s, u) => s + u.z, 0) / (members.length || 1)];
    const can = members
      .filter((u) => CARRIES_SMOKE.has(u.kind) && (r.salvosUsed.get(u.id) ?? 0) < SALVOS)
      .sort((a, b) => Math.hypot(a.x - centre[0], a.z - centre[2]) - Math.hypot(b.x - centre[0], b.z - centre[2]));
    const n = Math.min(can.length, c.rand() < SMOKE_TWO ? 2 : 1);
    for (const u of can.slice(0, n)) {
      r.salvosUsed.set(u.id, (r.salvosUsed.get(u.id) ?? 0) + 1);
      r.pendingSmoke.push({ id: u.id, at: now + SMOKE_DELAY[0] + c.rand() * (SMOKE_DELAY[1] - SMOKE_DELAY[0]), from });
    }
  }

  let moved = false;
  for (const u of members) {
    if (MOVES[u.kind] && !r.moves.has(u.id)) {
      const to = pickCover(c, world, u, from);
      if (to) {
        r.moves.set(u.id, { phase: 'out', tx: to[0], tz: to[1], homeX: u.x, homeZ: u.z, homeHeading: u.heading, wait: COVER_WAIT });
        moved = true;
      }
    }
  }
  if (moved) call(c, "THEY'RE MOVING");
}

/** A smoke or moving radio call, unless one went out lately. */
function call(c: Combat, text: string) {
  const r = c.react;
  if (c.time - r.calledAt > 8 && c.time - c.alertAt > 2) {
    r.calledAt = c.time;
    c.alert = text;
    c.alertAt = c.time;
  }
}

/** Fire the salvos whose crews have reacted; a vehicle killed meanwhile fires none. */
function fireSmoke(c: Combat, world: World) {
  const r = c.react;
  if (!r.pendingSmoke.length) return;
  const wait: typeof r.pendingSmoke = [];
  let fired = false;
  for (const p of r.pendingSmoke) {
    if (p.at > c.time) {
      wait.push(p);
      continue;
    }
    const u = c.units[p.id];
    if (!u?.alive) continue;
    const dx = p.from[0] - u.x, dz = p.from[2] - u.z;
    const d = Math.hypot(dx, dz) || 1;
    const sx = u.x + (dx / d) * SMOKE_AHEAD, sz = u.z + (dz / d) * SMOKE_AHEAD;
    world.smoke = world.smoke ?? [];
    world.smoke.push({ x: sx, y: terrainHeight(world, sx, sz), z: sz, age: 0 });
    fired = true;
  }
  r.pendingSmoke = wait;
  if (fired) {
    // the smoke call outranks a "moving" call just made
    if (c.alert === "THEY'RE MOVING") r.calledAt = -99;
    call(c, "THEY'RE POPPING SMOKE");
  }
}

/**
 * Cover for one unit: a spot near it, on ground it can drive on, hidden from where it thinks
 * the shot came from; failing that, the spot farthest from there. Null if nowhere suits.
 */
export function pickCover(c: Combat, world: World, u: Unit, from: Vec3, moves = MOVES[u.kind]): [number, number] | null {
  const m = moves;
  if (!m) return null;
  const smoke = world.smoke;
  world.smoke = undefined; // judged on the ground alone: the smoke will be gone before they leave
  let best: [number, number] | null = null;
  let bestScore = -Infinity;
  const start = c.rand() * Math.PI * 2;
  for (let i = 0; i < 12; i++) {
    const a = start + (i / 12) * Math.PI * 2;
    for (const dist of [m.near, (m.near + m.far) / 2, m.far]) {
      const x = u.x + Math.sin(a) * dist, z = u.z - Math.cos(a) * dist;
      if (u.kind !== 'infantry' && !onLowland(world, x, z)) continue;
      const y = terrainHeight(world, x, z);
      if (!Number.isFinite(y)) continue;
      const hidden = !lineOfSight(world, from, [x, y + 2.5, z]);
      const away = Math.hypot(x - from[0], z - from[2]);
      const score = (hidden ? 10000 : 0) + away * 0.5 - dist * 0.3;
      if (score > bestScore) {
        bestScore = score;
        best = [x, z];
      }
    }
  }
  world.smoke = smoke;
  return best;
}

/**
 * A hull-down spot for a tank or BMP: behind it (away from where it thinks you are), where its
 * hull is hidden from there and its turret is not; failing that, one where it is hidden. Null if
 * there is none within HULL_FAR.
 */
export function pickHullDown(world: World, u: Unit, from: Vec3): [number, number] | null {
  const smoke = world.smoke;
  world.smoke = undefined;
  const back = Math.atan2(u.x - from[0], -(u.z - from[2]));
  let best: [number, number] | null = null;
  let bestScore = -Infinity;
  for (let i = -3; i <= 3; i++) {
    const a = back + i * (Math.PI / 10);
    // where it stands counts too, if the hull is already hidden there
    for (let dist = i === 0 ? 0 : HULL_NEAR; dist <= HULL_FAR; dist += dist === 0 ? HULL_NEAR : 30) {
      const x = u.x + Math.sin(a) * dist, z = u.z - Math.cos(a) * dist;
      if (!onLowland(world, x, z)) continue;
      const y = terrainHeight(world, x, z);
      if (!Number.isFinite(y)) continue;
      const hull = !lineOfSight(world, from, [x, y + HULL_LOW, z]);
      if (!hull) continue;
      const turret = lineOfSight(world, from, [x, y + UNIT_TYPES[u.kind].height + 0.5, z]);
      const score = (turret ? 1000 : 0) - dist - Math.abs(i) * 10;
      if (score > bestScore) {
        bestScore = score;
        best = [x, z];
      }
    }
  }
  world.smoke = smoke;
  return best;
}

/** The armour of groups that lost a tank or BMP backs into hull-down, in place of scattering. */
function goHullDown(c: Combat, world: World) {
  const r = c.react;
  if (!r.hullPending.size) return;
  let moved = false;
  for (const g of r.hullPending) {
    const from = r.groups.get(g)?.from ?? r.shooter;
    for (const u of c.units) {
      if (u.group !== g || !u.alive || !u.enemy || !HULL_KINDS.has(u.kind)) continue;
      const was = r.moves.get(u.id);
      if (was?.hull) continue;
      const to = pickHullDown(world, u, from);
      if (!to) continue;
      r.moves.set(u.id, {
        phase: 'out', tx: to[0], tz: to[1], homeX: was?.homeX ?? u.x, homeZ: was?.homeZ ?? u.z, homeHeading: was?.homeHeading ?? u.heading,
        wait: HULL_WAIT, hull: { faceX: from[0], faceZ: from[2] },
      });
      moved = true;
    }
  }
  r.hullPending.clear();
  if (moved) {
    r.calledAt = -99;
    call(c, "THEY'RE GOING HULL-DOWN");
  }
}

/** Smoke drifts and thins; units drive to cover, wait, and drive back; alarms run out. */
export function stepReactions(c: Combat, world: World, dt: number) {
  const r = c.react;
  goHullDown(c, world);
  for (const [g, l] of r.laid) if (l.until <= c.time) r.laid.delete(g);
  for (const [g, l] of r.searched) if (l.until <= c.time) r.searched.delete(g);
  fireSmoke(c, world);
  driveOffShells(c, world);
  for (const [id, p] of r.prone) if (p.until <= c.time) r.prone.delete(id);
  if (world.smoke?.length) world.smoke = stepSmoke(world.smoke, r.wind[0], r.wind[1], dt);
  r.smoke = world.smoke ?? [];
  for (const [g, gr] of r.groups) if (gr.until <= c.time) r.groups.delete(g);
  for (const [g, sr] of r.searches) if (sr.until <= c.time) r.searches.delete(g);
  for (const [id, mv] of r.moves) {
    const u = c.units[id];
    // destroyed, or an immobilized tank: it stays where it is
    if (!u?.alive || u.immobile) {
      r.moves.delete(id);
      continue;
    }
    // a mine strike halted its group (mines.ts): it stays put, then breaches on
    if (mineHeld(c, u)) continue;
    if (mv.phase === 'wait') {
      mv.wait -= dt;
      if (mv.wait <= 0) {
        mv.phase = 'back';
        mv.tx = mv.homeX;
        mv.tz = mv.homeZ;
      }
      continue;
    }
    const dx = mv.tx - u.x, dz = mv.tz - u.z;
    const d = Math.hypot(dx, dz);
    const step = (mv.hull && mv.phase === 'out' ? HULL_SPEED : ((mv.shelled ? SHELLED_MOVES : MOVES)[u.kind]?.speed ?? 5)) * dt;
    if (d <= step) {
      u.x = mv.tx;
      u.z = mv.tz;
      if (mv.phase === 'out') {
        mv.phase = 'wait';
        if (mv.hull) u.heading = Math.atan2(mv.hull.faceX - u.x, -(mv.hull.faceZ - u.z));
      }
      else {
        u.heading = mv.homeHeading;
        r.moves.delete(id);
      }
    } else {
      u.x += (dx / d) * step;
      u.z += (dz / d) * step;
      // backing into hull-down, the gun and the front armour stay toward you
      u.heading = mv.hull && mv.phase === 'out' ? Math.atan2(mv.hull.faceX - u.x, -(mv.hull.faceZ - u.z)) : Math.atan2(dx, -dz);
    }
    u.y = terrainHeight(world, u.x, u.z);
  }
}

/** Is the helicopter inside the cone the group is searching? Then they see and track it better. */
export function inSearchCone(c: Combat, u: Unit, hx: number, hz: number): boolean {
  const gr = c.react.groups.get(u.group);
  if (!gr || gr.until <= c.time) return false;
  const a = Math.atan2(gr.from[0] - u.x, -(gr.from[2] - u.z));
  const b = Math.atan2(hx - u.x, -(hz - u.z));
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d < SEARCH_CONE;
}

/**
 * An observation post sends a grid: the post's own group, and every group with a ground unit
 * within SHARE_RANGE of the grid, search there.
 */
export function searchAround(c: Combat, group: number, at: Vec3) {
  const r = c.react;
  if (!r.on) return;
  const near = new Set<number>([group]);
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air || u.post) continue;
    if (Math.hypot(u.x - at[0], u.z - at[2]) < SHARE_RANGE) near.add(u.group);
  }
  for (const g of near) r.searches.set(g, { until: c.time + SPOT_SEARCH, at });
}

/** Is the helicopter where the unit's group is searching: in the cone after a hit, or near a post's grid? */
export function inSearch(c: Combat, u: Unit, hx: number, hz: number): boolean {
  if (inSearchCone(c, u, hx, hz)) return true;
  const sr = c.react.searches.get(u.group);
  return !!sr && sr.until > c.time && Math.hypot(hx - sr.at[0], hz - sr.at[2]) < AREA_RADIUS;
}

/** Where the unit's group is looking for you right now, if anywhere (for the drawing: guns turn that way). */
export function searchPoint(c: Combat, u: Unit): Vec3 | null {
  const gr = c.react.groups.get(u.group);
  if (gr && gr.until > c.time) return gr.from;
  const sr = c.react.searches.get(u.group);
  return sr && sr.until > c.time ? sr.at : null;
}

/** Is this unit moving or in cover right now (for the drawing)? */
export function isMoving(c: Combat, u: Unit): boolean {
  return c.react.moves.has(u.id);
}
