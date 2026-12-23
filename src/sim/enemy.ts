// Combat, the enemy's side: finding the helicopter, tracking it, and shooting.
//
// Detection: a unit sees you only with a clear line of sight and inside its visual range.
// That range shrinks when you are low and slow (2.5 km at best, about 1 km in a low hover),
// grows for a few seconds after you fire (and by night while the IR jammer glows in their
// night sights), and ground clutter hides a craft below 12 m beyond 1.2 km.
// The radar jammer is a transmitter: crews by eye learn nothing from it, but every radar unit
// and observation post with a line of sight within JAM_HEAR hears it. A radar unit gets your
// bearing: its group goes on the alert and it looks your way (as in a search cone), though
// the jamming still denies it a radar track. Heard without a break for JAM_FIX seconds, the
// jammer is located (direction finding): a grid off by about JAM_FIX_ERROR that the groups
// near it search and the battery fires on, again every POST_UPDATE seconds while you keep it
// on. Off the air the count runs down JAM_FORGET times as fast, so short bursts do not add up.
// Tracking: seconds of continuous sight (see THREATS). Radar tracking is faster; chaff and the
// radar jammer break it, leaving the slower optical backup. Losing sight decays the track.
// Firing: guns spray bursts with lead (worse against a fast mover); SAMs launch IR missiles
// that pursue with a limited turn rate, so a hard jink can beat them. Flares and the IR
// jammer fool seekers by quality; a fooled missile flies on straight.
// Realistic flight: the ZSU-23-4 fires long bursts, a stream of tracer you can see and get out
// of the way of. Its sight lags your changes of speed, so the stream trails a jink; each round
// that connects counts less, and losing you (hill, chaff) cuts the burst short.
// A bunker's rifle-calibre machine gun can put one system out of action per burst, never wreck it.
// Near misses crack past the helicopter (fly-by sound) before the gun's report arrives.
// The S-60 57mm throws clips of four shells fuzed to burst where you will be when they arrive,
// a few seconds later: change speed, height or heading and they burst where you were.
// Most burst a little short, so you see them ahead of you, and their splinters carry onward.
// Hinds wait until they see you, charge, fire forward, overshoot and come round again. On the
// way in they loose their two IR air-to-air missiles from stand-off range (at you, the other
// player, our wingman or our scout; the last two flare some of them), then close with the gun.
// A ground team it has found gets rocket salvos and the gun instead (team.ts), and so do our
// troops when it has nothing better (troops.ts); they shoot back. At our armour it hovers 2.5 km
// off and fires its four radio-guided anti-tank missiles instead, guided only while it lives.
// The enemy line (SKILL) scales tracking, aim, reload, eyesight and missile agility.
// RUGGED: low among the trees they see you at half the range. Observation posts on the
// summits do not fight; one that watches you for a few seconds puts its group on the alert,
// and an alerted group tracks you twice as fast for a while. Its grid sets the groups near it
// searching there (react.ts) and calls the battery onto it (artillery.ts), again every few
// seconds while it keeps you in sight; when the battery can't, a Hind goes to look (scramble.ts). You are MASKED when no enemy within 6 km has a line of
// sight to you (or ground clutter hides you from it).

import { heardBeam } from './radar';
import { inSearch, laidOn, POST_UPDATE, REPORT_ERROR, SEARCH_RANGE, SEARCH_TRACK, SPOT_SEARCH } from './react';
import { callShell, shellBurst } from './artillery';
import { fixPost } from './postfix';
import { knockedNow, suppressedNow } from './redleg';

/** A crew under our shells sees and tracks this much (redleg.ts). */
const SUPPRESSED = 0.5;
import { answerGrid, searchEyes, searchHeading, type GridAnswer } from './scramble';
import { COCKPIT_SYSTEMS, WOUND_CHANCE } from './fate';
import type { Combat, Vec3 } from './combat';
import { MATE_TIMEOUT, type Body, type EnemyFire } from './coop';
import { frameOf } from './airframe';
import { blast, lineOfSight, pinnedNow, pinnedTrack, unitCentre, type Missile } from './combat';
import { HIND_SEES_SCOUT, hindBurst, scoutFlying, scoutHit, scoutPos } from './scout';
import { hindFindsTeam, say, teamBurst, teamHuntable, teamRockets } from './team';
import { armoured, hindTroopTarget, troopBurst, troopMissile, troopRockets } from './troops';
import { PRESS_DEFEND, raidHeading, raidSpeed } from './raid';
import { HIND_SEES_WING, hurtWing, WING_CALLSIGN, wingBurst, wingFlying, wingPos } from './wingman';
import type { Heli } from './flight';
import { hitHeli, SYS, SYSTEMS } from './damage';
import { clamp, G, gauss, KT } from './math';
import { mortarBurst } from './mortars';
import { clearPath } from './lowfly';
import { gridRef, inTreeCover, solidHeight, terrainHeight, type World } from './terrain';
import { THREATS, threatOf, UNIT_TYPES, type Seeker, type Unit } from './units';
import { add, dot, len, norm, segmentSphere, sub, turnToward } from './vec';
import { lasedBy, launchVikhr, stepHokum, stepVikhrs } from './hokum';

/**
 * How good the enemy crews are, by the line set on the assignment screen. Each number
 * scales a base value: tracking time, gun scatter, time between bursts and launches, how
 * far they see, and how hard their missiles can turn.
 */
export interface Skill {
  track: number;
  spread: number;
  reload: number;
  sight: number;
  turn: number;
}

/** Plain values, for tests and as the scale's reference. */
export const BASE_SKILL: Skill = { track: 1, spread: 1, reload: 1, sight: 1, turn: 1 };

/** 3rd line reservists are slow, see poorly and shoot wide; 1st line crews are the real thing; the 2nd stands midway (PLAN.md section 37). */
export const SKILL: Record<1 | 2 | 3, Skill> = {
  1: { track: 0.85, spread: 1, reload: 1, sight: 1, turn: 1 },
  2: { track: 1.25, spread: 1.5, reload: 1.35, sight: 0.9, turn: 0.8 },
  3: { track: 1.8, spread: 2.4, reload: 1.9, sight: 0.8, turn: 0.7 },
};

export const VISUAL_RANGE = 2500;
/** Low among the trees, enemy eyes reach this share of the usual range. */
export const TREE_COVER = 0.5;
/** Observation posts have field glasses. */
const POST_EYES = 1.5;
/** Seconds a post watches you before it reports, and how long its group stays on the alert. */
export const POST_REPORT = 3;
export const ALERT_TIME = 90;
/** An alerted group tracks this much faster. */
const ALERT_TRACK = 2;
/** Enemies further off than this do not count against MASKED, metres. */
export const MASK_RANGE = 6000;
/** A radar jammer is heard by radar units and posts with a line of sight this far off, metres. */
export const JAM_HEAR = 6000;
/** Heard this long without a break, the jammer is located (by the crews' line, as tracking), seconds. */
export const JAM_FIX = 25;
/** Off the air, the count runs down this many times as fast as it built. */
export const JAM_FORGET = 3;
/** A direction-finding fix is off by about this much, metres. */
export const JAM_FIX_ERROR = 250;
/** By night the IR jammer glows in their night sights: their eyes reach this much farther. */
export const IR_JAM_NIGHT = 1.15;
/** By night the eye reaches 1 km instead of 2.5 (PLAN.md section 6). */
export const NIGHT_EYES = 0.4;
export const CLUTTER_AGL = 12;
export const CLUTTER_RANGE = 1200;
const HELI_RADIUS = 5;
const ROUND_SPEED = 1000;
const BURST = 10;
/** A bunker's shoulder-launched SAM: chance per engagement, and the nearest range it is used at, metres. */
const BUNKER_SAM_CHANCE = 0.25;
const BUNKER_SAM_MIN = 1000;
/**
 * Each of our bases keeps a Stinger team by its Vulcan. After a wrong countersign it fires too:
 * this many rounds, no nearer than STINGER_MIN (the missile must arm) nor farther than the base
 * remembers you, after a few seconds of seeker tone, and a pause between shots.
 */
export const STINGERS = 2;
const STINGER_MIN = 300;
const STINGER_RANGE = 2900;
const STINGER_TONE = 3;
const STINGER_GAP = 8;
/** A ZSU-23-4 empties more rounds per burst than a bunker's gun (arcade mode). */
const ZSU_BURST = 20;
/** Chance a connecting bunker round counts: a rifle-calibre MG hurts far less than 23 mm. */
const MG_HARM = 0.3;
/** After a machine gun round does harm, further MG rounds only rattle off the armour for this long, seconds. */
const MG_HARM_GAP = 1.5;
/** Rounds passing closer than this crack past (fly-by sound), metres. */
const FLYBY_RANGE = 30;
/** Fewest seconds between fly-by cracks, so a stream of fire does not turn into noise. */
const FLYBY_GAP = 0.07;
/** Seconds between the rounds of a bunker's machine gun, about 600 a minute. */
const MG_GAP = 0.1;
/** The long burst: how long, rounds a second, and the pause after it, seconds. */
const LONG_BURST = 2.5;
const LONG_RATE = 20;
const LONG_PAUSE = 1.5;
/** Chance a connecting round of a long burst counts: far more rounds connect, similar harm. */
const LONG_HARM = 0.12;
/** Scatter of the stream, radians: tight, and a little wider on a fast mover. */
const LONG_SPREAD = 0.0025;
const LONG_SPREAD_FAST = 0.0015;
/** How long the gun's sight takes to follow a change of the target's speed, seconds. */
const AIM_LAG = 1;
/** The S-60: shells to a clip, seconds between them (about 110 a minute), and their speed. */
const CLIP = 4;
const SHELL_GAP = 0.55;
const SHELL_SPEED = 850;
/**
 * Where a shell bursts, as shares of the range: scatter across the line of fire, scatter
 * along it, and how far short the fuze is set on average. Jammed or chaffed radar doubles all.
 */
const FLAK_SIDE = 0.004;
const FLAK_ALONG = 0.02;
const FLAK_EARLY = 0.018;
/** Splinters carry on the way the shell was going: this much farther than to the sides. */
const SPLINTER_THROW = 3;
/** A burst this close hurts like a missile warhead; out to FLAK_REACH, splinters. */
export const FLAK_LETHAL = 7;
export const FLAK_REACH = 18;
/** Seconds the black puff of an S-60 shell hangs in the air, as long as an artillery air burst's. */
export const FLAK_PUFF_LIFE = 10;
const SPLINTER_HARM = 0.6;
/** One ZSU-23-4 round in this many is a tracer you can see; the rest hit just the same. */
const TRACER_EVERY = 4;
/** Seconds between "TRIPLE A" calls. */
const AAA_CALL_GAP = 8;
// Shoulder and vehicle IR SAMs (SA-7, SA-9) fly at about Mach 1.2. Slower than the real
// thing would be to the second, but a SAM from 3 km still gives you some ten seconds to turn
// across its path, dive into cover or drop a flare.
const MISSILE_SPEED = 360;
const MISSILE_ACCEL = 160;
const MISSILE_TURN = 0.55; // rad/s
const MISSILE_FUSE = 10;
const MISSILE_LIFE = 16;
export const HIND_SPEED = 72;
const HIND_TURN = 0.3;
/**
 * Over the hills: it climbs at most this fast, looks this far along its way, slows to no less
 * than this for a slope it can't climb at speed, and never comes lower than HIND_FLOOR over the
 * ground whatever happens.
 */
export const HIND_CLIMB = 20;
export const HIND_LOOK = 400;
const HIND_SLOW = 8;
export const HIND_FLOOR = 3;
export const HIND_SIGHT = 5000;
/** Hinds see farther than ground crews (they are up high), but by the same rules. */
export const HIND_EYES = 1.8;
/** Our bases' air defence: Hinds won't come within this distance of a friendly base. */
export const BASE_COVER = 2500;
/** The Hind's nose gun: a burst every so often while the nose is this close on you, within this range. */
const HIND_GUN_GAP = 2;
const HIND_GUN_CONE = 0.22;
const HIND_GUN_RANGE = 2000;
/**
 * Its IR air-to-air missiles: two on the wingtips, a fair seeker, fired off the nose from
 * stand-off range a few seconds after it first sees you, and again while it has any left.
 */
export const HIND_AAM = 2;
const HIND_AAM_GAP = 9;
const HIND_AAM_FIRST = 2.5;
const HIND_AAM_CONE = 0.5;
const HIND_AAM_MIN = 500;
const HIND_AAM_MAX = 3200;
/** Rocket salvos at a ground team it has found: off the nose from this range, so often, this fast. */
const HIND_ROCKET_MIN = 500;
const HIND_ROCKET_MAX = 2500;
const HIND_ROCKET_CONE = 0.15;
const HIND_ROCKET_GAP = 6;
const HIND_ROCKET_SPEED = 550;
const SALVO = 4;
/**
 * What it carries for the ground: this many salvos, and it hunts our team or troops only while it
 * has rockets or anti-tank missiles left and has not been hurt to HIND_BREAK_OFF of its health.
 * Spent or hurt, or its prey gone with nothing else in sight, it goes home: one Hind can do only
 * so much to our troops before it has to be rearmed.
 */
export const HIND_SALVOS = 4;
export const HIND_BREAK_OFF = 0.5;
/**
 * Section 23: our air-to-air missiles. It may see one leave the rail (off its nose, side, tail),
 * less when busy with other prey and much less when it has not seen you; then, a moment later,
 * it drops a flare salvo while it has any and breaks: a hard turn across the missile's line and
 * a dive, holding fire. A Hellfire is laser guided: none of this fools it.
 */
export const LAUNCH_SEEN = { nose: 0.85, side: 0.55, tail: 0.2 };
const LAUNCH_BUSY = 0.5;
const LAUNCH_UNSEEN = 1 / 3;
const LAUNCH_REACT = 1;
export const HIND_FLARES = 2;
/** Chance one of our missiles takes its flare: the Stinger's seeker is better at telling a flare. */
export const AAM_DECOY = { sidewinder: 0.45, stinger: 0.35 };
export const HIND_BREAK = 6;
const HIND_BREAK_TURN = 0.6;
export const HIND_BREAK_AGL = 8;
/** A break late in the missile's flight throws its aim off by |gauss| x this, metres. */
const BREAK_MISS = 4;
/**
 * A Starstreak (PLAN.md section 32) rides the gunner's beam at over Mach 3: no turn or flare beats
 * it, and it gives off nothing a Hind's warning gear hears. All the crew can do is catch the motor's
 * brief flash and get the ground between them and the sight before the darts arrive: it picks the
 * spot it can reach soonest where a hill hides it from the launch and drops into it. Whether that
 * is in time is left to the flight: far off it often is, close in hardly ever. The flash is short:
 * this share of LAUNCH_SEEN.
 */
const STREAK_FLASH = 0.6;
/** Spots it weighs for cover: this many bearings, at these distances, metres. */
const DUCK_BEARINGS = 12;
const DUCK_REACH = [0, 50, 100, 160, 230];
/** Diving for cover it turns this fast (slow and hard on the pedals), rad/s, and sinks this fast, m/s. */
export const DUCK_TURN = 1.2;
export const DUCK_SINK = 14;
/** It stays down this long, seconds, then comes back up into the fight. */
export const HIND_DUCK = 8;
/**
 * Once a Hind has fallen to a Starstreak, the rest have heard (Combat.hindsWary, PLAN.md section 34;
 * from the start of a flight once Starstreaks have downed Hinds over the last flights, section 37):
 * they fly this low, metres over the ground, wait this low, and come up to fight only inside their
 * own missiles' reach (HIND_AAM_MAX), where a Starstreak shot leaves no time to duck anyway.
 */
export const WARY_AGL = 10;
export const WARY_WAIT = 6;
const HIND_AGL = 25;
const HIND_WAIT = 15;
/** Crippled, it flies home this much slower and this low, puffing smoke. */
export const CRIPPLED_SPEED = 0.75;
export const CRIPPLED_AGL = 12;
export const SALVO_SPREAD = 25;
/**
 * Anti-tank missiles (AT-6 Spiral) for our armour: four, from this range, radio guided from the
 * Hind, so one at a time and astray if it goes down. This share find their target (troops.ts
 * says what a hit does).
 */
export const HIND_ATGM = 4;
const HIND_ATGM_MIN = 800;
const HIND_ATGM_MAX = 4000;
const HIND_ATGM_CONE = 0.2;
const HIND_ATGM_GAP = 8;
const HIND_ATGM_SPEED = 400;
const HIND_ATGM_HIT = 0.8;
/** It hovers this far off to fire them: beyond our vehicles' guns, not beyond a Stinger. */
const HIND_ATGM_STANDOFF = 2500;
/** It forgets a team it found once this far from them. */
const HIND_FORGETS_TEAM = 4000;
/** Our wingman sees a missile coming and flares it this often; one that finds it takes this much of its health. */
export const WING_FLARES = 0.45;
export const WING_MISSILE = 45;
/** The scout, with less to throw out: two that find it bring it down. */
export const SCOUT_FLARES = 0.4;
export const SCOUT_MISSILE = 50;

/** Chance a seeker takes the flare / is fooled by the IR jammer at launch. */
export const FLARE_DECOY: Record<Seeker, number> = { poor: 0.85, fair: 0.65, good: 0.45 };
export const IR_JAM: Record<Seeker, number> = { poor: 0.6, fair: 0.35, good: 0.2 };

export interface ThreatState {
  track: number;
  cool: number;
  ammo: number;
  /** Shoulder-launched missiles left in a bunker, or with the Stinger team at one of our bases. */
  sam: number;
  /** When the Stinger team last fired. */
  samAt?: number;
  burst: number;
  seen: boolean;
  /** Rounds fired by a ZSU-23-4, to pick out the tracers. */
  shots: number;
  /** Long burst: seconds left, rounds owed, and the target speed the gun's sight believes. */
  stream: number;
  owed: number;
  aimV: Vec3;
  /** Heavy gun: shells left in the clip, seconds to the next, and when it last fired. */
  clip: number;
  clipT: number;
  shotAt: number;
  /** Co-op: whom it is after, 0 you, 1 the other player (left out: you). */
  mark?: number;
}

export interface EnemyMissile {
  p: Vec3;
  v: Vec3;
  seeker: Seeker;
  decoyed: boolean;
  life: number;
  closest: number;
  trail: number;
  /** Fired at our wingman or scout, not you: it homes on them, your flares don't fool it and it gives you no warning tone. */
  at?: 'wing' | 'scout';
  /** The flare salvo this missile has already had its one chance to take. */
  flareRoll?: number;
}

export function createThreatStates(units: Unit[]): ThreatState[] {
  return units.map((u) => ({ track: 0, cool: 0, ammo: THREATS[u.kind]?.ammo ?? 0, sam: u.kind === 'bunker' ? 2 : u.base !== undefined ? STINGERS : 0, burst: 0, seen: false, shots: 0, stream: 0, owed: 0, aimV: [0, 0, 0] as Vec3, clip: 0, clipT: 0, shotAt: -99 }));
}

export function heliCentre(h: Body): Vec3 {
  return [h.x, h.y + 2, h.z];
}

/** Does a jammer work this moment? A damaged aft avionics bay makes it unreliable. */
export function jammerWorks(c: Combat): boolean {
  return jamWorks(c, c.damage.systems[SYS.aftAvionics]);
}

function jamWorks(c: Combat, aft: number): boolean {
  return aft === 0 || (aft === 1 && c.rand() < 0.5);
}

/** How far enemy eyes reach right now, metres. */
export function visualRange(c: Combat, h: Body): number {
  return sightRange(c, h, c.firedAt, c.irJam);
}

function sightRange(c: Combat, h: Body, firedAt: number, irJam: boolean): number {
  const kt = Math.hypot(h.vx, h.vz) / KT;
  let vis = 0.4 + 0.6 * Math.max(clamp(h.agl / 60, 0, 1), clamp(kt / 140, 0, 1));
  if (c.time - firedAt < 6) vis = Math.max(vis, 1) * 1.4;
  if (irJam && c.night) vis *= IR_JAM_NIGHT;
  // a small helicopter (the Kiowa) is picked up later
  return VISUAL_RANGE * vis * c.skill.sight * c.airSight * (c.night ? NIGHT_EYES : 1) * frameOf(h.frame).seen;
}

/** No enemy within MASK_RANGE has a line of sight to you, or ground clutter hides you from all that do. */
export function masked(c: Combat, h: Heli): boolean {
  for (const u of c.units) {
    if (!u.alive || !u.enemy || !c.los[u.id]) continue;
    const d = Math.hypot(u.x - h.x, u.y - h.y, u.z - h.z);
    if (d > MASK_RANGE || (h.agl < CLUTTER_AGL && d > CLUTTER_RANGE)) continue;
    return false;
  }
  return true;
}

function canSee(m: Mark, u: Unit, dist: number, range: number): boolean {
  if (!m.los[u.id] || dist > range) return false;
  return !(m.h.agl < CLUTTER_AGL && dist > CLUTTER_RANGE);
}

/**
 * A helicopter the enemy may see and shoot at: you (id 0), and in co-op on the host the other
 * player (id 1), whose fire goes to their computer instead of into this battle.
 */
export interface Mark {
  id: number;
  h: Body;
  los: boolean[];
  hc: Vec3;
  hv: Vec3;
  range: number;
  kt: number;
  radarBlocked: boolean;
  /** Its radar jammer is transmitting (working or not: it is heard either way). */
  radarJam: boolean;
  alive: boolean;
  /** Its own enemy line of fire and its calls go out to this list (the other player); null: here. */
  out: EnemyFire[] | null;
}

function makeMark(c: Combat, world: World, id: number, h: Body, los: boolean[], radarJam: boolean, irJam: boolean, chaffUntil: number, firedAt: number, aft: number, out: EnemyFire[] | null): Mark {
  const range = sightRange(c, h, firedAt, irJam) * (inTreeCover(world, h.x, h.y, h.z) ? TREE_COVER : 1);
  const kt = Math.hypot(h.vx, h.vz) / KT;
  const radarBlocked = c.time < chaffUntil || (radarJam && jamWorks(c, aft));
  return { id, h, los, hc: heliCentre(h), hv: [h.vx, h.vy, h.vz], range, kt, radarBlocked, radarJam, alive: !h.crashed, out };
}

/** You, and on a co-op host the other player. */
function marksFor(c: Combat, h: Heli, world: World): Mark[] {
  const marks = [makeMark(c, world, 0, h, c.los, c.radarJam, c.irJam, c.chaffUntil, c.firedAt, c.damage.systems[SYS.aftAvionics], null)];
  const co = c.coop;
  if (co?.role === 'host') {
    co.mates.forEach((m, i) => m.age < MATE_TIMEOUT && marks.push(makeMark(c, world, i + 1, m.h, m.los, m.radarJam, m.irJam, m.chaffUntil, m.firedAt, m.aft, co.fire)));
  }
  return marks;
}

/** Fire at a mark: here, or sent to the other player's computer. */
export function shoot(c: Combat, m: Mark, e: EnemyFire) {
  if (m.out) {
    m.out.push(e);
    // the guns are heard here too, wherever they point
    if (e.k === 'sound') c.events.push({ sound: e.sound, p: e.p });
  } else {
    enemyFire(c, m.h, e);
    // and the guest hears the guns firing at the host
    if (e.k === 'sound' && c.coop?.role === 'host' && c.coop.mates.length) c.coop.fire.push(e);
  }
}

/** Enemy fire at helicopter `h`: from this battle, or from the host's at the guest. */
export function enemyFire(c: Combat, h: Body, e: EnemyFire) {
  const hc = heliCentre(h);
  switch (e.k) {
    case 'round':
      fireRound(c, e.from, hc, e.aimV ?? [h.vx, h.vy, h.vz], e.sigma, e.harm, e.dark, e.mg);
      break;
    case 'shell':
      fireShell(c, e.from, hc, e.aimV, e.err);
      break;
    case 'missile':
      launchMissile(c, h, e.from, hc, e.seeker);
      break;
    case 'aaa':
      callAaa(c, h, e.from, len(sub(hc, e.from)), e.what);
      break;
    case 'sound':
      c.events.push({ sound: e.sound, p: e.p });
      break;
    case 'alert':
      c.alert = e.text;
      c.alertAt = c.time;
      break;
    case 'post':
      if (c.time - c.alertAt > 2) {
        c.alert = `SPOTTED BY OBSERVATION POST ${clockBearing(h, e.x, e.z)}`;
        c.alertAt = c.time;
      }
      break;
    case 'fix': {
      // the host's fix on a post (postfix.ts): ours to draw too
      const old = c.react.fixes.get(e.id);
      c.react.fixes.set(e.id, { x: e.x, z: e.z, r: e.r, at: c.time, callAt: old?.callAt ?? c.time, called: true, mark: 0 });
      break;
    }
    case 'arty':
      shellBurst(c, h, e.p, false, undefined, !!e.air);
      if (e.call) callShell(c, h, e.p);
      break;
    case 'mortar':
      mortarBurst(c, h, e.p);
      break;
    case 'aam':
      aamAnswer(c, e.id, e.lure, e.grow);
      break;
    case 'lase':
      lasedBy(c, h, e.from);
      break;
    case 'vikhr':
      launchVikhr(c, h, e.firer, e.from, 'you');
      break;
  }
}

/** Co-op guest: the enemy is the host's; here only its rounds and missiles fly at you. */
export function stepEnemyShots(c: Combat, h: Heli, world: World, dt: number) {
  stepEnemyRounds(c, h, world, dt);
  stepShells(c, h, dt);
  stepEnemyMissiles(c, h, world, dt);
  stepVikhrs(c, h, world, dt);
}

export function stepEnemies(c: Combat, h: Heli, world: World, dt: number, realistic = false) {
  const marks = marksFor(c, h, world);
  const heard = listen(c, marks, world, dt, realistic);

  for (const u of c.units) {
    const st = c.threats[u.id];
    if (u.air) {
      stepAir(c, h, marks, world, u, st, dt);
      continue;
    }
    if (u.post) {
      stepPost(c, marks, world, u, st, dt, realistic);
      continue;
    }
    const t = threatOf(u.kind, c.line);
    if (!t || !u.alive) continue;
    // our own guns hold fire unless their base was given the wrong countersign; a SAM or AA gun
    // whose radar or launcher our shells knocked out can do nothing (redleg.ts)
    if ((!u.enemy && !(u.base !== undefined && c.hostileBases.includes(u.base))) || (u.enemy && knockedNow(c, u))) {
      st.seen = false;
      st.track = 0;
      st.stream = 0;
      st.clip = 0;
      continue;
    }
    const uc: Vec3 = [u.x, u.y + UNIT_TYPES[u.kind].height + 1, u.z];
    const look = (m: Mark) => {
      const dist = len(sub(m.hc, uc));
      // a group that was just hit searches hard toward where it thinks the shot came from,
      // and one a post sent a grid to searches round it
      // and a radar crew that hears your jammer looks along its bearing
      const cone = inSearch(c, u, m.h.x, m.h.z) || !!heard[m.id]?.has(u.id);
      // our shells landing round it throw the crew off (redleg.ts)
      const seen = m.alive && canSee(m, u, dist, (t.reach && !m.radarBlocked ? m.range * t.reach : m.range) * (cone ? SEARCH_RANGE : 1) * (suppressedNow(c, u) ? SUPPRESSED : 1));
      return { dist, cone, seen };
    };
    // the helicopter it has been after; once that one is out of sight, another it can see
    let m = marks.find((k) => k.id === (st.mark ?? 0)) ?? marks[0];
    let v = look(m);
    if (!v.seen) {
      for (const o of marks) {
        if (o === m) continue;
        const ov = look(o);
        if (ov.seen) {
          m = o;
          v = ov;
          break;
        }
      }
    }
    if (m.id !== (st.mark ?? 0)) {
      st.mark = m.id;
      st.track = 0;
      st.stream = 0;
      st.clip = 0;
      st.burst = 0;
    }
    const { hv, kt, radarBlocked } = m;
    const { dist, cone } = v;
    st.seen = v.seen;
    const rate = (t.track === 'radar' ? (radarBlocked ? 0.6 : 1.4) : 1) * ((c.alerted[u.group] ?? -99) > c.time ? ALERT_TRACK : 1) * (cone ? SEARCH_TRACK : 1) * (suppressedNow(c, u) ? SUPPRESSED : 1);
    st.track = st.seen ? st.track + rate * dt : Math.max(0, st.track - 2 * dt);
    // guns already laid where you fired from (react.ts): no time to track you there
    if (st.seen && laidOn(c, u, m.h.x, m.h.z)) st.track = Math.max(st.track, t.trackTime * c.skill.track);
    // rounds coming through its slit: the crew keeps down, the burst breaks off and the aim is lost
    const pinned = pinnedNow(c, u);
    if (pinned) {
      st.burst = 0;
      st.track = Math.min(st.track, pinnedTrack(t.trackTime * c.skill.track));
    }
    st.cool -= dt;
    // the base's Stinger team, on its own pace beside the gun
    if (u.base !== undefined && st.sam > 0 && st.seen && st.track >= STINGER_TONE && dist > STINGER_MIN && dist < STINGER_RANGE && c.time - (st.samAt ?? -99) >= STINGER_GAP) {
      const b = world.bases[u.base];
      st.sam--;
      st.samAt = c.time;
      shoot(c, m, { k: 'missile', from: [b.x, u.y + 1.5, b.z], seeker: 'good' });
      shoot(c, m, { k: 'alert', text: `STINGER LAUNCH FROM ${b.name}` });
    }
    if (!pinned && st.seen && st.track >= t.trackTime * c.skill.track && dist < t.range && st.cool <= 0 && st.ammo > 0) {
      st.cool = t.reload * c.skill.reload;
      if (t.weapon === 'flak') {
        st.clip = CLIP;
        st.clipT = 0;
        st.aimV = [...hv] as Vec3;
        shoot(c, m, { k: 'aaa', from: uc, what: '57MM FLAK' });
      } else if (realistic && u.kind === 'zsu') {
        st.cool = (LONG_BURST + LONG_PAUSE) * c.skill.reload;
        st.stream = LONG_BURST;
        st.owed = 1;
        st.aimV = [...hv] as Vec3;
        shoot(c, m, { k: 'aaa', from: uc, what: 'TRIPLE A' });
      } else if (u.kind === 'bunker' && st.sam > 0 && dist > BUNKER_SAM_MIN && c.rand() < BUNKER_SAM_CHANCE) {
        st.sam--;
        shoot(c, m, { k: 'missile', from: uc, seeker: 'poor' });
      } else if (t.weapon === 'gun') {
        st.burst = u.kind === 'zsu' ? ZSU_BURST : BURST;
        st.owed = MG_GAP;
        shoot(c, m, { k: 'sound', sound: u.kind === 'bunker' ? 'mg' : 'enemyGun', p: uc });
      } else {
        st.ammo--;
        shoot(c, m, { k: 'missile', from: uc, seeker: t.seeker ?? 'poor' });
      }
    }
    // a machine gun rattles its burst out round by round; the cannon get theirs off at once
    if (st.burst > 0 && u.kind === 'bunker') st.owed += dt;
    if (st.burst > 0 && (u.kind !== 'bunker' || st.owed >= MG_GAP - 1e-6)) {
      st.owed -= MG_GAP;
      st.burst--;
      // lead the target; a fast mover is harder to hit
      const mg = u.kind === 'bunker';
      shoot(c, m, { k: 'round', from: uc, sigma: (0.007 + 0.006 * clamp(kt / 100, 0, 1)) * c.skill.spread, harm: mg ? MG_HARM : undefined, dark: u.kind === 'zsu' && st.shots++ % TRACER_EVERY !== 0, mg });
    }
    if (st.clip > 0) {
      if (!st.seen) st.clip = 0;
      else {
        st.aimV = add(st.aimV, sub(hv, st.aimV), Math.min(1, dt / AIM_LAG));
        st.clipT -= dt;
        if (st.clipT <= 0) {
          st.clip--;
          st.clipT = SHELL_GAP;
          st.shotAt = c.time;
          shoot(c, m, { k: 'shell', from: uc, aimV: [...st.aimV] as Vec3, err: c.skill.spread * (radarBlocked ? 2 : 1) });
        }
      }
    }
    if (st.stream > 0) {
      // lost you, or the radar picture was wiped (chaff): the burst breaks off
      if (!st.seen || st.track < 0.5) {
        st.stream = 0;
        continue;
      }
      const k = Math.min(1, dt / AIM_LAG);
      st.aimV = add(st.aimV, sub(hv, st.aimV), k);
      // the gun's ripping sound again every 0.4 s of fire
      if (Math.floor(st.stream / 0.4) !== Math.floor((st.stream - dt) / 0.4)) shoot(c, m, { k: 'sound', sound: 'enemyGun', p: uc });
      st.stream -= dt;
      st.owed += LONG_RATE * dt;
      while (st.owed >= 1) {
        st.owed--;
        shoot(c, m, { k: 'round', from: uc, sigma: (LONG_SPREAD + LONG_SPREAD_FAST * clamp(kt / 100, 0, 1)) * c.skill.spread, harm: LONG_HARM, dark: st.shots++ % TRACER_EVERY !== 0, aimV: [...st.aimV] as Vec3 });
      }
    }
  }
  callFixes(c, marks, realistic);

  stepEnemyRounds(c, h, world, dt);
  stepShells(c, h, dt);
  stepEnemyMissiles(c, h, world, dt);
  stepVikhrs(c, h, world, dt);
}

/**
 * Who hears each helicopter's radar jammer (unit ids, by mark id), and direction finding: heard
 * long enough, the jammer is located, and its grid searched and shelled as a post's is.
 */
function listen(c: Combat, marks: Mark[], world: World, dt: number, realistic: boolean): Set<number>[] {
  const heard: Set<number>[] = [];
  const r = c.react;
  for (const m of marks) {
    const by = new Set<number>();
    heard[m.id] = by;
    let caller: Unit | null = null;
    if (m.alive && m.radarJam) {
      for (const u of c.units) {
        if (!u.alive || !u.enemy || u.air || !m.los[u.id]) continue;
        if (!u.post && threatOf(u.kind, c.line)?.track !== 'radar') continue;
        if (Math.hypot(u.x - m.h.x, u.y - m.h.y, u.z - m.h.z) > JAM_HEAR) continue;
        by.add(u.id);
        caller ??= u;
        // the bearing puts the group on the alert (a post's own report says more, so leave its group be)
        if (!u.post) c.alerted[u.group] = Math.max(c.alerted[u.group] ?? -99, c.time + ALERT_TIME);
      }
    }
    // your own radar sweep (radar.ts): what the beam passed over in sight knows where you are for a while
    if (m.id === 0 && m.alive) {
      for (const id of heardBeam(c)) {
        const u = c.units[id];
        by.add(id);
        if (!u.post) c.alerted[u.group] = Math.max(c.alerted[u.group] ?? -99, c.time + ALERT_TIME);
      }
    }
    const was = r.jamHeard.get(m.id) ?? 0;
    const now = caller ? was + dt : Math.max(0, was - JAM_FORGET * dt);
    r.jamHeard.set(m.id, now);
    if (!caller || !r.on || now < JAM_FIX * c.skill.track) continue;
    const last = r.jamFixAt.get(m.id) ?? -99;
    if (c.time - last < POST_UPDATE) continue;
    r.jamFixAt.set(m.id, c.time);
    const x = m.h.x + gauss(c.rand) * JAM_FIX_ERROR, z = m.h.z + gauss(c.rand) * JAM_FIX_ERROR;
    const grid: Vec3 = [x, terrainHeight(world, x, z), z];
    tellScramble(c, m, answerGrid(c, world, caller, grid));
    // Easy: you are told the first time they have you; Realistic: you find out when the shells come
    if (!realistic && c.time - last > SPOT_SEARCH) {
      const e: EnemyFire = { k: 'alert', text: 'JAMMER LOCATED BY ENEMY' };
      if (m.out) m.out.push(e);
      else if (c.time - c.alertAt > 2) enemyFire(c, m.h, e);
    }
  }
  return heard;
}

/** A radio call as the guns open up, so you know where to look. */
function callAaa(c: Combat, h: Body, from: Vec3, dist: number, what: string) {
  if (c.time - c.aaaCallAt < AAA_CALL_GAP) return;
  c.aaaCallAt = c.time;
  // a missile call or a hit report that just went out matters more
  if (c.time - c.alertAt < 2) return;
  c.alert = `${what} ${clockBearing(h, from[0], from[2])} ${(dist / 1000).toFixed(1)} KM`;
  c.alertAt = c.time;
}

export function fireRound(c: Combat, from: Vec3, hc: Vec3, hv: Vec3, sigma: number, harm?: number, dark?: boolean, mg?: boolean) {
  const t = len(sub(hc, from)) / ROUND_SPEED;
  const aim = add(hc, hv, t);
  aim[1] += 0.5 * G * t * t;
  let dir = norm(sub(aim, from));
  // scatter in two directions across the line of fire
  const side = norm([dir[2], 0, -dir[0]]);
  const up = norm([-dir[0] * dir[1], dir[0] * dir[0] + dir[2] * dir[2], -dir[2] * dir[1]]);
  const g = () => gauss(c.rand);
  dir = norm(add(add(dir, side, g() * sigma), up, g() * sigma));
  c.enemyRounds.push({ p: [...from] as Vec3, v: [dir[0] * ROUND_SPEED, dir[1] * ROUND_SPEED, dir[2] * ROUND_SPEED], life: 3.5, harm, dark, mg });
}

/** One 57 mm round: fuzed for where the gun's sight expects you when it gets there. */
function fireShell(c: Combat, from: Vec3, hc: Vec3, hv: Vec3, error: number) {
  let t = len(sub(hc, from)) / SHELL_SPEED;
  for (let i = 0; i < 2; i++) t = len(sub(add(hc, hv, t), from)) / SHELL_SPEED;
  const muzzle: Vec3 = [from[0], from[1] + 1.5, from[2]];
  const aim = add(hc, hv, t);
  const line = sub(aim, muzzle);
  const dir = norm(line);
  const speed = len(line) / t;
  const range = len(sub(hc, from)) * error;
  const side = norm([dir[2], 0, -dir[0]]);
  const up = norm([-dir[0] * dir[1], dir[0] * dir[0] + dir[2] * dir[2], -dir[2] * dir[1]]);
  let at = add(aim, side, gauss(c.rand) * range * FLAK_SIDE);
  at = add(at, up, gauss(c.rand) * range * FLAK_SIDE);
  at = add(at, dir, (gauss(c.rand) * FLAK_ALONG - FLAK_EARLY) * range);
  const d = sub(at, muzzle);
  const fuse = len(d) / speed;
  c.shells.push({ p: muzzle, v: [d[0] / fuse, d[1] / fuse, d[2] / fuse], fuse });
  c.events.push({ sound: 'impact', p: from });
}

function stepShells(c: Combat, h: Heli, dt: number) {
  const hc = heliCentre(h);
  c.shells = c.shells.filter((s) => {
    const step = Math.min(dt, s.fuse);
    s.p = add(s.p, s.v, step);
    s.fuse -= dt;
    if (s.fuse > 0) return true;
    // the burst: a flash, then a black puff that hangs in the air
    c.blasts.push({ kind: 'flak', p: [...s.p] as Vec3, age: 0, life: FLAK_PUFF_LIFE });
    c.blasts.push({ kind: 'flash', p: [...s.p] as Vec3, age: 0, life: 0.2 });
    c.events.push({ sound: 'explosion', p: [...s.p] as Vec3 });
    const d = splinterDistance(hc, s.p, norm(s.v));
    if (!h.crashed) {
      if (d < FLAK_LETHAL) hurt(c, 'missile');
      else if (d < FLAK_REACH && c.rand() < SPLINTER_HARM) hurt(c, 'gun');
    }
    return false;
  });
}

/** How far a burst is in effect: distance onward along the shell's flight counts for less. */
function splinterDistance(hc: Vec3, burst: Vec3, dir: Vec3): number {
  const to = sub(hc, burst);
  const along = to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2];
  const across = Math.sqrt(Math.max(0, len(to) ** 2 - along ** 2));
  return Math.hypot(across, along > 0 ? along / SPLINTER_THROW : along);
}

/** The point of segment a-b nearest to p: the point, its distance, and how far along (0..1). */
function closestOnSegment(a: Vec3, b: Vec3, p: Vec3): { p: Vec3; d: number; t: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0;
  const q = add(a, ab, t);
  return { p: q, d: len(sub(p, q)), t };
}

/** "4 O'CLOCK": where a point lies around the helicopter, nose at twelve. */
export function clockBearing(h: Body, x: number, z: number): string {
  const b = Math.atan2(x - h.x, -(z - h.z)) - h.heading;
  const hour = ((Math.round((b / (2 * Math.PI)) * 12) % 12) + 12) % 12;
  return `${hour === 0 ? 12 : hour} O'CLOCK`;
}

function launchMissile(c: Combat, h: Body, from: Vec3, hc: Vec3, seeker: Seeker) {
  const dir = norm(add(norm(sub(hc, from)), [0, 0.25, 0]));
  const m: EnemyMissile = { p: [from[0], from[1] + 1.5, from[2]], v: [dir[0] * 60, dir[1] * 60, dir[2] * 60], seeker, decoyed: false, life: MISSILE_LIFE, closest: Infinity, trail: 0 };
  if (c.irJam && jammerWorks(c) && c.rand() < IR_JAM[seeker]) m.decoyed = true;
  c.enemyMissiles.push(m);
  c.events.push({ sound: 'launch', p: from });
  // the launch flash and the smoke give it away
  c.alert = `MISSILE LAUNCH ${clockBearing(h, from[0], from[2])} ${(len(sub(hc, from)) / 1000).toFixed(1)} KM`;
  c.alertAt = c.time;
}

/** A Hind's missile at our wingman or scout: they call it, and their flares may draw it off. */
function launchAtFriend(c: Combat, from: Vec3, to: Vec3, at: 'wing' | 'scout') {
  const dir = norm(add(norm(sub(to, from)), [0, 0.1, 0]));
  const decoyed = c.rand() < (at === 'wing' ? WING_FLARES : SCOUT_FLARES);
  c.enemyMissiles.push({ p: [...from] as Vec3, v: [dir[0] * 60, dir[1] * 60, dir[2] * 60], seeker: 'fair', decoyed, life: MISSILE_LIFE, closest: Infinity, trail: 0, at });
  c.events.push({ sound: 'launch', p: from });
  const call = `MISSILE LAUNCH, ${decoyed ? 'FLARES' : 'BREAKING'}`;
  if (at === 'scout' && c.team) say(c, c.team, call);
  else {
    c.alert = `${WING_CALLSIGN}: ${call}`;
    c.alertAt = c.time;
  }
}

/** Where a missile at our wingman or scout is going, or null once they are down or landed. */
function friendAim(c: Combat, at: 'wing' | 'scout'): { p: Vec3; v: Vec3 } | null {
  const w = c.wing, t = c.team;
  if (at === 'wing') return wingFlying(w) ? { p: wingPos(w), v: [Math.sin(w.heading) * w.speed, 0, -Math.cos(w.heading) * w.speed] } : null;
  return scoutFlying(t) ? { p: scoutPos(t.scout), v: [0, 0, 0] } : null;
}

export function hurt(c: Combat, kind: 'gun' | 'mg' | 'missile') {
  c.hitAt = c.time;
  c.events.push({ sound: 'hit', p: [0, 0, 0] });
  // the rest of a machine gun burst only rattles off the airframe
  if (kind === 'mg' && c.time - c.mgHitAt < MG_HARM_GAP) return;
  const hurtList = hitHeli(c.damage, kind, c.rand);
  if (kind === 'mg' && hurtList.length) c.mgHitAt = c.time;
  if (hurtList.length) {
    const sys = SYSTEMS[hurtList[0]];
    const state = c.damage.systems[hurtList[0]] === 2 ? 'DESTROYED' : 'DAMAGED';
    c.alert = `HIT! ${sys} ${state}`;
    // splinters through the canopy
    if (hurtList.some((i) => COCKPIT_SYSTEMS.includes(i)) && c.rand() < WOUND_CHANCE[kind]) {
      c.wounds++;
      c.alert = 'HIT! PILOT WOUNDED';
    }
    c.alertAt = c.time;
  }
}

function stepEnemyRounds(c: Combat, h: Heli, world: World, dt: number) {
  const hc = heliCentre(h);
  const keep = [];
  for (const r of c.enemyRounds) {
    r.v[1] -= G * dt;
    const p1 = add(r.p, r.v, dt);
    r.life -= dt;
    if (!h.crashed && segmentSphere(r.p, p1, hc, HELI_RADIUS) >= 0) {
      if (r.harm === undefined || c.rand() < r.harm) hurt(c, r.mg ? 'mg' : 'gun');
      continue;
    }
    // a near miss cracks past: the round is faster than sound, so you hear it before the gun
    if (!h.crashed && !r.passed) {
      const miss = closestOnSegment(r.p, p1, hc);
      if (miss.d < FLYBY_RANGE && miss.t < 1) {
        r.passed = true;
        if (c.time - c.flybyAt >= FLYBY_GAP) {
          c.flybyAt = c.time;
          c.events.push({ sound: 'flyby', p: miss.p });
        }
      }
    }
    if (p1[1] <= solidHeight(world, p1[0], p1[2])) continue;
    r.p = p1;
    if (r.life > 0) keep.push(r);
  }
  c.enemyRounds = keep;
}

function stepEnemyMissiles(c: Combat, h: Heli, world: World, dt: number) {
  const hc = heliCentre(h);
  const hv: Vec3 = [h.vx, h.vy, h.vz];
  const keep: EnemyMissile[] = [];
  // a missile that comes up while the last salvo still burns may take it
  if (c.time < c.flareUntil) decoyMissiles(c);
  for (const m of c.enemyMissiles) {
    // one at our wingman or scout homes on it, and flies on straight once it has gone down or landed
    const friend = m.at ? friendAim(c, m.at) : null;
    if (m.at && !friend) m.decoyed = true;
    const tc = friend ? friend.p : hc;
    const tv = friend ? friend.v : hv;
    const gone = m.at ? !friend : h.crashed;
    const speed = Math.min(MISSILE_SPEED, len(m.v) + MISSILE_ACCEL * dt);
    let dir = norm(m.v);
    const d = len(sub(tc, m.p));
    if (!m.decoyed && !gone) {
      const tgo = d / speed;
      dir = turnToward(dir, norm(sub(add(tc, tv, tgo), m.p)), MISSILE_TURN * c.skill.turn * dt);
    }
    m.v = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
    m.p = add(m.p, m.v, dt);
    m.life -= dt;
    m.trail -= dt;
    if (m.trail <= 0) {
      c.blasts.push({ kind: 'trail', p: [...m.p] as Vec3, age: 0, life: 3.5 });
      m.trail = 0.025;
    }
    const nd = len(sub(tc, m.p));
    if (!gone && !m.decoyed && nd < MISSILE_FUSE) {
      c.blasts.push({ kind: 'rocket', p: [...m.p] as Vec3, age: 0, life: 0.8 });
      if (m.at === 'wing' && c.wing) hurtWing(c, c.wing, WING_MISSILE);
      else if (m.at === 'scout' && c.team) {
        scoutHit(c, c.team, SCOUT_MISSILE);
        if (c.team.state !== 'lost') say(c, c.team, `HIT. ${Math.round(c.team.hp)} PERCENT`);
      } else hurt(c, 'missile');
      continue;
    }
    m.closest = Math.min(m.closest, nd);
    const passed = m.closest < 200 && nd > m.closest + 40;
    if (m.p[1] <= solidHeight(world, m.p[0], m.p[2]) || m.life <= 0 || passed) {
      c.blasts.push({ kind: 'dud', p: [...m.p] as Vec3, age: 0, life: 0.4 });
      continue;
    }
    keep.push(m);
  }
  c.enemyMissiles = keep;
}

/** Flares burning: every IR missile in flight may take the bait, once per salvo. */
export function decoyMissiles(c: Combat) {
  for (const m of c.enemyMissiles) {
    if (m.decoyed || m.at || m.flareRoll === c.flareSalvo) continue;
    m.flareRoll = c.flareSalvo;
    if (c.rand() < FLARE_DECOY[m.seeker]) m.decoyed = true;
  }
}

/**
 * An observation post: watches, and after a few seconds of you puts its group on the alert and
 * sends a grid, again every POST_UPDATE seconds while it still sees you.
 */
function stepPost(c: Combat, marks: Mark[], world: World, u: Unit, st: ThreatState, dt: number, realistic: boolean) {
  if (!u.alive) {
    st.seen = false;
    return;
  }
  const uc: Vec3 = [u.x, u.y + UNIT_TYPES[u.kind].height + 1, u.z];
  const by = marks.find((m) => m.alive && canSee(m, u, len(sub(m.hc, uc)), m.range * POST_EYES));
  st.seen = !!by;
  st.mark = by?.id ?? 0;
  st.track = st.seen ? st.track + dt : Math.max(0, st.track - dt);
  if (st.track < POST_REPORT * c.skill.track) return;
  if ((c.alerted[u.group] ?? -99) <= c.time) {
    if (by?.out) by.out.push({ k: 'post', x: u.x, z: u.z });
    else if (c.time - c.alertAt > 2) enemyFire(c, marks[0].h, { k: 'post', x: u.x, z: u.z });
  }
  c.alerted[u.group] = c.time + ALERT_TIME;
  if (!by || !c.react.on || c.time - (c.react.reportedAt.get(u.id) ?? -99) < POST_UPDATE) return;
  c.react.reportedAt.set(u.id, c.time);
  const x = by.h.x + gauss(c.rand) * REPORT_ERROR, z = by.h.z + gauss(c.rand) * REPORT_ERROR;
  const grid: Vec3 = [x, terrainHeight(world, x, z), z];
  tellScramble(c, by, answerGrid(c, world, u, grid, by.h.agl));
  // the grid went out on the radio: our direction finders hear it (19.1)
  const f = fixPost(c, u, by.id, realistic);
  if (c.coop?.role === 'host' && c.coop.mates.length) c.coop.fire.push({ k: 'fix', id: u.id, x: f.x, z: f.z, r: f.r });
}

/**
 * The first fix on each post goes out on the radio a few seconds after it is taken, to the
 * helicopter the post saw. Easy: where it is from you; Realistic: only the grid.
 */
function callFixes(c: Combat, marks: Mark[], realistic: boolean) {
  for (const f of c.react.fixes.values()) {
    if (f.called || c.time < f.callAt) continue;
    const m = marks.find((k) => k.id === f.mark && k.alive);
    if (!m) {
      f.called = true;
      continue;
    }
    // here, don't talk over a fresh call: wait a second
    if (!m.out && c.time - c.alertAt < 2) {
      f.callAt = c.time + 1;
      continue;
    }
    f.called = true;
    const km = (Math.hypot(f.x - m.h.x, f.z - m.h.z) / 1000).toFixed(1);
    const text = realistic ? `ENEMY TRANSMITTER, GRID ${gridRef(f.x, f.z)}` : `OP TRANSMITTING ${clockBearing(m.h, f.x, f.z)} ${km} KM`;
    shoot(c, m, { k: 'alert', text });
  }
}

/** A Hind lifting off for your grid shows on the warning receiver: called, so you know. */
function tellScramble(c: Combat, m: Mark, ans: GridAnswer) {
  if (ans.by !== 'hind' || !ans.sent) return;
  const u = ans.hind;
  const km = Math.hypot(u.x - m.h.x, u.z - m.h.z) / 1000;
  shoot(c, m, { k: 'alert', text: `${u.kind === 'hokum' ? 'HOKUM' : 'HIND'} LAUNCHED ${clockBearing(m.h, u.x, u.z)} ${km.toFixed(1)} KM` });
}

/** A Hind's rocket salvo in flight: smoke trails on their way, then bursts round the team or among our troops. */
export function stepSalvo(c: Combat, world: World, a: NonNullable<Unit['air']>, dt: number) {
  const s = a.salvo!;
  const f = clamp((c.time - s.t0) / (s.t1 - s.t0), 0, 1);
  s.trail -= dt;
  if (s.trail <= 0 && f < 1) {
    s.trail = 0.03;
    for (const p of s.hits) c.blasts.push({ kind: 'trail', p: add(s.from, sub(p, s.from), f), age: 0, life: 1.2 });
  }
  if (f < 1) return;
  for (const p of s.hits) c.blasts.push({ kind: 'rocket', p: [p[0], solidHeight(world, p[0], p[2]) + 1, p[2]], age: 0, life: 0.8 });
  c.events.push({ sound: 'explosion', p: s.hits[0] });
  if (s.on === 'troops') troopRockets(c, s.hits);
  else teamRockets(c);
  a.salvo = undefined;
}

/** A Hind's anti-tank missile in flight: steered onto its target while the Hind lives, on straight once it doesn't. */
export function stepGuided(c: Combat, world: World, u: Unit, a: NonNullable<Unit['air']>, dt: number) {
  const g = a.guided!;
  const t = c.units[g.target];
  if (!u.alive || !t?.alive) g.lost = true;
  const aim = g.lost ? null : unitCentre(t);
  const speed = g.speed ?? HIND_ATGM_SPEED;
  if (aim) {
    const d = len(sub(aim, g.p));
    if (d < speed * dt * 1.5) {
      // there: a hit, or a miss that throws up earth beside it
      const p: Vec3 = g.hit ? aim : [aim[0] + gauss(c.rand) * 10, 0, aim[2] + gauss(c.rand) * 10];
      if (!g.hit) p[1] = solidHeight(world, p[0], p[2]) + 1;
      c.blasts.push({ kind: 'rocket', p, age: 0, life: 0.8 });
      c.events.push({ sound: 'explosion', p });
      if (g.hit) troopMissile(c, g.target);
      a.guided = undefined;
      return;
    }
    const dir = norm(sub(aim, g.p));
    g.v = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
  }
  g.p = add(g.p, g.v, dt);
  g.life -= dt;
  g.trail -= dt;
  if (g.trail <= 0) {
    g.trail = 0.03;
    c.blasts.push({ kind: 'trail', p: [...g.p] as Vec3, age: 0, life: 1.5 });
  }
  if (g.life <= 0 || g.p[1] <= solidHeight(world, g.p[0], g.p[2])) {
    c.blasts.push({ kind: 'dud', p: [...g.p] as Vec3, age: 0, life: 0.4 });
    a.guided = undefined;
  }
}

/** Hurt to half its health: it gives up whatever it was doing and goes home, never to fight again (section 23). */
export function cripple(c: Combat, u: Unit) {
  const a = u.air!;
  u.crippled = true;
  a.raidX = a.raidZ = undefined;
  a.raidRoute = undefined;
  a.raidHold = 0;
  a.raidPress = false;
  a.teamHunt = false;
  a.troopHunt = undefined;
  if (a.mode !== 'wait') {
    a.mode = 'return';
    a.modeTime = 0;
  }
  if (c.lock === u.id) {
    c.alert = `${u.kind === 'hokum' ? 'HOKUM' : 'HIND'} IS BREAKING OFF`;
    c.alertAt = c.time;
  }
}

/** How likely a Hind is to see one of our missiles leave the rail from here (section 23). */
export function launchSeen(u: Unit, from: Vec3, seenYou: boolean, busy: boolean, skill: Skill): number {
  const fwd: Vec3 = [Math.sin(u.heading), 0, -Math.cos(u.heading)];
  const to = norm([from[0] - u.x, 0, from[2] - u.z]);
  const off = Math.acos(clamp(dot(fwd, to), -1, 1));
  let p = off < Math.PI / 3 ? LAUNCH_SEEN.nose : off < (2 * Math.PI) / 3 ? LAUNCH_SEEN.side : LAUNCH_SEEN.tail;
  if (!seenYou) p *= LAUNCH_UNSEEN;
  else if (busy) p *= LAUNCH_BUSY;
  return Math.min(0.95, p / skill.track);
}

/** A Hind sends the guest's missiles back to its computer for this long after hearing of them, seconds. */
const AAM_NEWS = 12;

/** One of our missiles flying at a Hind on this computer is thrown off by `more` metres more. */
function widenMiss(c: Combat, m: Missile, more: number) {
  const o = m.aimOff ?? [0, 0, 0];
  const n = len(o) > 0.01 ? norm(o) : norm([gauss(c.rand), gauss(c.rand), gauss(c.rand)]);
  const r = len(o) + more;
  m.aimOff = [n[0] * r, n[1] * r, n[2] * r];
}

/** Co-op guest: the host's Hind answered one of our missiles (enemy.ts defend on the host). */
function aamAnswer(c: Combat, id: number, lure?: Vec3, grow?: number) {
  const m = c.missiles.find((k) => k.net === id && !k.lure);
  if (!m) return;
  if (lure) m.lure = [lure[0], lure[1], lure[2]];
  else if (grow) widenMiss(c, m, grow);
}

/**
 * Air-to-air missiles at this Hind, ours and on a co-op host the other player's: it may see them
 * coming, and if it does it flares and breaks. `you` and `mate`: whether it has seen that
 * helicopter, and whether it is busy with other prey.
 */
export function defend(c: Combat, u: Unit, a: NonNullable<Unit['air']>, you: { seen: boolean; busy: boolean }, mate: { seen: boolean; busy: boolean }) {
  const co = c.coop?.role === 'host' ? c.coop : null;
  if (co) co.aams = co.aams.filter((k) => c.time - k.at < AAM_NEWS);
  const ours = c.missiles.filter((m) => m.kind === 'sidewinder' && m.target === u.id && !m.lure);
  const theirs = co ? co.aams.filter((k) => k.target === u.id && !k.gone && !k.streak) : [];
  // the line the first missile it reacts to comes in on
  let line: Vec3 | null = null;
  const judge = (m: { judged?: boolean; reactAt?: number }, from: Vec3, who: { seen: boolean; busy: boolean }) => {
    if (!m.judged) {
      m.judged = true;
      if (c.rand() < launchSeen(u, from, who.seen, who.busy, c.skill)) m.reactAt = c.time + LAUNCH_REACT * (1 + c.rand()) * c.skill.reload;
    }
    return m.reactAt !== undefined && c.time >= m.reactAt;
  };
  for (const m of ours) if (judge(m, m.from ?? m.p, you)) line ??= m.p;
  for (const k of theirs) if (judge(k, k.from, mate)) line ??= k.from;
  if (!line) return;
  // one salvo and one break answer every missile on it now
  for (const m of ours) m.reactAt = undefined;
  for (const k of theirs) k.reactAt = undefined;
  const flares = a.flares ?? HIND_FLARES;
  if (flares > 0) {
    a.flares = flares - 1;
    for (let k = 0; k < 3; k++) c.blasts.push({ kind: 'flare', p: [u.x + (c.rand() - 0.5) * 8, u.y - k * 3, u.z + (c.rand() - 0.5) * 8], age: 0, life: 2.2 });
    c.events.push({ sound: 'decoy', p: [u.x, u.y, u.z] });
    const lure: Vec3 = [u.x, u.y - 3, u.z];
    for (const m of ours) if (c.rand() < (m.stinger ? AAM_DECOY.stinger : AAM_DECOY.sidewinder)) m.lure = [...lure] as Vec3;
    for (const k of theirs) {
      if (c.rand() >= (k.stinger ? AAM_DECOY.stinger : AAM_DECOY.sidewinder)) continue;
      k.gone = true;
      co!.fire.push({ k: 'aam', id: k.id, lure });
    }
  }
  // break across the line the missile comes in on, the way nearer its heading
  const across = Math.atan2(u.x - line[0], -(u.z - line[2]));
  const turn = (h: number) => Math.abs(Math.atan2(Math.sin(h - u.heading), Math.cos(h - u.heading)));
  const l = across - Math.PI / 2, r = across + Math.PI / 2;
  a.breakHeading = turn(l) < turn(r) ? l : r;
  a.breakUntil = c.time + HIND_BREAK;
  a.duck = undefined;
  for (const m of ours) if (!m.lure) widenMiss(c, m, Math.abs(gauss(c.rand)) * BREAK_MISS);
  for (const k of theirs) if (!k.gone) co!.fire.push({ k: 'aam', id: k.id, grow: Math.round(Math.abs(gauss(c.rand)) * BREAK_MISS * 100) / 100 });
}

/**
 * Starstreaks at this Hind: if it catches a launch flash, a moment later it dives for the nearest
 * cover from that launch, or with none in reach breaks low across the line as from a Sidewinder
 * (which does nothing against the beam, but the crew doesn't know that).
 */
export function duck(c: Combat, u: Unit, a: NonNullable<Unit['air']>, world: World, you: { seen: boolean; busy: boolean }, mate: { seen: boolean; busy: boolean }) {
  let from: Vec3 | null = null;
  const judge = (m: { judged?: boolean; reactAt?: number }, at: Vec3, who: { seen: boolean; busy: boolean }) => {
    if (!m.judged) {
      m.judged = true;
      if (c.rand() < STREAK_FLASH * launchSeen(u, at, who.seen, who.busy, c.skill)) m.reactAt = c.time + LAUNCH_REACT * (1 + c.rand()) * c.skill.reload;
    }
    if (m.reactAt === undefined || c.time < m.reactAt) return;
    from ??= at;
    m.reactAt = undefined;
  };
  for (const m of c.missiles) if (m.kind === 'starstreak' && m.target === u.id && !m.lost) judge(m, m.from ?? m.p, you);
  // on a co-op host, the guest's: its beam is on the guest's computer, which sees where the Hind goes
  if (c.coop?.role === 'host') for (const k of c.coop.aams) if (k.streak && k.target === u.id) judge(k, k.from, mate);
  if (!from) return;
  const spot = duckSpot(world, u, from);
  if (spot) {
    a.duck = spot;
    a.breakUntil = c.time + HIND_DUCK;
    return;
  }
  const across = Math.atan2(u.x - from[0], -(u.z - from[2]));
  const turn = (h: number) => Math.abs(Math.atan2(Math.sin(h - u.heading), Math.cos(h - u.heading)));
  const l = across - Math.PI / 2, r = across + Math.PI / 2;
  a.breakHeading = turn(l) < turn(r) ? l : r;
  a.breakUntil = c.time + HIND_BREAK;
  a.duck = undefined;
}

/**
 * The spot a Hind can reach soonest, low over the ground, where the ground hides it from `eye`;
 * null if none is within DUCK_REACH. The time counts the turn to it, the run and the drop.
 */
export function duckSpot(world: World, u: Unit, eye: Vec3): [number, number] | null {
  let best: [number, number] | null = null, bestT = Infinity;
  for (const d of DUCK_REACH) {
    for (let k = 0; k < (d === 0 ? 1 : DUCK_BEARINGS); k++) {
      const b = (2 * Math.PI * k) / DUCK_BEARINGS;
      const x = u.x + Math.sin(b) * d, z = u.z - Math.cos(b) * d;
      const ground = terrainHeight(world, x, z);
      if (lineOfSight(world, eye, [x, ground + HIND_FLOOR + UNIT_TYPES.hind.height, z])) continue;
      const off = d === 0 ? 0 : Math.abs(Math.atan2(Math.sin(b - u.heading), Math.cos(b - u.heading)));
      const t = Math.max(off / DUCK_TURN + d / HIND_SPEED, Math.max(0, u.y - ground - HIND_FLOOR) / DUCK_SINK);
      if (t < bestT) {
        bestT = t;
        best = [x, z];
      }
    }
  }
  return best;
}

/**
 * The height a Hind wants, `agl` over the highest ground within `reach` along its heading, and
 * the speed that still lets it climb over each rise in time: slower toward a steep hill.
 */
export function hindPath(world: World, u: Unit, speed: number, agl: number, reach: number): { wantY: number; speed: number } {
  const p = clearPath(world, u.x, u.z, u.y, u.heading, agl, reach, HIND_CLIMB, HIND_SLOW);
  return { wantY: p.wantY, speed: Math.min(speed, p.maxSpeed) };
}

/**
 * What every enemy helicopter does each step before its own flying: its rockets and guided missile
 * in flight go on, and shot down it falls. True while it is down (nothing more to do).
 */
export function stepAirCommon(c: Combat, world: World, u: Unit, dt: number): boolean {
  const a = u.air!;
  // rockets already on their way land, whatever becomes of the Hind; its guided missile needs it
  if (a.salvo) stepSalvo(c, world, a, dt);
  if (a.guided) stepGuided(c, world, u, a, dt);
  if (!u.alive) {
    if (!a.falling) return true;
    a.vy -= G * dt;
    u.x += a.vx * dt;
    u.y += a.vy * dt;
    u.z += a.vz * dt;
    u.heading += 2 * dt;
    const ground = terrainHeight(world, u.x, u.z);
    if (u.y <= ground) {
      u.y = ground;
      a.falling = false;
      c.blasts.push({ kind: 'kill', p: [u.x, ground + 2, u.z], age: 0, life: 2.5 });
      c.events.push({ sound: 'explosion', p: [u.x, ground, u.z] });
    }
    return true;
  }
  return false;
}

/** Air units: the Hokum flies its own way (hokum.ts), a Hip its own (airmobile.ts), the rest are Hinds. */
function stepAir(c: Combat, h: Heli, marks: Mark[], world: World, u: Unit, st: ThreatState, dt: number) {
  if (stepAirCommon(c, world, u, dt)) return;
  if (u.kind === 'hokum') stepHokum(c, h, marks, world, u, st, dt);
  else if (u.kind !== 'hip') stepHind(c, h, marks, world, u, st, dt);
}

function stepHind(c: Combat, h: Heli, marks: Mark[], world: World, u: Unit, st: ThreatState, dt: number) {
  const a = u.air!;
  const hc = heliCentre(h);
  const pos: Vec3 = [u.x, u.y + 2, u.z];
  const to = sub(hc, pos);
  const dist = len(to);
  if (a.homeX === undefined || a.homeZ === undefined) {
    a.homeX = u.x;
    a.homeZ = u.z;
  }
  // hurt to half its health: home, low and trailing smoke, out of the fight (section 23)
  if (!u.crippled && u.hp <= UNIT_TYPES.hind.hp * HIND_BREAK_OFF) cripple(c, u);
  if (u.crippled) {
    a.smoke = (a.smoke ?? 0) - dt;
    if (a.smoke <= 0) {
      a.smoke = 0.15;
      blast(c, 'smoke', [u.x, u.y + 2.5, u.z]);
    }
  }
  // same sight rules as the ground crews, from higher up: low and slow near the ground hides you
  // (sent to a grid, it looks hard round it)
  const sight = Math.min(HIND_SIGHT, visualRange(c, h) * HIND_EYES * (inTreeCover(world, h.x, h.y, h.z) ? TREE_COVER : 1)) * searchEyes(u, h.x, h.z, SEARCH_RANGE);
  st.seen = !h.crashed && c.los[u.id] && dist < sight && !(h.agl < CLUTTER_AGL && dist > CLUTTER_RANGE);
  // our scout helicopter, if it sees it and it is nearer than you, is the prey instead
  let prey: Vec3 = hc, preyV: Vec3 = [h.vx, h.vy, h.vz], preyDist = dist, onScout = false;
  // a scout helicopter is the Hind's first prey: it counts as half as far away
  const pull = (b: Body) => (b.frame === 'kiowa' ? 0.5 : 1);
  let preyScore = dist * pull(h);
  const team = c.team;
  if (scoutFlying(team)) {
    const sp = scoutPos(team.scout);
    const sd = len(sub(sp, pos));
    if (sd < HIND_SEES_SCOUT && (!st.seen || sd < dist) && lineOfSight(world, pos, sp)) {
      prey = sp;
      preyV = [0, 0, 0];
      preyDist = sd;
      onScout = true;
    }
  }
  // and the wingman, the same way
  let onWing = false;
  const w = c.wing;
  if (wingFlying(w)) {
    const wp = wingPos(w);
    const wd = len(sub(wp, pos));
    if (wd < HIND_SEES_WING && (!(st.seen || onScout) || wd < preyDist) && lineOfSight(world, pos, wp)) {
      prey = wp;
      preyV = [Math.sin(w.heading) * w.speed, 0, -Math.cos(w.heading) * w.speed];
      preyDist = wd;
      onScout = false;
      onWing = true;
    }
  }
  // and the other player in co-op, the same way as you
  let onMate: Mark | null = null;
  let mateSeen = false;
  for (const m of marks) {
    if (!m.out) continue;
    const md = len(sub(m.hc, pos));
    const sees = m.alive && m.los[u.id] && md < Math.min(HIND_SIGHT, m.range * HIND_EYES) * searchEyes(u, m.h.x, m.h.z, SEARCH_RANGE) && !(m.h.agl < CLUTTER_AGL && md > CLUTTER_RANGE);
    if (sees) mateSeen = true;
    if (sees && (!(st.seen || onScout || onWing) || md * pull(m.h) < (onScout || onWing ? preyDist : preyScore))) {
      prey = m.hc;
      preyV = m.hv;
      preyDist = md;
      preyScore = md * pull(m.h);
      onScout = onWing = false;
      onMate = m;
    }
  }
  // and our ground team, once it has found them: only when there is no helicopter to go for,
  // and while it has the rockets or missiles for it and is not hurt
  // (its anti-tank missiles are for armour only: with the rockets gone, armour is all it goes for)
  const fit = u.hp > UNIT_TYPES.hind.hp * HIND_BREAK_OFF;
  const rockets = fit && (a.salvos ?? HIND_SALVOS) > 0, missiles = fit && (a.atgm ?? HIND_ATGM) > 0;
  let onTeam = false;
  const gt = c.team;
  if (!rockets || !teamHuntable(gt)) a.teamHunt = false;
  else {
    if (a.teamHunt && Math.hypot(gt.p[0] - u.x, gt.p[2] - u.z) > HIND_FORGETS_TEAM) a.teamHunt = false;
    if (!a.teamHunt && hindFindsTeam(c, gt, world, pos, dt)) a.teamHunt = true;
    if (a.teamHunt && !(st.seen || onScout || onWing || onMate)) {
      prey = gt.p;
      preyV = [0, 0, 0];
      preyDist = len(sub(gt.p, pos));
      onTeam = true;
    }
  }
  // and our troops, the last choice: one that gave itself away
  let onTroop = false;
  const free = (rockets || missiles) && !(st.seen || onScout || onWing || onMate || onTeam);
  const troop = free ? hindTroopTarget(c, world, u, a.troopHunt, missiles, !rockets) : null;
  a.troopHunt = troop ?? undefined;
  if (troop !== null) {
    prey = unitCentre(c.units[troop]);
    preyV = [0, 0, 0];
    preyDist = len(sub(prey, pos));
    onTroop = true;
  }
  const other = onScout || onWing || onMate !== null || onTeam || onTroop;
  // its prey is the other player, or someone else
  defend(c, u, a, { seen: st.seen, busy: other }, { seen: mateSeen, busy: onMate === null && (st.seen || other) });
  duck(c, u, a, world, { seen: st.seen, busy: other }, { seen: mateSeen, busy: onMate === null && (st.seen || other) });
  const breaking = a.breakUntil !== undefined && c.time < a.breakUntil;
  if (!breaking) a.duck = undefined;
  // its prey on the ground is gone, or it is spent or hurt, and nothing else is in sight: home
  const groundDone = !!a.onGround && !(st.seen || other) && (a.mode === 'attack' || a.mode === 'extend');
  a.onGround = onTeam || onTroop;
  // at our armour with anti-tank missiles left, it stands off and fires from a hover
  const tank = onTroop && troop !== null && armoured(c.units[troop]) && (a.atgm ?? HIND_ATGM) > 0;
  const seen = st.seen || other;
  // near one of our bases the prey is under its air defence: the Hind turns back
  // (a raider came for the base: the cover doesn't turn it back)
  const covered = a.raidX === undefined && world.bases.some((b, i) => b.friendly && !c.hostileBases.includes(i) && Math.hypot(prey[0] - b.x, prey[2] - b.z) < BASE_COVER);
  a.modeTime += dt;
  a.gunCool -= dt;
  a.aamCool = (a.aamCool ?? 0) - dt;
  a.rocketCool = (a.rocketCool ?? 0) - dt;
  a.atgmCool = (a.atgmCool ?? 0) - dt;
  const homeDist = Math.hypot(a.homeX - u.x, a.homeZ - u.z);
  if ((covered || groundDone) && (a.mode === 'attack' || a.mode === 'extend')) {
    a.mode = 'return';
    a.modeTime = 0;
  } else if ((a.mode === 'wait' || a.mode === 'return' || a.mode === 'raid' || a.mode === 'search') && seen && !covered && !u.crippled && !(a.mode === 'raid' && a.raidPress && preyDist > PRESS_DEFEND)) {
    if (a.mode === 'wait' && !other) {
      c.alert = 'HIND IS AIRBORNE';
      c.alertAt = c.time;
    } else if (a.mode === 'wait' && onMate) onMate.out!.push({ k: 'alert', text: 'HIND IS AIRBORNE' });
    // it needs a moment to get a seeker tone on you
    a.aamCool = Math.max(a.aamCool ?? 0, HIND_AAM_FIRST * c.skill.reload);
    a.mode = 'attack';
    a.modeTime = 0;
  } else if (a.mode === 'return' && homeDist < 120) {
    a.mode = 'wait';
    a.modeTime = 0;
  } else if (a.mode === 'attack' && preyDist < 350) {
    a.mode = 'extend';
    a.modeTime = 0;
  } else if (a.mode === 'extend' && a.modeTime > 7) {
    a.mode = 'attack';
    a.modeTime = 0;
  }

  // scrambled to a grid: lifting off, flying there, circling; its look over, home
  const sortie = a.mode === 'search' ? searchHeading(c, u) : null;
  if (sortie?.done) {
    a.mode = 'return';
    a.modeTime = 0;
  }

  let speed = 0;
  // wary from a loss this flight, or from losses over the last flights (learn.ts, PLAN.md section 37)
  const wary = !!c.hindsWary || !!world.war?.lessons?.streak;
  const cruise = wary ? WARY_AGL : HIND_AGL;
  let wantY = terrainHeight(world, u.x, u.z) + (wary ? WARY_WAIT : HIND_WAIT);
  if (breaking && a.duck) {
    // diving for cover from a Starstreak: turn for the spot, slow to stop on it, down on the ground
    const dx = a.duck[0] - u.x, dz = a.duck[1] - u.z;
    const d = Math.hypot(dx, dz);
    if (d > 8) {
      let diff = Math.atan2(dx, -dz) - u.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      u.heading += clamp(diff, -DUCK_TURN * dt, DUCK_TURN * dt);
      speed = Math.min(HIND_SPEED, d * 1.5) * Math.max(0.2, Math.cos(diff));
    }
    const ahead = terrainHeight(world, u.x + Math.sin(u.heading) * 30, u.z - Math.cos(u.heading) * 30);
    wantY = Math.max(terrainHeight(world, u.x, u.z), ahead) + HIND_FLOOR;
  } else if (breaking) {
    // breaking: hard across the missile's line and down into the clutter
    speed = HIND_SPEED;
    let diff = a.breakHeading! - u.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    u.heading += clamp(diff, -HIND_BREAK_TURN * dt, HIND_BREAK_TURN * dt);
    ({ wantY, speed } = hindPath(world, u, speed, HIND_BREAK_AGL, HIND_LOOK / 2));
  } else if (a.mode === 'search' && sortie) {
    if (sortie.fly) {
      speed = HIND_SPEED;
      let diff = sortie.heading - u.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      u.heading += clamp(diff, -HIND_TURN * dt, HIND_TURN * dt);
      ({ wantY, speed } = hindPath(world, u, speed, cruise, HIND_LOOK));
    }
  } else if (a.mode === 'raid' && (a.raidHold ?? 0) > 0) {
    // a raider waiting on the ground to lift off on time
    a.raidHold = Math.max(0, a.raidHold! - dt);
  } else if (a.mode !== 'wait') {
    speed = a.mode === 'attack' && tank && preyDist < HIND_ATGM_STANDOFF ? 0 : a.mode === 'raid' ? raidSpeed(u) ?? HIND_SPEED : HIND_SPEED * (u.crippled ? CRIPPLED_SPEED : 1);
    if (a.mode === 'attack' || a.mode === 'return' || a.mode === 'raid') {
      const lead = add(prey, [preyV[0], 0, preyV[2]], preyDist / 400);
      const want = a.mode === 'raid' ? raidHeading(u, dt) : a.mode === 'return' ? Math.atan2(a.homeX - u.x, -(a.homeZ - u.z)) : Math.atan2(lead[0] - u.x, -(lead[2] - u.z));
      let diff = want - u.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      u.heading += clamp(diff, -HIND_TURN * dt, HIND_TURN * dt);
    }
    ({ wantY, speed } = hindPath(world, u, speed, u.crippled ? Math.min(CRIPPLED_AGL, cruise) : cruise, HIND_LOOK));
    // up over its prey to fight; wary, only once its missiles reach
    if (a.mode === 'attack' && (!wary || preyDist < HIND_AAM_MAX)) wantY = Math.max(wantY, prey[1] + 5);
  }
  a.vx = Math.sin(u.heading) * speed;
  a.vz = -Math.cos(u.heading) * speed;
  a.vy = clamp((wantY - u.y) * 0.8, a.duck && breaking ? -DUCK_SINK : -8, HIND_CLIMB);
  u.x += a.vx * dt;
  u.y += a.vy * dt;
  u.z += a.vz * dt;
  // whatever it was doing, it is never in the hill
  const floor = terrainHeight(world, u.x, u.z) + HIND_FLOOR;
  if (u.y < floor) {
    u.y = floor;
    a.vy = Math.max(a.vy, 0);
  }

  // mostly fires forward: guns when the nose is on you
  const fwd: Vec3 = [Math.sin(u.heading), 0, -Math.cos(u.heading)];
  const toPrey = other ? sub(prey, pos) : to;
  const off = Math.acos(clamp(dot(fwd, norm([toPrey[0], 0, toPrey[2]])), -1, 1));
  // an air-to-air missile out of gun range: at you, the other player, our wingman or our scout
  const ground = onTeam || onTroop;
  const aamMark = onMate ?? (onScout || onWing || ground ? null : marks.find((m) => !m.out) ?? null);
  if (!breaking && a.mode === 'attack' && seen && !ground && (a.aam ?? HIND_AAM) > 0 && a.aamCool <= 0 && preyDist > HIND_AAM_MIN && preyDist < HIND_AAM_MAX && off < HIND_AAM_CONE) {
    a.aam = (a.aam ?? HIND_AAM) - 1;
    a.aamCool = HIND_AAM_GAP * c.skill.reload;
    if (aamMark) shoot(c, aamMark, { k: 'missile', from: add(pos, fwd, 6), seeker: 'fair' });
    else launchAtFriend(c, add(pos, fwd, 6), prey, onWing ? 'wing' : 'scout');
  }
  // an anti-tank missile at our armour, while it has any; rockets would only scratch it
  if (!breaking && tank && a.mode === 'attack' && !a.guided && a.atgmCool <= 0 && preyDist > HIND_ATGM_MIN && preyDist < HIND_ATGM_MAX && off < HIND_ATGM_CONE) {
    a.atgm = (a.atgm ?? HIND_ATGM) - 1;
    a.atgmCool = HIND_ATGM_GAP * c.skill.reload;
    const from = add(pos, fwd, 6);
    a.guided = { p: [from[0], from[1], from[2]], v: [fwd[0] * HIND_ATGM_SPEED, 0, fwd[2] * HIND_ATGM_SPEED], target: troop, hit: c.rand() < HIND_ATGM_HIT, lost: false, life: HIND_ATGM_MAX / HIND_ATGM_SPEED + 4, trail: 0 };
    c.events.push({ sound: 'launch', p: from });
    c.troops.radio.push('GROUND: MISSILE FROM THE HIND, INCOMING');
  }
  // a rocket salvo at our ground team or troops, a few seconds' flight
  if (!breaking && ground && !tank && (a.salvos ?? HIND_SALVOS) > 0 && a.mode === 'attack' && !a.salvo && a.rocketCool <= 0 && preyDist > HIND_ROCKET_MIN && preyDist < HIND_ROCKET_MAX && off < HIND_ROCKET_CONE) {
    a.rocketCool = HIND_ROCKET_GAP * c.skill.reload;
    a.salvos = (a.salvos ?? HIND_SALVOS) - 1;
    const from = add(pos, fwd, 6);
    const hits = Array.from({ length: SALVO }, (): [number, number, number] => [prey[0] + gauss(c.rand) * SALVO_SPREAD, prey[1], prey[2] + gauss(c.rand) * SALVO_SPREAD]);
    a.salvo = { from: [from[0], from[1], from[2]], hits, t0: c.time, t1: c.time + preyDist / HIND_ROCKET_SPEED, trail: 0, on: onTeam ? 'team' : 'troops' };
    c.events.push({ sound: 'rocket', p: from });
  }
  if (!breaking && a.mode === 'attack' && seen && preyDist < HIND_GUN_RANGE && off < HIND_GUN_CONE && a.gunCool <= 0) {
    a.gunCool = HIND_GUN_GAP * c.skill.reload;
    st.burst = 12;
    a.onScout = other;
    a.onMate = onMate?.id;
    c.events.push({ sound: 'enemyGun', p: pos });
    if (onMate) onMate.out!.push({ k: 'sound', sound: 'enemyGun', p: pos });
    if (onScout) hindBurst(c);
    if (onWing) wingBurst(c);
    if (onTeam) teamBurst(c);
    if (onTroop && troop !== null) troopBurst(c, troop);
  }
  if (st.burst > 0) {
    st.burst--;
    const mate = a.onMate ? marks.find((m) => m.id === a.onMate) : undefined;
    if (mate) mate.out!.push({ k: 'round', from: add(pos, fwd, 8), sigma: 0.01 * c.skill.spread });
    else if (!a.onMate) fireRound(c, add(pos, fwd, 8), a.onScout ? prey : hc, a.onScout ? preyV : [h.vx, h.vy, h.vz], 0.01 * c.skill.spread);
  }
}
