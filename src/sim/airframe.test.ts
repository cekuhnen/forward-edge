import { describe, expect, it } from 'vitest';
import { DEG, FT } from './math';
import { airspeedKt, createHeli, noControls, stepHeli, type Controls, type Env, type FlightSettings, type Heli } from './flight';
import type { FrameId } from './airframe';
import { hoverControls, startHover } from './autopilot';
import type { World } from './terrain';

const DT = 1 / 60;
const flat: World = { seed: 0, hills: [], roads: [], rivers: [], fields: [], buildings: [], bases: [], home: { name: '', x: 0, z: 0, w: 0, l: 0, friendly: true, forward: false }, grid: new Map(), scenery: { tufts: [], parcels: [], rows: [] } };
const env: Env = { world: flat, windX: 0, windZ: 0, tempF: 76, turbulence: false };
const REAL: FlightSettings = { realisticFlight: true, realisticLanding: true, pedalMode: 'tap' };
const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'tap' };

function flying(frame: FrameId, alt = 500 * FT): Heli {
  const h = createHeli(0, 0, 0, alt, frame);
  h.engOn = [true, true];
  h.eng = [1, 1];
  h.rotorEngaged = true;
  h.rotor = 1;
  h.onGround = false;
  return h;
}

function run(h: Heli, seconds: number, ctl: (h: Heli) => Partial<Controls>, s: FlightSettings) {
  for (let t = 0; t < seconds; t += DT) stepHeli(h, { ...noControls(), ...ctl(h) }, env, s, DT);
}

const hold = (pitchDeg: number, rollDeg: number, lever: number) => (h: Heli): Partial<Controls> => ({
  stickY: Math.max(-1, Math.min(1, (h.pitch - pitchDeg * DEG) * 8)),
  stickX: Math.max(-1, Math.min(1, (rollDeg * DEG - h.roll) * 8)),
  collective: lever - h.lever,
});

/** Lever that holds height in the hover, realistic. */
function hoverLever(frame: FrameId): number {
  for (let lever = 0.5; lever <= 1.0; lever += 0.01) {
    const h = flying(frame);
    h.lever = h.coll = lever;
    run(h, 20, hold(0, 0, lever), REAL);
    if (h.vy > 0) return lever;
  }
  return 2;
}

/** Fastest level-ish speed: nose down as far as height holds. */
function topSpeed(frame: FrameId, s: FlightSettings): number {
  let best = 0;
  for (const pitch of [-6, -9, -12, -15, -18, -22]) {
    const h = flying(frame);
    h.lever = h.coll = s.realisticFlight ? 0.95 : 0.8;
    const y0 = h.y;
    run(h, 60, hold(pitch, 0, h.lever), s);
    if (Math.abs(h.y - y0) < 400) best = Math.max(best, airspeedKt(h, env));
  }
  return best;
}

function turnRate(frame: FrameId): number {
  const h = flying(frame);
  h.lever = h.coll = 0.5;
  run(h, 3, () => ({ stickX: 1 }), EASY);
  const before = h.heading;
  run(h, 2, () => ({ stickX: 1 }), EASY);
  return (h.heading - before) / 2 / DEG;
}

describe('airframes', () => {
  it('the Kiowa is slower flat out than the Apache: about 130 kt against 170', () => {
    for (const s of [REAL, EASY]) {
      const apache = topSpeed('apache', s), kiowa = topSpeed('kiowa', s);
      expect(apache).toBeGreaterThan(155);
      expect(kiowa).toBeGreaterThan(115);
      expect(kiowa).toBeLessThan(140);
    }
  });

  it('the Kiowa turns faster: a third again the Apache\'s rate at full bank', () => {
    expect(turnRate('apache')).toBeCloseTo(24, 0);
    expect(turnRate('kiowa')).toBeGreaterThan(30);
  });

  it('a lightly loaded Kiowa hovers with power to spare', () => {
    const k = hoverLever('kiowa');
    expect(k).toBeLessThan(0.85);
    expect(k).toBeGreaterThan(0.6);
  });

  it('one engine: either key starts it, and losing half of it stops it', () => {
    const h = createHeli(0, 0, 0, 0, 'kiowa');
    stepHeli(h, { ...noControls(), toggleEngine2: true }, env, EASY, DT);
    expect(h.engOn).toEqual([true, true]);
    h.engOn[1] = false; // a hit on it (damage.ts stops one half)
    stepHeli(h, noControls(), env, EASY, DT);
    expect(h.engOn).toEqual([false, false]);
  });

  it('the Apache is as before', () => {
    const h = createHeli(0, 0, 0);
    expect(h.frame).toBeUndefined();
    expect(h.fuel).toEqual([156, 218]);
  });

  it('hover hold keeps a Kiowa at its height, as it does an Apache', () => {
    for (const frame of ['apache', 'kiowa'] as FrameId[]) {
      for (const s of [EASY, REAL]) {
        const h = flying(frame, 70);
        h.lever = h.coll = 0.5;
        const hold = startHover(h);
        for (let t = 0; t < 30; t += DT) {
          const a = hoverControls(hold, h, s, DT);
          stepHeli(h, { ...noControls(), stickX: a.stickX, stickY: a.stickY, collective: a.collective }, env, s, DT);
        }
        expect(h.crashed).toBe(false);
        expect(Math.abs(h.y - 70)).toBeLessThan(5);
      }
    }
  });
});
