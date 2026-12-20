// three.js side of combat: the units (models in unitModels.ts), their wrecks, cannon tracers,
// rockets and missiles, explosions, dust and smoke.

import { MATE_TIMEOUT } from '../sim/coop';
import { SMOKE_HEIGHT, SMOKE_RADIUS, smokeDensity, smokeSize } from '../sim/smoke';
import * as THREE from 'three';
import { ROCKET_SPEED, type BlastKind, type Combat, type CombatEvent } from '../sim/combat';
import { UNIT_TYPES, type Unit, type UnitKind } from '../sim/units';
import { approach, clamp, wrapPi } from '../sim/math';
import { searchPoint } from '../sim/react';
import { paint } from './shapes';
import { apacheModel, drawsTanker, scoutModel, spinRotors, unitModel, WRECK } from './unitModels';
import type { Look } from './world';
import { onWater, terrainHeight, type World } from '../sim/terrain';
import { Headlights } from './headlights';
import { GroundFlashes } from './groundFlash';
import { RotorWash, type WashSource } from './rotorWash';
import { Splashes } from './splash';
import { GunBursts, farLeast } from './gunBursts';

/** Part of a helicopter's rotors (kept as they are when the rest turns to wreckage). */
function inRotor(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name === 'rotor') return true;
  return false;
}

function wreckify(g: THREE.Group, u: { kind: UnitKind }) {
  for (const f of flashesOf(g)) f.removeFromParent();
  g.userData.flashes = [];
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.material = paint(WRECK, false);
  });
  g.scale.y = UNIT_TYPES[u.kind].armor === 'soft' ? 0.25 : 0.55;
  g.rotation.z = 0.08;
}

/** The muzzle flashes on a model's guns (kept on the model once found). */
function flashesOf(g: THREE.Object3D): THREE.Object3D[] {
  if (!g.userData.flashes) {
    const found: THREE.Object3D[] = [];
    g.traverse((o) => {
      if (o.userData.flash) found.push(o);
    });
    g.userData.flashes = found;
  }
  return g.userData.flashes as THREE.Object3D[];
}

/** Light one muzzle flash for this frame: each round's flash is a different shape and size. */
function lightFlash(f: THREE.Object3D, on: boolean, fade = 1) {
  f.visible = on;
  if (!on) return;
  const s = (f.userData.size as number) * fade * (0.65 + Math.random() * 0.6);
  f.scale.set(s * (0.8 + Math.random() * 0.4), s * (0.8 + Math.random() * 0.4), s * (0.6 + Math.random() * 0.8));
  f.rotation.z = Math.random() * Math.PI;
}

/** Past this range the gun's real flash is under a pixel, so a pilot's-eye glow stands in for it. */
const GLOW_FROM = 700;

// ---------------------------------------------------------------- effects

/**
 * Motor glow radius per metre of distance (about a pixel and a half across at 200 m, smaller
 * farther off: see farLeast), and its least.
 */
const GLOW_SIZE = 0.0035;
const GLOW_MIN = 0.3;
/**
 * A rocket's smoke tail: how long behind it (metres), how wide at the motor, and the least width
 * per metre of distance, so a pair flying out kilometres still draws a thin grey line.
 */
const ROCKET_TAIL = 45;
const ROCKET_TAIL_WIDTH = 0.3;
const ROCKET_TAIL_MIN = 0.0012;
/**
 * Motor smoke by night (Hellfire, Sidewinder, the rockets, the enemy's missiles): a faint moonlit
 * grey line, fainter than by day (a share of its day opacity), warm just behind the motor where its
 * light still falls on it (that glow fades over a puff's first seconds).
 */
const SMOKE_MOONLIT = new THREE.Color('#5e6576');
const SMOKE_MOTORLIT = new THREE.Color('#b8743c');
const SMOKE_NIGHT_FADE = 0.55;
const SMOKE_MOTORLIT_FOR = 0.2;
/** A rocket motor's glow, as a share of a Hellfire's: smaller, but a point to follow by night. */
const ROCKET_GLOW = 0.7;
/**
 * The same for the glow of an enemy tracer round: a thin streak along its flight, so far-off
 * fire stays visible without turning into balls (past 200 m it grows more slowly than distance:
 * see farLeast). Radius, its limits, and half the length.
 */
const TRACER_SIZE = 0.0015;
const TRACER_MIN = 0.1;
const TRACER_MAX = 1.2;
const TRACER_HALF = 6;
/**
 * By night a tracer burns as a point of light with a streak behind it (the eye's persistence):
 * the glow's radius per metre of distance and its limits, the streak's length in seconds of the
 * round's flight and its longest, metres.
 */
const HALO_SIZE = 0.004;
const HALO_MIN = 0.35;
const HALO_MAX = 3;
const HALO_STREAK = 0.05;
const HALO_STREAK_MAX = 60;
/** The glow of each kind of tracer by night: our cannon, the enemy's guns, the ground fight. */
const HALO_OURS = new THREE.Color('#ffb040');
const HALO_THEIRS = new THREE.Color('#ff5a1e');
const HALO_TROOPS = new THREE.Color('#ff3a1a');
const HALO_ENEMY_TROOPS = new THREE.Color('#5aff3a');
const HALO_HOT = new THREE.Color('#d8ffd8');
/**
 * A flare burning lights the ground white under it by night as it falls: its strength and how far
 * its light reaches, metres (a magnesium flare lights a wide pool, even from well up).
 */
const FLARE_LIGHT = new THREE.Color('#fff2d8');
const FLARE_K = 0.38;
const FLARE_REACH = 60;
/** A 57 mm shell is one big round, so its tracer is fatter. */
const SHELL_SIZE = 0.003;
/**
 * Render layer of those glows and the muzzle flashes: the pilot's eye sees it, the zoomed
 * target camera does not (rounds passing its lens would fill the screen).
 */
export const EYE_LAYER = 1;
const tmp = new THREE.Vector3();
/** Puffs that make one smoke cloud: offset across, up and along (fractions of its size) and radius. */
const SMOKE_PUFFS: [number, number, number, number][] = [
  [0, 0.35, 0, 0.55], [-0.45, 0.25, 0.1, 0.42], [0.45, 0.3, -0.1, 0.45], [0.1, 0.3, 0.45, 0.4], [-0.1, 0.25, -0.45, 0.42],
  [0.25, 0.7, 0.2, 0.38], [-0.3, 0.65, -0.2, 0.36], [0.05, 0.95, 0, 0.3],
];

const DARK_BY_NIGHT = new Set<BlastKind>(['darts', 'dust', 'dud', 'chaff', 'flak', 'earth', 'pall']);
/**
 * The least radius of a shell's burst, per metre of distance, so a fire mission kilometres off
 * still shows: the fireball and the earth a pixel or two across, the pall it leaves a few. Past
 * 200 m it grows more slowly than distance (farLeast), so a farther one still looks smaller.
 */
const BLAST_MIN: Partial<Record<BlastKind, number>> = { darts: 0.01, flare: 0.004, smoke: 0.001, dust: 0.016, shell: 0.014, earth: 0.012, pall: 0.012, rocket: 0.028, hellfire: 0.03, flash: 0.012 };
/** Seconds a dust cloud takes to puff up to full size, and how much it spreads each second after. */
const DUST_PUFF = 0.6;
const DUST_SPREAD = 0.15;
/**
 * A rocket or Hellfire bursting, or a vehicle blowing up: seconds its fireball burns before it is
 * all smoke, and how much that smoke spreads each second as it hangs and drifts over the spot.
 */
const FIRE_FOR: Partial<Record<BlastKind, number>> = { rocket: 0.7, hellfire: 0.95, kill: 1.3 };
const HIT_SMOKE_SPREAD = 0.12;
/** Motor smoke: seconds a puff takes to spread to full width however long it hangs, then its spread a second. */
const SMOKE_GROW = 4;
const SMOKE_SPREAD = 0.08;
/**
 * Shell smoke that hangs: seconds it takes to billow up to full size however long it lasts, how
 * much it spreads each second after, and how fast it drifts up then, metres a second.
 */
const HANG: Partial<Record<BlastKind, [number, number, number]>> = { pall: [8, 0.04, 1.5], flak: [4, 0.06, 0.3] };
/** Warm dust and smoke on the infrared camera has cooled to nothing by this many seconds. */
const IR_COOL = 8;
/** What a strike into a river throws up instead of dust and earth: its column's height, metres. */
const SPLASH_OF: Partial<Record<BlastKind, number>> = { dust: 3, dud: 6, rocket: 10, hellfire: 14, shell: 26, kill: 12 };
/** Kinds that are earth or dust, not drawn where they fall in water (the splash stands in). */
const DRY_ONLY = new Set<BlastKind>(['dust', 'earth', 'dud', 'pall']);
/**
 * How the infrared camera sees each burst: fire white-hot, thrown-up earth and dust warm, and smoke
 * (motor smoke, a flak burst's) hot just behind what made it, then a faint cool haze as it hangs.
 */
const IR_HEAT: Partial<Record<BlastKind, 'hot' | 'warm' | 'smoke'>> = {
  spark: 'hot', rocket: 'hot', hellfire: 'hot', kill: 'hot', flash: 'hot', shell: 'hot', flare: 'hot',
  dust: 'warm', dud: 'warm', earth: 'warm', pall: 'warm', darts: 'warm',
  smoke: 'smoke', trail: 'smoke', flak: 'smoke',
};
const IR_WHITE = new THREE.Color('#f4fff4');
const IR_WARM = new THREE.Color('#7fa07f');
/** Smoke that has cooled, on the infrared camera: a dim grey-green haze, still seen against the sky. */
const IR_SMOKE = new THREE.Color('#3c5a42');
/** Seconds motor smoke stays hot behind the motor, and seconds it takes to cool to the haze. */
const IR_SMOKE_HOT = 0.3;
const IR_SMOKE_COOL = 2.5;
/** Smoke on the infrared camera, as a share of how thick it looks by eye. */
const IR_SMOKE_K = 0.7;
/** Kinds that do not burn when destroyed: troops. */
const NO_FIRE = new Set<UnitKind>(['infantry', 'gi']);
/** Fire in a wreck: its outer flames and the yellow heart, and as the infrared camera sees it. */
const FIRE_OUTER = new THREE.Color('#ff5a12');
const FIRE_CORE = new THREE.Color('#ffd25a');
const FIRE_HOT = new THREE.Color('#eaffea');
/** The least width of a flame per metre of distance, so a burning wreck far off is still a spark. */
const FIRE_MIN = 0.003;
/** The smoke from a wreck, by day and by night, and its foot lit by the fire under it at night. */
const SMOKE_DAY = new THREE.Color('#303030');
const SMOKE_HIGH = new THREE.Color('#5a5856');
const SMOKE_NIGHT = new THREE.Color('#0c0a0a');
const SMOKE_FIRELIT = new THREE.Color('#4a2410');
/**
 * A wreck's column of smoke: puffs in it, seconds each takes to climb, how high it climbs and how
 * wide it spreads up there (metres), and how far the wind carries it per metre a second of wind.
 */
const PLUME_PUFFS = 26;
/**
 * A fuel tanker's wreck burns as an oil fire: a roaring blaze on the tank, the spilled fuel burning
 * in a ring round it, black smoke climbing higher and spreading wider. Its fire's size, the spill's
 * reach, metres, how much bigger its smoke is, and the smoke's colour by day.
 */
const OIL_FIRE = 5;
const OIL_SPILL = 8;
const OIL_SMOKE = 1.5;
const SMOKE_OIL = new THREE.Color('#161412');
/**
 * An ammunition truck's load cooks off after it is hit: for about half a minute, pops at uneven
 * intervals and now and then a big blast, each flinging burning fragments out in arcs and lighting
 * the ground by night. One enemy supply truck in three carries ammunition (a look only: the sim
 * knows a supply truck). How long it goes on, the fireball's size, small and big, and its fragments.
 */
const COOK_OFF = 30;
const COOK_SMALL = 2.6;
const COOK_BIG = 7;
const COOK_SPARKS = 0.0045;
/**
 * A Hydra's motor lighting in the tube throws out a shower of sparks, burning bits of igniter and
 * propellant: most blown forward after the rocket, some out of the pod's back, slowing in the air
 * and falling away in under a second. Sparks per rocket, their drag (per second), the least width
 * of a streak per metre of distance, and how long a streak is per m/s (the eye's smear).
 */
const LAUNCH_SPARKS = 24;
const LAUNCH_DRAG = 2.5;
const LAUNCH_SPARK_MIN = 0.0016;
const LAUNCH_SPARK_SMEAR = 0.02;
/** A steady 0..1 from a number, so each spark flies the same way every frame. */
const rnd = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};
const carriesAmmo = (u: Unit) => u.kind === 'truck' && u.enemy && u.id % 3 === 2;
/** A wreck's smoke column: seconds a puff takes to climb, how high it goes and how wide it spreads, metres. */
const PLUME_RISE = 100;
const PLUME_HEIGHT = 220;
const PLUME_WIDTH = 35;
const PLUME_DRIFT = 28;
/** Shell holes smoulder: puffs each, seconds a puff climbs, how high, and how long the hole smokes. */
const SMOULDER_PUFFS = 4;
const SMOULDER_RISE = 14;
const SMOULDER_HEIGHT = 45;
const SMOULDER_LIFE = 90;
const SMOULDER = new THREE.Color('#5e5850');
const SMOULDER_NIGHT = new THREE.Color('#0e0c0b');
/** At most this many shell holes smoke at once (the oldest stop first). */
const MAX_CRATERS = 60;
/**
 * A helicopter falling on fire leaves a trail of smoke: a puff every few metres of its fall, each
 * hanging this many seconds, spreading to this radius, and at most this many in the sky at once.
 */
const TRAIL_STEP = 2.5;
const TRAIL_LIFE = 9;
const TRAIL_SPREAD = 7;
const MAX_TRAIL = 500;
const TRAIL_DARK = new THREE.Color('#262422');
/** How each burst lights the ground by night (groundFlash.ts): strength, radius in metres, seconds. */
const BLAST_LIGHT: Partial<Record<BlastKind, [number, number, number]>> = {
  shell: [1.3, 45, 0.6],
  kill: [1, 35, 0.8],
  rocket: [0.9, 30, 0.4],
  hellfire: [0.9, 28, 0.5],
  flash: [0.8, 25, 0.2],
  // each 30 mm round bursting: a small pool, a walked burst flickers along the ground
  hedp: [0.6, 18, 0.15],
};
/** Units whose turret turns to follow you, or to search where they were told to look. */
const TURRETS = new Set<UnitKind>(['zsu', 's60', 'sa9']);
/** How fast a turret slews, radians a second: onto you when tracking, and searching. */
const SLEW_TRACK = 2;
const SLEW_SEARCH = 0.8;
/** Searching, the guns look this high over the ground where they think you are, metres. */
const SEARCH_LOOK_UP = 60;

const BLAST_STYLE: Record<BlastKind, { color: string; end: string; from: number; to: number; rise: number; opacity: number }> = {
  // a flechette warhead's expelling charge: a small sharp grey puff in the air
  darts: { color: '#e8e4dc', end: '#9c988e', from: 0.8, to: 4, rise: 0.4, opacity: 0.75 },
  spark: { color: '#fff2a0', end: '#ffb040', from: 0.4, to: 1.2, rise: 0, opacity: 1 },
  dust: { color: '#a89068', end: '#c8b090', from: 1.5, to: 6, rise: 1.5, opacity: 0.8 },
  rocket: { color: '#ffd060', end: '#4a4640', from: 4, to: 15, rise: 4, opacity: 0.95 },
  hellfire: { color: '#ffe080', end: '#383838', from: 5, to: 18, rise: 5, opacity: 0.95 },
  kill: { color: '#ffb030', end: '#202020', from: 4, to: 16, rise: 10, opacity: 0.95 },
  // motor smoke, laid every few hundredths of a second so the puffs join into a thin line that
  // slowly spreads and thins out
  smoke: { color: '#f0f0f0', end: '#b8b8b8', from: 0.3, to: 2.6, rise: 0.8, opacity: 0.45 },
  // an enemy missile's motor smoke: thick and slow to clear, so you can see where it came from
  trail: { color: '#f4f4f4', end: '#a8a8a8', from: 0.5, to: 2.8, rise: 0.8, opacity: 0.55 },
  dud: { color: '#a89068', end: '#808080', from: 1, to: 3, rise: 0.5, opacity: 0.7 },
  // a 57 mm shell bursting: a hard flash, then black smoke that hangs where it went off
  flash: { color: '#ffffe0', end: '#ff9020', from: 3, to: 7, rise: 0, opacity: 1 },
  flak: { color: '#242220', end: '#4a4642', from: 3, to: 8, rise: 0.5, opacity: 0.9 },
  // an artillery shell bursting on the ground: a fountain of dark earth that settles to dust
  earth: { color: '#3a2e22', end: '#7c6e5a', from: 2, to: 14, rise: 10, opacity: 0.95 },
  // an artillery shell on the ground: a fireball, then a tall pall of dust and smoke over the spot
  shell: { color: '#fff4c0', end: '#ff5a10', from: 6, to: 18, rise: 6, opacity: 1 },
  pall: { color: '#4a423a', end: '#8a8478', from: 8, to: 30, rise: 26, opacity: 0.7 },
  flare: { color: '#ffffff', end: '#ffd060', from: 0.8, to: 0.5, rise: -14, opacity: 1 },
  chaff: { color: '#c8ccd0', end: '#9aa0a6', from: 2, to: 9, rise: -4, opacity: 0.35 },
  // a 30 mm round bursting: drawn by gunBursts.ts (seen on the infrared camera too), not here
  hedp: { color: '#fff4c8', end: '#ffd070', from: 1, to: 1, rise: 0, opacity: 0 },
};

class Pool<T extends THREE.Object3D> {
  private items: T[] = [];
  private used = 0;
  constructor(private parent: THREE.Object3D, private make: () => T) {}
  begin() {
    this.used = 0;
  }
  next(): T {
    let o = this.items[this.used];
    if (!o) {
      o = this.make();
      this.items.push(o);
      this.parent.add(o);
    }
    this.used++;
    o.visible = true;
    return o;
  }
  end() {
    for (let i = this.used; i < this.items.length; i++) this.items[i].visible = false;
  }
}

export class CombatView {
  readonly group = new THREE.Group();
  /** Smoke, dust and fire, hidden on the infrared camera. */
  private effects = new THREE.Group();
  /**
   * Bursts as the infrared camera sees them, drawn alongside the ones seen by eye and shown only in
   * the infrared look: the night-vision window and the target camera draw in it after the view by
   * eye, in the same frame, so they need a picture of their own.
   */
  private ir = new THREE.Group();
  private irBlasts: Pool<THREE.Mesh>;
  /** Wreck smoke, smouldering shell holes and falling helicopters' trails on the infrared camera. */
  private irBurning: Pool<THREE.Mesh>;
  /** Rocket smoke tails on the infrared camera. */
  private irRocketTails: Pool<THREE.Mesh>;
  private irRocketTailMat = new THREE.MeshBasicMaterial({ color: IR_SMOKE, transparent: true, opacity: 0.5, depthWrite: false, fog: false });
  /** The motor glows' materials and their colours by eye. */
  private motorMats: [THREE.MeshBasicMaterial, THREE.Color][] = [];
  private look: Look = 'day';

  /** Lighting the world view is drawn in (WorldView.setLook). */
  setLook(look: Look) {
    this.look = look;
    this.effects.visible = look !== 'flir';
    this.ir.visible = look === 'flir';
    this.headlights.group.visible = look === 'night';
    // wrecks burn by night, seen by eye and white-hot on the infrared camera
    this.fires.visible = look !== 'day';
    this.fireOuter.color.copy(look === 'flir' ? FIRE_HOT : FIRE_OUTER);
    // tracers burn hot: white on the infrared picture
    [HALO_OURS, HALO_THEIRS, HALO_TROOPS, HALO_ENEMY_TROOPS].forEach((c, i) => this.haloMats[i].color.copy(look === 'flir' ? HALO_HOT : c));
    this.fireCore.color.copy(look === 'flir' ? FIRE_HOT : FIRE_CORE);
    this.fallFireOuter.color.copy(look === 'flir' ? FIRE_HOT : FIRE_OUTER);
    this.fallFireCore.color.copy(look === 'flir' ? FIRE_HOT : FIRE_CORE);
    // rocket and missile motors burn white-hot on the infrared picture
    for (const [m, c] of this.motorMats) m.color.copy(look === 'flir' ? FIRE_HOT : c);
    this.groundFlash.mesh.visible = look === 'night';
  }
  /** Fires in the wrecks, by night: tongues of flame, the outer ones orange, the hearts yellow. */
  private fires = new THREE.Group();
  private fireOuter = new THREE.MeshBasicMaterial({ color: FIRE_OUTER, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  private fireCore = new THREE.MeshBasicMaterial({ color: FIRE_CORE, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private flamesOuter!: Pool<THREE.Mesh>;
  private flamesCore!: Pool<THREE.Mesh>;
  /** Combat time each unit was first seen wrecked, so its smoke climbs from then on. */
  private wreckedAt: number[] = [];
  /** The smoke trails of helicopters falling on fire: puffs where they were and when. */
  private trail: { x: number; y: number; z: number; at: number; seed: number }[] = [];
  /** Where each falling helicopter last left a puff, so the next ones fill the gap evenly. */
  private trailFrom = new Map<string, [number, number, number]>();
  /** The fire on a falling helicopter, by day and night. */
  private fallFireOuter = new THREE.MeshBasicMaterial({ color: FIRE_OUTER, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private fallFireCore = new THREE.MeshBasicMaterial({ color: FIRE_CORE, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private fallFire!: Pool<THREE.Mesh>;
  /** An ammunition truck's cook-off: its bursts to come, the fireballs and the burning fragments. */
  private cookOffs: { x: number; y: number; z: number; at: number; big: boolean; seed: number; heard?: boolean }[] = [];
  private cooked = new Set<number>();
  private cookFire!: Pool<THREE.Mesh>;
  /** Sounds this frame's cook-offs make, for the game to play (it empties the list). */
  readonly heard: CombatEvent[] = [];
  private cookSparks!: Pool<THREE.Mesh>;
  /** Rockets leaving the pods: where, which way and when, for their sparks. */
  private launches: { p: THREE.Vector3; dir: THREE.Vector3; heli: THREE.Vector3; at: number; seed: number }[] = [];
  private launchSparks!: Pool<THREE.Mesh>;
  /** Where shells landed this flight and when: they smoulder for a while. */
  private craters: { x: number; y: number; z: number; at: number; seed: number }[] = [];
  /** Water thrown up where strikes land in a river. */
  private splashes: Splashes;
  /** Our 30 mm rounds bursting where they strike: flash and fragments, by eye and on infrared. */
  private gunBursts = new GunBursts();
  private gunBurstsIr = new GunBursts();
  /** Bursts that fell in water: their dust and earth are not drawn. */
  private wet = new WeakSet<object>();
  private world?: World;
  /** Dust blown up by the rotors of helicopters low over the ground. */
  private wash: RotorWash;
  /** Your own helicopter this frame (WorldView.updateCamera sets it): its rotor raises dust too. */
  own: WashSource & { crashed?: boolean } | null = null;
  /** The ground lit by gunfire, by night. */
  private groundFlash: GroundFlashes;
  /** Rounds, missiles and the ground fight's shots already seen leave the gun (their flash is lit once). */
  private fired = new WeakSet<object>();
  /** Lamps on the vehicles that are driving, by night. */
  private headlights: Headlights;
  private unitMeshes: THREE.Group[] = [];
  private wrecked: boolean[] = [];
  /** Burnt-out wrecks from earlier flights (orbat.ts): scenery, built when the battle's list changes. */
  private oldWrecks: THREE.Group[] = [];
  private oldWrecksOf: Combat['wrecks'] = undefined;
  /** Where each turret points now (relative to the hull) and its guns' elevation, as they slew. */
  private aims: { az: number; el: number }[] = [];
  /** Combat time of the last sync, for the slewing. */
  private syncedAt = 0;
  /** Our wingman's Apache, when one flies with you. */
  private wingMesh: THREE.Group | null = null;
  /** The other player's Apache in co-op. */
  private mateMesh: THREE.Group | null = null;
  /** Our scout helicopter, when the mission has one. */
  private scoutMesh: THREE.Group | null = null;
  private tracers: Pool<THREE.Mesh>;
  private missiles: Pool<THREE.Mesh>;
  private blasts: Pool<THREE.Mesh>;
  private enemyTracers: Pool<THREE.Mesh>;
  private enemyGlow: Pool<THREE.Mesh>;
  private enemyMissiles: Pool<THREE.Mesh>;
  private burning: Pool<THREE.Mesh>;
  /** Smoke screens: drawn in every look, infrared too (they block the thermal sight as well). */
  private smoke: Pool<THREE.Mesh>;
  private flames: Pool<THREE.Mesh>;
  private hellfires: Pool<THREE.Group>;
  private hellGlow: Pool<THREE.Mesh>;
  /** The motor glow of each rocket in flight. */
  private rocketGlow: Pool<THREE.Mesh>;
  /** The smoke tail behind each rocket in flight. */
  private rocketTails: Pool<THREE.Mesh>;
  private rocketTailMat = new THREE.MeshBasicMaterial({ color: '#e6e6e0', transparent: true, opacity: 0.55, depthWrite: false });
  /** The ground fight's tracers (troops.ts): ours red, the enemy's green. */
  private groundTracers: Pool<THREE.Mesh>;
  /** By night: the glow round each tracer and the streak it leaves, by kind (HALO_*). */
  private halos: Pool<THREE.Mesh>;
  private haloMats = [HALO_OURS, HALO_THEIRS, HALO_TROOPS, HALO_ENEMY_TROOPS].map((color) => {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    m.userData.glow = true;
    return m;
  });
  private ourTracer = new THREE.MeshBasicMaterial({ color: '#ff4a2a' });
  private theirTracer = new THREE.MeshBasicMaterial({ color: '#7cff5a' });

  constructor(scene: THREE.Scene, world?: World) {
    scene.add(this.group);
    this.headlights = new Headlights(world);
    this.headlights.group.visible = false;
    this.group.add(this.headlights.group);
    this.wash = new RotorWash(this.effects, world);
    this.splashes = new Splashes(this.effects);
    this.effects.add(this.gunBursts.group);
    this.ir.add(this.gunBurstsIr.group);
    this.ir.visible = false;
    this.group.add(this.ir);
    this.world = world;
    this.groundFlash = new GroundFlashes(world);
    this.group.add(this.groundFlash.mesh);
    // a flame: a five-sided cone standing on its base
    const flameGeo = new THREE.ConeGeometry(0.5, 1, 5);
    flameGeo.translate(0, 0.5, 0);
    this.fireOuter.userData.glow = this.fireCore.userData.glow = true;
    this.fires.visible = false;
    this.group.add(this.fires);
    this.flamesOuter = new Pool(this.fires, () => new THREE.Mesh(flameGeo, this.fireOuter));
    this.flamesCore = new Pool(this.fires, () => new THREE.Mesh(flameGeo, this.fireCore));
    // a falling helicopter's fire: an orange ball with a yellow heart, seen by day too
    const ballGeo = new THREE.IcosahedronGeometry(1, 1);
    this.fallFireOuter.userData.glow = this.fallFireCore.userData.glow = true;
    let core = false;
    this.fallFire = new Pool(this.group, () => new THREE.Mesh(ballGeo, (core = !core) ? this.fallFireOuter : this.fallFireCore));
    let cookCore = false;
    this.cookFire = new Pool(this.group, () => new THREE.Mesh(ballGeo, (cookCore = !cookCore) ? this.fallFireOuter : this.fallFireCore));
    this.cookSparks = new Pool(this.group, () => new THREE.Mesh(ballGeo, this.fallFireCore));
    // a streak along its flight (stretched on z, which lookAt points the way it goes); white-yellow and orange
    let sparkCore = false;
    this.launchSparks = new Pool(this.group, () => new THREE.Mesh(ballGeo, (sparkCore = !sparkCore) ? this.fallFireCore : this.fallFireOuter));
    const tracerGeo = new THREE.BoxGeometry(0.25, 0.25, 7);
    this.group.add(this.effects);
    const tracerMat = new THREE.MeshBasicMaterial({ color: '#ffe680' });
    tracerMat.userData.glow = true;
    this.tracers = new Pool(this.group, () => new THREE.Mesh(tracerGeo, tracerMat));
    const missileGeo = new THREE.BoxGeometry(0.35, 0.35, 2);
    const missileMat = new THREE.MeshBasicMaterial({ color: '#f4f4f0' });
    this.missiles = new Pool(this.group, () => new THREE.Mesh(missileGeo, missileMat));
    // Hellfire: a body with cross fins, so its tumble off the rail shows
    const finGeo = new THREE.BoxGeometry(0.9, 0.06, 0.35);
    const hellMat = new THREE.MeshBasicMaterial({ color: '#d8dcd0' });
    const finMat = new THREE.MeshBasicMaterial({ color: '#8a9080' });
    const hellGeo = new THREE.BoxGeometry(0.3, 0.3, 1.7);
    this.hellfires = new Pool(this.group, () => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(hellGeo, hellMat));
      for (const [z, rot] of [[-0.65, 0], [-0.65, Math.PI / 2], [0.45, 0], [0.45, Math.PI / 2]]) {
        const f = new THREE.Mesh(finGeo, finMat);
        f.position.z = z;
        f.rotation.z = rot;
        g.add(f);
      }
      return g;
    });
    const enemyTracerMat = new THREE.MeshBasicMaterial({ color: '#ff7040' });
    enemyTracerMat.userData.glow = true;
    this.enemyTracers = new Pool(this.group, () => new THREE.Mesh(tracerGeo, enemyTracerMat));
    const enemyGlowGeo = new THREE.IcosahedronGeometry(1, 0);
    this.enemyGlow = new Pool(this.group, () => {
      const m = new THREE.Mesh(enemyGlowGeo, enemyTracerMat);
      m.layers.set(EYE_LAYER);
      return m;
    });
    this.enemyMissiles = new Pool(this.group, () => new THREE.Mesh(missileGeo, missileMat));
    const blastGeo = new THREE.IcosahedronGeometry(1, 0);
    const glowing = (p: THREE.MeshBasicMaterialParameters) => {
      const m = new THREE.MeshBasicMaterial(p);
      m.userData.glow = true;
      this.motorMats.push([m, m.color.clone()]);
      return () => new THREE.Mesh(blastGeo, m);
    };
    this.blasts = new Pool(this.effects, () => {
      const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
      m.userData.glow = true;
      return new THREE.Mesh(blastGeo, m);
    });
    this.irBlasts = new Pool(this.ir, () => {
      const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false });
      m.userData.glow = true;
      return new THREE.Mesh(blastGeo, m);
    });
    this.flames = new Pool(this.group, glowing({ color: '#fff4c0' }));
    this.hellGlow = new Pool(this.group, glowing({ color: '#ffd84a' }));
    this.rocketGlow = new Pool(this.group, glowing({ color: '#ffc040' }));
    // a cone, its base at the motor and its point the tail's far end (along -z, behind lookAt)
    const tailGeo = new THREE.ConeGeometry(1, 1, 6).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    this.rocketTails = new Pool(this.effects, () => new THREE.Mesh(tailGeo, this.rocketTailMat));
    this.irRocketTailMat.userData.glow = true;
    this.irRocketTails = new Pool(this.ir, () => new THREE.Mesh(tailGeo, this.irRocketTailMat));
    this.smoke = new Pool(this.group, () => new THREE.Mesh(blastGeo, new THREE.MeshBasicMaterial({ color: '#b4b4ac', transparent: true, depthWrite: false })));
    this.ourTracer.userData.glow = this.theirTracer.userData.glow = true;
    this.halos = new Pool(this.group, () => {
      const m = new THREE.Mesh(enemyGlowGeo, this.haloMats[0]);
      // not on the zoomed target camera, where a round passing the lens would fill the screen
      m.layers.set(EYE_LAYER);
      return m;
    });
    const groundGeo = new THREE.BoxGeometry(1, 1, 1);
    this.groundTracers = new Pool(this.group, () => new THREE.Mesh(groundGeo, this.ourTracer));
    this.burning = new Pool(this.effects, () => {
      const m = new THREE.MeshBasicMaterial({ color: '#303030', transparent: true, opacity: 0.45, depthWrite: false });
      m.userData.glow = true;
      return new THREE.Mesh(blastGeo, m);
    });
    this.irBurning = new Pool(this.ir, () => {
      const m = new THREE.MeshBasicMaterial({ color: IR_SMOKE, transparent: true, depthWrite: false, fog: false });
      m.userData.glow = true;
      return new THREE.Mesh(blastGeo, m);
    });
  }

  private syncScout(c: Combat) {
    const s = c.team?.scout;
    if (!s) {
      if (this.scoutMesh) this.scoutMesh.visible = false;
      return;
    }
    if (!this.scoutMesh) {
      this.scoutMesh = scoutModel();
      this.group.add(this.scoutMesh);
    }
    const m = this.scoutMesh;
    m.visible = s.mode !== 'wreck';
    m.position.set(s.x, s.y, s.z);
    const moving = s.mode === 'transit' || s.mode === 'evade';
    m.rotation.set(moving ? -0.12 : 0, -s.heading, s.mode === 'down' ? 0.5 : 0, 'YXZ');
    spinRotors(m, c.time);
  }

  private syncWing(c: Combat) {
    const w = c.wing;
    if (!w) {
      if (this.wingMesh) this.wingMesh.visible = false;
      return;
    }
    if (!this.wingMesh) {
      this.wingMesh = apacheModel();
      this.group.add(this.wingMesh);
    }
    const m = this.wingMesh;
    m.visible = true;
    m.position.set(w.x, w.y, w.z);
    // nose down with speed, tumbling when it goes down, flat and dark as a wreck
    const pitch = w.mode === 'down' ? -0.35 : -Math.min(0.2, w.speed / 300);
    m.rotation.set(pitch, -w.heading, w.mode === 'down' ? 0.5 : w.mode === 'wreck' ? 0.3 : 0, 'YXZ');
    const rotor = m.getObjectByName('rotor');
    if (rotor) rotor.visible = w.mode !== 'wreck';
    spinRotors(m, c.time + 0.37);
    if (w.mode === 'wreck' && !m.userData.wrecked) {
      m.userData.wrecked = true;
      m.traverse((o) => {
        if (o instanceof THREE.Mesh && !inRotor(o)) o.material = paint(WRECK, false);
      });
    }
    if (w.mode !== 'wreck' && m.userData.wrecked) {
      // a new flight: a fresh model
      this.group.remove(m);
      this.wingMesh = null;
    }
  }

  /** Co-op: the other player's Apache, where their last report puts it. */
  private syncMate(c: Combat) {
    const mate = c.coop?.mates[0];
    if (!mate || mate.age >= MATE_TIMEOUT) {
      if (this.mateMesh) this.mateMesh.visible = false;
      return;
    }
    const kind = mate.h.frame === 'kiowa' ? 'kiowa' : 'apache';
    if (this.mateMesh && this.mateMesh.userData.kind !== kind) {
      this.group.remove(this.mateMesh);
      this.mateMesh = null;
    }
    if (!this.mateMesh) {
      // a Kiowa in the other seat looks like our AI scout: the same helicopter
      this.mateMesh = kind === 'kiowa' ? scoutModel() : apacheModel();
      this.mateMesh.userData.kind = kind;
      this.group.add(this.mateMesh);
    }
    const m = this.mateMesh;
    const h = mate.h;
    m.visible = true;
    m.position.set(h.x, h.y, h.z);
    m.rotation.set(h.pitch, -h.heading, -h.roll, 'YXZ');
    const rotor = m.getObjectByName('rotor');
    if (rotor) rotor.visible = mate.rotor > 0.05 && !h.crashed;
    spinRotors(m, c.time + 0.71);
  }

  /** The model drawn for unit `i`, for the target camera to frame. */
  unitObject(i: number): THREE.Object3D | undefined {
    return this.unitMeshes[i];
  }

  /** The burnt-out wrecks left from earlier flights: dark shapes, no smoke. */
  private setOldWrecks(list: Combat['wrecks']) {
    for (const m of this.oldWrecks) this.group.remove(m);
    this.oldWrecksOf = list;
    this.oldWrecks = (list ?? []).map((w) => {
      const g = unitModel(w.kind);
      g.position.set(w.x, w.y, w.z);
      g.rotation.y = -w.heading;
      wreckify(g, w);
      this.group.add(g);
      return g;
    });
  }

  /** Replace all unit models (new flight). */
  setUnits(units: Unit[]) {
    for (const m of this.unitMeshes) this.group.remove(m);
    this.unitMeshes = units.map((u) => {
      const g = unitModel(u.kind, drawsTanker(u));
      g.position.set(u.x, u.y, u.z);
      g.rotation.y = -u.heading;
      this.group.add(g);
      return g;
    });
    this.wrecked = units.map(() => false);
    this.aims = [];
    this.headlights.reset(units);
    this.groundFlash.clear();
    this.wreckedAt = [];
    this.craters = [];
    this.trail = [];
    this.trailFrom.clear();
    this.wash.clear();
    this.splashes.clear();
    this.cookOffs = [];
    this.cooked.clear();
    this.launches = [];
    this.heard.length = 0;
    this.gunBursts.clear();
    this.gunBurstsIr.clear();
  }

  /** `eye` is the camera position: motor glows are sized to stay a pixel or two across. */
  sync(c: Combat, eye: THREE.Vector3) {
    // co-op: the other pilot's shots, missiles and bursts, and the enemy fire at them, drawn with ours
    const gh = c.coop?.ghosts;
    const both = <T,>(mine: T[], theirs: T[] | undefined): T[] => (theirs?.length ? mine.concat(theirs) : mine);
    // a gun's firing, as our enemy runs it or, for a co-op guest, as the host's does
    const remote = c.coop?.role === 'guest' ? c.coop : null;
    const streaming = (i: number) => (c.threats[i]?.stream ?? 0) > 0 || ((remote?.guns.get(i) ?? 0) & 1) !== 0;
    const bursting = (i: number) => (c.threats[i]?.burst ?? 0) > 0 || ((remote?.guns.get(i) ?? 0) & 2) !== 0;
    const shotAt = (i: number) => Math.max(c.threats[i]?.shotAt ?? -99, remote?.gunShotAt.get(i) ?? -99);
    const glow = (x: number, y: number, z: number) => Math.max(GLOW_MIN, farLeast(eye.distanceTo(tmp.set(x, y, z)), GLOW_SIZE));
    const dt = clamp(c.time - this.syncedAt, 0, 0.1);
    this.syncedAt = c.time;
    if (c.wrecks !== this.oldWrecksOf) this.setOldWrecks(c.wrecks);
    this.syncScout(c);
    this.syncWing(c);
    this.syncMate(c);
    this.headlights.update(c, this.look === 'night');
    const night = this.look === 'night';
    const gf = this.groundFlash;
    // a shot first seen this frame left its gun since the last one: its flash lights the ground
    const fresh = (o: object) => !this.fired.has(o) && !!this.fired.add(o);
    for (const r of both(c.rounds, gh?.rounds)) {
      // our chain gun (and the wingman's): back along its flight to about where it left the gun
      if (fresh(r) && night) gf.flash(r.p[0] - r.v[0] * dt * 0.5, r.p[1] - r.v[1] * dt * 0.5, r.p[2] - r.v[2] * dt * 0.5, 0.35, 16, c.time, 0.05);
    }
    for (const ms of both<{ p: number[] }>(c.missiles, gh?.missiles)) {
      if (!fresh(ms)) continue;
      if (night) gf.flash(ms.p[0], ms.p[1], ms.p[2], 0.9, 30, c.time, 0.35);
      // a rocket just off our pods (or the wingman's): its sparks, from the tube it left
      // (the other pilot's are rebuilt each message, never new to this, so they throw none)
      const r = ms as (typeof c.missiles)[number];
      if (r.kind !== 'rocket' || !c.missiles.includes(r) || r.travelled > 120) continue;
      const v = new THREE.Vector3(r.v[0], r.v[1], r.v[2]);
      const dir = v.clone().normalize();
      this.launches.push({
        p: new THREE.Vector3(r.p[0], r.p[1], r.p[2]).addScaledVector(dir, -r.travelled),
        dir,
        heli: v.addScaledVector(dir, -ROCKET_SPEED),
        at: c.time - (r.age ?? 0),
        seed: Math.random() * 1000,
      });
    }
    for (const ms of both<{ p: number[] }>(c.enemyMissiles, gh?.enemyMissiles)) if (fresh(ms) && night) gf.flash(ms.p[0], ms.p[1], ms.p[2], 0.9, 30, c.time, 0.35);
    for (const sh of c.troops.shots) {
      if (fresh(sh) && night) gf.flash(sh.p[0], sh.p[1], sh.p[2], sh.big ? 0.7 : 0.18, sh.big ? 24 : 8, c.time, sh.big ? 0.15 : 0.06);
    }
    c.units.forEach((u, i) => {
      const m = this.unitMeshes[i];
      // ground units drive to cover and back when their group is hit (react.ts)
      if (!u.air && u.alive) {
        m.position.set(u.x, u.y, u.z);
        m.rotation.y = -u.heading;
      }
      if (u.air) {
        m.position.set(u.x, u.y, u.z);
        // nose down when attacking, tumbling when hit
        m.rotation.set(u.air.falling ? -0.35 : u.air.mode === 'wait' ? 0 : -0.12, -u.heading, u.air.falling ? 0.4 : 0, 'YXZ');
        const rotor = m.getObjectByName('rotor');
        if (rotor) rotor.visible = u.alive || u.air.falling;
        spinRotors(m, c.time + i * 0.13);
      }
      // a gun swings round and raises its barrels as it follows you; told where to look (a
      // post's grid, where a shot came from) it turns that way and searches the sky over it
      if (TURRETS.has(u.kind) && u.alive) {
        const tracking = (c.threats[i]?.track ?? 0) > 0.5;
        const look = tracking ? null : searchPoint(c, u);
        const turret = m.getObjectByName('turret');
        const cradle = m.getObjectByName('cradle');
        if (turret && (tracking || look)) {
          const [tx, ty, tz] = look ? [look[0], look[1] + SEARCH_LOOK_UP, look[2]] : [eye.x, eye.y, eye.z];
          const dx = tx - u.x, dz = tz - u.z;
          const aim = (this.aims[i] ??= { az: turret.rotation.y, el: cradle?.rotation.x ?? 0 });
          const slew = tracking ? SLEW_TRACK : SLEW_SEARCH;
          aim.az += clamp(wrapPi(u.heading - Math.atan2(dx, -dz) - aim.az), -slew * dt, slew * dt);
          aim.el = approach(aim.el, Math.max(0.05, Math.atan2(ty - u.y - (cradle?.position.y ?? 0), Math.hypot(dx, dz))), slew * 0.5, dt);
          turret.rotation.y = aim.az;
          if (cradle) cradle.rotation.x = aim.el;
        }
      }
      // muzzle flashes: the four-barrel 23 mm flickers on every frame of a burst, round after
      // round from one barrel or another; the 57 mm flares once as each shell leaves
      const flashes = flashesOf(m);
      if (flashes.length) {
        const st = c.threats[i];
        const since = c.time - shotAt(i);
        const firing = u.alive && !!st && (streaming(i) || bursting(i));
        const shell = u.alive && since >= 0 && since < 0.08;
        for (const f of flashes) {
          if (u.kind === 's60') lightFlash(f, shell, 1 - since * 6);
          else lightFlash(f, firing && Math.random() < 0.55);
        }
        // the flash lights the ground round the gun: once and big for each 57 mm shell, flickering through a 23 mm burst
        if (night && flashes.some((f) => f.visible)) {
          if (u.kind === 's60') gf.flash(u.x, u.y + 2, u.z, 0.9 * (1 - since * 6), 28, c.time);
          else gf.flash(u.x, u.y + 2, u.z, 0.3 + 0.25 * Math.random(), 20, c.time);
        }
      }
      if (!u.alive && !this.wrecked[i] && !u.air?.falling) {
        wreckify(this.unitMeshes[i], u);
        this.wrecked[i] = true;
      }
    });

    const look = new THREE.Vector3();
    this.tracers.begin();
    for (const r of both(c.rounds, gh?.rounds)) {
      const m = this.tracers.next();
      m.position.set(r.p[0], r.p[1], r.p[2]);
      m.lookAt(look.set(r.p[0] + r.v[0], r.p[1] + r.v[1], r.p[2] + r.v[2]));
    }
    this.tracers.end();

    this.enemyTracers.begin();
    this.enemyGlow.begin();
    for (const r of both(c.enemyRounds, gh?.enemyRounds)) {
      if (r.dark) continue;
      // the burning tracer: still a point of light far off and coming straight at you
      const streak = this.enemyGlow.next();
      streak.position.set(r.p[0], r.p[1], r.p[2]);
      const thick = Math.min(TRACER_MAX, Math.max(TRACER_MIN, farLeast(eye.distanceTo(streak.position), TRACER_SIZE)));
      streak.lookAt(look.set(r.p[0] + r.v[0], r.p[1] + r.v[1], r.p[2] + r.v[2]));
      streak.scale.set(thick, thick, Math.max(thick, TRACER_HALF));
      const m = this.enemyTracers.next();
      m.position.set(r.p[0], r.p[1], r.p[2]);
      m.lookAt(look.set(r.p[0] + r.v[0], r.p[1] + r.v[1], r.p[2] + r.v[2]));
    }
    // muzzle flash flickering on a gun in a long burst, to show where the stream comes from
    const muzzle = new THREE.Vector3();
    const muzzleOf = (i: number, u: Unit, up: number) => {
      const f = flashesOf(this.unitMeshes[i])[0];
      return f ? f.getWorldPosition(muzzle) : muzzle.set(u.x, u.y + up, u.z);
    };
    c.units.forEach((u, i) => {
      if (!u.alive || !streaming(i)) return;
      if (eye.distanceTo(muzzleOf(i, u, 3.2)) < GLOW_FROM) return;
      const flash = this.enemyGlow.next();
      flash.position.copy(muzzle);
      flash.scale.setScalar(Math.min(TRACER_MAX, Math.max(0.6, farLeast(eye.distanceTo(flash.position), TRACER_SIZE))) * (1 + 0.35 * Math.sin(c.time * 70)));
    });
    // 57 mm shells: one bright tracer each, and a big flash at the gun as it leaves
    for (const sh of both(c.shells, gh?.shells)) {
      const dot = this.enemyGlow.next();
      dot.position.set(sh.p[0], sh.p[1], sh.p[2]);
      dot.scale.setScalar(Math.min(2.4, Math.max(0.3, farLeast(eye.distanceTo(dot.position), SHELL_SIZE))));
    }
    c.units.forEach((u, i) => {
      const since = c.time - shotAt(i);
      if (!u.alive || since < 0 || since > 0.18) return;
      if (eye.distanceTo(muzzleOf(i, u, 5)) < GLOW_FROM * 2) return;
      const flash = this.enemyGlow.next();
      flash.position.copy(muzzle);
      flash.scale.setScalar(Math.min(9, Math.max(2, farLeast(eye.distanceTo(flash.position), SHELL_SIZE * 2.4))) * (1 - since * 3));
    });
    this.enemyTracers.end();
    this.enemyGlow.end();

    // the ground fight (troops.ts): a streak for each round, thicker far off so it still shows
    this.groundTracers.begin();
    for (const s of c.troops.shots) {
      const m = this.groundTracers.next();
      m.material = s.ours ? this.ourTracer : this.theirTracer;
      m.position.set(s.p[0], s.p[1], s.p[2]);
      m.lookAt(look.set(s.p[0] + s.v[0], s.p[1] + s.v[1], s.p[2] + s.v[2]));
      const thick = Math.min(TRACER_MAX, Math.max(TRACER_MIN, farLeast(eye.distanceTo(m.position), TRACER_SIZE))) * (s.big ? 1.6 : 1);
      m.scale.set(thick, thick, s.big ? 20 : 12);
    }
    this.groundTracers.end();

    // by night every tracer glows, a point of light with a streak of light behind it
    this.halos.begin();
    if (this.look !== 'day') {
      const dir = new THREE.Vector3();
      const halo = (p: ArrayLike<number>, v: ArrayLike<number>, kind: number, big = 1) => {
        const at = tmp.set(p[0], p[1], p[2]);
        const d = eye.distanceTo(at);
        const thick = clamp(farLeast(d, HALO_SIZE), HALO_MIN, HALO_MAX) * big;
        const speed = Math.hypot(v[0], v[1], v[2]);
        // the streak trails behind it, never back as far as the eye (a round just fired from under you)
        const tail = Math.min(speed * HALO_STREAK, HALO_STREAK_MAX, d * 0.5);
        dir.set(v[0], v[1], v[2]).divideScalar(Math.max(speed, 1e-6));
        const m = this.halos.next();
        m.material = this.haloMats[kind];
        m.position.copy(at).addScaledVector(dir, -tail / 2);
        m.lookAt(at);
        m.scale.set(thick, thick, Math.max(thick, tail / 2));
      };
      for (const r of both(c.rounds, gh?.rounds)) halo(r.p, r.v, 0);
      for (const r of both(c.enemyRounds, gh?.enemyRounds)) if (!r.dark) halo(r.p, r.v, 1);
      for (const sh of both(c.shells, gh?.shells)) halo(sh.p, sh.v, 1, 2);
      for (const s of c.troops.shots) halo(s.p, s.v, s.ours ? 2 : 3, s.big ? 1.6 : 1);
    }
    this.halos.end();

    this.enemyMissiles.begin();
    this.flames.begin();
    for (const ms of both<{ p: number[]; v: number[] }>(c.enemyMissiles, gh?.enemyMissiles)) {
      const m = this.enemyMissiles.next();
      m.position.set(ms.p[0], ms.p[1], ms.p[2]);
      m.lookAt(look.set(ms.p[0] + ms.v[0], ms.p[1] + ms.v[1], ms.p[2] + ms.v[2]));
      // the motor's flame, bright enough to pick out against the ground
      const f = this.flames.next();
      f.scale.setScalar(glow(ms.p[0], ms.p[1], ms.p[2]) * (1 + 0.3 * Math.sin(c.time * 60 + ms.p[0])));
      f.position.set(ms.p[0], ms.p[1], ms.p[2]);
    }
    this.enemyMissiles.end();

    this.missiles.begin();
    this.hellfires.begin();
    this.hellGlow.begin();
    this.rocketTails.begin();
    this.irRocketTails.begin();
    this.rocketGlow.begin();
    this.rocketTailMat.color.set(night ? SMOKE_MOONLIT : '#e6e6e0');
    this.rocketTailMat.opacity = night ? 0.55 * SMOKE_NIGHT_FADE : 0.55;
    for (const ms of both(c.missiles, gh?.missiles)) {
      const m = ms.kind === 'hellfire' ? this.hellfires.next() : this.missiles.next();
      m.position.set(ms.p[0], ms.p[1], ms.p[2]);
      m.lookAt(look.set(ms.p[0] + ms.v[0], ms.p[1] + ms.v[1], ms.p[2] + ms.v[2]));
      if (ms.kind === 'rocket') {
        // its smoke tail, short off the rail and growing to full length (the other pilot's: full)
        const t = this.rocketTails.next();
        const w = Math.max(ROCKET_TAIL_WIDTH, farLeast(eye.distanceTo(tmp.set(ms.p[0], ms.p[1], ms.p[2])), ROCKET_TAIL_MIN));
        t.position.copy(m.position);
        t.quaternion.copy(m.quaternion);
        t.scale.set(w, w, Math.min(ROCKET_TAIL, ms.travelled || ROCKET_TAIL));
        // the same tail on the infrared camera, warm from the motor
        if (this.look !== 'day') {
          const it = this.irRocketTails.next();
          it.position.copy(t.position);
          it.quaternion.copy(t.quaternion);
          it.scale.copy(t.scale);
        }
        // and the motor burning at its tail, a flickering spark you follow out by night
        const f = this.rocketGlow.next();
        f.scale.setScalar(ROCKET_GLOW * glow(ms.p[0], ms.p[1], ms.p[2]) * (1 + 0.3 * Math.sin(c.time * 70 + ms.p[0])));
        f.position.set(ms.p[0] - ms.v[0] * 0.002, ms.p[1] - ms.v[1] * 0.002, ms.p[2] - ms.v[2] * 0.002);
      }
      if (ms.kind === 'hellfire') {
        // the motor's glow, the big yellow light you follow along the arc
        const f = this.hellGlow.next();
        f.scale.setScalar(glow(ms.p[0], ms.p[1], ms.p[2]) * (1 + 0.25 * Math.sin(c.time * 50 + ms.p[2])));
        f.position.set(ms.p[0] - ms.v[0] * 0.004, ms.p[1] - ms.v[1] * 0.004, ms.p[2] - ms.v[2] * 0.004);
      }
    }
    this.missiles.end();
    this.hellfires.end();
    this.hellGlow.end();
    this.rocketTails.end();
    this.irRocketTails.end();
    this.rocketGlow.end();
    this.flames.end();

    this.blasts.begin();
    this.irBlasts.begin();
    const col = new THREE.Color();
    const end = new THREE.Color();
    for (const b of both(c.blasts, gh?.blasts)) {
      const s = BLAST_STYLE[b.kind];
      const t = b.age / b.life;
      const m = this.blasts.next();
      let size = s.from + (s.to - s.from) * Math.sqrt(t);
      // motor smoke spreads to full width in a few seconds however long it hangs, then slowly on
      if (b.kind === 'smoke') size = (s.from + (s.to - s.from) * Math.sqrt(Math.min(1, b.age / SMOKE_GROW))) * (1 + SMOKE_SPREAD * Math.max(0, b.age - SMOKE_GROW));
      // a shell's smoke billows up as it always did, then hangs, spreading and drifting up
      const hang = HANG[b.kind];
      const grown = hang ? Math.min(1, b.age / hang[0]) : t;
      if (hang) size = (s.from + (s.to - s.from) * Math.sqrt(grown)) * (1 + hang[1] * Math.max(0, b.age - hang[0]));
      // dust puffs up in the first moments however long it hangs, then spreads slowly as it drifts
      if (b.kind === 'dust') size = (s.from + (s.to - s.from) * Math.sqrt(Math.min(1, b.age / DUST_PUFF))) * (1 + DUST_SPREAD * b.age);
      // a rocket's or Hellfire's burst: the fireball swells as it burns, then its smoke hangs and spreads
      const fireFor = FIRE_FOR[b.kind];
      const burnt = fireFor ? Math.min(1, b.age / fireFor) : Math.min(1, t * 1.6);
      if (fireFor) size = (s.from + (s.to - s.from) * Math.sqrt(burnt)) * (1 + HIT_SMOKE_SPREAD * Math.max(0, b.age - fireFor));
      const least = BLAST_MIN[b.kind];
      if (least) {
        const d = eye.distanceTo(tmp.set(b.p[0], b.p[1], b.p[2]));
        // past 200 m the least size grows more slowly than distance, so a farther one still looks smaller
        size = Math.max(size, farLeast(d, least) * (1 - t * 0.5));
      }
      m.scale.setScalar(size);
      // the fireball shows over the earth it throws up (none of them hide what is drawn after)
      m.renderOrder = b.kind === 'shell' || b.kind === 'flash' ? 1 : 0;
      // a burst lights the ground round it by night, once as it goes off
      const light = BLAST_LIGHT[b.kind];
      const isNew = fresh(b);
      // into a river: water thrown up, no dust or earth
      if (isNew && this.world && (SPLASH_OF[b.kind] !== undefined || DRY_ONLY.has(b.kind)) && onWater(this.world, b.p[0], b.p[2])) {
        this.wet.add(b);
        const h = SPLASH_OF[b.kind];
        if (h) this.splashes.add(b.p[0], terrainHeight(this.world, b.p[0], b.p[2]), b.p[2], h, c.time - b.age);
      }
      if (DRY_ONLY.has(b.kind) && this.wet.has(b)) m.visible = false;
      if (b.kind === 'hedp') {
        m.visible = false;
        if (isNew) {
          // a round that struck a vehicle leaves a spark blast at the very same point
          const metal = c.blasts.some((o) => o.kind === 'spark' && o.p[0] === b.p[0] && o.p[1] === b.p[1] && o.p[2] === b.p[2]);
          this.gunBursts.add(b.p[0], b.p[1], b.p[2], c.time - b.age, metal);
          this.gunBurstsIr.add(b.p[0], b.p[1], b.p[2], c.time - b.age, metal);
        }
      }
      if (light && isNew && night) gf.flash(b.p[0], b.p[1], b.p[2], light[0], light[1], c.time, light[2]);
      // the shell hole smoulders after the burst is gone
      if (isNew && b.kind === 'shell' && !this.wet.has(b)) {
        if (this.craters.length >= MAX_CRATERS) this.craters.shift();
        this.craters.push({ x: b.p[0], y: b.p[1] - 2, z: b.p[2], at: c.time - b.age, seed: Math.abs(b.p[0] * 0.13 + b.p[2] * 0.07) % 1 });
      }
      m.position.set(b.p[0], b.p[1] + s.rise * grown + (hang ? hang[2] * Math.max(0, b.age - hang[0]) : 0) + size * 0.4, b.p[2]);
      // a flare lights the ground under it all the while it burns, flickering, dying as it burns out
      if (b.kind === 'flare' && night) {
        const flick = 0.8 + 0.2 * Math.sin(c.time * 31 + b.p[0]) * Math.sin(c.time * 17 + b.p[2]);
        gf.flash(m.position.x, m.position.y, m.position.z, FLARE_K * flick * (1 - t * t), FLARE_REACH, c.time, 0, FLARE_LIGHT);
      }
      m.rotation.set(b.p[0], b.p[2], t);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.copy(col.set(s.color).lerp(end.set(s.end), burnt));
      // by night only fire shows; smoke and dust are faint shapes in the moonlight
      if (this.look === 'night' && DARK_BY_NIGHT.has(b.kind)) mat.color.multiplyScalar(0.05);
      if (this.look === 'night' && fireFor) mat.color.multiplyScalar(1 - 0.9 * burnt);
      mat.opacity = s.opacity * (b.kind === 'dust' ? (1 - t) ** 1.2 : fireFor ? 1 - t ** 1.5 : 1 - t * t);
      // motor smoke by night, ours and the enemy's: a faint moonlit line, lit warm just behind the motor
      if (night && (b.kind === 'smoke' || b.kind === 'trail')) {
        mat.color.copy(SMOKE_MOONLIT).lerp(SMOKE_MOTORLIT, Math.max(0, 1 - b.age / SMOKE_MOTORLIT_FOR));
        mat.opacity *= SMOKE_NIGHT_FADE;
      }
      // the same burst on the infrared camera (only by night, when it is used): fire white-hot,
      // the earth and dust it throws up warm for a while, smoke hot behind the motor then a dim
      // haze as it cools; chaff is cold and not seen
      const heat = IR_HEAT[b.kind];
      if (this.look !== 'day' && heat && m.visible) {
        const hm = this.irBlasts.next();
        hm.position.copy(m.position);
        hm.rotation.copy(m.rotation);
        hm.scale.copy(m.scale);
        hm.renderOrder = m.renderOrder;
        const hmat = hm.material as THREE.MeshBasicMaterial;
        if (fireFor) {
          // white-hot while it burns, then its smoke a warm haze, cooling as it hangs
          hmat.color.copy(IR_WHITE).lerp(IR_WARM, burnt);
          hmat.opacity = s.opacity * (1 - t) ** 2;
        } else if (heat === 'smoke') {
          // white-hot right behind the motor, warm a moment, then the cooled haze that hangs
          if (b.age < IR_SMOKE_HOT) hmat.color.copy(IR_WHITE).lerp(IR_WARM, b.age / IR_SMOKE_HOT);
          else hmat.color.copy(IR_WARM).lerp(IR_SMOKE, Math.min(1, (b.age - IR_SMOKE_HOT) / IR_SMOKE_COOL));
          hmat.opacity = s.opacity * IR_SMOKE_K * (1 - t * t);
        } else if (heat === 'hot') {
          hmat.color.copy(IR_WHITE).lerp(IR_WARM, Math.min(1, t * 1.4));
          hmat.opacity = s.opacity * (1 - t * t);
        } else {
          hmat.color.copy(IR_WARM);
          hmat.opacity = 0.55 * (1 - Math.max(t, Math.min(1, b.age / IR_COOL))) ** 1.5;
        }
      }
    }
    this.blasts.end();
    this.irBlasts.end();
    this.splashes.update(this.look, c.time, eye);
    this.gunBursts.update(this.look === 'flir' ? 'night' : this.look, c.time, eye);
    if (this.look !== 'day') this.gunBurstsIr.update('flir', c.time, eye);
    else this.gunBurstsIr.clear();

    // wrecks keep smoking: a tall column from each, leaning and spreading with the wind, a
    // landmark from kilometres off; it climbs from the moment the vehicle is hit
    this.burning.begin();
    this.irBurning.begin();
    const ir = this.look !== 'day';
    /**
     * The same puff on the infrared camera: hot where it leaves the fire (heat 1), cooling to the
     * dim haze as it climbs, never thicker than it looks by eye.
     */
    const irPuff = (m: THREE.Mesh, heat: number, opacity: number) => {
      const h = this.irBurning.next();
      h.position.copy(m.position);
      h.rotation.copy(m.rotation);
      h.scale.copy(m.scale);
      const mat = h.material as THREE.MeshBasicMaterial;
      mat.color.copy(IR_SMOKE).lerp(IR_WARM, Math.min(1, heat));
      if (heat > 1) mat.color.lerp(IR_WHITE, Math.min(1, heat - 1));
      mat.opacity = opacity * IR_SMOKE_K;
    };
    const [windX, windZ] = c.react.wind;
    // in a calm the smoke still leans a little, as the air drifts
    const calm = Math.hypot(windX, windZ) < 0.5;
    const driftX = (calm ? 0.4 : windX) * PLUME_DRIFT, driftZ = (calm ? -0.3 : windZ) * PLUME_DRIFT;
    const puffColour = (m: THREE.Mesh, t: number, day: THREE.Color, high: THREE.Color | null, nightCol: THREE.Color, lit: boolean) => {
      const mat = m.material as THREE.MeshBasicMaterial;
      if (this.look === 'day') {
        mat.color.copy(day);
        if (high) mat.color.lerp(high, t);
      } else {
        // by night a dark shape against the sky, its foot glowing over the fire
        mat.color.copy(nightCol);
        if (lit) mat.color.lerp(SMOKE_FIRELIT, Math.max(0, 1 - t * 6));
      }
      return mat;
    };
    const plume = (x: number, y: number, z: number, size: number, since: number, seed: number, big = 1, day = SMOKE_DAY) => {
      for (let k = 0; k < PLUME_PUFFS; k++) {
        const t = (since / PLUME_RISE + k / PLUME_PUFFS + seed * 0.37) % 1;
        // not yet climbed this far: it left the wreck after it was hit
        if (t * PLUME_RISE > since) continue;
        const m = this.burning.next();
        // it climbs fast at first and slows as it cools, and spreads as it goes
        const up = PLUME_HEIGHT * big * t ** 0.85;
        const wobble = Math.sin(seed * 3 + k * 1.7 + c.time * 0.2) * 0.15;
        m.scale.setScalar(size + (PLUME_WIDTH * 0.5 * big - size) * Math.sqrt(t) * (1 + wobble));
        m.position.set(x + driftX * t * t + wobble * 8, y + 2 + up, z + driftZ * t * t + wobble * 6);
        m.rotation.set(seed + k, k * 0.7, 0);
        const mat = puffColour(m, t, day, SMOKE_HIGH, SMOKE_NIGHT, true);
        // thick near the wreck, thinning out up high
        mat.opacity = (this.look === 'day' ? 0.6 : 0.75) * (1 - t) ** 1.3 * Math.min(1, t * 12 + 0.3);
        // hot gas from the fire, white at its foot, cooling as it climbs
        if (ir) irPuff(m, 2 * Math.max(0, 1 - t * 5), mat.opacity);
      }
    };
    c.units.forEach((u, i) => {
      if (u.alive || u.air?.falling) {
        this.wreckedAt[i] = NaN;
        return;
      }
      if (!(this.wreckedAt[i] <= c.time)) this.wreckedAt[i] = c.time;
      if (drawsTanker(u)) plume(u.x, u.y, u.z, 4, c.time - this.wreckedAt[i], u.id, OIL_SMOKE, SMOKE_OIL);
      else plume(u.x, u.y, u.z, UNIT_TYPES[u.kind].armor === 'soft' ? 2 : 3, c.time - this.wreckedAt[i], u.id);
    });
    // shell holes: a thin wisp each, fading out over a minute and a half
    this.craters = this.craters.filter((h) => c.time - h.at < SMOULDER_LIFE);
    for (const h of this.craters) {
      const since = c.time - h.at;
      const fade = 1 - since / SMOULDER_LIFE;
      for (let k = 0; k < SMOULDER_PUFFS; k++) {
        const t = (since / SMOULDER_RISE + k / SMOULDER_PUFFS + h.seed) % 1;
        if (t * SMOULDER_RISE > since) continue;
        const m = this.burning.next();
        m.position.set(h.x + driftX * 0.3 * t, h.y + 1 + SMOULDER_HEIGHT * t, h.z + driftZ * 0.3 * t);
        // a wisp, never under a pixel or two far off, but smaller the farther it is
        m.scale.setScalar(Math.max(3 + t * 10, farLeast(eye.distanceTo(m.position), 0.005)));
        m.rotation.set(h.seed + k, k, 0);
        const mat = puffColour(m, t, SMOULDER, null, SMOULDER_NIGHT, false);
        mat.opacity = 0.65 * fade * (1 - t) ** 0.7;
        // the hole is still warm while it smokes
        if (ir) irPuff(m, 0.6 * fade * (1 - t), mat.opacity);
      }
    }

    // helicopters falling on fire: a ball of flame on each, and smoke left all down the way it fell
    const fallers: [string, number, number, number][] = [];
    for (const u of c.units) if (u.air?.falling) fallers.push([`u${u.id}`, u.x, u.y, u.z]);
    if (c.wing?.mode === 'down') fallers.push(['wing', c.wing.x, c.wing.y, c.wing.z]);
    const scout = c.team?.scout;
    if (scout?.mode === 'down') fallers.push(['scout', scout.x, scout.y, scout.z]);
    const falling = new Set<string>();
    this.fallFire.begin();
    for (const [key, x, y, z] of fallers) {
      falling.add(key);
      const from = this.trailFrom.get(key);
      if (!from) {
        this.trailFrom.set(key, [x, y, z]);
        this.trail.push({ x, y, z, at: c.time, seed: Math.random() });
      } else {
        // a puff every few metres along the way it came this frame
        const d = Math.hypot(x - from[0], y - from[1], z - from[2]);
        const n = Math.min(40, Math.floor(d / TRAIL_STEP));
        for (let i = 1; i <= n; i++) {
          const f = (i * TRAIL_STEP) / d;
          this.trail.push({ x: from[0] + (x - from[0]) * f, y: from[1] + (y - from[1]) * f, z: from[2] + (z - from[2]) * f, at: c.time - dt * (1 - f), seed: Math.random() });
        }
        if (n > 0) {
          const f = (n * TRAIL_STEP) / d;
          this.trailFrom.set(key, [from[0] + (x - from[0]) * f, from[1] + (y - from[1]) * f, from[2] + (z - from[2]) * f]);
        }
      }
      const flick = 1 + 0.25 * Math.sin(c.time * 37 + x) * Math.sin(c.time * 23 + z);
      const size = Math.max(2.4, glow(x, y, z) * 1.6) * flick;
      const outer = this.fallFire.next();
      outer.position.set(x, y + 1, z);
      outer.scale.setScalar(size);
      outer.rotation.set(c.time * 3, c.time * 2, 0);
      const heart = this.fallFire.next();
      heart.position.set(x, y + 1, z);
      heart.scale.setScalar(size * 0.55);
      if (night) gf.flash(x, y, z, 0.5 * flick, 25, c.time);
    }
    this.fallFire.end();
    for (const key of this.trailFrom.keys()) if (!falling.has(key)) this.trailFrom.delete(key);
    if (this.trail.length > MAX_TRAIL) this.trail.splice(0, this.trail.length - MAX_TRAIL);
    this.trail = this.trail.filter((p) => c.time - p.at < TRAIL_LIFE);
    for (const p of this.trail) {
      const age = Math.max(0, c.time - p.at);
      const t = age / TRAIL_LIFE;
      const m = this.burning.next();
      // it billows out, rises a little as it cools, and drifts off with the wind
      m.scale.setScalar(1.2 + TRAIL_SPREAD * Math.sqrt(t) * (0.8 + 0.4 * p.seed));
      m.position.set(p.x + windX * age * 0.7, p.y + age * 0.8, p.z + windZ * age * 0.7);
      m.rotation.set(p.seed * 6, p.seed * 3, 0);
      const mat = puffColour(m, t, TRAIL_DARK, SMOKE_HIGH, SMOKE_NIGHT, false);
      // fresh smoke right behind the fire glows by night
      if (this.look !== 'day' && age < 0.4) mat.color.lerp(SMOKE_FIRELIT, 1 - age / 0.4);
      mat.opacity = (this.look === 'day' ? 0.75 : 0.8) * (1 - t) ** 1.2;
      // hot behind the burning helicopter, cooling within a few seconds
      if (ir) irPuff(m, 2 * Math.max(0, 1 - age / 3), mat.opacity);
    }
    this.burning.end();
    this.irBurning.end();

    // by night the wrecks burn: a few tongues of flame each, flickering, lighting the ground round them
    this.flamesOuter.begin();
    this.flamesCore.begin();
    if (this.look !== 'day') {
      const burn = (x: number, y: number, z: number, size: number, seed: number, light = true) => {
        // stretched so a far wreck is still a spark, but smaller the farther it is
        const far = Math.max(1, farLeast(eye.distanceTo(tmp.set(x, y, z)), FIRE_MIN) / (size * 0.5));
        for (let k = 0; k < 3; k++) {
          const a = seed * 2.39 + k * 2.1, off = k === 0 ? 0 : size * 0.3;
          const fx = x + Math.cos(a) * off, fz = z + Math.sin(a) * off;
          const flick = 0.75 + 0.25 * Math.sin(c.time * (9 + k * 3) + seed * 5 + k) * Math.sin(c.time * 5.3 + k * 1.7 + seed);
          const w = size * (k === 0 ? 0.75 : 0.5) * far, h = size * (k === 0 ? 2.4 : 1.5) * flick * far;
          const o = this.flamesOuter.next();
          o.position.set(fx, y, fz);
          o.scale.set(w, h, w);
          o.rotation.y = a + c.time * 0.7;
          const core = this.flamesCore.next();
          core.position.set(fx, y, fz);
          core.scale.set(w * 0.55, h * 0.6, w * 0.55);
          core.rotation.y = -a;
        }
        if (night && light) gf.flash(x, y + size * 0.5, z, 0.4 * (0.85 + 0.15 * Math.sin(c.time * 11 + seed)), size * 6, c.time);
      };
      c.units.forEach((u) => {
        if (u.alive || u.air?.falling || NO_FIRE.has(u.kind)) return;
        if (!drawsTanker(u)) {
          burn(u.x, u.y + 0.4, u.z, UNIT_TYPES[u.kind].radius * 0.55, u.id);
          return;
        }
        // a fuel tanker: an oil fire roaring on the tank, the spilled fuel burning in a ring round it
        burn(u.x, u.y + 1, u.z, OIL_FIRE, u.id, false);
        for (let k = 0; k < 7; k++) {
          const a = u.id * 1.3 + k * 0.9 + 0.3 * Math.sin(k * 7.1);
          const r = OIL_SPILL * (0.45 + 0.55 * ((k * 0.618 + u.id * 0.37) % 1));
          const fx = u.x + Math.cos(a) * r, fz = u.z + Math.sin(a) * r;
          burn(fx, this.world ? terrainHeight(this.world, fx, fz) + 0.1 : u.y, fz, 1.6 + 0.9 * ((k * 0.41) % 1), u.id * 7 + k, false);
        }
        if (night) gf.flash(u.x, u.y + 4, u.z, 0.45 * (0.85 + 0.15 * Math.sin(c.time * 7 + u.id)), 40, c.time);
      });
      const w = c.wing;
      if (w?.mode === 'wreck') burn(w.x, w.y + 0.3, w.z, 3, 101);
      const sc = c.team?.scout;
      if (sc?.mode === 'wreck') burn(sc.x, sc.y + 0.3, sc.z, 2.5, 103);
    }
    this.flamesOuter.end();
    this.flamesCore.end();

    // ammunition trucks cooking off: bursts for half a minute after the hit, fragments flung out burning
    for (const u of c.units) {
      if (u.alive || !carriesAmmo(u) || this.cooked.has(u.id)) continue;
      this.cooked.add(u.id);
      // quick at first, slowing as the load burns down; the big ones early
      for (let t = 0.7; t < COOK_OFF; t += 0.2 + Math.random() * 1.4 * (1 + t / 8)) {
        const big = t < 14 && Math.random() < 0.18;
        this.cookOffs.push({ x: u.x + (Math.random() - 0.5) * 3, y: u.y + 1.5, z: u.z + (Math.random() - 0.5) * 3, at: c.time + t, big, seed: Math.random() });
      }
    }
    this.cookOffs = this.cookOffs.filter((b) => c.time - b.at < 2);
    this.cookFire.begin();
    this.cookSparks.begin();
    for (const b of this.cookOffs) {
      const age = c.time - b.at;
      if (age < 0) continue;
      const d = eye.distanceTo(tmp.set(b.x, b.y, b.z));
      // heard once, as it goes off: the big ones as an explosion
      if (!b.heard) {
        b.heard = true;
        // (one that went off long ago, as when this view first sees an old wreck, is not heard now)
        if (age < 0.5) this.heard.push({ sound: b.big ? 'explosion' : 'cookoff', p: [b.x, b.y, b.z] });
      }
      // the fireball: a flash swelling and gone in a moment
      const dur = b.big ? 0.7 : 0.3;
      if (age < dur) {
        const f = age / dur;
        const size = Math.max((b.big ? COOK_BIG : COOK_SMALL) * (0.5 + 0.7 * Math.sqrt(f)), farLeast(d, b.big ? 0.006 : 0.004)) * (1 - f * f * 0.6);
        const outer = this.cookFire.next();
        outer.position.set(b.x, b.y + size * 0.3, b.z);
        outer.scale.setScalar(size);
        outer.rotation.set(b.seed * 9, b.seed * 4 + age * 3, 0);
        const heart = this.cookFire.next();
        heart.position.copy(outer.position);
        heart.scale.setScalar(size * 0.55);
      }
      // the ground lit round it, by night
      if (night && age < 0.25) gf.flash(b.x, b.y + 2, b.z, (b.big ? 1 : 0.5) * (1 - age / 0.25), b.big ? 45 : 24, c.time);
      // burning fragments flung out in arcs, falling back
      const n = b.big ? 12 : 5;
      const speed = b.big ? 32 : 20;
      for (let k = 0; k < n; k++) {
        const a = b.seed * 6.283 + k * 2.399;
        const up = 0.5 + 0.8 * ((b.seed * 7 + k * 0.37) % 1);
        const v = speed * (0.55 + 0.45 * ((b.seed * 13 + k * 0.61) % 1));
        const x = b.x + Math.cos(a) * Math.cos(up) * v * age;
        const z = b.z + Math.sin(a) * Math.cos(up) * v * age;
        const y = b.y + Math.sin(up) * v * age - 4.9 * age * age;
        if (age > 1.6 || (this.world && y < terrainHeight(this.world, x, z))) continue;
        const m = this.cookSparks.next();
        m.position.set(x, y, z);
        m.scale.setScalar(Math.min(1.2, Math.max(0.35, farLeast(eye.distanceTo(m.position), COOK_SPARKS))) * (1 - age / 1.8));
      }
    }
    this.cookFire.end();
    this.cookSparks.end();

    // sparks off the pods as the rockets go: each flung out, slowed by the air, falling
    this.launches = this.launches.filter((l) => c.time - l.at < 1);
    this.launchSparks.begin();
    const side = new THREE.Vector3();
    const u0 = new THREE.Vector3();
    const at = new THREE.Vector3();
    for (const l of this.launches) {
      const t = c.time - l.at;
      if (t < 0) continue;
      // how far the air lets it go by now, and how fast it still flies, as shares of its start
      const slow = Math.exp(-LAUNCH_DRAG * t);
      const gone = (1 - slow) / LAUNCH_DRAG;
      const sag = (9.8 / LAUNCH_DRAG) * (t - gone);
      for (let k = 0; k < LAUNCH_SPARKS; k++) {
        const n = l.seed + k * 7.31;
        const life = 0.25 + 0.65 * rnd(n);
        if (t > life) continue;
        // most forward after the rocket, a third out of the pod's back, all scattered wide
        const back = rnd(n + 1) < 0.35;
        const along = back ? -(8 + 22 * rnd(n + 2)) : 18 + 42 * rnd(n + 2);
        side.set(rnd(n + 3) - 0.5, rnd(n + 4) - 0.5, rnd(n + 5) - 0.5).normalize();
        side.multiplyScalar((back ? 14 : 10) * (0.3 + rnd(n + 6)));
        u0.copy(l.heli).addScaledVector(l.dir, along).add(side);
        at.copy(l.p).addScaledVector(u0, gone);
        at.y -= sag;
        if (this.world && at.y < terrainHeight(this.world, at.x, at.z)) continue;
        // its velocity now, to point the streak along
        u0.multiplyScalar(slow);
        u0.y -= (9.8 / LAUNCH_DRAG) * (1 - slow);
        const m = this.launchSparks.next();
        m.position.copy(at);
        m.lookAt(tmp.copy(at).add(u0));
        const fade = 1 - (t / life) ** 2;
        const w = Math.max(0.04, eye.distanceTo(at) * LAUNCH_SPARK_MIN) * fade;
        m.scale.set(w, w, Math.max(w * 2, u0.length() * LAUNCH_SPARK_SMEAR));
      }
    }
    this.launchSparks.end();

    // rotor wash: dust under every helicopter low over the ground, yours too
    const washers: WashSource[] = [];
    if (this.own && !this.own.crashed) washers.push(this.own);
    if (c.wing && c.wing.mode !== 'down' && c.wing.mode !== 'wreck') washers.push({ x: c.wing.x, y: c.wing.y, z: c.wing.z, rotor: 1 });
    if (scout && scout.mode !== 'down' && scout.mode !== 'wreck') washers.push({ x: scout.x, y: scout.y, z: scout.z, rotor: 1 });
    const mate = c.coop?.mates[0];
    if (mate && mate.age < MATE_TIMEOUT && !mate.h.crashed) washers.push({ x: mate.h.x, y: mate.h.y, z: mate.h.z, rotor: mate.rotor });
    // the enemy's helicopters while flying (one waiting on the ground has its rotors idling)
    for (const u of c.units) if (u.alive && u.air && u.air.mode !== 'wait') washers.push({ x: u.x, y: u.y, z: u.z, rotor: 1 });
    this.wash.update(washers, this.look, c.time, dt);

    // the ground lit by this frame's gunfire
    if (night) this.groundFlash.draw(c.time);
    else this.groundFlash.clear();

    // smoke screens: a heap of grey puffs per cloud, billowing out and thinning away
    this.smoke.begin();
    for (const s of c.react.smoke) {
      const k = smokeSize(s);
      const dens = smokeDensity(s);
      for (let p = 0; p < SMOKE_PUFFS.length; p++) {
        const [ox, oy, oz, r] = SMOKE_PUFFS[p];
        const m = this.smoke.next();
        const swirl = Math.sin(c.time * 0.3 + p * 1.7) * 0.06;
        m.position.set(s.x + (ox + swirl) * SMOKE_RADIUS * k, s.y + oy * SMOKE_HEIGHT * k, s.z + oz * SMOKE_RADIUS * k);
        m.scale.setScalar(r * SMOKE_RADIUS * k);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.set(this.look === 'flir' ? '#d8d8d8' : '#b4b4ac');
        if (this.look === 'night') mat.color.multiplyScalar(0.12);
        mat.opacity = 0.55 * dens;
      }
    }
    this.smoke.end();
  }
}
