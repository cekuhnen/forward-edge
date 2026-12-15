// Helicopter flight model, after the behaviour described in the original
// manuals: rate-commanded cyclic, collective with sluggish torque response,
// translational lift (30-90 kt), ground cushion (under 25 ft), roll and
// altitude lift loss, retreating-blade loss at high speed, engines and rotor
// clutch, autorotation, and landing limits. Tuning values are assumptions.
//
// Axes: x east, y up, z south. Heading 0 = north (-z), clockwise positive.
// Pitch positive = nose up. Roll positive = right side down.

import { DEG, FPM, G, KT, LB, FT, approach, clamp, lag, smoothstep } from './math';
import { baseAt, groundAt, type World } from './terrain';
import { ridgeAir } from './ridgeair';
import { frameOf, type FrameId } from './airframe';

export interface FlightSettings {
  realisticFlight: boolean;
  realisticLanding: boolean;
  /**
   * Tail rotor keys. 'tap': each press of A or D adds one step of turn, X stops.
   * 'hold': holding A or D builds up the turn, releasing lets it die away.
   */
  pedalMode: PedalMode;
}

export type PedalMode = 'tap' | 'hold';

export interface Env {
  world: World;
  windX: number; // m/s, air moving toward +x
  windZ: number;
  tempF: number;
  turbulence: boolean;
}

export interface Controls {
  /** Cyclic: +1 = stick forward (nose down). */
  stickY: number;
  /** Cyclic: +1 = stick right. */
  stickX: number;
  /** Collective lever movement this step (units of full travel). */
  collective: number;
  pedalLeft: number; // taps this step
  pedalRight: number;
  pedalStop: boolean;
  /** Hold mode: -1 = A held, +1 = D held, 0 = neither. */
  pedalHold: number;
  toggleEngine1: boolean;
  toggleEngine2: boolean;
  toggleRotor: boolean;
}

export const noControls = (): Controls => ({
  stickX: 0,
  stickY: 0,
  collective: 0,
  pedalLeft: 0,
  pedalRight: 0,
  pedalStop: false,
  pedalHold: 0,
  toggleEngine1: false,
  toggleEngine2: false,
  toggleRotor: false,
});

export type LandingResult = 'perfect' | 'hard' | 'crash';

export interface Heli {
  x: number;
  y: number; // height of the skids above sea level
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  pitch: number;
  roll: number;
  pitchRate: number;
  rollRate: number;
  pedal: number; // tail rotor setting in taps, + = right
  yawRate: number; // rad/s from the tail rotor
  lever: number; // collective lever position 0..1
  coll: number; // collective actually applied (lags the lever)
  engOn: [boolean, boolean];
  eng: [number, number]; // engine spool 0..1
  /** Most each engine can give, 0..1: a damaged engine still runs, at reduced power (damage.ts). */
  engCap: [number, number];
  rotorEngaged: boolean;
  rotor: number; // rotor speed, 1 = normal
  fuel: [number, number]; // gallons, forward and aft tank
  dryLb: number; // everything except fuel
  onGround: boolean;
  crashed: boolean;
  crashReason: string;
  /** Speed when it hit the ground, m/s (crashes only). */
  crashSpeed: number;
  lastLanding: LandingResult | null;
  time: number;
  // derived each step, for gauges
  thrustRatio: number; // vertical lift / weight
  agl: number; // metres above ground
  /** Which helicopter this is (airframe.ts); the Apache when left out. */
  frame?: FrameId;
}

export const MAX_WEIGHT_LB = 20890;
const APACHE_LB = MAX_WEIGHT_LB;
/** Rotor thrust at full collective and normal rotor speed, sea level (the Apache). */
export const THRUST_MAX = (G * MAX_WEIGHT_LB * LB) / 0.85;

/** The same for this helicopter. */
export function thrustMax(h: Pick<Heli, 'frame'>): number {
  return (G * frameOf(h.frame).maxWeightLb * LB) / 0.85;
}
/** Easy mode lift bonus: hover at about 80% collective with room to climb. */
export const EASY_LIFT = (1.15 * 0.85) / 0.93; // same feel as before realistic got more power
/** Easy mode bank angle while the cyclic is held left or right. */
export const EASY_BANK = 30 * DEG;
/** Easy mode: turn rate at the full EASY_BANK, the same at every speed. */
export const EASY_TURN_RATE = 24 * DEG;
/** Easy mode: extra turn rate with the stick fully back while banked in forward flight (0.5 = half as fast again). */
export const EASY_PULL_TURN = 0.5;
/** Realistic mode: sideways drag of the fuselage, so a sidestep from the hover settles at a modest speed (about 20 kt at 10 degrees of bank). */
export const SIDE_DRAG = 140;
/** Easy mode nose up limit, and the nose-down attitude for full speed: down to here the nose never changes the height. */
export const EASY_PITCH_LIMIT = 25 * DEG;
/** Easy mode: the nose can go on down to here, and past EASY_PITCH_LIMIT the craft dives. */
export const EASY_DIVE_LIMIT = 60 * DEG;
/**
 * Easy mode dive: sink per radian-sine of nose past EASY_PITCH_LIMIT, from the forward speed
 * plus this much (m/s), so a dive from the hover still drops. About 7,000 fpm at 100 kt and 60 degrees.
 */
export const EASY_DIVE_BASE = 10;
/** Easy mode: extra lift, in multiples of the weight, to pull out of a dive's sink. */
export const EASY_PULLOUT = 1.5;
/** Tail rotor: turn rate per tap, most taps, and build-up / die-away speed in taps per second for hold mode. */
export const PEDAL_STEP = 6 * DEG;
export const PEDAL_MAX = 6;
export const PEDAL_BUILD = 4;
export const PEDAL_DECAY = 8;
/** Realistic mode: thrust lost per m/s of climb (gained per m/s of sink). Sets how fast the climb rate settles. */
export const HEAVE_DAMPING = 0.035;
/** Realistic mode: how fast the fin swings the nose into the airflow at speed, per second per radian of sideslip. */
export const WEATHERVANE = 2.5;
/** Easy mode climb-rate command: climb at full lever, fastest sink, response time. A 0.008 tap is about 100 fpm. */
export const EASY_MAX_CLIMB = 2500 * FPM;
export const EASY_MAX_SINK = 2000 * FPM;
export const EASY_CLIMB_TAU = 0.6;
/**
 * Easy mode: the rotor keeps its speed whenever the engines give at least this much power, so a
 * lone engine never makes more lever mean less lift. Losing power costs speed and climb instead.
 */
export const EASY_ROTOR_DEMAND = 0.3;
/** Engine power with both engines running flat out (0.55 each). */
export const FULL_POWER = 1.1;
/** Skids on the ground: the most they can slow the craft, m/s², while its weight rests on them. */
export const SKID_GRIP = G;
/** Share of the weight the rotor carries before the skids' grip starts to fade: light on the skids, the wind can push. */
export const SKID_LIGHT = 0.8;
export const FUEL_LB_PER_GAL = 6.5;

export const LIMITS = {
  perfectSink: 500 * FPM,
  perfectSpeed: 10 * KT,
  hardSink: 900 * FPM,
  hardSpeed: 20 * KT,
  easySink: 1500 * FPM,
  easySpeed: 40 * KT,
  maxSlope: 5 * DEG,
  easySlope: 12 * DEG,
};

export function createHeli(x: number, z: number, heading: number, y = 0, frame?: FrameId): Heli {
  const h: Heli = {
    x, y, z, vx: 0, vy: 0, vz: 0,
    heading, pitch: 0, roll: 0, pitchRate: 0, rollRate: 0, pedal: 0, yawRate: 0,
    lever: 0, coll: 0,
    engOn: [false, false], eng: [0, 0], engCap: [1, 1], rotorEngaged: false, rotor: 0,
    fuel: [156, 218], dryLb: 20231 - 374 * FUEL_LB_PER_GAL,
    onGround: true, crashed: false, crashReason: '', crashSpeed: 0, lastLanding: null, time: 0,
    thrustRatio: 0, agl: 0,
  };
  if (frame && frame !== 'apache') {
    const f = frameOf(frame);
    h.frame = frame;
    h.fuel = [...f.tanks];
    // empty, two crew, a light load: about 4,600 lb with the fuel
    h.dryLb = f.maxWeightLb * 0.84 - (f.tanks[0] + f.tanks[1]) * FUEL_LB_PER_GAL;
  }
  return h;
}

/** Start a helicopter already flying: engines running, rotor engaged. */
export function createFlyingHeli(x: number, z: number, heading: number, altitude: number, speedKt = 0): Heli {
  const h = createHeli(x, z, heading, altitude);
  h.engOn = [true, true];
  h.eng = [1, 1];
  h.rotorEngaged = true;
  h.rotor = 1;
  h.onGround = false;
  h.vx = Math.sin(heading) * speedKt * KT;
  h.vz = -Math.cos(heading) * speedKt * KT;
  return h;
}

/**
 * Power the engines give the rotor: 0.55 an engine at full spool, scaled by what damage leaves
 * it; a lone engine runs a fifth over its rating (contingency power). A one-engine airframe keeps
 * its engine as both halves, so the worse half's limit holds for the whole engine.
 */
export function enginePower(h: Heli): number {
  const single = frameOf(h.frame).engines === 1;
  const cap = (i: 0 | 1) => (single ? Math.min(h.engCap[0], h.engCap[1]) : h.engCap[i]);
  const running = (h.engOn[0] ? h.eng[0] * cap(0) : 0) + (h.engOn[1] ? h.eng[1] * cap(1) : 0);
  const oneEngine = h.engOn[0] !== h.engOn[1];
  return 0.55 * running + (oneEngine ? 0.11 * running : 0);
}

/** Share of full engine power available, 0..1. */
export function powerShare(h: Heli): number {
  return clamp(enginePower(h) / FULL_POWER, 0, 1);
}

/** Easy mode: the climb rate at full lever, lower with less engine power. */
export function easyMaxClimb(h: Heli): number {
  return EASY_MAX_CLIMB * powerShare(h);
}

export const massKg = (h: Heli) => (h.dryLb + (h.fuel[0] + h.fuel[1]) * FUEL_LB_PER_GAL) * LB;
export const weightLb = (h: Heli) => h.dryLb + (h.fuel[0] + h.fuel[1]) * FUEL_LB_PER_GAL;

/** Rotor-thrust (body up) direction for the current attitude. */
export function bodyUp(h: Heli): [number, number, number] {
  const sp = Math.sin(h.pitch), cp = Math.cos(h.pitch);
  const sr = Math.sin(h.roll), cr = Math.cos(h.roll);
  const sy = Math.sin(h.heading), cy = Math.cos(h.heading);
  return [sr * cy - cr * sp * sy, cr * cp, sr * sy + cr * sp * cy];
}

type Mat3 = [number, number, number, number, number, number, number, number, number]; // row-major

function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}
const rotX = (a: number): Mat3 => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotY = (a: number): Mat3 => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
const rotZ = (a: number): Mat3 => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];

/**
 * Turn the craft about its own pitch and roll axes. Works at any attitude, including vertical and
 * inverted; the angles are read back in the camera's YXZ order (heading, then pitch, then roll).
 */
export function rotateBody(h: Heli, dPitch: number, dRoll: number) {
  const m = mul3(mul3(mul3(rotY(-h.heading), rotX(h.pitch)), rotZ(-h.roll)), mul3(rotX(dPitch), rotZ(-dRoll)));
  const m12 = clamp(m[5], -1, 1);
  h.pitch = Math.asin(-m12);
  if (Math.abs(m12) < 0.9999999) {
    h.heading = -Math.atan2(m[2], m[8]);
    h.roll = -Math.atan2(m[3], m[4]);
  } else {
    h.heading = -Math.atan2(-m[6], m[0]);
    h.roll = 0;
  }
}

/** Ease a rate to zero as the angle approaches a limit (lo below zero, hi above), instead of stopping dead at it. */
function softLimit(angle: number, rate: number, lo: number, hi: number): number {
  const zone = 8 * DEG;
  if (rate > 0) return rate * (1 - smoothstep(hi - zone, hi, angle));
  if (rate < 0) return rate * (1 - smoothstep(lo - zone, lo, -angle));
  return rate;
}

/** Extra lift from forward motion, as a fraction of rotor thrust (speed in knots). */
export function translationalLift(kt: number): number {
  if (kt < 15) return 0;
  if (kt < 45) return 0.18 * smoothstep(15, 45, kt);
  if (kt < 85) return 0.18;
  if (kt < 140) return 0.18 - 0.14 * smoothstep(85, 140, kt);
  if (kt < 170) return 0.04 * (1 - smoothstep(140, 170, kt));
  return -0.35 * smoothstep(170, 210, kt); // retreating blade stall
}

/** Nose attitude that holds level flight at a given airspeed (about 8 degrees down at 100 knots). */
export function trimPitch(kt: number): number {
  return -(Math.max(0, kt) / 12.5) * DEG;
}

/**
 * Lift change from tilting the rotor against the oncoming air at speed. `disc` is the rotor's
 * angle to the oncoming air, nose-up positive: the nose attitude in level, wings-level flight,
 * but measured against the air rather than the horizon, so aft stick in a bank counts in full.
 * Below trim: the rotor meets the air at a flatter angle and lift drops at once, so the craft
 * starts down. Above trim (aft cyclic): air is driven up through the rotor and it pulls hard,
 * the harder the faster it flies: a flare balloons, and a pull in a bank tightens the turn
 * (about 2.5 g at 120 kt), paid for in airspeed as the rotor tilts back against the air.
 */
export function attitudeLift(disc: number, kt: number): number {
  const excess = disc - trimPitch(kt);
  if (excess < 0) return Math.max(0.9 * excess, -0.35) * smoothstep(15, 60, kt);
  const gain = PULL_GAIN_LOW + PULL_GAIN_FAST * (Math.min(kt, 140) / 120) ** 2;
  return Math.min(gain * excess, PULL_LIFT_MAX) * smoothstep(15, 60, kt);
}

/** Realistic: lift per radian of aft cyclic beyond trim, slow and growing with the square of airspeed. */
export const PULL_GAIN_LOW = 0.9;
export const PULL_GAIN_FAST = 4.5;
/** Realistic: most extra lift from aft cyclic, as a share of the rotor's thrust. */
export const PULL_LIFT_MAX = 1.6;
/** Realistic: the most the rotor pulls, in multiples of the weight (the AH-64 is cleared to about 3.5). */
export const MAX_LOAD = 3;

/** Ground cushion bonus: strongest below about 12 ft, gone above 25 ft or a few knots. */
export function groundEffect(aglM: number, kt: number): number {
  const byHeight = aglM <= 12 * FT ? 1 : 1 - smoothstep(12 * FT, 25 * FT, aglM);
  return 0.1 * byHeight * (1 - smoothstep(3, 12, kt));
}

export function airDensityRatio(altM: number, tempF: number): number {
  const altitude = Math.pow(Math.max(0.2, 1 - 2.25577e-5 * altM), 4.2559);
  return altitude * ((459.67 + 76) / (459.67 + tempF));
}

// smooth pseudo-random turbulence from a few sine waves
function noise(t: number, k: number): number {
  return (Math.sin(t * 1.7 + k) + Math.sin(t * 2.9 + k * 2.3) * 0.6 + Math.sin(t * 5.3 + k * 4.1) * 0.3) / 1.9;
}

export interface StepEvents {
  touchdown?: LandingResult;
  liftoff?: boolean;
  crash?: string;
}

export function stepHeli(h: Heli, c: Controls, env: Env, s: FlightSettings, dt: number): StepEvents {
  const ev: StepEvents = {};
  if (h.crashed) return ev;
  h.time += dt;
  const frame = frameOf(h.frame);
  const THRUST = thrustMax(h);

  // --- switches ---------------------------------------------------------
  const fuelTotal = h.fuel[0] + h.fuel[1];
  if (frame.engines === 1) {
    // one engine, kept as both halves: losing either (damage) is losing it
    if (h.engOn[0] !== h.engOn[1]) h.engOn = [false, false];
    if (c.toggleEngine1 || c.toggleEngine2) {
      const on = !h.engOn[0] && fuelTotal > 0;
      h.engOn = [on, on];
    }
  } else {
    if (c.toggleEngine1) h.engOn[0] = !h.engOn[0] && fuelTotal > 0;
    if (c.toggleEngine2) h.engOn[1] = !h.engOn[1] && fuelTotal > 0;
  }
  if (c.toggleRotor) {
    h.rotorEngaged = !h.rotorEngaged;
    if (!h.rotorEngaged) h.lever = 0; // collective is bottomed on disengage
  }
  for (let i = 0; i < 2; i++) {
    h.eng[i] = clamp(h.eng[i] + (h.engOn[i] ? 0.17 : -0.25) * dt, 0, 1);
  }

  // --- collective -------------------------------------------------------
  h.lever = clamp(h.lever + c.collective, 0, 1);
  h.coll = lag(h.coll, h.lever, 0.6, dt);

  // --- rotor speed --------------------------------------------------------
  const [ux, uy, uz] = bodyUp(h);
  const fhx = Math.sin(h.heading), fhz = -Math.cos(h.heading); // forward, horizontal
  const rhx = Math.cos(h.heading), rhz = Math.sin(h.heading); // right, horizontal
  // Realistic: over RUGGED hills the air itself rises on windward slopes and sinks in the lee
  const airVy = s.realisticFlight && !h.onGround ? ridgeAir(env.world, env.windX, env.windZ, h.x, h.y, h.z) : 0;
  const ax = h.vx - env.windX, ay = h.vy - airVy, az = h.vz - env.windZ; // air-relative velocity
  const uf = ax * fhx + az * fhz;
  const ur = ax * rhx + az * rhz;
  const vh = Math.hypot(uf, ur);
  const kt = vh / KT;
  const inflow = Math.max(0, -ay) + 0.2 * vh;

  if (h.rotorEngaged) {
    const power = enginePower(h);
    // Realistic: more pitch on the blades asks more of the engines, and short of power the rotor
    // droops. Easy: the rotor holds its speed on any real power (EASY_ROTOR_DEMAND)
    const lever = 0.15 + 0.85 * h.coll;
    const demand = s.realisticFlight ? lever : Math.min(lever, EASY_ROTOR_DEMAND);
    const target = Math.min(1, Math.cbrt(Math.max(0, power / demand)));
    h.rotor = lag(h.rotor, target, target < h.rotor ? 2.0 : 2.5, dt);
  } else {
    const drive = (0.3 / 19) * inflow;
    const drag = 0.3 * h.rotor * h.rotor * (1 + 3 * h.coll) + 0.02;
    h.rotor = Math.max(0, h.rotor + (drive - drag) * dt);
    if (h.onGround) h.rotor = Math.max(0, h.rotor - 0.05 * dt);
  }

  // --- thrust -------------------------------------------------------------
  const gnd = groundAt(env.world, h.x, h.z);
  h.agl = Math.max(0, h.y - gnd.h);
  const mass = massKg(h);
  const weight = mass * G;
  const rho = airDensityRatio(h.y, env.tempF);
  const stall = smoothstep(0.3, 0.6, h.rotor);
  let pitchEff = h.coll;
  if (!h.rotorEngaged) pitchEff += clamp(inflow * 0.04, 0, 0.9); // windmilling rotor in autorotation
  let thrust = THRUST * pitchEff * h.rotor * h.rotor * stall;
  // Easy: what tilt drives the horizontal motion; the nose past EASY_PITCH_LIMIT dives instead
  let easyUp: [number, number, number] = [ux, uy, uz];
  let easyHorizontal = Infinity;
  if (s.realisticFlight) {
    // the rotor's angle to the oncoming air, from the horizontal airflow (climb and sink act
    // through HEAVE_DAMPING): nose-up positive, the same as the pitch when level and wings level
    const disc = vh > 0.5 ? Math.asin(clamp(-(ax * ux + az * uz) / vh, -1, 1)) : h.pitch;
    thrust *= rho * (1 + translationalLift(kt * frame.stallScale) + groundEffect(h.agl, kt) + attitudeLift(disc, kt));
    thrust = Math.min(thrust, MAX_LOAD * weight);
  } else if (h.rotorEngaged) {
    // Easy mode: the lever alone sets the climb rate around the hover point, reached within about
    // a second. Pitch and bank never change the height; they only move the craft around, until
    // the nose goes past EASY_PITCH_LIMIT: then it dives, sinking more the steeper and faster.
    const available = THRUST * EASY_LIFT * h.rotor * h.rotor * stall;
    const hoverColl = weight / (THRUST * EASY_LIFT);
    const perLever = easyMaxClimb(h) / Math.max(0.05, 1 - hoverColl); // full lever = maximum climb
    const dive = Math.max(0, -h.pitch - EASY_PITCH_LIMIT);
    const diveSink = Math.sin(dive) * (Math.max(0, uf) + EASY_DIVE_BASE);
    const targetVy = clamp((h.coll - hoverColl) * perLever, -EASY_MAX_SINK, easyMaxClimb(h)) - diveSink;
    // sinking faster than the lever alone could make it, the rotor pulls harder, so a dive can be pulled out of
    const pullout = h.rotorEngaged ? EASY_PULLOUT * weight * smoothstep(EASY_MAX_SINK, 2 * EASY_MAX_SINK, -h.vy) : 0;
    thrust = clamp(mass * (G + (targetVy - h.vy) / EASY_CLIMB_TAU), 0, available + pullout);
    easyHorizontal = available;
    if (dive > 0) easyUp = bodyUp({ ...h, pitch: -EASY_PITCH_LIMIT });
  } else {
    thrust *= EASY_LIFT;
  }

  // --- forces ---------------------------------------------------------------
  const easyPush = !s.realisticFlight && enginePower(h) > 0 ? powerShare(h) : 1;
  let fx: number, fy: number, fz: number;
  if (s.realisticFlight) {
    fx = thrust * ux;
    fy = thrust * uy;
    fz = thrust * uz;
    // inflow: climbing reduces lift, sinking adds; this is what settles the climb rate. Only the
    // part of the climb or sink that passes through the disc counts, and the lift it adds acts
    // along the rotor's axis: level, all of it; nose straight down, none, so a vertical dive falls
    // freely instead of being held back as if the rotor were still flat
    if (h.rotorEngaged) {
      const heave = HEAVE_DAMPING * Math.min(thrust, weight) * ay * uy;
      fx -= heave * ux;
      fy -= heave * uy;
      fz -= heave * uz;
    }
  } else {
    // easy flight: lift is independent of attitude; tilt only drives horizontal motion, and with
    // an engine out or damaged it drives less of it, so the craft flies slower. A dive pushes no
    // harder than full forward tilt, and pulling out of one does not fling the craft forward.
    const push = Math.min(thrust, easyHorizontal) * easyPush;
    fx = push * easyUp[0];
    fy = thrust;
    fz = push * easyUp[2];
  }
  h.thrustRatio = fy / weight;
  fy -= weight;
  const q = 0.5 * 1.225 * rho;
  // a light airframe has less of everything to drag through the air
  const size = frame.maxWeightLb / APACHE_LB;
  const dragF = -q * frame.drag * size * uf * Math.abs(uf) - 0.01 * mass * uf;
  const dragR = -q * (s.realisticFlight ? SIDE_DRAG : 18) * size * ur * Math.abs(ur) - 0.08 * mass * ur;
  fx += dragF * fhx + dragR * rhx;
  fz += dragF * fhz + dragR * rhz;
  fy += -q * 15 * size * ay * Math.abs(ay);

  if (env.turbulence && !h.onGround && h.agl < 100 * FT) {
    const amp = (1 - h.agl / (100 * FT)) * (0.25 + kt / 120);
    fy += mass * 1.2 * amp * noise(h.time, 1);
    h.roll += 1.5 * DEG * amp * noise(h.time, 7) * dt;
  }

  // --- attitude -------------------------------------------------------------
  const canTilt = !h.onGround || h.thrustRatio > 0.9;
  const mode = s.realisticFlight ? 0 : 1;
  h.pitchRate = lag(h.pitchRate, -c.stickY * frame.pitchRate[mode] * DEG, 0.3, dt);
  h.rollRate = lag(h.rollRate, c.stickX * frame.rollRate[mode] * DEG, 0.3, dt);
  if (canTilt && s.realisticFlight) {
    // no limits: the craft can roll inverted or loop, and the physics decides whether it survives
    rotateBody(h, h.pitchRate * dt, h.rollRate * dt);
  } else if (canTilt) {
    // easy: safe limits, eased into rather than hit
    h.pitch += softLimit(h.pitch, h.pitchRate, EASY_DIVE_LIMIT, EASY_PITCH_LIMIT) * dt;
    h.roll = lag(h.roll, c.stickX * frame.easyBank, 0.6, dt); // holding the stick holds a steady bank
  } else {
    h.pitch = lag(h.pitch, 0, 0.3, dt);
    h.roll = lag(h.roll, 0, 0.3, dt);
  }
  // gentle detents so a keyboard pilot can find level flight
  if (c.stickY === 0 && Math.abs(h.pitch) < 1.5 * DEG) h.pitch = lag(h.pitch, 0, 0.5, dt);
  if (c.stickX === 0 && Math.abs(h.roll) < 2 * DEG) h.roll = lag(h.roll, 0, 0.5, dt);

  // --- yaw: banked turns at speed, tail rotor in the hover --------------------
  if (c.pedalStop) h.pedal = 0;
  if (s.pedalMode === 'hold') {
    // build up while held, die away when released
    h.pedal = c.pedalHold !== 0 ? approach(h.pedal, c.pedalHold * PEDAL_MAX, PEDAL_BUILD, dt) : approach(h.pedal, 0, PEDAL_DECAY, dt);
  } else {
    h.pedal = clamp(h.pedal + c.pedalRight - c.pedalLeft, -PEDAL_MAX, PEDAL_MAX);
  }
  // Realistic: in forward flight the fin keeps the nose straight and the tail rotor only trims,
  // so turning is done by banking. Easy: A and D turn the nose at any speed.
  // Forward speed only: sidestepping or backing up from the hover, the tail rotor still holds the nose.
  // The slower of airspeed and ground speed, so flying slowly over the ground into a wind still
  // counts as slow: there a bank is a sidestep, as in calm air, not a turn that swings the nose
  // round and then adds the wind to the ground speed.
  const fwdKt = Math.max(0, Math.min(uf, h.vx * fhx + h.vz * fhz)) / KT;
  const pedalFade = s.realisticFlight ? 1 - smoothstep(20, 40, fwdKt) : 1;
  if (s.realisticFlight && fwdKt > 40) h.pedal = 0;
  const canYaw = !h.onGround || h.thrustRatio > 0.9;
  const pedalTarget = canYaw ? h.pedal * frame.pedalStep * pedalFade * stall : 0;
  h.yawRate = lag(h.yawRate, pedalTarget, 0.35, dt);
  h.heading += h.yawRate * dt;

  if (s.realisticFlight) {
    // Realistic: the tilted rotor's sideways pull curves the flight path, and the fin swings the
    // nose round to follow the airflow (weathervaning). A banked turn comes out of that by itself,
    // as tight as the rotor is pulling, at any speed: there is no speed band where the craft
    // hangs banked without turning. Without forward speed the tail rotor holds the nose and a bank
    // is a sidestep: the craft slides sideways, settling at a modest speed, and keeps its heading.
    if (!h.onGround && vh > 0.5) {
      const slip = Math.atan2(ur, uf);
      h.heading += WEATHERVANE * smoothstep(18, 40, fwdKt) * Math.sin(slip) * Math.max(0, Math.cos(h.pitch)) * dt;
    }
  } else {
    // Easy: coordinated turn, growing with tan(bank) up to 60 degrees, fading to nothing when inverted
    // or vertical. The flight path comes round with the nose, so the craft does not end up
    // sideways; the turn stands in for the sideways pull of the tilted rotor, which is taken out
    // so it is not counted twice. The rate is set by the bank alone, the same at every speed, so
    // the arrows give a brisk turn whether hovering or at full speed, and never a sideways slide.
    // Pulling back while banked in forward flight tightens the turn, up to EASY_PULL_TURN more;
    // the nose comes up with it, which costs the speed.
    const bankTurn = Math.sin(h.roll) / Math.max(0.5, Math.cos(h.roll));
    const pull = 1 + EASY_PULL_TURN * Math.max(0, -c.stickY) * smoothstep(10, 40, fwdKt);
    const turnRate = (frame.easyTurn * bankTurn * pull * Math.max(0, Math.cos(h.pitch))) / Math.tan(frame.easyBank);
    if (canYaw) h.heading += turnRate * dt;
    if (!h.onGround) {
      const side = Math.max(0, Math.cos(h.pitch)) * Math.min(thrust, easyHorizontal) * easyPush * (easyUp[0] * rhx + easyUp[2] * rhz);
      fx -= side * rhx;
      fz -= side * rhz;
      // the track over the ground comes round with the nose, ignoring the wind: turning downwind
      // from a slow crawl into it does not throw the wind onto the ground speed
      const c1 = Math.cos(turnRate * dt), s1 = Math.sin(turnRate * dt);
      const tx = h.vx, tz = h.vz;
      h.vx = tx * c1 - tz * s1;
      h.vz = tx * s1 + tz * c1;
    }
  }

  // --- integrate --------------------------------------------------------------
  h.vx += (fx / mass) * dt;
  h.vy += (fy / mass) * dt;
  h.vz += (fz / mass) * dt;
  if (h.onGround) {
    // the skids hold the craft against the wind and the rotor, stopping it outright rather than
    // only slowing it (a steady wind would win against that); the grip fades only once the rotor
    // carries nearly all the weight
    const grip = SKID_GRIP * clamp((1 - h.thrustRatio) / (1 - SKID_LIGHT), 0, 1) * dt;
    const sp = Math.hypot(h.vx, h.vz);
    const keep = sp > grip ? (sp - grip) / sp : 0;
    h.vx *= keep;
    h.vz *= keep;
  }
  h.x += h.vx * dt;
  h.y += h.vy * dt;
  h.z += h.vz * dt;

  // --- fuel -------------------------------------------------------------------
  let burn = 0; // gallons per hour
  for (let i = 0; i < 2; i++) if (h.engOn[i]) burn += (15 + 95 * h.coll * h.rotor * h.eng[i]) * frame.burn;
  if (burn > 0 && fuelTotal > 0) {
    const used = (burn / 3600) * dt;
    h.fuel[0] = Math.max(0, h.fuel[0] - (used * h.fuel[0]) / fuelTotal);
    h.fuel[1] = Math.max(0, h.fuel[1] - (used * h.fuel[1]) / fuelTotal);
    if (h.fuel[0] + h.fuel[1] <= 0) h.engOn = [false, false];
  }

  // --- ground contact -----------------------------------------------------------
  const g2 = groundAt(env.world, h.x, h.z);
  if (h.y <= g2.h) {
    if (!h.onGround) {
      const sink = -h.vy;
      const speed = Math.hypot(h.vx, h.vz);
      const attitude = Math.max(Math.abs(h.pitch), Math.abs(h.roll));
      let result: LandingResult;
      let reason = '';
      if (s.realisticLanding) {
        if (sink <= LIMITS.perfectSink && speed <= LIMITS.perfectSpeed && g2.slope <= LIMITS.maxSlope && attitude < 12 * DEG) result = 'perfect';
        else if (sink <= LIMITS.hardSink && speed <= LIMITS.hardSpeed && g2.slope <= LIMITS.maxSlope && attitude < 18 * DEG) result = 'hard';
        else result = 'crash';
      } else {
        result = sink <= LIMITS.easySink && speed <= LIMITS.easySpeed && g2.slope <= LIMITS.easySlope && attitude < 35 * DEG ? 'perfect' : 'crash';
      }
      // treetops are solid, but there is no setting down on them
      if (g2.trees) result = 'crash';
      if (result === 'crash') {
        if (g2.trees) reason = 'FLEW INTO THE TREES';
        else if (g2.slope > (s.realisticLanding ? LIMITS.maxSlope : LIMITS.easySlope)) reason = 'TRIED TO LAND ON A SLOPE';
        else if (speed > (s.realisticLanding ? LIMITS.hardSpeed : LIMITS.easySpeed)) reason = 'HIT THE GROUND TOO FAST';
        else if (attitude >= (s.realisticLanding ? 18 : 35) * DEG) reason = 'TOUCHED DOWN TILTED';
        else reason = 'DESCENDED TOO FAST';
        h.crashed = true;
        h.crashReason = reason;
        h.crashSpeed = Math.hypot(sink, speed);
        ev.crash = reason;
      }
      h.lastLanding = result;
      ev.touchdown = result;
      h.onGround = true;
    }
    h.y = g2.h;
    h.vy = Math.max(0, h.vy);
  }
  if (h.onGround && !h.crashed) {
    if (h.y > g2.h + 0.05 || h.thrustRatio > 1.0) {
      if (h.thrustRatio > 1.0) {
        h.onGround = false;
        ev.liftoff = true;
      }
    } else {
      // resting on the skids (their grip is applied before the move, above)
      h.vy = 0;
      h.y = g2.h;
    }
  }
  return ev;
}

// --- readouts for the instruments -------------------------------------------------

export function airspeedKt(h: Heli, env: Env): number {
  const ax = h.vx - env.windX, az = h.vz - env.windZ;
  return (ax * Math.sin(h.heading) - az * Math.cos(h.heading)) / KT;
}

export function groundTrack(h: Heli): number {
  return Math.atan2(h.vx, -h.vz);
}

export function vsiFpm(h: Heli): number {
  return h.vy / FPM;
}

/** Torque per engine 0..1 as shown on the two T strips. */
export function torque(h: Heli): [number, number] {
  const running = (i: number) => h.engOn[i] && h.eng[i] > 0.5 && h.rotorEngaged;
  const share = running(0) && running(1) ? 1 : 1.6;
  return [0, 1].map((i) => (running(i) ? clamp(h.coll * h.rotor * share * h.eng[i], 0, 1) : 0)) as [number, number];
}

export function atBase(h: Heli, world: World) {
  return baseAt(world, h.x, h.z);
}
