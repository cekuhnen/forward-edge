// Combat, the player's side: TADS targeting and the four weapons against ground units.
//
// TADS: a target within 12 degrees of the crosshair, in view and not hidden behind a hill,
// raises a "TARGET" prompt; Space locks it. Tab locks the most dangerous target in view (SAMs,
// then Hinds, then AA guns, tanks, APCs, bunkers, trucks, infantry; nearer first within a
// kind), each further Tab steps down that list, Shift+Tab steps back. With Hellfire selected
// the prompt and Tab skip soft targets (trucks, infantry) that a Hellfire is wasted on.
// The TADS turret turns 120 degrees either side of the nose (30 up, 60 down), so the
// lock holds through turns until the target dies, goes out of range or behind a hill.
//
// Stored targets: T stores the lock (or clears it again), up to 4, numbered 1 to 4; Shift+T
// clears them all. A stored target is remembered where it was last seen, so it can be fired
// at from behind cover.
//
// Weapons (4 / 5 / 6 / 7 select, Space fires):
//   Sidewinder  air targets only (none on the ground side of the war).
//   Rockets     a pair, unguided, along the nose. Good against soft targets and light armour.
//               Easy flight lays them on a lock within 3 degrees of the nose. Realistic flight
//               is as in the AH-64: the pylons tilt to set the range, but nothing moves them
//               sideways, so the pilot turns the nose onto the steering cue (rocketCue).
//   Hellfire    each missile goes for its own target: the lock if no Hellfire is on its way
//               to it yet, else the next stored target that has none. Held Space ripples them
//               off, one every 1.5 s (Easy) or 3 s (Realistic), until every target has one.
//               With no lock and a stored target still waiting, Space fires at it rather than
//               locking what is under the cross. Realistic: presses faster than 3 s apart for
//               targets the laser is not on are queued and go at that interval, as the laser
//               can only serve one missile at a time.
//               Arms after 250 m. Kills armour and bunkers, not soft targets.
//               Easy: fire and forget, the missile keeps its target to impact.
//               Realistic: semi-active laser. Our laser is on the lock. A missile flies its
//               loft towards where its target was last seen (the laser on that target keeps
//               it updated); in its last 2.5 s the seeker homes on the laser spot it can see
//               ahead, whatever unit it is on, and without one for over a second it goes
//               straight on and misses. When a missile on the lock is done, the laser moves
//               to the target of the next missile on its way, if it is in sight.
//               A ground team (team.ts) can lase too: a Hellfire fired at their target
//               rides their laser code instead of ours.
//   Cannon      burst mode: 20 rounds per press. Auto fire: as long as the trigger is held.
//               Slaved to the lock (up to 90 degrees off the nose), otherwise fires along the
//               line of sight. Spreads with range and with angle off the nose. When the target
//               it is firing at dies or the lock drops, it ceases fire rather than swinging
//               forward and carrying on.
//
// Countermeasures: C chaff (breaks radar tracking for 10 to 20 s), F flares (IR missiles in
// flight, or coming up while they burn, may take them), Shift+C radar jammer and Shift+F IR jammer (also 8 and 0; on/off; radar units hear the
// radar jammer and locate it if left on, enemy.ts). Enemy detection, fire and the Hinds are in enemy.ts; damage in damage.ts.
//
// Pure simulation: no three.js, no DOM. Seeded randomness, so tests are repeatable.

import type { Heli } from './flight';
import { DEG, G, rng } from './math';
import { gridRef, solidHeight, terrainHeight, type World, type XZ } from './terrain';
import { add, dot, len, norm, segmentSphere, sub, turnToward, type Vec3 } from './vec';
import { applyDamage, createDamage, SYS, type Damage } from './damage';
import type { Vikhr } from './hokum';
import { HOKUM_GUN_ARMOUR, VIKHR_MAX } from './hokum';
import { BASE_SKILL, createThreatStates, decoyMissiles, stepEnemies, stepEnemyShots, type EnemyMissile, type Skill, type ThreatState } from './enemy';
import { callForFire, createRedleg, stepRedleg, type FireCall, type Redleg } from './redleg';
import { callTeam, stepTeam, teamAngleOk, teamOn, teamSpot, type Team } from './team';
import { sendScout } from './scout';
import { armorOf, placeUnits, THREATS, threatOf, UNIT_TYPES, type Armor, type Unit, type UnitGroup, type UnitKind } from './units';
import type { EnemyLine, ExtraUnit } from './mission';
import { alarmAt, alarmGroup, armourLost, createReactions, hullDown, HULL_DOWN_HIT, shotFrom, stepReactions, type Reactions } from './react';
import { stepConvoy, type Convoy } from './onpad';
import { createArtillery, stepArtillery, type Artillery } from './artillery';
import { MATE_TIMEOUT, type Body, type Coop } from './coop';
import { frameOf } from './airframe';
import { stepWingman, type Wingman } from './wingman';
import { smokeBlocks } from './smoke';
import type { LaunchKey } from './loadout';
import { onSpan, PONTOON, setBridges, spanHits, spanInSight, spanMiddle, wearSpans, type SpanDrop } from './bridges';
import { createSpotting, isSpotted, spot, stepSpotting, type Spotting } from './spotting';
import { createRadar, startSweep, stepRadar, storeContact, storeContacts, type Radar, type ScanSource } from './radar';
import { createThermal, startScan, stepThermal, type Thermal } from './thermal';
import { columnUnits, createTroops, placeTroops, startGround, stepTroops, type GroundPlan, type Troops } from './troops';

/** `starstreak`: the laser beam-riding missile (PLAN.md section 26), on 4 again after the AIM-9. */
export type Weapon = 'sidewinder' | 'rockets' | 'hellfire' | 'cannon' | 'starstreak';

export interface Stores {
  sidewinder: number;
  rockets: number;
  /** How many of the rockets are flechette (M255A1); the rest are high explosive. */
  flechette: number;
  hellfire: number;
  /** How many of the Hellfires are Longbows (AGM-114L, radar, fire and forget); the rest ride a laser. */
  longbow: number;
  /** Starstreak beam riders (modern Apache only). */
  starstreak: number;
  cannon: number; // rounds
  chaff: number; // cartridges
  flares: number;
}

export const FULL_STORES: Stores = { sidewinder: 2, rockets: 38, flechette: 0, hellfire: 8, longbow: 0, starstreak: 0, cannon: 1200, chaff: 30, flares: 30 };

/** The rocket warhead fired next. */
export type Warhead = 'he' | 'flechette';

/** The Hellfire fired next: laser (semi-active in Realistic flight) or Longbow (radar, fire and forget). */
export type HellfireKind = 'laser' | 'longbow';

export type { Vec3 };

export interface Round {
  p: Vec3;
  v: Vec3;
  life: number;
  /** Chance an enemy round that connects counts as a hit; unset means it always does. */
  harm?: number;
  /** An enemy round without a tracer: it flies and hits, but is not seen. */
  dark?: boolean;
  /** A bunker's rifle-calibre machine gun round. */
  mg?: boolean;
  /** Already cracked past the helicopter (fly-by sound played). */
  passed?: boolean;
}

/** A heavy anti-aircraft shell on its way: it bursts where and when its fuze was set. */
export interface Shell {
  p: Vec3;
  v: Vec3;
  /** Seconds to the burst. */
  fuse: number;
}

export interface Missile {
  kind: 'rocket' | 'hellfire' | 'sidewinder' | 'starstreak';
  /** Sidewinder: the air unit its seeker locked at launch. Hellfire: the unit it was fired at, or whose laser spot it took. */
  target?: number;
  /** Hellfire: where it is flying to, the target where last seen or lased. */
  aim?: Vec3;
  /** Realistic Hellfire: last time its seeker or the laser on its target updated the aim. */
  spotAt?: number;
  /** Realistic Hellfire: its spot went behind smoke (said once). */
  obscured?: boolean;
  /** Realistic Hellfire: semi-active laser guidance, not fire and forget. */
  laser?: boolean;
  /** Hellfire: whose laser it rides: ours, the ground team's, or the other player's in co-op. */
  code?: 'own' | 'team' | 'mate';
  /** Hellfire: height that clears the highest hill or tree on the way, and where that is (x, z); it climbs over it while it cannot see its target. */
  clear?: number;
  clearAt?: [number, number];
  p: Vec3;
  v: Vec3;
  life: number;
  travelled: number;
  trail: number;
  /** Seconds since launch. */
  age?: number;
  /** Fired by the wingman: its kills are its own, and our Hellfire readout leaves it out. */
  by?: 'wing';
  /** Fired at a stale stored target: it flies to where that was last seen, not to the unit. */
  blind?: boolean;
  /** Ours: where it was fired from, for the enemy's guns to lie in wait on (react.ts). */
  from?: Vec3;
  /** Air-to-air: the Kiowa's Stinger, not a Sidewinder (section 23). */
  stinger?: boolean;
  /** A flechette rocket: the distance flown at which it bursts and throws its darts on (dispense). */
  burst?: number;
  /** Air-to-air: where on the target the seeker steers, off its centre (set at launch from the seeker quality). */
  aimOff?: Vec3;
  /** Air-to-air: it took a flare, and flies after it, here. */
  lure?: Vec3;
  /** A Starstreak that has left its beam: it flies on unguided. */
  lost?: boolean;
  /** Air-to-air: the target has rolled whether it saw the launch, and if it did, when it reacts (enemy.ts). */
  judged?: boolean;
  reactAt?: number;
  /** Co-op guest: its number, sent to the host with the launch, so the Hind's answer comes back to it. */
  net?: number;
  /** Hellfire: fired with no lock at a bridge's span under the crosshair (bridges.ts): it flies to this fixed point. */
  point?: Vec3;
}

/** `shell`: an artillery shell's fireball on the ground; `pall`: the dust and smoke it leaves hanging. */
/** `darts`: a flechette warhead's burst, the puff of its expelling charge. */
export type BlastKind = 'darts' | 'spark' | 'dust' | 'rocket' | 'hellfire' | 'kill' | 'smoke' | 'trail' | 'dud' | 'flare' | 'chaff' | 'flash' | 'flak' | 'earth' | 'shell' | 'pall' | 'hedp';

export interface Blast {
  kind: BlastKind;
  p: Vec3;
  age: number;
  life: number;
}

/** `cookoff`: an ammunition truck's load going off round by round (the combat view's cook-offs). */
export type CombatSound = 'cannon' | 'rocket' | 'hellfire' | 'sidewinder' | 'explosion' | 'impact' | 'enemyGun' | 'mg' | 'launch' | 'hit' | 'decoy' | 'flyby' | 'incoming' | 'cookoff';

export interface CombatEvent {
  sound: CombatSound;
  p: Vec3;
}

export interface CombatInput {
  firePressed: boolean;
  fireHeld: boolean;
  nextTarget: boolean;
  /** Shift+Tab: the previous target. */
  prevTarget?: boolean;
  /** B: the enemy nearest the crosshair, never one of our own; pressed again soon after, the next one out from it. */
  nearestTarget?: boolean;
  /** /: the unit nearest the crosshair, friend or foe; pressed again soon after, the next one out from it. */
  aheadTarget?: boolean;
  /** ,: the targets in view from left to right, each press the next one right. */
  frontTarget?: boolean;
  /** [: the enemy only, most dangerous first, never one of our own. */
  enemyTarget?: boolean;
  /** ]: our own troops in view, nearest first (to see who is who). */
  friendTarget?: boolean;
  /** A click or tap on a unit's box: lock that one. */
  lockUnit?: number | null;
  select: Weapon | null;
  /** A click on the weapons page: exactly this weapon (and warhead), if any is left. */
  pick?: { weapon: Weapon; warhead?: Warhead; hellfire?: HellfireKind } | null;
  look: -1 | 0 | 1;
  chaff?: boolean;
  flare?: boolean;
  toggleRadarJam?: boolean;
  toggleIrJam?: boolean;
  /** The cannon fires as long as the trigger is held, not in bursts of 20. */
  autoFire?: boolean;
  /** Realistic flight: rockets get no help left or right, the ZSU-23-4 fires long bursts and Hellfires ride the laser. */
  realistic?: boolean;
  /** T: store the lock as a target (or clear it again). */
  storeTarget?: boolean;
  /** Shift+T: clear the stored targets. */
  clearStored?: boolean;
  /** G: call the ground team to lase, or stand them down. */
  callTeam?: boolean;
  /** K: the mortars or our battery; Shift+K: our battery; Shift+K twice: a heavy barrage (redleg.ts, mortars.ts). */
  callFire?: FireCall;
  /** The INS cross, while the sector map is up: a point to call fire on. */
  mapIns?: [number, number] | null;
  /** J: send the scout helicopter forward, or to a new station facing you. */
  sendScout?: boolean;
  /** Shift+R: sweep the mast radar once (radar.ts; the game only asks in Realistic flight, modern Apache). */
  radarSweep?: boolean;
  /** Start the gunner's thermal scan, or stop it (thermal.ts). */
  thermalScan?: boolean;
  /** Whose contacts storeRadar and radarPick mean: the page that is up. Left out: the radar's. */
  scanPage?: ScanSource;
  /** T on the radar page with nothing locked: store the most dangerous radar contacts. */
  storeRadar?: boolean;
  /** A contact clicked or tapped on the radar page: locked if TADS can take it, else stored. */
  radarPick?: number | null;
}

/** A stored target and where TADS last saw it. */
export interface StoredTarget {
  id: number;
  p: Vec3;
  /** It moved while you were on the ground (onpad.ts): only where it was last seen is known. */
  stale?: boolean;
}

export interface Combat {
  units: Unit[];
  groups: UnitGroup[];
  /** How good the enemy crews are (enemy line). */
  skill: Skill;
  /** The enemy line, for weapons that differ by line (threatOf). */
  line: EnemyLine;
  /** A night mission: enemy eyes reach well under half as far. */
  night: boolean;
  /** Haze or mist on the day: enemy eyes reach this fraction as far. */
  airSight: number;
  /** Times the pilot has been wounded this flight. */
  wounds: number;
  /** DROP THE BRIDGE (PLAN.md 24.5): the bridge (world.bridges index), and whether a span of it fell. */
  bridgeGoal?: { bridge: number; done: boolean };
  /** Our bases (indexes in world.bases) whose guns fire on us: the countersign was wrong. */
  hostileBases: number[];
  /** Our own units destroyed. */
  friendlyKills: number;
  rounds: Round[];
  missiles: Missile[];
  blasts: Blast[];
  stores: Stores;
  /** The air-to-air missiles aboard are Stingers, not Sidewinders: the Kiowa's, or the Apache's wingtip pairs. */
  stingers: boolean;
  /** A Hind has fallen to a Starstreak this flight: the others fly low (enemy.ts WARY_AGL, PLAN.md section 34). */
  hindsWary?: boolean;
  /** Missiles and rockets fired this flight, every rearm included: the company's depot pays (company.ts). */
  /** Fired, for the company's depot: laser Hellfires and Longbows apart. */
  spent: { hellfire: number; longbow: number; rockets: number; sidewinder: number; starstreak: number };
  selected: Weapon;
  /** With rockets up: which warhead fires (5 again switches, when both are aboard). */
  warhead: Warhead;
  /** The Hellfire up when both kinds are aboard (6 again switches). */
  hellfireKind: HellfireKind;
  /** Locked unit id, or null. */
  lock: number | null;
  /** Unit under the crosshair that Space would lock, or null. */
  candidate: number | null;
  /** When B last picked a target (pressed again within NEAR_AGAIN it steps outward). */
  nearAt?: number;
  /** When / last picked a target, the same way. */
  aheadAt?: number;
  /** Stored targets, 1 to 4 in order. */
  stored: StoredTarget[];
  /** Last Hellfire launch (for the ripple held Space fires). */
  hellfireAt: number;
  /** Realistic: presses that came too soon for the laser to serve them, fired one per ripple interval. */
  hellfireQueue: number;
  /** Realistic: a Hellfire on the lock is done, so the laser moves to the next one's target. */
  handoff: boolean;
  /** The ground team with a laser designator, in missions that have one. */
  team: Team | null;
  /** Line of sight from the cockpit to each unit, refreshed a few units per step. */
  los: boolean[];
  losNext: number;
  gunQueue: number;
  gunCooldown: number;
  /** Seconds to the next round of the burst. */
  gunTimer: number;
  /** The lock the gun was last laid on, or null: losing it means cease fire. */
  gunTarget: number | null;
  /** Don't fire a held Space again until released: it made a lock, or the target died. */
  fireBlocked: boolean;
  nextSide: number;
  /** Weapons that hang on one wing only, and which: they leave from that side (loadout.ts oneSided). */
  sides: Partial<Record<LaunchKey, -1 | 1>>;
  kills: number;
  note: string;
  noteAt: number;
  /** Time the last locked target was destroyed (for the TADS screen). */
  destroyedAt: number;
  time: number;
  events: CombatEvent[];
  /** Burnt-out wrecks from earlier flights in the war (orbat.ts): scenery only, not units. */
  wrecks?: { kind: UnitKind; x: number; y: number; z: number; heading: number }[];
  rand: () => number;
  // ---- the enemy side
  threats: ThreatState[];
  enemyRounds: Round[];
  shells: Shell[];
  enemyMissiles: EnemyMissile[];
  /** Hokums' Vikhrs in flight, at you, the wingman or the scout (hokum.ts), and when the last left a tube. */
  vikhrs: Vikhr[];
  vikhrAt: number;
  /** A Hokum's laser is on you until this time (the LASER warning), from here. */
  lasedUntil: number;
  laseFrom: Vec3;
  /** A Hokum has been met this flight: it saw one of our helicopters or was spotted (the war remembers it). */
  hokumMet?: boolean;
  damage: Damage;
  radarJam: boolean;
  irJam: boolean;
  chaffUntil: number;
  /** Flares: the latest salvo (counted from 1) and when it burns out. */
  flareSalvo: number;
  flareUntil: number;
  /** Last time the player fired (firing gives you away). */
  firedAt: number;
  /** Last hit taken, and the latest alert for the radio ("HIT! PORT ENGINE DAMAGED"). */
  hitAt: number;
  /** Last time a machine gun round did harm: one burst does harm once at most. */
  mgHitAt: number;
  /** Last near-miss crack. */
  flybyAt: number;
  alert: string;
  alertAt: number;
  /** Last "TRIPLE A" call. */
  aaaCallAt: number;
  /** Per group: until when it is on the alert after an observation post saw you (combat time). */
  alerted: number[];
  /** Set when damage brings the craft down: the crash reason. */
  downed: string | null;
  /** How the enemy reacts to being hit: smoke, scatter, search (react.ts). */
  react: Reactions;
  /** The battery the observation posts call onto you (artillery.ts). */
  arty: Artillery;
  /** Our own battery, called by the player (redleg.ts). */
  redleg: Redleg;
  /** Bunkers whose firing slit the 30 mm is raking: unit id to when the crew dares fire again (pinUnit). */
  pinned: Map<number, number>;
  /** The AI wingman, when you took one (wingman.ts). */
  wing: Wingman | null;
  /** Help asked for this flight: it costs points (scoring.ts). */
  help: Help;
  /** Co-op with another player (coop.ts); null alone. */
  coop: Coop | null;
  /** A reinforcement convoy on its way (onpad.ts). */
  convoy: Convoy | null;
  /** Goes up when units are added or brought back, so the drawing rebuilds them. */
  unitsVersion: number;
  /** Our own troops' fight (troops.ts): shots, the battery, a ground mission's column or the assault. */
  troops: Troops;
  /** Which enemies have been found and get a box (spotting.ts, PLAN.md 22.1). */
  spot: Spotting;
  /** The mast radar's sweep and what it found (radar.ts, PLAN.md 22.4). */
  radar: Radar;
  /** The gunner's thermal scan and what it found (thermal.ts). */
  thermal: Thermal;
  /** TADS tracking the lock: where it was last step and how fast it moves, for the gun's lead. */
  lockTrack: LockTrack | null;
}

export interface LockTrack {
  id: number;
  p: Vec3;
  /** Smoothed velocity, m/s. */
  v: Vec3;
}

/** Calls for help: laser calls to the ground team or the scout, and sending the scout. */
export interface Help {
  lase: number;
  scoutLaunch: number;
  scoutMove: number;
  /** Fire missions and heavy barrages called from our battery (redleg.ts). */
  fire: number;
  barrage: number;
  /** Calls on the mortars (mortars.ts). */
  mortar: number;
}

// ---------------------------------------------------------------- numbers

export const TADS_RANGE = 6000;
const PROMPT_ANGLE = 12 * DEG;
/** How far the TADS turret turns from the nose. */
const GIMBAL_AZ = 120 * DEG;
const GIMBAL_UP = 30 * DEG;
const GIMBAL_DOWN = 60 * DEG;
/** Half-angles of what the window shows (front and side views alike). */
const VIEW_H = 39 * DEG;
const VIEW_V = 26 * DEG;

const ROUND_SPEED = 805;
const ROUND_LIFE = 2.6;
const ROUNDS_PER_BURST = 20;
const JAM_PAUSE = 0.4;
/** The M230 chain gun: 625 rounds a minute, a heavy steady chug. */
const GUN_RATE = 625 / 60;
/** Chain gun dispersion (1 sigma, radians) at 1.5 km: 3 mrad, about 4.5 m across a truck at that range. */
const GUN_SIGMA_FAR = 0.003;
const GUN_SIGMA_RANGE = 1500;
/** Share of that spread left at point blank: the closer the target, the tighter the rounds group. */
const GUN_SIGMA_NEAR = 0.3;
/** A Hydra off the rail, m/s over the helicopter's own speed (the view backs it out to find that speed). */
export const ROCKET_SPEED = 600;
/** Long enough that a rocket fired at any range comes down and bursts on the ground, not in the air. */
const ROCKET_LIFE = 25;
/** Hydra 70s are an area weapon, but a pair should land a few metres apart, not tens. */
const ROCKET_SPREAD = 0.004;
/** How far the pylons tilt from the airframe (AH-64: 15 degrees down to 4.9 up). */
const PYLON_UP = 4.9 * DEG;
const PYLON_DOWN = 15 * DEG;
/** Realistic: a lock this close to the nose gives the rockets its range. */
const ROCKET_RANGING_AZ = 30 * DEG;
/** Easy: a lock this far either side of the crosshair pulls the rockets onto it. */
export const EASY_ROCKET_AZ = 6 * DEG;
/** Easy: and this far above or below it. */
const EASY_ROCKET_EL = 3 * DEG;
/** Unlocked, the guns and rockets are laid on the ground under the crosshair out to this range. */
const SIGHT_RANGE = 1500;
const HELLFIRE_SPEED = 420;
const HELLFIRE_ACCEL = 160;
const HELLFIRE_TURN = 1.1; // rad/s
const HELLFIRE_ARM = 250;
/** Seconds a Hellfire's motor smoke hangs, and seconds between the puffs it lays. */
export const HELLFIRE_SMOKE_LIFE = 10;
const HELLFIRE_SMOKE_EVERY = 0.03;
const HELLFIRE_ARC = 35 * DEG;
/** Held Space: seconds between Hellfires. Realistic leaves time to move the laser on. */
const RIPPLE_EASY = 1.5;
const RIPPLE_REALISTIC = 3;
/** Realistic: the seeker must see a laser spot in the last seconds of flight... */
const HELLFIRE_TERMINAL = 2.5;
/** ...within this angle of where it is heading... */
const HELLFIRE_SEEKER = 20 * DEG;
/** ...and keeps flying to a spot it lost this long ago. */
const HELLFIRE_GRACE = 1;
export const MAX_STORED = 4;
/** Fired at a target behind a hill, a Hellfire climbs this far above the highest ground on the way. */
const HELLFIRE_CLEARANCE = 60;
/** It cannot be fired at ground that rises steeper than this within 300 m ahead. */
const HELLFIRE_MIN_CLIMB = 12 * DEG;
/** Pressed again within this many seconds, B steps to the next target out instead of the nearest. */
const NEAR_AGAIN = 3;
/** A Hind can reach you with its guns and rockets from this far. */
const HIND_REACH = 4000;
/**
 * Our own, as the enemy kind they look like, so that their reach is judged as the enemy's
 * (realistic flight: Tab does not tell them apart).
 */
const LOOKS_LIKE: Partial<Record<UnitKind, UnitKind>> = { gi: 'infantry', m2: 'bmp', m113: 'btr', m1: 'tank', m551: 'tank', hmmwv: 'truck', m35: 'truck' };
/** Tab order among the targets that can reach you: most dangerous first. */
export const TAB_PRIORITY: Record<UnitKind, number> = {
  sa9: 0, hind: 1, hokum: 1, hip: 1, zsu: 2, s60: 2, tank: 3, bmp: 4, btr: 4, bunker: 5, vulcan: 5, truck: 6, infantry: 7,
  // our own, as what they look like (realistic flight: Tab does not tell them apart)
  m1: 3, m551: 3, m2: 4, m113: 4, m109: 5, hmmwv: 6, m35: 6, gi: 7,
};
/**
 * A Hellfire flies a lofted arc, as in the original: it leaves its rail angled out and up,
 * climbs, and curves down onto the target. It aims this far above the target per metre of
 * ground still to cover (capped), so the aim point sinks as it closes.
 */
const HELLFIRE_LOFT = 0.12;
const HELLFIRE_LOFT_MAX = 110;
/** Launch angles off the nose: outward to the rail's side, and up. */
const HELLFIRE_KICK_OUT = 9 * DEG;
const HELLFIRE_KICK_UP = 5 * DEG;
const SIDEWINDER_SPEED = 800;
const SIDEWINDER_TURN = 0.9;
/** AIM-9L proximity fuse, metres: it bursts at its closest point to the target inside this. */
export const SIDEWINDER_FUSE = 9;
/** Low over the ground its motor and speed carry it this long, about 5 km (section 23). */
const SIDEWINDER_LIFE = 8;

// Starstreak (PLAN.md section 26): a two-stage motor throws it to about Mach 3.3 inside 400 m and
// three darts ride the TADS laser beam to the target. Lock first and hold it: lose the lock, the
// line of sight or the nose optics and they fly on unguided. No seeker, so flares do nothing. [A]
export const STARSTREAK_SPEED = 1100;
const STARSTREAK_ACCEL = 5000;
export const STARSTREAK_RANGE = 7000;
const STARSTREAK_MIN = 300;
const STARSTREAK_LIFE = 9;
/** Seconds off the rail before it steers, and how fast it turns once it does, radians a second. */
const STARSTREAK_COAST = 0.12;
const STARSTREAK_TURN = 2.5;
/** The beam steers it to a point on the line of sight this far ahead of it, metres. */
const STARSTREAK_BEAM_AHEAD = 250;
/** The darts strike within this of the target's centre, metres; they wander about it by STARSTREAK_WANDER. */
const STARSTREAK_STRIKE = 3;
const STARSTREAK_WANDER = 1.2;
/**
 * At a ground target (PLAN.md section 37) it is sure to STARSTREAK_SURE metres; beyond, haze and the
 * ground's shimmer spread the beam, and the wander grows to STARSTREAK_WANDER_FAR at full range.
 * Against the sky the beam stays tight.
 */
export const STARSTREAK_SURE = 4000;
const STARSTREAK_WANDER_FAR = 9;
/** How far below a ground target's centre the beam may stray inside the sure range, metres. */
const STARSTREAK_LOW = 0.6;
/** Harm to light armour on the ground: two direct hits for any of it. A helicopter takes DAMAGE's 9: one. */
const STARSTREAK_GROUND = 4;
/** The chance one direct hit finds the ammunition or the crew and is enough, and its harm then, times the usual. */
export const STARSTREAK_LUCK = 0.4;
const STARSTREAK_LUCKY = 3;
/** Seconds of motor smoke behind it: the darts leave none. */
const STARSTREAK_SMOKE = 0.4;
/** Inside this the blast does its full damage; at the fuse's edge SIDEWINDER_EDGE of it. */
const SIDEWINDER_FULL = 3;
const SIDEWINDER_EDGE = 0.4;
/** The Kiowa's Stinger: smaller and slower, about 4.5 km, and it must strike the airframe. */
const STINGER_SPEED = 700;
const STINGER_LIFE = 7.5;
export const STINGER_STRIKE = 3;
/** Its 3 kg warhead does this share of the Sidewinder's damage, plus up to STINGER_LUCK more by where it strikes. */
const STINGER_HARM = 0.45;
const STINGER_LUCK = 0.4;
/** The seeker's aim point lies |gauss| x (SCATTER_BASE + SCATTER_POOR x (1 - quality)) metres off the target's centre. */
const SCATTER_BASE = 1.5;
const SCATTER_POOR = 9;
/** Under this seeker quality the tone is weak, and the note says so. */
const WEAK_TONE = 0.55;
/** Looking down on a helicopter this low, the warm ground behind it muddies the picture. */
const CLUTTER_LOW = 40;
const CLUTTER_DOWN = 3 * DEG;
const CLUTTER_COST = 0.75;
/** Off the rail it flies straight for this long while the motor builds speed; the fins have no bite yet. */
const SIDEWINDER_COAST = 0.35;
/** Then the turn rate comes up with its speed, reaching the full rate after this many more seconds. */
const SIDEWINDER_BITE = 1.1;
const GUN_AZIMUTH = 95 * DEG;

export type Hit = 'round' | 'rocket' | 'hellfire' | 'sidewinder' | 'flechette' | 'starstreak';
// The 30 mm HEDP round (M789) gets through 25 mm of armour plate at 50 degrees: the light carriers'
// 15-20 mm sides, a tank's roof, engine deck and rear, never its front (gunAspect). From the front
// quarters or above it shreds the sights and periscopes outside the armour (gunSights): enough of
// that blinds the crew, a firepower kill. Into a tank's side it
// only wrecks the tracks and running gear. On a tank it never goes past IMMOBILE_HP: it stops the tank,
// and rockets or a Hellfire finish it. It only chips reinforced concrete (rounds through the firing slit
// pin the crew down instead, pinUnit), but bursts tear sandbags open and splinter logs, so field works wear down.
const DAMAGE: Record<Hit, Record<Armor, number>> = {
  sidewinder: { soft: 0, light: 12, heavy: 0, bunker: 0, field: 0 },
  round: { soft: 1, light: 0.5, heavy: 0.5, bunker: 0, field: 0.3 },
  rocket: { soft: 8, light: 5, heavy: 2.5, bunker: 1.5, field: 1.5 },
  // darts: men, trucks and open gun crews (FLECHETTE_EXPOSED); they glance off any armour and earthworks
  flechette: { soft: 6, light: 0, heavy: 0, bunker: 0, field: 0 },
  hellfire: { soft: 1.5, light: 12, heavy: 14, bunker: 14, field: 14 },
  // three tungsten darts, each with a small charge: a helicopter in one, light armour on the ground in
  // one or two (STARSTREAK_GROUND, STARSTREAK_LUCK), not a tank's armour,
  // and nothing to a bunker, concrete, sandbags or logs; troops, see STARSTREAK_SPARES
  starstreak: { soft: 4, light: 9, heavy: 1.5, bunker: 0, field: 0 },
};
/** Troops spread out: three darts through a squad's ground leave it standing. */
const STARSTREAK_SPARES: ReadonlySet<UnitKind> = new Set<UnitKind>(['infantry', 'gi']);
/** A round coming down at least this steeply strikes a tank's roof or engine deck. */
const TOP_ATTACK = 30 * DEG;
/** Half the arc behind a tank from which a round strikes its rear plate. */
const REAR_ARC = 50 * DEG;
/** Half the arc ahead of a tank where its glacis and turret front turn every round. */
const FRONT_ARC = 40 * DEG;
/** Share of a hit's harm a round into a tank's side does: tracks and road wheels, toward immobilizing it only. */
export const TRACK_SHARE = 0.5;
/**
 * A tank worn down to this by the 30 mm is immobilized (a mobility kill): it stops where it is and
 * stays a target, the gun can do no more to it, and only rockets or a Hellfire destroy it.
 */
export const IMMOBILE_HP = 5;
/** Half the arc ahead of a tank from which rounds strike its sights: the gunner's and commander's sights, periscopes, rangefinder. */
const SIGHT_ARC = 60 * DEG;
/** Sight wear per round on them, and the wear that blinds the crew (a firepower kill): about eight hits. */
const SIGHT_WEAR = 0.5;
export const BLIND_WEAR = 4;
/** Seconds a bunker's crew keeps its head down after a round comes through the slit. */
export const PIN_TIME = 6;
/** Pinned, it loses its aim: it needs at least this share of its tracking time again. */
const PIN_TRACK = 0.5;
/** Half the arc each side of a bunker's front its firing slits look over. */
const SLIT_ARC = 55 * DEG;
/** Height band above the ground, metres, where a hit on the front counts as through the slit. */
const SLIT_LOW = 0.5;
const SLIT_HIGH = 2.4;

/**
 * Share of a 30 mm hit's harm that reaches `u` for a round travelling along `v`: on a tank, all of it
 * through the roof (fired down steeply) or from behind, TRACK_SHARE into its sides, none on its front.
 * Other targets: all.
 */
export function gunAspect(u: Unit, v: Vec3): number {
  if (armorOf(u.kind) !== 'heavy') return 1;
  const flat = Math.hypot(v[0], v[2]);
  if (-v[1] >= flat * Math.tan(TOP_ATTACK)) return 1;
  // travelling the way the tank faces: it strikes the back; against it, the front
  const along = (v[0] * Math.sin(u.heading) - v[2] * Math.cos(u.heading)) / flat;
  return along > Math.cos(REAR_ARC) ? 1 : along < -Math.cos(FRONT_ARC) ? 0 : TRACK_SHARE;
}

/**
 * Share of a 30 mm hit that strikes a tank's sights for a round travelling along `v`: all of it
 * from the front quarters or steeply down onto the turret roof, none from the sides or behind.
 */
export function gunSights(u: Unit, v: Vec3): number {
  if (armorOf(u.kind) !== 'heavy') return 0;
  const flat = Math.hypot(v[0], v[2]);
  if (-v[1] >= flat * Math.tan(TOP_ATTACK)) return 1;
  const along = (v[0] * Math.sin(u.heading) - v[2] * Math.cos(u.heading)) / flat;
  return along < -Math.cos(SIGHT_ARC) ? 1 : 0;
}

/** A 30 mm round strikes `u` travelling along `v` at `p`: harm, the tank's sights, a bunker's slit. */
export function gunHit(c: Combat, u: Unit, v: Vec3, p: Vec3 | null, by?: 'wing' | 'mate') {
  damage(c, u, 'round', gunAspect(u, v), by);
  if (!u.alive) return;
  const s = gunSights(u, v);
  if (s > 0) wearSights(c, u, s, by);
  if (p && throughSlit(u, p, v)) pinUnit(c, u, by);
}

/** Rounds on a tank's sights: worn through BLIND_WEAR, the crew is blinded (a firepower kill). */
export function wearSights(c: Combat, u: Unit, f: number, by?: 'wing' | 'mate') {
  if (!u.alive || u.blind || armorOf(u.kind) !== 'heavy') return;
  // a co-op guest's go across to the host, which runs the ground fight
  if (c.coop?.role === 'guest' && by !== 'mate') c.coop.hits.push([u.id, 'round', f, 2]);
  u.sights = (u.sights ?? 0) + SIGHT_WEAR * f;
  if (u.sights < BLIND_WEAR) return;
  u.blind = true;
  if (!by && c.lock === u.id) note(c, u.immobile ? 'TARGET OUT OF ACTION' : 'TARGET BLINDED');
}

/** What the gun has done to a tank or bunker, for the TADS: OUT OF ACTION, IMMOBILIZED, BLINDED, SUPPRESSED or empty. */
export function gunState(c: Combat, u: Unit): string {
  if (u.immobile && u.blind) return 'OUT OF ACTION';
  if (u.immobile) return 'IMMOBILIZED';
  if (u.blind) return 'BLINDED';
  return pinnedNow(c, u) ? 'SUPPRESSED' : '';
}

/** Whether the 30 mm harms `u` from any side: not a tank, not concrete. */
export function gunAnySide(u: Unit): boolean {
  const a = armorOf(u.kind);
  return a !== 'heavy' && DAMAGE.round[a] > 0;
}

/**
 * Whether 30 mm rounds along `v` can do anything to `u`: not concrete; on a tank, its tracks or
 * engine while it still moves, or its sights while it still sees.
 */
export function gunBites(u: Unit, v: Vec3): boolean {
  if (armorOf(u.kind) === 'heavy') return (u.hp > IMMOBILE_HP && gunAspect(u, v) > 0) || (!u.blind && gunSights(u, v) > 0);
  return DAMAGE.round[armorOf(u.kind)] * gunAspect(u, v) > 0;
}

/**
 * Whether a round striking bunker `u` at `p`, travelling along `v`, went in through its firing slit:
 * on the front it faces, at the slit's height, and fired at that front rather than across it.
 */
export function throughSlit(u: Unit, p: Vec3, v: Vec3): boolean {
  if (u.kind !== 'bunker') return false;
  const fx = Math.sin(u.heading), fz = -Math.cos(u.heading);
  const ox = p[0] - u.x, oz = p[2] - u.z;
  const off = Math.hypot(ox, oz);
  const flat = Math.hypot(v[0], v[2]);
  if (off < 0.5 || flat < 1e-6) return false;
  const onFront = (ox * fx + oz * fz) / off > Math.cos(SLIT_ARC);
  const atFront = -(v[0] * fx + v[2] * fz) / flat > Math.cos(SLIT_ARC);
  const h = p[1] - u.y;
  return onFront && atFront && h >= SLIT_LOW && h <= SLIT_HIGH;
}

/** Rounds through a bunker's slit: its crew keeps down for PIN_TIME and loses its aim. */
export function pinUnit(c: Combat, u: Unit, by?: 'wing' | 'mate') {
  if (!u.alive) return;
  // a co-op guest's go across to the host, which runs the bunker's fire
  if (c.coop?.role === 'guest' && by !== 'mate') c.coop.hits.push([u.id, 'round', 0, 1]);
  const was = pinnedNow(c, u);
  c.pinned.set(u.id, c.time + PIN_TIME);
  if (!was && !by && c.lock === u.id) note(c, 'BUNKER SUPPRESSED');
}

/** Whether a bunker's crew is pinned down by fire through its slit. */
export function pinnedNow(c: Combat, u: Unit): boolean {
  return (c.pinned.get(u.id) ?? -1) > c.time;
}

/** Tracking a pinned crew keeps, as a share of its full tracking time. */
export function pinnedTrack(full: number): number {
  return full * PIN_TRACK;
}
const SPLASH = { rocket: 12, hellfire: 8, sidewinder: 6, starstreak: 3 };

// The M255A1 flechette warhead: its fuze, set from the aim range at launch, bursts it this far short
// of the aim point (never closer to the helicopter than FLECHETTE_ARM), and its 1,179 darts fly on
// in a cone that widens FLECHETTE_TAN metres a metre from FLECHETTE_CORE across, thinning as it
// spreads: within FLECHETTE_DENSE of the axis a unit takes the full sheaf, farther out less.
// They reach FLECHETTE_REACH. Soft targets and open crews only (DAMAGE.flechette). [A]
export const FLECHETTE_STANDOFF = 120;
const FLECHETTE_ARM = 100;
export const FLECHETTE_REACH = 450;
const FLECHETTE_CORE = 2;
const FLECHETTE_TAN = Math.tan(7 * DEG);
const FLECHETTE_DENSE = 16;
/** Light armour the darts still hurt: the towed gun's open crew, and helicopters. */
const FLECHETTE_EXPOSED: ReadonlySet<UnitKind> = new Set(['s60', 'hind', 'hip', 'hokum']);
const FLECHETTE_EXPOSED_HARM = 3;
/** Dust kicked up where the sheaf meets the ground. */
const FLECHETTE_PUFFS = 14;
/**
 * The chain gun fires high explosive (HEDP): a round bursting on the ground harms what is within
 * this many metres of it, up to this share of a direct hit at the point of the burst.
 */
const GUN_SPLASH = 4;
const GUN_SPLASH_HARM = 0.4;
/** Seconds the dust a 30 mm round throws up hangs over where it burst: a walked burst leaves a haze. */
export const GUN_DUST_LIFE = 4;

/** Seconds a flare salvo burns: a missile launched or closing in while it burns gets its chance at it too.
 * Kept here, not in enemy.ts: the two import each other, and BLAST_LIFE needs it while they load. */
const FLARE_BURN = 2.2;

const BLAST_LIFE: Record<BlastKind, number> = { darts: 0.9, spark: 0.15, dust: 0.8, rocket: 4.5, hellfire: 5.5, kill: 6, smoke: 4, trail: 3.5, dud: 0.4, flare: FLARE_BURN, chaff: 6, flash: 0.2, flak: 4, earth: 3, shell: 0.7, pall: 20, hedp: 0.12 };

export const WEAPON_NAMES: Record<Weapon, string> = { sidewinder: 'SIDEWINDER', rockets: 'ROCKETS', hellfire: 'HELLFIRE', cannon: 'CANNON', starstreak: 'STARSTREAK' };

// ---------------------------------------------------------------- vectors

/** Body (or view) vector to world, same rotation as the cockpit camera: Ry(-hdg) Rx(pitch) Rz(-roll). */
function toWorld(h: Body, v: Vec3): Vec3 {
  let [x, y, z] = v;
  const r = -h.roll, p = h.pitch, a = -h.heading;
  [x, y] = [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
  [y, z] = [y * Math.cos(p) - z * Math.sin(p), y * Math.sin(p) + z * Math.cos(p)];
  [x, z] = [x * Math.cos(a) + z * Math.sin(a), -x * Math.sin(a) + z * Math.cos(a)];
  return [x, y, z];
}

export interface Axes {
  fwd: Vec3;
  right: Vec3;
  up: Vec3;
}

/** World axes of the current view: ahead, or turned 90 degrees to either side. */
export function viewAxes(h: Heli, look: -1 | 0 | 1): Axes {
  const a = look * (Math.PI / 2);
  return {
    fwd: toWorld(h, [Math.sin(a), 0, -Math.cos(a)]),
    right: toWorld(h, [Math.cos(a), 0, Math.sin(a)]),
    up: toWorld(h, [0, 1, 0]),
  };
}

export function eyePos(h: Body): Vec3 {
  return add([h.x, h.y, h.z], toWorld(h, [0, frameOf(h.frame).eye, 0]));
}

export function unitCentre(u: Unit): Vec3 {
  return [u.x, u.y + UNIT_TYPES[u.kind].height, u.z];
}

/** Horizontal and vertical angle of a direction off the view's axis; z < 0 means behind. */
function viewAngles(ax: Axes, d: Vec3): { h: number; v: number; z: number } {
  const z = dot(d, ax.fwd);
  return { h: Math.atan2(dot(d, ax.right), z), v: Math.atan2(dot(d, ax.up), z), z };
}

function inView(ax: Axes, d: Vec3): boolean {
  const a = viewAngles(ax, d);
  return a.z > 0 && Math.abs(a.h) < VIEW_H && Math.abs(a.v) < VIEW_V;
}

/** Azimuth (positive right) and elevation of a direction off the nose, radians. */
export function noseAngles(h: Heli, d: Vec3): { az: number; el: number } {
  const ax = viewAxes(h, 0);
  const f = dot(d, ax.fwd), r = dot(d, ax.right), u = dot(d, ax.up);
  return { az: Math.atan2(r, f), el: Math.atan2(u, Math.hypot(f, r)) };
}

/** Within the TADS turret's reach. */
function inGimbal(h: Heli, d: Vec3): boolean {
  const a = noseAngles(h, d);
  // the Kiowa's mast sight turns all the way round
  return (h.frame === 'kiowa' || Math.abs(a.az) <= GIMBAL_AZ) && a.el <= GIMBAL_UP && a.el >= -GIMBAL_DOWN;
}

/** True when no hill or wood stands between the two points. */
export function lineOfSight(world: World, a: Vec3, b: Vec3): boolean {
  if (world.smoke?.length && smokeBlocks(world.smoke, a, b)) return false;
  const d = len(sub(b, a));
  const n = Math.ceil(d / 40);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    if (solidHeight(world, x, z) > y + 0.5) return false;
  }
  return true;
}

// ---------------------------------------------------------------- setup

/**
 * The sector's units from the seed, any the orders add (a standoff strike's umbrella, a ground
 * mission's enemy group and our column), and with the war on, our own troops (troops.ts).
 */
/**
 * `cover`: the mission's primary, which the battery stands within reach of if it can (troops.ts
 * batteryPlace). Give the same everywhere a mission's combat is made (briefing and flight alike).
 */
export function createCombat(world: World, seed: number, extra: ExtraUnit[] = [], ground: GroundPlan | null = null, cover: XZ | null = null): Combat {
  const { units, groups } = placeUnits(world, seed);
  for (const e of extra) {
    units.push({ id: units.length, kind: e.kind, x: e.x, y: terrainHeight(world, e.x, e.z), z: e.z, heading: e.heading, hp: UNIT_TYPES[e.kind].hp, alive: true, enemy: true, group: e.group, umbrella: true });
  }
  // our troops keep clear of the sector's groups (not of the mission's own, added next)
  const ours = world.war ? placeTroops(world, world.war, seed, groups, 0, cover) : [];
  if (ground) {
    // its group's id was the next one when the orders were written, from the same seed
    groups.push({ ...ground.group });
    // TAKE THE BRIDGE INTACT's sappers: the next id (troops.ts planSeize)
    if (ground.seize) groups.push({ ...ground.seize.group });
    for (const e of ground.enemy) {
      const y = terrainHeight(world, e.x, e.z);
      units.push({
        id: units.length, kind: e.kind, x: e.x, y: e.kind === 'hind' ? y + 15 : y, z: e.z, heading: e.heading, hp: UNIT_TYPES[e.kind].hp, alive: true, enemy: true, group: e.group,
        ...(e.kind === 'hind' ? { air: { vx: 0, vy: 0, vz: 0, mode: 'wait' as const, modeTime: 0, gunCool: 0, falling: false } } : {}),
      });
    }
    units.push(...columnUnits(world, ground, units.length));
  }
  for (const u of ours) units.push({ ...u, id: units.length });
  world.smoke = [];
  world.mines = [];
  // the bridges as the war has them: one dropped in a flight not scored stands again
  setBridges(world, world.war?.bridges);
  const c: Combat = {
    units,
    groups,
    wrecks: (world.war?.orbat?.wrecks ?? []).map((w) => ({ ...w, y: terrainHeight(world, w.x, w.z) })),
    skill: BASE_SKILL,
    line: 3,
    night: false,
    airSight: 1,
    wounds: 0,
    hostileBases: [],
    friendlyKills: 0,
    rounds: [],
    missiles: [],
    blasts: [],
    stores: { ...FULL_STORES },
    stingers: false,
    spent: { hellfire: 0, longbow: 0, rockets: 0, sidewinder: 0, starstreak: 0 },
    selected: 'cannon',
    warhead: 'he',
    hellfireKind: 'laser',
    lock: null,
    candidate: null,
    stored: [],
    hellfireAt: -99,
    hellfireQueue: 0,
    handoff: false,
    team: null,
    los: units.map(() => false),
    losNext: 0,
    gunQueue: 0,
    gunCooldown: 0,
    gunTimer: 0,
    gunTarget: null,
    fireBlocked: false,
    nextSide: 1,
    sides: {},
    kills: 0,
    note: '',
    noteAt: -99,
    destroyedAt: -99,
    time: 0,
    events: [],
    rand: rng(seed ^ 0x5eed),
    threats: createThreatStates(units),
    enemyRounds: [],
    shells: [],
    enemyMissiles: [],
    vikhrs: [],
    vikhrAt: -99,
    lasedUntil: -99,
    laseFrom: [0, 0, 0],
    damage: createDamage(),
    radarJam: false,
    irJam: false,
    chaffUntil: -99,
    flareSalvo: 0,
    flareUntil: -99,
    firedAt: -99,
    hitAt: -99,
    mgHitAt: -99,
    flybyAt: -99,
    alert: '',
    alertAt: -99,
    aaaCallAt: -99,
    alerted: groups.map(() => -99),
    downed: null,
    react: createReactions(),
    arty: createArtillery(),
    redleg: createRedleg(),
    pinned: new Map(),
    wing: null,
    help: { lase: 0, scoutLaunch: 0, scoutMove: 0, fire: 0, barrage: 0, mortar: 0 },
    coop: null,
    convoy: null,
    unitsVersion: 0,
    troops: createTroops(seed),
    spot: createSpotting(),
    radar: createRadar(),
    thermal: createThermal(),
    lockTrack: null,
  };
  if (ground) startGround(c, ground);
  return c;
}

export function note(c: Combat, s: string) {
  c.note = s;
  c.noteAt = c.time;
}

export function blast(c: Combat, kind: BlastKind, p: Vec3) {
  c.blasts.push({ kind, p, age: 0, life: BLAST_LIFE[kind] });
}

/** Roughly normal random number, mean 0, deviation about 1. */
function gauss(rand: () => number): number {
  return (rand() + rand() + rand() + rand() - 2) * 1.73;
}

/**
 * Launch direction from p so a projectile leaving at `speed` (plus the carrier's velocity v)
 * and falling at `fall` m/s² passes through the point `at`.
 */
function aimFrom(p: Vec3, at: Vec3, v: Vec3, speed: number, fall: number, tv: Vec3 = [0, 0, 0]): Vec3 {
  let t = len(sub(at, p)) / speed;
  let dir: Vec3 = norm(sub(at, p));
  for (let i = 0; i < 4; i++) {
    // where the target will be when the round gets there (tv: its velocity), raised for the drop
    const need = sub(add(add(at, tv, t), [0, 0.5 * fall * t * t, 0], 1), add(p, v, t));
    dir = norm(need);
    t = len(need) / speed;
  }
  return dir;
}

/**
 * The point under the crosshair the weapons are laid on: the locked target if it is ahead,
 * else where the line of sight meets the ground, else 1 km out.
 */
function sightPoint(c: Combat, h: Heli, world: World): Vec3 {
  const nose = viewAxes(h, 0);
  const eye = eyePos(h);
  const t = c.lock !== null ? c.units[c.lock] : null;
  if (t && t.alive) {
    const tc = unitCentre(t);
    const a = viewAngles(nose, sub(tc, eye));
    if (a.z > 0 && Math.abs(a.h) < EASY_ROCKET_AZ && Math.abs(a.v) < EASY_ROCKET_EL) return tc;
  }
  for (let r = 50; r <= SIGHT_RANGE; r += 25) {
    const q = add(eye, nose.fwd, r);
    if (q[1] <= solidHeight(world, q[0], q[2])) return q;
  }
  return add(eye, nose.fwd, SIGHT_RANGE);
}

/**
 * Realistic rockets: the pylons only tilt. A lock gives the range and height, but the aim
 * point stays in the airframe's own pitch plane and sideways drift is left uncorrected.
 */
function pylonSolution(c: Combat, h: Heli, world: World): { at: Vec3; v: Vec3 } {
  const nose = viewAxes(h, 0);
  const eye = eyePos(h);
  const v: Vec3 = [h.vx, h.vy, h.vz];
  const noDrift = add(v, nose.right, -dot(v, nose.right));
  const t = c.lock !== null ? c.units[c.lock] : null;
  if (t && t.alive) {
    const d = sub(unitCentre(t), eye);
    const a = noseAngles(h, d);
    if (Math.abs(a.az) < ROCKET_RANGING_AZ && a.el <= PYLON_UP && a.el >= -PYLON_DOWN) {
      return { at: add(unitCentre(t), nose.right, -dot(d, nose.right)), v: noDrift };
    }
  }
  // no range from a lock: the ground under the crosshair, as in easy flight
  return { at: sightPoint({ ...c, lock: null }, h, world), v: noDrift };
}

/** The rocket steering cue for the lock (realistic flight). */
export interface RocketCue {
  /** Turn the nose this far to put the rockets on the target, radians, positive right. */
  steer: number;
  /** The pylons cannot tilt far enough: pitch the nose up (1) or down (-1); 0 in reach. */
  pitch: -1 | 0 | 1;
  /** Fire now and the rockets are on. */
  onTarget: boolean;
}

export function rocketCue(c: Combat, h: Heli): RocketCue | null {
  const u = c.lock !== null ? c.units[c.lock] : null;
  if (!u || !u.alive) return null;
  const nose = viewAxes(h, 0);
  const d = sub(unitCentre(u), eyePos(h));
  const ahead = dot(d, nose.fwd);
  const v: Vec3 = [h.vx, h.vy, h.vz];
  const flight = len(d) / (ROCKET_SPEED + dot(v, nose.fwd));
  // where the target sits sideways, less where drift will carry the rockets
  const miss = dot(d, nose.right) - dot(v, nose.right) * flight;
  // behind the nose: hold the cue hard over to the side to turn
  const steer = ahead > 0 ? Math.atan2(miss, ahead) : miss < 0 ? -Math.PI / 2 : Math.PI / 2;
  const el = noseAngles(h, d).el;
  const pitch = el > PYLON_UP ? 1 : el < -PYLON_DOWN ? -1 : 0;
  return { steer, pitch, onTarget: ahead > 0 && pitch === 0 && Math.abs(miss) < UNIT_TYPES[u.kind].radius + 2 };
}

/**
 * The rocket cue for the lock in easy flight: the pods pull the rockets onto a lock within
 * EASY_ROCKET_AZ either side of the crosshair (EASY_ROCKET_EL up or down), so the cue sits
 * on the lock's bearing and is on target once it is inside that window.
 */
export function easyRocketCue(c: Combat, h: Heli): RocketCue | null {
  const u = c.lock !== null ? c.units[c.lock] : null;
  if (!u || !u.alive) return null;
  const a = viewAngles(viewAxes(h, 0), sub(unitCentre(u), eyePos(h)));
  const steer = a.z > 0 ? a.h : a.h < 0 ? -Math.PI / 2 : Math.PI / 2;
  const pitch = a.z <= 0 ? 0 : a.v > EASY_ROCKET_EL ? 1 : a.v < -EASY_ROCKET_EL ? -1 : 0;
  return { steer, pitch, onTarget: a.z > 0 && pitch === 0 && Math.abs(a.h) < EASY_ROCKET_AZ };
}

function scatter(rand: () => number, dir: Vec3, ax: Axes, sigma: number): Vec3 {
  return norm(add(add(dir, ax.right, gauss(rand) * sigma), ax.up, gauss(rand) * sigma));
}

// ---------------------------------------------------------------- step

/**
 * Targets in view, nearest the crosshair first. `friends`: our own troops too (realistic: you
 * tell them apart yourself); 'only': our own troops and nothing else.
 */
export function visibleTargets(c: Combat, h: Heli, look: -1 | 0 | 1, friends: boolean | 'only' = false): number[] {
  return viewList(c, h, look, friends).sort((a, b) => Math.hypot(a.h, a.v) - Math.hypot(b.h, b.v)).map((e) => e.id);
}

/** Targets in view from left to right, for the , key. */
export function leftToRight(c: Combat, h: Heli, look: -1 | 0 | 1, friends: boolean): number[] {
  return viewList(c, h, look, friends).sort((a, b) => a.h - b.h).map((e) => e.id);
}

function viewList(c: Combat, h: Heli, look: -1 | 0 | 1, friends: boolean | 'only'): { id: number; h: number; v: number }[] {
  const ax = viewAxes(h, look);
  const eye = eyePos(h);
  const list: { id: number; h: number; v: number }[] = [];
  for (const u of c.units) {
    const side = friends === 'only' ? !!u.troop : u.enemy || (friends && !!u.troop);
    if (!u.alive || !side || !c.los[u.id] || !isSpotted(c, u.id)) continue;
    const d = sub(unitCentre(u), eye);
    if (len(d) > TADS_RANGE || !inView(ax, d)) continue;
    const a = viewAngles(ax, d);
    list.push({ id: u.id, h: a.h, v: a.v });
  }
  return list;
}

/** The next one in a list after the lock, or the first when the lock is not in it. */
function stepOn(order: number[], lock: number | null): number {
  return lock !== null && order.includes(lock) ? order[(order.indexOf(lock) + 1) % order.length] : order[0];
}

/** A click or tap on a unit's box: it is locked if TADS can hold it. */
function canLock(c: Combat, h: Heli, world: World, id: number): boolean {
  const u = c.units[id];
  if (!u || !u.alive || !(u.enemy || u.troop)) return false;
  const eye = eyePos(h);
  const d = sub(unitCentre(u), eye);
  return len(d) <= TADS_RANGE && inGimbal(h, d) && lineOfSight(world, eye, unitCentre(u));
}

/** How far a unit's weapon reaches a helicopter (0: it has nothing to fire at one). */
export function reachOf(c: Combat, u: Unit): number {
  const kind = LOOKS_LIKE[u.kind] ?? u.kind;
  if (kind === 'hind') return HIND_REACH;
  if (kind === 'hokum') return VIKHR_MAX;
  return threatOf(kind, c.line)?.range ?? 0;
}

/**
 * Target ids in Tab order: first the ones that can hit you where you are, most dangerous
 * first (nearer first within a kind), then the rest, nearest first. A SAM out of its own
 * range waits behind a gun that is shooting at you.
 */
export function tabOrder(c: Combat, h: Heli, ids: number[]): number[] {
  const range = new Map(ids.map((id) => [id, rangeTo(h, c.units[id])]));
  const inReach = (id: number) => range.get(id)! <= reachOf(c, c.units[id]);
  const key = (id: number) => (inReach(id) ? TAB_PRIORITY[c.units[id].kind] : 100);
  return [...ids].sort((a, b) => key(a) - key(b) || range.get(a)! - range.get(b)!);
}

/** Target ids nearest first, for ]. */
export function nearOrder(c: Combat, h: Heli, ids: number[]): number[] {
  return [...ids].sort((a, b) => rangeTo(h, c.units[a]) - rangeTo(h, c.units[b]));
}

/** The note when a Hellfire is locked onto something soft: the lock stands, the choice is yours. */
function softNote(c: Combat) {
  if (c.lock !== null && c.selected === 'hellfire' && !suitsWeapon('hellfire', c.units[c.lock])) note(c, 'SOFT TARGET: GUN/ROCKETS');
}

/** Worth locking with this weapon: a Hellfire is wasted on trucks and infantry, but not on an observation post (19.1). */
export function suitsWeapon(w: Weapon, u: Unit): boolean {
  return w !== 'hellfire' || !!u.post || UNIT_TYPES[u.kind].armor !== 'soft';
}

export function stepCombat(c: Combat, h: Heli, world: World, input: CombatInput, dt: number) {
  c.time += dt;
  c.events = [];
  const eye = eyePos(h);
  const ax = viewAxes(h, input.look);
  c.react.shooter = eye;
  const guest = c.coop?.role === 'guest';
  // a co-op guest's units move as the host says (net/), smoke and all
  if (!guest) {
    stepReactions(c, world, dt);
    if (stepConvoy(c, world, dt) > 0) {
      c.alert = 'HQ: ENEMY REINFORCEMENTS HAVE ARRIVED';
      c.alertAt = c.time;
    }
    stepTroops(c, world, h, dt);
  }

  // line of sight, a few units per step
  for (let k = 0; k < 3 && c.units.length; k++) {
    const u = c.units[c.losNext];
    c.los[u.id] = u.alive && lineOfSight(world, eye, unitCentre(u));
    c.losNext = (c.losNext + 1) % c.units.length;
  }
  // and on a co-op host from the other helicopter, for the enemy's eyes
  if (c.coop?.role === 'host') {
    for (const m of c.coop.mates) {
      const me = eyePos(m.h);
      for (let k = 0; k < 3 && c.units.length; k++) {
        const u = c.units[m.losNext % c.units.length];
        m.los[u.id] = u.alive && lineOfSight(world, me, unitCentre(u));
        m.losNext = (m.losNext + 1) % c.units.length;
      }
    }
  }

  if (input.radarSweep && !startSweep(c, h)) note(c, 'RADAR SWEEPING');
  // the sweep's end: what it found, by the count on the page
  if (stepRadar(c, h, world)) {
    const n = c.radar.contacts.size;
    note(c, n ? `RADAR: ${n} CONTACT${n === 1 ? '' : 'S'}` : 'RADAR: NO CONTACTS');
  }
  if (input.thermalScan) {
    const said = startScan(c, h);
    if (said) note(c, said);
  }
  const scanned = stepThermal(c, h, world);
  if (scanned) note(c, scanned);
  stepSpotting(c, h, input.look, !!input.realistic, dt);
  trackLock(c, dt);

  const optics = c.damage.systems[SYS.optics];
  // damaged nose optics lose the lock now and then; destroyed ones lose it for good
  if (c.lock !== null && (optics === 2 || (optics === 1 && c.rand() < 0.4 * dt))) {
    c.lock = null;
    note(c, optics === 2 ? 'TADS FAILED' : 'TADS ERRATIC');
  }
  // the lock holds while the target is alive, in view and in sight
  if (c.lock !== null) {
    const u = c.units[c.lock];
    const d = sub(unitCentre(u), eye);
    const ok = u.alive && len(d) < TADS_RANGE * 1.1 && inGimbal(h, d) && lineOfSight(world, eye, unitCentre(u));
    if (!ok) {
      c.lock = null;
      if (u.alive) note(c, smokeBlocks(world.smoke, eye, unitCentre(u)) ? 'LOCK LOST: SMOKE' : 'LOCK LOST');
    }
  }

  keepStored(c);
  if (input.select) selectWeapon(c, input.select);
  if (input.pick) pickWeapon(c, input.pick.weapon, input.pick.warhead, input.pick.hellfire);
  // realistic: the laser moves on to the target of the next Hellfire on its way
  if (input.realistic && optics < 2 && (c.handoff || c.lock === null)) {
    const next = nextLaserTarget(c, h, world);
    if (next !== null) c.lock = next;
  }
  c.handoff = false;

  // the TARGET prompt: the unlocked unit closest to the crosshair
  c.candidate = null;
  if (c.lock === null && optics < 2) {
    let best = PROMPT_ANGLE;
    for (const u of c.units) {
      // the enemy only: Space must not lock our own troops in a fight (Tab or a click still can)
      if (!u.alive || !u.enemy || !c.los[u.id] || !isSpotted(c, u.id)) continue;
      const d = sub(unitCentre(u), eye);
      if (len(d) > TADS_RANGE) continue;
      const a = viewAngles(ax, d);
      if (a.z <= 0) continue;
      const off = Math.hypot(a.h, a.v);
      if (off < best) {
        best = off;
        c.candidate = u.id;
      }
    }
  }

  // whatever weapon is up, any target can be locked: a Hellfire on infantry is your call
  const cycle = input.nextTarget || input.prevTarget || input.nearestTarget;
  const pick = input.aheadTarget || input.frontTarget || input.enemyTarget || input.friendTarget || input.lockUnit != null;
  if ((cycle || pick) && optics === 2) note(c, 'TADS FAILED');
  else if (input.lockUnit != null) {
    if (canLock(c, h, world, input.lockUnit)) {
      c.lock = input.lockUnit;
      spot(c, input.lockUnit);
      softNote(c);
    } else note(c, 'NO LOCK THERE');
  } else if (input.aheadTarget) {
    // whatever is nearest the crosshair, ours too; again soon after, the next one out from it
    const order = visibleTargets(c, h, input.look, true);
    if (order.length === 0) note(c, 'NO TARGETS IN VIEW');
    else {
      const again = c.aheadAt !== undefined && c.time - c.aheadAt < NEAR_AGAIN;
      c.lock = again ? stepOn(order, c.lock) : order[0];
      c.aheadAt = c.time;
      softNote(c);
    }
  } else if (input.frontTarget || input.enemyTarget || input.friendTarget) {
    // , left to right through what Tab would take; [ the enemy only, by threat; ] our own, nearest first
    const order = input.frontTarget ? leftToRight(c, h, input.look, !!input.realistic)
      : input.enemyTarget ? tabOrder(c, h, visibleTargets(c, h, input.look, false))
        : nearOrder(c, h, visibleTargets(c, h, input.look, 'only'));
    if (order.length === 0) note(c, input.enemyTarget ? 'NO ENEMY IN VIEW' : input.friendTarget ? 'NO FRIENDLIES IN VIEW' : 'NO TARGETS IN VIEW');
    else {
      c.lock = stepOn(order, c.lock);
      softNote(c);
    }
  } else if (cycle) {
    // Tab goes through all in view (realistic: ours too, you tell them apart); B takes only the enemy
    const all = visibleTargets(c, h, input.look, !!input.realistic && !input.nearestTarget);
    if (all.length === 0) note(c, input.nearestTarget ? 'NO ENEMY IN VIEW' : 'NO TARGETS IN VIEW');
    else if (input.nearestTarget) {
      // the one nearest the crosshair; pressed again soon after, the next one out (and round again)
      const again = c.nearAt !== undefined && c.time - c.nearAt < NEAR_AGAIN;
      c.lock = again ? stepOn(all, c.lock) : all[0];
      c.nearAt = c.time;
    } else {
      const order = tabOrder(c, h, all);
      if (c.lock === null || !order.includes(c.lock)) {
        // first press: the most dangerous (Shift+Tab: the least)
        c.lock = input.prevTarget ? order[order.length - 1] : order[0];
      } else {
        const i = order.indexOf(c.lock);
        c.lock = order[(i + (input.prevTarget ? -1 : 1) + order.length) % order.length];
      }
    }
    softNote(c);
  }
  // after Tab, so Tab then T in one step stores the new lock
  storeKeys(c, input);
  if (input.storeRadar) note(c, storeContacts(c, h, input.scanPage));
  if (input.radarPick != null) {
    const id = input.radarPick;
    if (!c[input.scanPage ?? 'radar'].contacts.has(id) || !c.units[id]?.alive) note(c, 'CONTACT LOST');
    else if (optics !== 2 && canLock(c, h, world, id)) {
      c.lock = id;
      spot(c, id);
      softNote(c);
    } else note(c, storeContact(c, id, input.scanPage));
  }
  if (input.callTeam) callTeam(c, world);
  if (input.callFire) callForFire(c, h, world, input.callFire, input.mapIns ?? null, !!input.realistic);
  if (input.sendScout) sendScout(c, world);

  if (!input.fireHeld) c.fireBlocked = false;
  // the target the gun was firing at is gone: stop, don't swing forward and carry on
  if (c.gunTarget !== null && c.lock === null) {
    ceaseFire(c);
    if (input.fireHeld) c.fireBlocked = true;
  }
  // auto fire stops the moment the trigger is released
  if (input.autoFire && ((!input.fireHeld && !input.firePressed) || c.selected !== 'cannon')) ceaseFire(c);
  if (input.firePressed) {
    // with the ground team on a target and no lock of our own, Space fires on their laser
    // and the same on the other player's laser in co-op
    const onTeam = c.selected === 'hellfire' && ((c.team !== null && c.team.target !== null && teamOn(c, c.team.target)) || mateSpot(c) !== null);
    // and with a stored target still waiting for its Hellfire: Space fires at it, not locks whatever is under the cross
    const storedWaiting = c.selected === 'hellfire' && freeStored(c, h) !== undefined;
    if (c.lock === null && c.candidate !== null && !onTeam && !storedWaiting) {
      c.lock = c.candidate;
      c.candidate = null;
      c.fireBlocked = true;
      softNote(c);
    } else fire(c, h, world, input.look, input.realistic);
  } else if (input.fireHeld && !c.fireBlocked && c.selected === 'hellfire' && c.time - c.hellfireAt >= (input.realistic && c.hellfireKind === 'laser' ? RIPPLE_REALISTIC : RIPPLE_EASY)) {
    // held: ripple the next Hellfire onto the next target that has none on its way; with none
    // free yet (the ground team may be finding its next), try again after the same interval
    if (!fireHellfire(c, h, world, input.look, !!input.realistic, true)) c.hellfireAt = c.time;
  } else if (input.autoFire && input.fireHeld && !c.fireBlocked && c.selected === 'cannon' && c.gunCooldown <= 0 && c.stores.cannon > 0) {
    fire(c, h, world, input.look, input.realistic);
  }
  // realistic: presses that came too soon go one per ripple interval, so the laser can serve each in turn
  if (c.hellfireQueue > 0 && (!input.realistic || c.selected !== 'hellfire' || c.hellfireKind !== 'laser')) c.hellfireQueue = 0;
  else if (c.hellfireQueue > 0 && c.time - c.hellfireAt >= RIPPLE_REALISTIC) {
    c.hellfireQueue--;
    if (!fireHellfire(c, h, world, input.look, true, true)) c.hellfireQueue = 0;
  }

  // gun: the rounds go out at the chain gun's rate
  c.gunCooldown -= dt;
  if (c.gunQueue > 0) {
    c.gunTimer -= dt;
    while (c.gunQueue > 0 && c.gunTimer <= 0) {
      c.gunQueue--;
      c.stores.cannon--;
      c.gunTimer += 1 / GUN_RATE;
      c.gunTarget = c.lock;
      c.firedAt = c.time;
      spawnRound(c, h, world, input.look);
    }
  } else c.gunTimer = 0;

  countermeasures(c, h, input);
  stepRounds(c, world, dt);
  stepMissiles(c, world, dt);
  stepTeam(c, h, world, dt);
  if (c.wing) stepWingman(c, c.wing, h, world, dt);
  if (guest) stepEnemyShots(c, h, world, dt);
  else {
    stepEnemies(c, h, world, dt, input.realistic);
    stepArtillery(c, h, world);
    stepRedleg(c, h, world);
  }
  wingStations(c);
  const reason = applyDamage(c.damage, h, c.time, dt);
  if (reason && !c.downed) c.downed = reason;
  for (const b of c.blasts) b.age += dt;
  c.blasts = c.blasts.filter((b) => b.age < b.life);
}

/** Drop whatever is left of the burst. */
function ceaseFire(c: Combat) {
  c.gunQueue = 0;
  c.gunTarget = null;
  c.gunCooldown = Math.min(c.gunCooldown, 1 / GUN_RATE);
}

/** The wing the next missile of this kind leaves from: its own when it hangs on one only, else the two by turns. */
function launchSide(c: Combat, k: LaunchKey): -1 | 1 {
  const only = c.sides[k];
  if (only) return only;
  c.nextSide = -c.nextSide;
  return c.nextSide < 0 ? -1 : 1;
}

function fire(c: Combat, h: Heli, world: World, look: -1 | 0 | 1, realistic = false) {
  const s = c.stores;
  const eye = eyePos(h);
  const nose = viewAxes(h, 0);
  switch (c.selected) {
    case 'sidewinder': {
      if (s.sidewinder <= 0) {
        note(c, c.stingers ? 'NO STINGERS' : 'NO SIDEWINDERS');
        return;
      }
      const t = c.lock !== null ? c.units[c.lock] : null;
      if (!t || !UNIT_TYPES[t.kind].air) {
        note(c, c.units.some((u) => u.alive && u.air) ? 'LOCK AN AIR TARGET' : 'NO AIR TARGETS');
        return;
      }
      s.sidewinder--;
      c.spent.sidewinder++;
      c.firedAt = c.time;
      const p = add(add(eye, nose.right, launchSide(c, 'sidewinder') * 3), nose.up, -1.5);
      const stinger = c.stingers;
      const q = seekerQuality(t, world, eye);
      if (q < WEAK_TONE) note(c, 'WEAK TONE');
      const off = norm([gauss(c.rand), gauss(c.rand), gauss(c.rand)]);
      const miss = Math.abs(gauss(c.rand)) * (SCATTER_BASE + SCATTER_POOR * (1 - q));
      // a co-op guest's Hind is the host's: tell it, so it can see this coming (section 23)
      const co = c.coop;
      const net = co?.role === 'guest' ? ++co.launchNo : undefined;
      if (co && net !== undefined) co.launches.push({ id: net, target: t.id, from: [...eye] as Vec3, ...(stinger ? { stinger: 1 as const } : {}) });
      c.missiles.push({
        kind: 'sidewinder', target: t.id, p, v: add([h.vx, h.vy, h.vz], nose.fwd, 120), life: stinger ? STINGER_LIFE : SIDEWINDER_LIFE, travelled: 0, trail: 0,
        aimOff: [off[0] * miss, off[1] * miss, off[2] * miss], ...(stinger ? { stinger } : {}), from: [...eye] as Vec3, ...(net !== undefined ? { net } : {}),
      });
      c.events.push({ sound: 'sidewinder', p: eye });
      return;
    }
    case 'cannon':
      if (c.gunCooldown > 0) return;
      if (s.cannon <= 0) {
        note(c, 'GUN EMPTY');
        return;
      }
      if (c.damage.systems[SYS.gun] === 2) {
        note(c, 'GUN INOPERATIVE');
        return;
      }
      if (c.damage.systems[SYS.gun] === 1 && c.rand() < 0.4) {
        c.gunCooldown = JAM_PAUSE;
        note(c, 'GUN JAMMED');
        return;
      }
      c.firedAt = c.time;
      shotFrom(c, eyePos(h), realistic);
      // auto fire is fed 20 rounds at a time, so one runs straight into the next
      c.gunQueue = Math.min(ROUNDS_PER_BURST, s.cannon);
      c.gunCooldown = c.gunQueue / GUN_RATE;
      return;
    case 'rockets': {
      if (look !== 0) {
        note(c, 'LOOK AHEAD TO FIRE');
        return;
      }
      if (s.rockets <= 0) {
        note(c, 'NO ROCKETS');
        return;
      }
      // out of the warhead chosen: the other one comes up
      const fl = c.warhead === 'flechette';
      if ((fl ? s.flechette : s.rockets - s.flechette) <= 0) {
        c.warhead = fl ? 'he' : 'flechette';
        note(c, fl ? 'NO FLECHETTES. HE ROCKETS' : 'NO HE ROCKETS. FLECHETTES');
        return;
      }
      c.firedAt = c.time;
      shotFrom(c, eye, realistic);
      // a pair, one from each wing; with pods of this warhead on one wing only, both from there
      const only = c.sides[fl ? 'flechette' : 'he'];
      for (const side of only ? [only, only] : [-1, 1]) {
        if ((fl ? s.flechette : s.rockets - s.flechette) <= 0) break;
        s.rockets--;
        if (fl) s.flechette--;
        c.spent.rockets++;
        // a damaged wing station throws its rockets wide
        const wing = c.damage.systems[side < 0 ? SYS.portWing : SYS.stbdWing];
        const p = add(add(eye, nose.right, side * 1.8), nose.up, -2);
        // the pods are harmonised on the aim point, drop allowed for
        const aim = realistic ? pylonSolution(c, h, world) : { at: sightPoint(c, h, world), v: [h.vx, h.vy, h.vz] as Vec3 };
        const dir = scatter(c.rand, aimFrom(p, aim.at, aim.v, ROCKET_SPEED, G * 0.3), nose, wing ? 0.025 : ROCKET_SPREAD);
        const r: Missile = { kind: 'rocket', p, v: add([h.vx, h.vy, h.vz], dir, ROCKET_SPEED), life: ROCKET_LIFE, travelled: 0, trail: 0, from: eye };
        // the fire control sets the flechette fuze to burst short of the aim point
        if (fl) r.burst = Math.max(FLECHETTE_ARM, len(sub(aim.at, p)) - FLECHETTE_STANDOFF);
        c.missiles.push(r);
      }
      c.events.push({ sound: 'rocket', p: eye });
      return;
    }
    case 'hellfire':
      fireHellfire(c, h, world, look, realistic, false);
      return;
    case 'starstreak':
      fireStarstreak(c, h, world, realistic);
      return;
  }
}

/** A Starstreak at the lock: it needs the lock in the arc, in range, and room ahead to climb out. */
function fireStarstreak(c: Combat, h: Heli, world: World, realistic: boolean) {
  const s = c.stores;
  if (s.starstreak <= 0) {
    note(c, 'NO STARSTREAKS');
    return;
  }
  const t = c.lock !== null ? c.units[c.lock] : null;
  if (!t || !t.alive) {
    note(c, 'STARSTREAK NEEDS A LOCK');
    return;
  }
  if (c.damage.systems[SYS.optics] === 2) {
    note(c, 'NO LASER: OPTICS OUT');
    return;
  }
  const eye = eyePos(h);
  const nose = viewAxes(h, 0);
  const range = len(sub(unitCentre(t), eye));
  if (range > STARSTREAK_RANGE) return note(c, 'OUT OF RANGE');
  if (range < STARSTREAK_MIN) return note(c, 'TOO CLOSE');
  if (!hellfireInArc(c, h)(t.id)) return note(c, 'TARGET OUT OF ARC');
  // not wasted where the darts can do nothing
  if (STARSTREAK_SPARES.has(t.kind)) return note(c, 'NO STARSTREAK ON TROOPS');
  if (UNIT_TYPES[t.kind].armor === 'bunker') return note(c, 'NO STARSTREAK ON BUNKERS');
  if (!UNIT_TYPES[t.kind].air && launchMasked(world, eye, nose)) return note(c, 'STARSTREAK MASKED. CLIMB');
  s.starstreak--;
  c.spent.starstreak++;
  c.firedAt = c.time;
  shotFrom(c, eye, realistic);
  // a co-op guest's Hind is the host's: tell it, so it may catch the flash and duck (section 35)
  const co = c.coop;
  if (co?.role === 'guest' && UNIT_TYPES[t.kind].air) co.launches.push({ id: ++co.launchNo, target: t.id, from: [...eye] as Vec3, streak: 1 });
  const p = add(add(eye, nose.right, launchSide(c, 'starstreak') * 2.5), nose.up, -1.8);
  const off = norm([gauss(c.rand), gauss(c.rand), gauss(c.rand)]);
  const far = UNIT_TYPES[t.kind].air ? 0 : Math.max(0, range - STARSTREAK_SURE) / (STARSTREAK_RANGE - STARSTREAK_SURE);
  const wander = Math.abs(gauss(c.rand)) * (STARSTREAK_WANDER + (STARSTREAK_WANDER_FAR - STARSTREAK_WANDER) * far);
  // inside its sure range the gunner keeps the beam on the hull, not in the dirt short of it
  const low = (y: number) => (UNIT_TYPES[t.kind].air ? y : Math.max(y, -STARSTREAK_LOW - STARSTREAK_WANDER_FAR * far));
  c.missiles.push({
    kind: 'starstreak', target: t.id, p, v: add([h.vx, h.vy, h.vz], norm(sub(unitCentre(t), p)), 60), life: STARSTREAK_LIFE, travelled: 0, trail: 0,
    aimOff: [off[0] * wander, low(off[1] * wander), off[2] * wander], from: [...eye] as Vec3,
  });
  c.events.push({ sound: 'sidewinder', p: eye });
}

/** The beam is on a Starstreak's target: our lock, alive, the nose optics working and nothing in the way. */
function beamOn(c: Combat, world: World, m: Missile): boolean {
  if (m.target === undefined || c.lock !== m.target || c.damage.systems[SYS.optics] === 2) return false;
  const t = c.units[m.target];
  return t.alive && lineOfSight(world, c.react.shooter, unitCentre(t));
}

/** Ride the beam: steer for a point on the line from the cockpit to the target just ahead of it; off the beam, fly on. */
function guideStarstreak(c: Combat, m: Missile, world: World, dt: number) {
  const speed = Math.min(STARSTREAK_SPEED, len(m.v) + STARSTREAK_ACCEL * dt);
  let dir = norm(m.v);
  if (!m.lost && !beamOn(c, world, m)) {
    m.lost = true;
    if (!m.by) note(c, 'STARSTREAK OFF THE BEAM');
  }
  if (m.lost) {
    m.v = [dir[0] * speed, dir[1] * speed - G * dt, dir[2] * speed];
    return;
  }
  const eye = c.react.shooter;
  const tc = add(unitCentre(c.units[m.target!]), m.aimOff ?? [0, 0, 0]);
  const beam = norm(sub(tc, eye));
  const along = Math.min(len(sub(tc, eye)), dot(sub(m.p, eye), beam) + STARSTREAK_BEAM_AHEAD);
  const goal = add(eye, beam, along);
  const bite = (m.age ?? 0) > STARSTREAK_COAST ? 1 : 0;
  dir = turnToward(dir, norm(sub(goal, m.p)), STARSTREAK_TURN * bite * dt);
  m.v = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
}

/** Where a target is known to be: in sight, where it is; stored, where it was last seen. */
function knownPos(c: Combat, id: number): Vec3 {
  const st = c.stored.find((e) => e.id === id);
  return id === c.lock || teamOn(c, id) || !st ? unitCentre(c.units[id]) : st.p;
}

/**
 * The target for the next Hellfire: the lock, the ground team's target, then the stored targets in order, the first in
 * the arc that no Hellfire is on its way to. A fresh press may put a second one on the lock;
 * the ripple of held Space does not. Returns null, with a note, when there is none.
 */
/**
 * The next Hellfire's target. `radar`: a Longbow in Realistic flight, which takes only a target
 * the mast radar found (a contact from a sweep in the last CONTACT_LIFE seconds, radar.ts).
 */
function hellfireTarget(c: Combat, h: Heli, ripple: boolean, radar = false): number | null {
  const engaged = hellfireEngaged(c);
  const inArc = hellfireInArc(c, h);
  const team = c.team && (c.team.state === 'acquiring' || c.team.state === 'lasing') ? c.team.target : null;
  const mate = mateSpot(c)?.id ?? null;
  const ids = [...new Set([...(c.lock !== null ? [c.lock] : []), ...(team !== null ? [team] : []), ...(mate !== null ? [mate] : []), ...c.stored.map((e) => e.id)])].filter((id) => c.units[id].alive);
  const usable = radar ? ids.filter((id) => c.radar.contacts.has(id)) : ids;
  const free = usable.find((id) => !engaged.has(id) && inArc(id));
  if (free !== undefined) return free;
  if (!ripple && c.lock !== null && inArc(c.lock) && usable.includes(c.lock)) return c.lock;
  if (!ripple) note(c, ids.length === 0 ? `${radar ? 'LONGBOW' : 'HELLFIRE'} NEEDS A LOCK` : usable.length === 0 ? 'LONGBOW: NO RADAR CONTACT' : 'TARGET OUT OF ARC');
  return null;
}

/** Out to this far a Hellfire with no lock takes a bridge under the crosshair, metres, and this far off it (or within the span). */
const HELLFIRE_BRIDGE_RANGE = 7000;
const HELLFIRE_BRIDGE_AIM = 1.5 * DEG;

/** Anything a Hellfire could go for besides the lock: a stored target, the team's or the other player's spot. */
function hellfireHasTarget(c: Combat): boolean {
  const team = c.team && (c.team.state === 'acquiring' || c.team.state === 'lasing') ? c.team.target : null;
  return team !== null || mateSpot(c) !== null || c.stored.some((e) => c.units[e.id].alive);
}

/** A Hellfire at a bridge's span (PLAN.md 24.2): our laser holds the fixed point, or the seeker remembers it. */
function fireAtSpan(c: Combat, h: Heli, world: World, realistic: boolean, at: Vec3): boolean {
  const eye = eyePos(h);
  const nose = viewAxes(h, 0);
  if (launchMasked(world, eye, nose)) {
    note(c, 'HELLFIRE MASKED. CLIMB');
    return false;
  }
  const lb = spendHellfire(c);
  c.firedAt = c.time;
  shotFrom(c, eye, realistic);
  c.hellfireAt = c.time;
  const side = launchSide(c, lb ? 'longbow' : 'hellfire');
  const p = add(add(eye, nose.right, side * 2.2), nose.up, -2);
  const out = add(add(nose.fwd, nose.right, side * Math.tan(HELLFIRE_KICK_OUT)), nose.up, Math.tan(HELLFIRE_KICK_UP));
  c.missiles.push({
    kind: 'hellfire', p, v: add([h.vx, h.vy, h.vz], norm(out), 60), life: 22, travelled: 0, trail: 0, from: eye,
    point: at, aim: at, laser: realistic && !lb, spotAt: c.time, code: 'own', ...clearHeight(world, p, at),
  });
  c.events.push({ sound: 'hellfire', p: eye });
  note(c, `${lb ? 'LONGBOW' : 'HELLFIRE'} ON THE BRIDGE`);
  return true;
}

/** Units a Hellfire is on its way to. */
function hellfireEngaged(c: Combat): Set<number | undefined> {
  return new Set(c.missiles.filter((m) => m.kind === 'hellfire').map((m) => m.target));
}

/** Whether a target, where it is known to be, is within the Hellfire's launch arc off the nose. */
function hellfireInArc(c: Combat, h: Heli): (id: number) => boolean {
  const nose = viewAxes(h, 0);
  const eye = eyePos(h);
  return (id) => Math.abs(viewAngles(nose, sub(knownPos(c, id), eye)).h) <= HELLFIRE_ARC;
}

/** The first stored target in the arc with no Hellfire on its way, or undefined. */
function freeStored(c: Combat, h: Heli): number | undefined {
  const engaged = hellfireEngaged(c);
  const inArc = hellfireInArc(c, h);
  return c.stored.find((e) => c.units[e.id].alive && !engaged.has(e.id) && inArc(e.id))?.id;
}

/** Launch one Hellfire. False when none went (no target, none left, looking aside). */
function fireHellfire(c: Combat, h: Heli, world: World, look: -1 | 0 | 1, realistic: boolean, ripple: boolean): boolean {
  if (look !== 0) {
    note(c, 'LOOK AHEAD TO FIRE');
    return false;
  }
  if (c.stores.hellfire <= 0) {
    if (!ripple) note(c, 'NO HELLFIRES');
    return false;
  }
  // the kind up is out: the other comes up, as the rocket warheads do
  if (hellfiresOf(c.stores, c.hellfireKind) <= 0) {
    c.hellfireKind = otherKind(c.hellfireKind);
    if (!ripple) note(c, c.hellfireKind === 'laser' ? 'NO LONGBOWS. LASER HELLFIRES' : 'NO LASER HELLFIRES. LONGBOWS');
    return false;
  }
  const lb = c.hellfireKind === 'longbow';
  // Realistic: a Longbow's target comes from the mast radar (PLAN.md section 31)
  const radar = realistic && lb;
  // no lock and nothing else to go for: a bridge's span under the crosshair (PLAN.md 24.2)
  if (c.lock === null && !ripple && !radar && !hellfireHasTarget(c)) {
    const span = spanInSight(world, eyePos(h), viewAxes(h, 0).fwd, HELLFIRE_BRIDGE_RANGE, HELLFIRE_BRIDGE_AIM, (p) => lineOfSight(world, eyePos(h), p));
    if (span) return fireAtSpan(c, h, world, realistic, span.p);
  }
  const target = hellfireTarget(c, h, ripple, radar);
  if (target === null) return false;
  // realistic: one laser serves one missile at a time. A press too soon after the last, for a target
  // the laser is not on, waits its turn: fired straight off it would reach its target unlased and miss
  if (realistic && !lb && !ripple && target !== c.lock && !teamOn(c, target) && mateSpot(c)?.id !== target && c.time - c.hellfireAt < RIPPLE_REALISTIC) {
    if (c.hellfireQueue < MAX_STORED) c.hellfireQueue++;
    note(c, `HELLFIRE QUEUED (${c.hellfireQueue})`);
    return true;
  }
  // a stored target that moved while you were on the ground: only where it was is known
  const blind = target !== c.lock && !teamOn(c, target) && !!c.stored.find((e) => e.id === target)?.stale;
  const eye = eyePos(h);
  const nose = viewAxes(h, 0);
  if (launchMasked(world, eye, nose)) {
    note(c, 'HELLFIRE MASKED. CLIMB');
    return false;
  }
  spendHellfire(c);
  c.firedAt = c.time;
  shotFrom(c, eye, realistic);
  c.hellfireAt = c.time;
  const side = launchSide(c, lb ? 'longbow' : 'hellfire');
  const p = add(add(eye, nose.right, side * 2.2), nose.up, -2);
  const out = add(add(nose.fwd, nose.right, side * Math.tan(HELLFIRE_KICK_OUT)), nose.up, Math.tan(HELLFIRE_KICK_UP));
  c.missiles.push({
    kind: 'hellfire', p, v: add([h.vx, h.vy, h.vz], norm(out), 60), life: 22, travelled: 0, trail: 0, from: eye,
    // a Longbow's radar seeker finds its own target: fire and forget, and smoke does not hide it
    target, aim: knownPos(c, target), laser: realistic && !lb, spotAt: target === c.lock ? c.time : -99, blind,
    // at the team's target, or the other player's, and not our own lock: their laser code
    code: target === c.lock ? 'own' : teamOn(c, target) ? 'team' : mateSpot(c)?.id === target ? 'mate' : 'own',
    ...clearHeight(world, p, knownPos(c, target)),
  });
  c.events.push({ sound: 'hellfire', p: eye });
  const slot = c.stored.findIndex((e) => e.id === target);
  const m = c.missiles[c.missiles.length - 1];
  const name = lb ? 'LONGBOW' : 'HELLFIRE';
  if (m.code === 'mate') note(c, lb ? `LONGBOW AT ${c.coop!.mates[0].name}'S TARGET` : `HELLFIRE ON ${c.coop!.mates[0].name}'S LASER`);
  else if (m.code === 'team') {
    // the seeker sees their spot only from near their own line to the target
    if (m.laser && c.team && !teamAngleOk(c.team, unitCentre(c.units[target]), eye)) note(c, 'POOR ANGLE FOR TEAM LASER');
    else note(c, lb ? 'LONGBOW AT TEAM TARGET' : 'HELLFIRE ON TEAM LASER');
  } else if (slot >= 0) note(c, blind ? `${name} ON LAST KNOWN ${slot + 1}` : `${name} ON TARGET ${slot + 1}`);
  return true;
}

/** Hellfires of one kind aboard. */
export function hellfiresOf(s: Stores, k: HellfireKind): number {
  return k === 'longbow' ? s.longbow : s.hellfire - s.longbow;
}

const otherKind = (k: HellfireKind): HellfireKind => (k === 'laser' ? 'longbow' : 'laser');

/** One Hellfire of the kind up off the rails; true if it was a Longbow. */
function spendHellfire(c: Combat): boolean {
  const lb = c.hellfireKind === 'longbow' && c.stores.longbow > 0;
  c.stores.hellfire--;
  if (lb) {
    c.stores.longbow--;
    c.spent.longbow++;
  } else c.spent.hellfire++;
  return lb;
}

/** Stored targets: the dead drop out, the ones in sight are seen where they are now. */
function keepStored(c: Combat) {
  c.stored = c.stored.filter((e) => c.units[e.id].alive);
  for (const e of c.stored) {
    if (!c.los[e.id]) continue;
    e.p = unitCentre(c.units[e.id]);
    e.stale = false;
  }
}

/** T stores the lock or clears it again; Shift+T clears them all. */
function storeKeys(c: Combat, input: CombatInput) {
  if (input.clearStored) {
    c.stored = [];
    note(c, 'STORED TARGETS CLEARED');
  } else if (input.storeTarget) {
    const i = c.lock !== null ? c.stored.findIndex((e) => e.id === c.lock) : -1;
    if (c.lock === null) note(c, 'LOCK A TARGET TO STORE');
    else if (i >= 0) {
      c.stored.splice(i, 1);
      note(c, `TARGET ${i + 1} CLEARED`);
    } else if (c.stored.length >= MAX_STORED) note(c, 'STORE FULL');
    else {
      c.stored.push({ id: c.lock, p: unitCentre(c.units[c.lock]) });
      note(c, `TARGET ${c.stored.length} STORED`);
    }
  }
}

/** The highest hill or tree between a launch and the target (the last 250 m aside): a height to clear it by, and where it is. */
export function clearHeight(world: World, from: Vec3, to: Vec3): { clear?: number; clearAt?: [number, number] } {
  const d = Math.hypot(to[0] - from[0], to[2] - from[2]);
  let top = -Infinity;
  let at: [number, number] | undefined;
  for (let r = 40; r < d - 250; r += 40) {
    const f = r / d;
    const x = from[0] + (to[0] - from[0]) * f, z = from[2] + (to[2] - from[2]) * f;
    const y = solidHeight(world, x, z);
    if (y > top) {
      top = y;
      at = [x, z];
    }
  }
  return at ? { clear: top + HELLFIRE_CLEARANCE, clearAt: at } : {};
}

/** A hillside or trees close in front that a Hellfire leaving the rail could not climb over. */
function launchMasked(world: World, p: Vec3, nose: Axes): boolean {
  const f = norm([nose.fwd[0], 0, nose.fwd[2]]);
  for (let r = 30; r <= 300; r += 30) {
    if (solidHeight(world, p[0] + f[0] * r, p[2] + f[2] * r) > p[1] + r * Math.tan(HELLFIRE_MIN_CLIMB)) return true;
  }
  return false;
}

/** Seconds a Hellfire still has to fly to its aim point. */
function timeToGo(m: Missile): number {
  if (!m.aim) return 0;
  return Math.hypot(m.aim[0] - m.p[0], m.aim[2] - m.p[2]) / Math.max(len(m.v), HELLFIRE_SPEED * 0.5);
}

/** Realistic: the target of the laser-riding Hellfire due first that TADS can see, or null. */
function nextLaserTarget(c: Combat, h: Heli, world: World): number | null {
  const eye = eyePos(h);
  const due = c.missiles.filter((m) => m.kind === 'hellfire' && m.laser && (m.code ?? 'own') === 'own' && m.target !== undefined).sort((a, b) => timeToGo(a) - timeToGo(b));
  for (const m of due) {
    const u = c.units[m.target!];
    const d = sub(unitCentre(u), eye);
    if (u.alive && len(d) < TADS_RANGE && inGimbal(h, d) && lineOfSight(world, eye, unitCentre(u))) return u.id;
  }
  return null;
}

/** What the Hellfire readout shows: how many are flying, and the next one's time to impact. */
export interface HellfireStatus {
  inFlight: number;
  /** Seconds to impact of the one due first. */
  tgo: number;
  /** Realistic: the one due first has no laser on its target. */
  needsLaser: boolean;
  /** Its stored target number (1 to 4), or 0. */
  slot: number;
  /** It rides the ground team's laser. */
  team: boolean;
}

export function hellfireStatus(c: Combat): HellfireStatus | null {
  const flying = c.missiles.filter((m) => m.kind === 'hellfire' && !m.by).sort((a, b) => timeToGo(a) - timeToGo(b));
  if (flying.length === 0) return null;
  const m = flying[0];
  return {
    inFlight: flying.length,
    tgo: timeToGo(m),
    needsLaser: !!m.laser && !m.point && (m.code === 'team' ? teamSpot(c)?.id !== m.target : m.code === 'mate' ? mateSpot(c)?.id !== m.target : c.lock === null || c.lock !== m.target),
    slot: c.stored.findIndex((e) => e.id === m.target) + 1,
    team: m.code === 'team' || m.code === 'mate',
  };
}

/** Seconds over which TADS settles on a new rate as the lock moves (smooths jumps, e.g. co-op updates). */
const TRACK_SETTLE = 0.25;
/** Faster than this is a jump (a co-op correction), not movement, m/s. */
const TRACK_MAX = 150;

/**
 * TADS tracks the lock as the real fire control does: its rate of movement, measured step by
 * step and smoothed, from which the gun computes the lead. Ground vehicles and helicopters alike.
 */
function trackLock(c: Combat, dt: number) {
  const u = c.lock !== null ? c.units[c.lock] : null;
  if (!u || !u.alive || dt <= 0) {
    c.lockTrack = null;
    return;
  }
  const p = unitCentre(u);
  const t = c.lockTrack;
  if (!t || t.id !== u.id) {
    // a new lock: a helicopter's own velocity to start from, a vehicle from rest
    c.lockTrack = { id: u.id, p, v: u.air ? [u.air.vx, u.air.vy, u.air.vz] : [0, 0, 0] };
    return;
  }
  const raw = sub(p, t.p).map((d) => d / dt) as Vec3;
  t.p = p;
  if (len(raw) > TRACK_MAX) return;
  const k = Math.min(1, dt / TRACK_SETTLE);
  t.v = [t.v[0] + (raw[0] - t.v[0]) * k, t.v[1] + (raw[1] - t.v[1]) * k, t.v[2] + (raw[2] - t.v[2]) * k];
}

/** The lock's tracked velocity (none for anything else). */
export function lockVelocity(c: Combat, id: number): Vec3 {
  return c.lockTrack?.id === id ? c.lockTrack.v : [0, 0, 0];
}

/** Angular spread of the burst at a given range; off-axis turret angles add to it (0..1 of the traverse). */
export function gunSigma(range: number, offAxis = 0): number {
  const r = Math.min(1.5, Math.max(0, range / GUN_SIGMA_RANGE));
  return GUN_SIGMA_FAR * (GUN_SIGMA_NEAR + (1 - GUN_SIGMA_NEAR) * r) * (1 + 1.5 * offAxis);
}

function spawnRound(c: Combat, h: Heli, world: World, look: -1 | 0 | 1) {
  const nose = viewAxes(h, 0);
  const eye = eyePos(h);
  const origin = add(add(eye, nose.fwd, 3), nose.up, -2.5);
  let dir = viewAxes(h, look).fwd;
  let sigma = gunSigma(1000);
  // slaved to the lock while the target is within the turret's reach
  const target = c.lock !== null ? c.units[c.lock] : null;
  if (target && target.alive) {
    const tc = unitCentre(target);
    const d = sub(tc, origin);
    const a = viewAngles(nose, d);
    if (Math.abs(a.h) <= GUN_AZIMUTH) {
      // the fire control leads a moving target by its tracked velocity
      dir = aimFrom(origin, tc, [h.vx, h.vy, h.vz], ROUND_SPEED, G, lockVelocity(c, target.id));
      sigma = gunSigma(len(d), Math.abs(a.h) / GUN_AZIMUTH);
    }
  } else if (look === 0) {
    // unlocked, the gun is laid on the crosshair at the sight range
    const at = sightPoint(c, h, world);
    dir = aimFrom(origin, at, [h.vx, h.vy, h.vz], ROUND_SPEED, G);
    sigma = gunSigma(len(sub(at, origin)));
  } else {
    const a = viewAngles(nose, dir);
    sigma = gunSigma(1000, Math.abs(a.h) / GUN_AZIMUTH);
  }
  dir = scatter(c.rand, dir, nose, sigma);
  c.rounds.push({ p: origin, v: add([h.vx, h.vy, h.vz], dir, ROUND_SPEED), life: ROUND_LIFE });
  c.events.push({ sound: 'cannon', p: eye });
}

/** First live unit the segment runs into: the unit and the hit point. */
function hitUnit(c: Combat, p0: Vec3, p1: Vec3): { u: Unit; p: Vec3 } | null {
  let best: { u: Unit; p: Vec3; t: number } | null = null;
  const minX = Math.min(p0[0], p1[0]) - 10, maxX = Math.max(p0[0], p1[0]) + 10;
  const minZ = Math.min(p0[2], p1[2]) - 10, maxZ = Math.max(p0[2], p1[2]) + 10;
  for (const u of c.units) {
    if (!u.alive || u.x < minX || u.x > maxX || u.z < minZ || u.z > maxZ) continue;
    const t = segmentSphere(p0, p1, unitCentre(u), UNIT_TYPES[u.kind].radius);
    if (t >= 0 && (!best || t < best.t)) best = { u, t, p: add(p0, sub(p1, p0), t) };
  }
  return best;
}

function stepRounds(c: Combat, world: World, dt: number) {
  const keep: Round[] = [];
  for (const r of c.rounds) {
    r.v[1] -= G * dt;
    const p1 = add(r.p, r.v, dt);
    r.life -= dt;
    const hit = hitUnit(c, r.p, p1);
    if (hit) {
      blast(c, 'spark', hit.p);
      blast(c, 'hedp', hit.p);
      gunHit(c, hit.u, r.v, hit.p);
      if (hit.u.enemy) alarmGroup(c, world, hit.u.group, hit.p);
      continue;
    }
    // the canopy stops a round or a missile as the ground does
    const ground = solidHeight(world, p1[0], p1[2]);
    if (p1[1] <= ground) {
      const at: Vec3 = [p1[0], ground, p1[2]];
      c.blasts.push({ kind: 'dust', p: at, age: 0, life: GUN_DUST_LIFE });
      blast(c, 'hedp', at);
      gunSplash(c, world, at);
      continue;
    }
    r.p = p1;
    if (r.life > 0) keep.push(r);
  }
  c.rounds = keep;
}

/** A 30 mm round bursting on the ground: its fragments harm what is close by, and alarm it. */
function gunSplash(c: Combat, world: World, at: Vec3) {
  for (const u of c.units) {
    if (!u.alive || u.air || Math.abs(u.x - at[0]) > 15 || Math.abs(u.z - at[2]) > 15) continue;
    const d = Math.max(0, len(sub(unitCentre(u), at)) - UNIT_TYPES[u.kind].radius);
    if (d > GUN_SPLASH) continue;
    // splinters do nothing to a tank's armour
    if (armorOf(u.kind) !== 'heavy') damage(c, u, 'round', GUN_SPLASH_HARM * (1 - d / GUN_SPLASH));
    if (u.enemy) alarmGroup(c, world, u.group, at);
  }
}

function stepMissiles(c: Combat, world: World, dt: number) {
  const keep: Missile[] = [];
  for (const m of c.missiles) {
    if (m.kind === 'rocket') m.v[1] -= G * 0.3 * dt;
    else if (m.kind === 'hellfire') guideHellfire(c, m, world, dt);
    else if (m.kind === 'starstreak') guideStarstreak(c, m, world, dt);
    else guideSidewinder(c, m, dt);
    m.age = (m.age ?? 0) + dt;
    const p1 = add(m.p, m.v, dt);
    m.travelled += len(m.v) * dt;
    m.life -= dt;
    m.trail -= dt;
    if (m.trail <= 0 && !(m.kind === 'starstreak' && (m.age ?? 0) > STARSTREAK_SMOKE)) {
      // a Hellfire's trail hangs over most of its flight, back to where it came off the rail
      if (m.kind === 'hellfire') c.blasts.push({ kind: 'smoke', p: [...m.p] as Vec3, age: 0, life: HELLFIRE_SMOKE_LIFE });
      else blast(c, 'smoke', [...m.p] as Vec3);
      m.trail = m.kind === 'hellfire' ? HELLFIRE_SMOKE_EVERY : 0.02;
    }
    // an air-to-air missile goes off only by its target: the Sidewinder's proximity fuse at the
    // closest point inside it, the Stinger when it strikes; a decoyed one goes nowhere near it
    // a flechette rocket's fuze: at its set range the darts go on in a cone
    if (m.burst !== undefined && m.travelled >= m.burst) {
      dispense(c, m, world, null);
      continue;
    }
    let hit: { u: Unit; p: Vec3; miss?: number } | null = null;
    if (m.kind !== 'sidewinder') hit = hitUnit(c, m.p, p1);
    // the darts on the beam: they strike their target when they pass close enough
    if (!hit && m.kind === 'starstreak' && !m.lost && m.target !== undefined) {
      const t = c.units[m.target];
      // on the ground a wide aim goes wide: only what passes the target itself strikes it
      const mark = UNIT_TYPES[t.kind].air ? add(unitCentre(t), m.aimOff ?? [0, 0, 0]) : unitCentre(t);
      const near = t.alive ? closestApproach(m.p, p1, mark) : null;
      if (near && near.d < STARSTREAK_STRIKE) hit = { u: t, p: near.p };
    }
    else if (m.target !== undefined && !m.lure) {
      const t = c.units[m.target];
      const near = t.alive ? closestApproach(m.p, p1, unitCentre(t)) : null;
      if (near && near.d < (m.stinger ? STINGER_STRIKE : SIDEWINDER_FUSE)) hit = { u: t, p: near.p, miss: near.d };
    }
    // the canopy stops a round or a missile as the ground does
    const ground = solidHeight(world, p1[0], p1[2]);
    if (hit || p1[1] <= ground) {
      const at: Vec3 = hit ? hit.p : [p1[0], ground, p1[2]];
      // a flechette rocket that strikes before its fuze: the darts go off there
      if (m.burst !== undefined) {
        m.p = at;
        dispense(c, m, world, hit?.u ?? null);
        alarmAt(c, world, at, m.from);
        continue;
      }
      explode(c, m, at, hit?.u ?? null, hit?.miss, world);
      alarmAt(c, world, at, m.from);
      laserDone(c, m);
      continue;
    }
    m.p = p1;
    if (m.life > 0) keep.push(m);
    else laserDone(c, m);
  }
  c.missiles = keep;
}

/** A laser-riding Hellfire on the lock is done: the laser may move to the next one's target. */
function laserDone(c: Combat, m: Missile) {
  if (m.kind === 'hellfire' && m.laser && (m.code ?? 'own') === 'own' && (c.lock === null || c.lock === m.target)) c.handoff = true;
}

/**
 * How well an IR seeker sees a helicopter from where it is fired, 0.3 to 1 (section 23): best up
 * its tail, poor head-on (the exhaust points sideways and up), worse looking down on one low over
 * the warm ground.
 */
export function seekerQuality(t: Unit, world: World, from: Vec3): number {
  const tc = unitCentre(t);
  const to = sub(from, tc);
  const flat = Math.hypot(to[0], to[2]);
  // angle off its tail: 0 right behind it, PI head-on
  const tail: Vec3 = [-Math.sin(t.heading), 0, Math.cos(t.heading)];
  const offTail = flat > 1 ? Math.acos(Math.max(-1, Math.min(1, (to[0] * tail[0] + to[2] * tail[2]) / flat))) : 0;
  let q = 1 - 0.6 * (offTail / Math.PI);
  const agl = t.y - terrainHeight(world, t.x, t.z);
  if (agl < CLUTTER_LOW && Math.atan2(to[1], flat) > CLUTTER_DOWN) q *= CLUTTER_COST;
  return Math.max(0.3, Math.min(1, q));
}

/** Fire and forget: the seeker stays on the air unit it saw at launch, or on the flare it took instead. */
function guideSidewinder(c: Combat, m: Missile, dt: number) {
  const speed = Math.min(m.stinger ? STINGER_SPEED : SIDEWINDER_SPEED, len(m.v) + 300 * dt);
  let dir = norm(m.v);
  const t = m.target !== undefined ? c.units[m.target] : null;
  // steering authority follows airspeed: none off the rail, full once it has got up to speed
  const bite = Math.min(1, Math.max(0, ((m.age ?? 0) - SIDEWINDER_COAST) / SIDEWINDER_BITE));
  if (m.lure) {
    m.lure[1] -= 4 * dt;
    dir = turnToward(dir, norm(sub(m.lure, m.p)), SIDEWINDER_TURN * bite * dt);
  } else if (t && t.alive) {
    const tc = add(unitCentre(t), m.aimOff ?? [0, 0, 0]);
    const tgo = len(sub(tc, m.p)) / speed;
    const a = t.air;
    const lead: Vec3 = a ? add(tc, [a.vx, a.vy, a.vz], tgo) : tc;
    dir = turnToward(dir, norm(sub(lead, m.p)), SIDEWINDER_TURN * bite * dt);
  }
  m.v = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
}

function guideHellfire(c: Combat, m: Missile, world: World, dt: number) {
  const speed = Math.min(HELLFIRE_SPEED, len(m.v) + HELLFIRE_ACCEL * dt);
  let dir = norm(m.v);
  const own = m.target !== undefined ? c.units[m.target] : null;
  let tc: Vec3 | null = null;
  // at a bridge: the point stays where it is
  if (m.point) tc = m.point;
  else if (!m.laser) {
    // fire and forget: it keeps its target, or flies to where it was if something else got it
    if (own && own.alive && !m.blind) m.aim = unitCentre(own);
    tc = m.aim ?? null;
  } else {
    // the spot of its own code: our laser on the lock, or the ground team's
    const team = m.code === 'team';
    const lased = team ? teamSpot(c) : m.code === 'mate' ? mateSpot(c) : c.lock !== null && c.units[c.lock].alive ? c.units[c.lock] : null;
    const spot = lased ? unitCentre(lased) : null;
    if (timeToGo(m) > HELLFIRE_TERMINAL) {
      // the loft, to where its target was last seen; the laser on that target keeps it up to date
      if (spot && lased!.id === m.target) {
        m.aim = spot;
        m.spotAt = c.time;
      }
      tc = m.aim ?? null;
    } else {
      // the seeker takes the laser spot it can see ahead, whatever it is on
      const a = spot ? Math.acos(Math.max(-1, Math.min(1, dot(dir, norm(sub(spot, m.p)))))) : Infinity;
      const angleOk = !team || !c.team || teamAngleOk(c.team, spot ?? m.p, m.p);
      if (spot && a < HELLFIRE_SEEKER && angleOk && lineOfSight(world, m.p, spot)) {
        m.aim = spot;
        m.spotAt = c.time;
        m.target = lased!.id;
      } else if (spot && !m.obscured && smokeBlocks(world.smoke, m.p, spot)) {
        // the spot is behind smoke: the seeker loses it
        m.obscured = true;
        note(c, 'TARGET OBSCURED');
        if (c.time - c.alertAt > 2) {
          c.alert = 'HELLFIRE: TARGET OBSCURED';
          c.alertAt = c.time;
        }
      }
      // no spot for a while: it goes straight on
      tc = c.time - (m.spotAt ?? -99) <= HELLFIRE_GRACE ? (m.aim ?? null) : null;
    }
  }
  if (tc) {
    const ground = Math.hypot(tc[0] - m.p[0], tc[2] - m.p[2]);
    const loft = Math.min(HELLFIRE_LOFT_MAX, ground * HELLFIRE_LOFT * Math.min(1, Math.max(0, (ground - 150) / 300)));
    let aimY = tc[1] + loft;
    // a hill or wood between it and the target: climb over it first (lock after launch, from cover),
    // steep enough to pass over the highest point at its own distance, then level until it sees the target
    if (m.clear !== undefined && m.clearAt && ground > 250 && !lineOfSight(world, m.p, tc)) {
      const toTop = Math.hypot(m.clearAt[0] - m.p[0], m.clearAt[1] - m.p[2]);
      const need = toTop < ground ? m.p[1] + ((m.clear - m.p[1]) * ground) / Math.max(toTop, 50) : m.clear;
      aimY = Math.max(aimY, need);
    }
    // the seeker steers gently while the motor boosts, so the kick off the rail shows as a curve
    const ease = Math.min(1, 0.2 + (m.age ?? 0) / 1.5);
    dir = turnToward(dir, norm(sub([tc[0], aimY, tc[2]], m.p)), HELLFIRE_TURN * ease * dt);
  }
  m.v = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
}

/** The point on the segment p0-p1 nearest to q, and how far it is from q. */
function closestApproach(p0: Vec3, p1: Vec3, q: Vec3): { p: Vec3; d: number } {
  const seg = sub(p1, p0);
  const l2 = dot(seg, seg);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(q, p0), seg) / l2)) : 0;
  const p = add(p0, seg, t);
  return { p, d: len(sub(q, p)) };
}

/**
 * Share of an air-to-air missile's full damage at this miss distance (section 23): the Sidewinder's
 * blast falls off from SIDEWINDER_FULL to the fuse's edge; the Stinger's strike depends on what it hits.
 */
export function aamHarm(miss: number, stinger: boolean, roll: number): number {
  if (stinger) return STINGER_HARM + STINGER_LUCK * roll;
  if (miss <= SIDEWINDER_FULL) return 1;
  return 1 - (1 - SIDEWINDER_EDGE) * Math.min(1, (miss - SIDEWINDER_FULL) / (SIDEWINDER_FUSE - SIDEWINDER_FULL));
}

/**
 * A weapon key: that weapon comes up. Rockets come up with high explosive when there is any;
 * the rockets key again, with both aboard, switches the warhead.
 */
function selectWeapon(c: Combat, w: Weapon) {
  const s = c.stores;
  // the air-to-air key: AIM-9, then Starstreak on a second press (or at once with no AIM-9 aboard)
  if (w === 'sidewinder' && s.starstreak > 0) {
    if (c.selected === 'sidewinder' || s.sidewinder <= 0) {
      if (c.selected === 'sidewinder') note(c, 'STARSTREAK');
      c.selected = 'starstreak';
      return;
    }
    if (c.selected === 'starstreak') note(c, c.stingers ? 'STINGER' : 'AIM-9');
  }
  // the Hellfire key again, with both kinds aboard: laser or Longbow
  if (w === 'hellfire' && c.selected === 'hellfire' && hellfiresOf(s, otherKind(c.hellfireKind)) > 0) {
    c.hellfireKind = otherKind(c.hellfireKind);
    note(c, c.hellfireKind === 'longbow' ? 'LONGBOW' : 'LASER HELLFIRE');
  } else if (w === 'hellfire' && hellfiresOf(s, c.hellfireKind) <= 0 && hellfiresOf(s, otherKind(c.hellfireKind)) > 0) c.hellfireKind = otherKind(c.hellfireKind);
  const he = s.rockets - s.flechette;
  if (w === 'rockets' && c.selected === 'rockets') {
    const next: Warhead = c.warhead === 'he' ? 'flechette' : 'he';
    if ((next === 'he' ? he : s.flechette) > 0) {
      c.warhead = next;
      note(c, next === 'he' ? 'HE ROCKETS' : 'FLECHETTES');
    }
  } else if (w === 'rockets') c.warhead = he > 0 || s.flechette === 0 ? 'he' : 'flechette';
  c.selected = w;
}

/** The weapons page: this weapon and warhead, if any is left; a rocket pick without a warhead keeps the one up while it lasts. */
function pickWeapon(c: Combat, w: Weapon, warhead?: Warhead, kind?: HellfireKind) {
  const s = c.stores;
  const he = s.rockets - s.flechette;
  if (w === 'hellfire' && s.hellfire > 0) {
    const want = kind ?? (hellfiresOf(s, c.hellfireKind) > 0 ? c.hellfireKind : otherKind(c.hellfireKind));
    if (hellfiresOf(s, want) <= 0) return note(c, want === 'longbow' ? 'NO LONGBOWS' : 'NO LASER HELLFIRES');
    c.hellfireKind = want;
  } else if (w === 'rockets') {
    const want = warhead ?? (c.warhead === 'flechette' ? (s.flechette > 0 ? 'flechette' : 'he') : he > 0 ? 'he' : 'flechette');
    if ((want === 'he' ? he : s.flechette) <= 0) return note(c, want === 'he' ? 'NO HE ROCKETS' : 'NO FLECHETTES');
    c.warhead = want;
  } else if (s[w] <= 0) return note(c, `NO ${w === 'sidewinder' && c.stingers ? 'STINGER' : WEAPON_NAMES[w]}S`.replace('CANNONS', 'ROUNDS'));
  c.selected = w;
}

/** A unit's share of a flechette sheaf from p along dir (unit vector): 0 outside it or behind cover. */
export function sheafShare(world: World, p: Vec3, dir: Vec3, u: Unit): number {
  const q = unitCentre(u);
  const rel = sub(q, p);
  const along = dot(rel, dir);
  if (along <= 0 || along > FLECHETTE_REACH) return 0;
  const off = Math.max(0, len(sub(rel, [dir[0] * along, dir[1] * along, dir[2] * along])) - UNIT_TYPES[u.kind].radius * 0.6);
  const cone = FLECHETTE_CORE + along * FLECHETTE_TAN;
  if (off > cone || !lineOfSight(world, p, q)) return 0;
  const dense = Math.min(1, (FLECHETTE_DENSE / cone) ** 2);
  return dense * (1 - 0.5 * (off / cone));
}

/**
 * A flechette rocket bursts (at its fuze range, or where it struck first): a puff, and the darts
 * go on along its flight in a cone, into everything soft in it, kicking up dust where they land.
 */
function dispense(c: Combat, m: Missile, world: World, direct: Unit | null) {
  const p = m.p;
  const dir = norm(m.v);
  blast(c, 'darts', [...p] as Vec3);
  // the expelling charge: a pop like a flare cartridge's
  c.events.push({ sound: 'decoy', p: [...p] as Vec3 });
  for (const u of c.units) {
    if (!u.alive) continue;
    const f = u === direct ? 1 : sheafShare(world, p, dir, u);
    if (f <= 0) continue;
    if (armorOf(u.kind) !== 'soft' && !FLECHETTE_EXPOSED.has(u.kind)) blast(c, 'spark', unitCentre(u));
    damage(c, u, 'flechette', f, m.by);
  }
  // where the sheaf meets the ground, a spatter of dust across it
  for (let r = 20; r <= FLECHETTE_REACH; r += 20) {
    const q = add(p, dir, r);
    if (q[1] > solidHeight(world, q[0], q[2])) continue;
    const cone = FLECHETTE_CORE + r * FLECHETTE_TAN;
    for (let i = 0; i < FLECHETTE_PUFFS; i++) {
      const a = c.rand() * Math.PI * 2, d = Math.sqrt(c.rand()) * cone;
      const x = q[0] + Math.cos(a) * d, z = q[2] + Math.sin(a) * d * 1.6;
      c.blasts.push({ kind: 'dust', p: [x, solidHeight(world, x, z), z], age: 0, life: 0.5 + 0.3 * c.rand() });
    }
    break;
  }
}

function explode(c: Combat, m: Missile, at: Vec3, direct: Unit | null, miss?: number, world?: World) {
  if (m.kind === 'hellfire' && m.travelled < HELLFIRE_ARM) {
    blast(c, 'dud', at);
    note(c, 'HELLFIRE DID NOT ARM');
    return;
  }
  // the darts' small charges: a flash and sparks, not a fireball
  if (m.kind === 'starstreak') {
    blast(c, 'flash', at);
    blast(c, direct ? 'spark' : 'dust', at);
  } else blast(c, m.kind === 'sidewinder' ? 'rocket' : m.kind, at);
  // into the ground: a flash, and earth thrown up where it struck
  if (!direct && m.kind !== 'sidewinder' && m.kind !== 'starstreak') {
    blast(c, 'flash', [at[0], at[1] + 1, at[2]]);
    blast(c, 'earth', [at[0], at[1] + 1, at[2]]);
  }
  c.events.push({ sound: 'impact', p: at });
  // air-to-air: only the target, by how close it came
  if (m.kind === 'sidewinder') {
    if (direct) {
      const was = direct.hp;
      damage(c, direct, 'sidewinder', aamHarm(miss ?? 0, !!m.stinger, c.rand()), m.by);
      if (direct.alive && direct.hp < was && c.lock === direct.id && !m.by) note(c, 'TARGET DAMAGED');
    }
    return;
  }
  const R = SPLASH[m.kind];
  const streak = m.kind === 'starstreak' ? direct : null;
  const before = streak?.hp ?? 0;
  const lucky = streak && armorOf(streak.kind) === 'light' && !UNIT_TYPES[streak.kind].air && c.rand() < STARSTREAK_LUCK;
  for (const u of c.units) {
    if (!u.alive) continue;
    const r = UNIT_TYPES[u.kind].radius;
    const d = u === direct ? 0 : Math.max(0, len(sub(unitCentre(u), at)) - r);
    if (d > R) continue;
    damage(c, u, m.kind, u === streak && lucky ? STARSTREAK_LUCKY : 1 - d / R, m.by);
  }
  if (streak?.alive && streak.hp < before && c.lock === streak.id && !m.by) note(c, 'TARGET DAMAGED');
  // a bridge's span under it (PLAN.md 24.2): worn, and dropped when worn through
  // (the darts' small charges do nothing to concrete)
  if (world?.bridges?.length && m.kind !== 'starstreak') {
    const hits = spanHits(world, at, m.kind);
    if (!hits.length) return;
    // a co-op guest's go to the host, whose bridges are the ones that count
    if (c.coop?.role === 'guest') c.coop.spanHits.push(...hits);
    else for (const d of wearSpans(world, hits)) spanFalls(c, world, d);
  }
}

/** Dust and smoke over a fallen span hang this long, seconds. */
const SPAN_PALL = 60;

/**
 * A bridge's span falls: a burst of concrete and water, a pall over it, and HQ on the radio.
 * Whatever stood on it goes down with it (`by` the other player in co-op: theirs; on the guest the
 * host sends those deaths).
 */
export function spanFalls(c: Combat, world: World, d: SpanDrop, by?: 'mate') {
  const b = world.bridges![d.bridge];
  const p = spanMiddle(b, d.span);
  if (c.coop?.role !== 'guest') {
    for (const u of c.units) if (u.alive && !u.air && onSpan(world, d, u.x, u.z)) killUnit(c, u, by);
  }
  const water: Vec3 = [p[0], b.water, p[2]];
  blast(c, 'shell', water);
  blast(c, 'earth', [p[0], p[1], p[2]]);
  c.blasts.push({ kind: 'pall', p: [p[0], p[1] + 4, p[2]], age: 0, life: SPAN_PALL });
  c.events.push({ sound: 'explosion', p });
  if (c.coop?.role === 'host') c.coop.spanDrops.push(d);
  if (c.bridgeGoal?.bridge === d.bridge && d.span !== PONTOON) c.bridgeGoal.done = true;
  if (d.span === PONTOON) {
    c.alert = `HQ: PONTOON SUNK AT ${gridRef(b.x, b.z)}`;
    c.alertAt = c.time;
    return;
  }
  // said once for a bridge, at its first span
  if ((b.fallen?.length ?? 0) > 1) return;
  c.alert = `HQ: BRIDGE DOWN AT ${gridRef(b.x, b.z)}`;
  c.alertAt = c.time;
}

/** Co-op: the unit the other player's laser is on (a Kiowa lasing for you), while it is alive. */
export function mateSpot(c: Combat): Unit | null {
  const m = c.coop?.mates[0];
  if (!m || m.laser === null || m.age >= MATE_TIMEOUT || m.h.crashed) return null;
  const u = c.units[m.laser];
  return u?.alive ? u : null;
}

/** Harm a unit; `by` the wingman or the other player in co-op marks a kill as theirs. */
export function damage(c: Combat, u: Unit, kind: Hit, f: number, by?: 'wing' | 'mate') {
  // a co-op guest's hits go to the host, which runs the battle; here they count at once
  if (c.coop?.role === 'guest' && by !== 'mate' && u.alive) c.coop.hits.push([u.id, kind, f]);
  // sitting hull-down, only the turret shows (react.ts)
  if (u.enemy && hullDown(c, u)) f *= HULL_DOWN_HIT;
  const heavy = armorOf(u.kind) === 'heavy';
  let harm = DAMAGE[kind][armorOf(u.kind)] * f;
  // darts find the towed gun's crew and a helicopter's skin, though both count as light armour
  if (kind === 'flechette' && FLECHETTE_EXPOSED.has(u.kind)) harm = FLECHETTE_EXPOSED_HARM * f;
  if (kind === 'starstreak' && STARSTREAK_SPARES.has(u.kind)) harm = 0;
  if (kind === 'starstreak' && armorOf(u.kind) === 'light' && !UNIT_TYPES[u.kind].air) harm = STARSTREAK_GROUND * f;
  // the Hokum's cockpit is armoured against the 30 mm (hokum.ts)
  if (kind === 'round' && u.kind === 'hokum') harm *= HOKUM_GUN_ARMOUR;
  // the 30 mm stops a tank but cannot destroy it
  if (kind === 'round' && heavy) harm = Math.min(harm, Math.max(0, u.hp - IMMOBILE_HP));
  u.hp -= harm;
  if (heavy && u.alive && u.hp > 0 && u.hp <= IMMOBILE_HP && !u.immobile) {
    u.immobile = true;
    if (!by && c.lock === u.id) note(c, u.blind ? 'TARGET OUT OF ACTION' : 'TARGET IMMOBILIZED');
  }
  if (u.hp > 0 || !u.alive) return;
  if (kind === 'starstreak' && u.kind === 'hind' && u.enemy) c.hindsWary = true;
  // your own kills: with what, and from how far (the enemy learns from it, learn.ts)
  if (!by) {
    u.downBy = kind;
    u.downFrom = Math.hypot(u.x - c.react.shooter[0], u.z - c.react.shooter[2]);
  }
  killUnit(c, u, by);
}

/** A unit is destroyed: by you, the wingman, the other player in co-op, or in the ground fight (troops.ts). */
export function killUnit(c: Combat, u: Unit, by?: 'wing' | 'mate' | 'troops' | 'arty') {
  // its group's other armour backs into hull-down (react.ts)
  if (u.alive) armourLost(c, u);
  u.alive = false;
  u.hp = Math.min(u.hp, 0);
  if (by) u.killer = by;
  if (by !== 'mate' && by !== 'troops') {
    if (u.enemy) c.kills++;
    else c.friendlyKills++;
  }
  // the guest is told who: a death in the ground fight goes across as -1 - id
  if (c.coop?.role === 'host') c.coop.deaths.push(by === 'troops' ? -1 - u.id : u.id);
  c.los[u.id] = false;
  if (u.air) u.air.falling = true;
  blast(c, 'kill', unitCentre(u));
  c.events.push({ sound: 'explosion', p: unitCentre(u) });
  if (c.lock === u.id) {
    c.lock = null;
    c.destroyedAt = c.time;
    note(c, 'TARGET DESTROYED');
  }
  // the Ka-50 has an ejection seat: the blades blown off, then the pilot's out (hokum.ts)
  if (u.kind === 'hokum') {
    blast(c, 'flash', [u.x, u.y + 5, u.z]);
    blast(c, 'flare', [u.x, u.y + 9, u.z]);
    if (c.destroyedAt === c.time) note(c, 'HOKUM DOWN. PILOT EJECTED');
  }
  c.stored = c.stored.filter((e) => e.id !== u.id);
}

/**
 * How well the selected weapon can hit a target at this range (metres) and angle off the
 * nose (radians, either side): 0 out of reach, 1 poor, 2 fair, 3 good. The TADS box gets
 * brighter with it, as in the original. Ranges as in PLAN.md section 5.
 */
export function weaponAccuracy(weapon: Weapon, range: number, offNose: number, air: boolean, stinger = false): 0 | 1 | 2 | 3 {
  const off = Math.abs(offNose);
  const band = (good: number, max: number): 0 | 1 | 2 | 3 => (range <= good ? 3 : range <= (good + max) / 2 ? 2 : range <= max ? 1 : 0);
  switch (weapon) {
    case 'cannon': {
      if (off > GUN_AZIMUTH) return 0;
      const a = off / GUN_AZIMUTH;
      return band(700 - 350 * a, 1500 - 700 * a);
    }
    case 'rockets':
      // they fly where the nose points
      return off > 10 * DEG ? 0 : band(600, 1800);
    case 'hellfire':
      if (off > HELLFIRE_ARC || range < HELLFIRE_ARM) return 0;
      return band(5000, 7000);
    case 'sidewinder':
      if (!air) return 0;
      return range < 300 ? 1 : stinger ? band(2500, 4500) : band(3000, 5000);
    case 'starstreak':
      if (off > HELLFIRE_ARC || range < STARSTREAK_MIN) return 0;
      return band(air ? 4500 : STARSTREAK_SURE, STARSTREAK_RANGE);
  }
}

/** Range in metres from the cockpit to a unit. */
export function rangeTo(h: Heli, u: Unit): number {
  return len(sub(unitCentre(u), eyePos(h)));
}

/** Chaff, flares and the jammers. */
function countermeasures(c: Combat, h: Heli, input: CombatInput) {
  const s = c.stores;
  const launcher = (sys: number) => {
    const st = c.damage.systems[sys];
    return st === 0 || (st === 1 && c.rand() < 0.5);
  };
  const at: Vec3 = [h.x, h.y + 1, h.z];
  if (input.chaff) {
    if (s.chaff < 3) note(c, 'NO CHAFF');
    else {
      s.chaff -= 3;
      if (!launcher(SYS.chaff)) note(c, 'CHAFF FAILED');
      else {
        c.chaffUntil = c.time + 10 + c.rand() * 10;
        // radar trackers lose you and must start again
        c.units.forEach((u, i) => {
          if (threatOf(u.kind, c.line)?.track === 'radar') c.threats[i].track = 0;
        });
        for (let k = 0; k < 3; k++) c.blasts.push({ kind: 'chaff', p: add(at, [(c.rand() - 0.5) * 12, -2 - k * 2, (c.rand() - 0.5) * 12]), age: 0, life: BLAST_LIFE.chaff });
        c.events.push({ sound: 'decoy', p: at });
        note(c, 'CHAFF');
      }
    }
  }
  if (input.flare) {
    if (s.flares < 3) note(c, 'NO FLARES');
    else {
      s.flares -= 3;
      if (!launcher(SYS.flare)) note(c, 'FLARES FAILED');
      else {
        c.flareSalvo++;
        c.flareUntil = c.time + FLARE_BURN;
        decoyMissiles(c);
        for (let k = 0; k < 3; k++) c.blasts.push({ kind: 'flare', p: add(at, [(c.rand() - 0.5) * 8, -1 - k * 3, (c.rand() - 0.5) * 8]), age: 0, life: BLAST_LIFE.flare });
        c.events.push({ sound: 'decoy', p: at });
        note(c, 'FLARES');
      }
    }
  }
  if (input.toggleRadarJam) {
    c.radarJam = !c.radarJam;
    note(c, c.radarJam ? 'RADAR JAMMER ON' : 'RADAR JAMMER OFF');
  }
  if (input.toggleIrJam) {
    c.irJam = !c.irJam;
    note(c, c.irJam ? 'IR JAMMER ON' : 'IR JAMMER OFF');
  }
}

/** A destroyed wing loses the stores hung on it: half the rockets and Hellfires. */
function wingStations(c: Combat) {
  const d = c.damage;
  ([[SYS.portWing, 0], [SYS.stbdWing, 1]] as const).forEach(([sys, i]) => {
    if (d.systems[sys] === 2 && !d.wingLost[i]) {
      d.wingLost[i] = true;
      c.stores.rockets = Math.floor(c.stores.rockets / 2);
      c.stores.flechette = Math.min(c.stores.rockets, Math.floor(c.stores.flechette / 2));
      c.stores.hellfire = Math.floor(c.stores.hellfire / 2);
      note(c, i === 0 ? 'PORT WING STORES LOST' : 'STBD WING STORES LOST');
    }
  });
}

/** What the threat scope shows: bearing relative to the nose (radians) and distance. */
export interface Blip {
  bearing: number;
  dist: number;
  kind: 'tracking' | 'firing' | 'hind' | 'missile' | 'laser';
}

export function threatPicture(c: Combat, h: Heli): Blip[] {
  const out: Blip[] = [];
  const rel = (x: number, z: number) => {
    const b = Math.atan2(x - h.x, -(z - h.z)) - h.heading;
    return { bearing: Math.atan2(Math.sin(b), Math.cos(b)), dist: Math.hypot(x - h.x, z - h.z) };
  };
  c.units.forEach((u, i) => {
    // an observation post only watches: nothing for the warning receiver to pick up
    if (!u.alive || u.post) return;
    const t = c.threats[i];
    if (u.air) {
      // the radar warning receiver picks up a Hind or Hokum once it is up and about, or close; a Hip is no threat
      if (u.kind !== 'hind' && u.kind !== 'hokum') return;
      const b = rel(u.x, u.z);
      if (u.air.mode !== 'wait' || b.dist < 3000) out.push({ ...b, kind: 'hind' });
      return;
    }
    const need = (THREATS[u.kind]?.trackTime ?? Infinity) * c.skill.track;
    if (t.track > 0.5 && t.seen && !t.mark) out.push({ ...rel(u.x, u.z), kind: t.track >= need ? 'firing' : 'tracking' });
  });
  for (const m of c.enemyMissiles) if (!m.decoyed) out.push({ ...rel(m.p[0], m.p[2]), kind: 'missile' });
  // a Hokum's laser on you: its bearing, from the laser warning receiver
  if (c.time < c.lasedUntil) out.push({ ...rel(c.laseFrom[0], c.laseFrom[2]), kind: 'laser' });
  for (const m of c.vikhrs) if (m.at === 'you' && !m.lost) out.push({ ...rel(m.p[0], m.p[2]), kind: 'missile' });
  return out;
}
