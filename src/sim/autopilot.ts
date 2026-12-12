// Hover hold: an autopilot that flies the stick and collective to bring the helicopter to a
// stop over the ground and hold it there. It raises the nose to bleed off speed (less as the
// craft slows), banks against sideways drift, trims itself into any wind, and holds the
// height it had when engaged (never lower than a safe height above the ground). It works the
// same controls as the pilot, so it flies in Easy and Realistic alike.

import { DEG, FPM, G, KT, clamp } from './math';
import { EASY_LIFT, EASY_MAX_CLIMB, massKg, thrustMax, type FlightSettings, type Heli } from './flight';
import { frameOf } from './airframe';

export interface HoverHold {
  /** Height above sea level to hold, metres. */
  altitude: number;
  /** Wind trims (integrals), radians. */
  trimF: number;
  trimR: number;
  /** Has come to a stop (for the radio). */
  settled: boolean;
  /** Realistic: the lever that holds level flight, learnt as it goes. */
  trimLever: number;
  /** Easy: last step's sideways ground speed, to damp the turn into the wind. */
  prevRight: number;
}

/** Lowest the hold lets you sit above the ground, metres. */
export const HOVER_MIN_AGL = 10;
/** Most nose-up while braking, most nose-down to stop a backwards drift, most bank. */
const MAX_NOSE_UP = 22 * DEG;
const MAX_NOSE_DOWN = 10 * DEG;
const MAX_BANK = 15 * DEG;
/** Attitude per m/s of ground speed. */
const SPEED_GAIN = 0.022;
/** Easy: bank per m/s² of change in sideways drift. */
const EASY_DRIFT_DAMP = 0.1;
/** Ground speed under which the craft counts as hovering, m/s. */
export const HOVER_SPEED = 1;

export function startHover(h: Heli): HoverHold {
  return { altitude: h.y, trimF: 0, trimR: 0, settled: false, trimLever: h.lever, prevRight: groundSpeed(h).right };
}

/** Ground speed in knots, forward and to the right. */
function groundSpeed(h: Heli): { fwd: number; right: number } {
  const fx = Math.sin(h.heading), fz = -Math.cos(h.heading);
  const rx = Math.cos(h.heading), rz = Math.sin(h.heading);
  return { fwd: h.vx * fx + h.vz * fz, right: h.vx * rx + h.vz * rz };
}

/** The autopilot's stick and collective for this step. */
export function hoverControls(hold: HoverHold, h: Heli, s: FlightSettings, dt: number): { stickX: number; stickY: number; collective: number } {
  const g = groundSpeed(h);
  // trim slowly into the wind once nearly stopped
  if (Math.hypot(g.fwd, g.right) < 6) {
    hold.trimF = clamp(hold.trimF + 0.012 * g.fwd * dt, -8 * DEG, 8 * DEG);
    hold.trimR = clamp(hold.trimR + 0.012 * g.right * dt, -8 * DEG, 8 * DEG);
  }
  // moving forward: nose up; drifting right: bank left
  const pitchWant = clamp(SPEED_GAIN * g.fwd + hold.trimF, -MAX_NOSE_DOWN, MAX_NOSE_UP);
  // Easy: a held bank is a steady turn, not a sideways lean, so no bank trim: a sideways drift
  // turns the nose toward the wind until it comes from ahead, and the pitch trim holds it there.
  // The drift's rate of change damps that turn, so the nose does not swing past the wind.
  const dRight = dt > 0 ? (g.right - hold.prevRight) / dt : 0;
  hold.prevRight = g.right;
  const rollWant = s.realisticFlight
    ? clamp(-SPEED_GAIN * g.right - hold.trimR, -MAX_BANK, MAX_BANK)
    : clamp(-SPEED_GAIN * g.right - EASY_DRIFT_DAMP * dRight, -MAX_BANK, MAX_BANK);
  const pitchRateMax = (s.realisticFlight ? 20 : 14) * DEG;
  const stickY = clamp((-1.6 * (pitchWant - h.pitch)) / pitchRateMax, -1, 1);
  let stickX: number;
  if (s.realisticFlight) stickX = clamp((2 * (rollWant - h.roll)) / (45 * DEG), -1, 1);
  else stickX = clamp(rollWant / frameOf(h.frame).easyBank, -1, 1); // Easy holds the bank the stick asks for

  // height: back to the held altitude, but never below the safe height over this ground
  const floor = h.y - h.agl + HOVER_MIN_AGL;
  const target = Math.max(hold.altitude, floor);
  const vyWant = clamp(0.5 * (target - h.y), -600 * FPM, 1000 * FPM);
  const collective = collectiveForClimb(vyWant, hold, h, s, dt);
  if (!hold.settled && Math.hypot(g.fwd, g.right) < HOVER_SPEED && Math.abs(h.vy) < 0.5) hold.settled = true;
  return { stickX, stickY, collective };
}

/**
 * The collective movement this step that brings the climb rate to `vyWant` (m/s). Realistic
 * keeps a learnt trim in `state.trimLever`.
 */
export function collectiveForClimb(vyWant: number, state: { trimLever: number }, h: Heli, s: FlightSettings, dt: number): number {
  if (s.realisticFlight) {
    // the lever's lag behind the stick makes a pure nudge overshoot, so set a lever position:
    // a learnt trim plus a share of the climb-rate error
    const err = vyWant - h.vy;
    state.trimLever = clamp(state.trimLever + 0.012 * err * dt, 0, 1);
    const lever = clamp(state.trimLever + 0.03 * err, 0, 1);
    return clamp(lever - h.lever, -0.8 * dt, 0.8 * dt);
  }
  // Easy: the lever sets the climb rate, so go straight to the lever for the wanted climb
  const hoverColl = (massKg(h) * G) / (thrustMax(h) * EASY_LIFT);
  const perLever = EASY_MAX_CLIMB / Math.max(0.05, 1 - hoverColl);
  const lever = clamp(hoverColl + vyWant / perLever, 0, 1);
  return clamp(lever - h.lever, -0.8 * dt, 0.8 * dt);
}

/** Ground speed in knots, for the radio. */
export function groundKt(h: Heli): number {
  return Math.hypot(h.vx, h.vz) / KT;
}
