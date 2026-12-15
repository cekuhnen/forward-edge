import { describe, expect, it } from 'vitest';
import { DEG, FPM, FT, KT } from './math';
import { createFlyingHeli, createHeli, noControls, stepHeli, airspeedKt, type Env, type Heli, type FlightSettings, type Controls } from './flight';
import { generateWorld, makeHill, type World } from './terrain';

const DT = 1 / 60;
const flat: World = { seed: 0, hills: [], roads: [], rivers: [], fields: [], buildings: [], bases: [], home: { name: '', x: 0, z: 0, w: 0, l: 0, friendly: true, forward: false }, grid: new Map(), scenery: { tufts: [], parcels: [], rows: [] } };
const env = (world = flat): Env => ({ world, windX: 0, windZ: 0, tempF: 76, turbulence: false });
const REAL: FlightSettings = { realisticFlight: true, realisticLanding: true, pedalMode: 'tap' };

function run(h: Heli, seconds: number, ctl: (h: Heli) => Partial<Controls> = () => ({}), e = env(), s = REAL) {
  const events = [];
  for (let t = 0; t < seconds; t += DT) events.push(stepHeli(h, { ...noControls(), ...ctl(h) }, e, s, DT));
  return events;
}

/** Simple autopilot holding attitude targets with the stick and a collective value. */
const hold = (pitchDeg: number, rollDeg: number, lever?: number) => (h: Heli): Partial<Controls> => ({
  stickY: Math.max(-1, Math.min(1, (h.pitch - pitchDeg * DEG) * 8)),
  stickX: Math.max(-1, Math.min(1, (rollDeg * DEG - h.roll) * 8)),
  collective: lever === undefined ? 0 : lever - h.lever,
});

describe('hover', () => {
  it('holds altitude out of ground effect at about 85-95% collective', () => {
    // find the collective that gives zero climb at 300 ft
    let found = -1;
    for (let lever = 0.7; lever <= 1.0; lever += 0.01) {
      const h = createFlyingHeli(0, 0, 0, 300 * FT);
      h.lever = h.coll = lever;
      run(h, 20, hold(0, 0, lever));
      if (h.vy > 0) {
        found = lever;
        break;
      }
    }
    expect(found).toBeGreaterThan(0.82);
    expect(found).toBeLessThan(0.96);
  });

  it('lifts off into a low hover on the ground cushion', () => {
    const h = createFlyingHeli(0, 0, 0, 0);
    h.onGround = true;
    run(h, 15, hold(0, 0, 0.65));
    expect(h.onGround).toBe(true);
    const ev = run(h, 25, hold(0, 0, 0.76));
    expect(ev.some((e) => e.liftoff)).toBe(true);
    expect(h.y / FT).toBeGreaterThan(4);
    expect(h.y / FT).toBeLessThan(40);
  });
});

describe('start-up', () => {
  it('spools engines and rotor before the rotor can lift', () => {
    const h = createHeli(0, 0, 0);
    run(h, 0.1, () => ({ toggleEngine1: true, toggleEngine2: true }));
    run(h, 0.05);
    run(h, 7);
    expect(h.eng[0]).toBeGreaterThan(0.95);
    expect(h.rotor).toBe(0);
    let first = true;
    run(h, 8, () => {
      const r = { toggleRotor: first };
      first = false;
      return r;
    });
    expect(h.rotorEngaged).toBe(true);
    expect(h.rotor).toBeGreaterThan(0.9);
    expect(h.onGround).toBe(true);
  });
});

describe('forward flight', () => {
  it('pitching nose down builds a cruise speed of 100-170 kt', () => {
    const h = createFlyingHeli(0, 0, 0, 500 * FT);
    h.lever = h.coll = 0.88;
    run(h, 60, hold(-12, 0, 0.88));
    const kt = airspeedKt(h, env());
    expect(kt).toBeGreaterThan(100);
    expect(kt).toBeLessThan(170);
  });

  it('a level flight attitude at maximum nose-down does not pass the never-exceed speed', () => {
    const h = createFlyingHeli(0, 0, 0, 3000 * FT);
    h.lever = h.coll = 1;
    run(h, 60, hold(-25, 0, 1));
    expect(airspeedKt(h, env())).toBeLessThan(197);
  });

  it('a banked turn at speed changes heading and keeps speed', () => {
    const h = createFlyingHeli(0, 0, 0, 500 * FT, 120);
    h.pitch = -9 * DEG;
    h.lever = h.coll = 0.85;
    run(h, 10, hold(-9, 30, 0.85));
    expect(h.heading).toBeGreaterThan(40 * DEG);
    expect(airspeedKt(h, env())).toBeGreaterThan(90);
  });

  it('rolling in the hover skids sideways without turning', () => {
    const h = createFlyingHeli(0, 0, 0, 300 * FT);
    h.lever = h.coll = 0.9;
    run(h, 5, hold(0, 10, 0.9));
    expect(Math.abs(h.heading)).toBeLessThan(2 * DEG);
    expect(h.vx).toBeGreaterThan(3);
  });

  it('a steeper sidestep from the hover keeps the nose still and settles at a modest speed', () => {
    const h = createFlyingHeli(0, 0, 0, 300 * FT);
    h.lever = h.coll = 0.9;
    run(h, 8, hold(0, 20, 0.9));
    expect(Math.abs(h.heading)).toBeLessThan(2 * DEG);
    expect(Math.hypot(h.vx, h.vz) / KT).toBeLessThan(40);
  });

  it('a slow bank into a headwind stays a sidestep, as in calm air', () => {
    // 20 kt from the north, nose north, creeping forward at 5 kt over the ground: 25 kt of airspeed
    const windy: Env = { ...env(), windZ: 20 * KT };
    const h = createFlyingHeli(0, 0, 0, 300 * FT);
    h.vz = -5 * KT;
    h.lever = h.coll = 0.9;
    run(h, 8, hold(0, 20, 0.9), windy);
    expect(Math.abs(h.heading)).toBeLessThan(2 * DEG);
  });

  it('a bank at cruise into a headwind still turns', () => {
    const windy: Env = { ...env(), windZ: 20 * KT };
    const h = createFlyingHeli(0, 0, 0, 300 * FT, 80);
    h.pitch = -6 * DEG;
    h.lever = h.coll = 0.9;
    run(h, 8, hold(-6, 20, 0.9), windy);
    expect(h.heading).toBeGreaterThan(30 * DEG);
  });

  it('the tail rotor turns the nose only when slow', () => {
    const h = createFlyingHeli(0, 0, 0, 300 * FT);
    h.lever = h.coll = 0.9;
    let tapped = false;
    run(h, 3, (x) => ({ ...hold(0, 0, 0.9)(x), pedalRight: tapped ? 0 : ((tapped = true), 2) }));
    expect(h.heading).toBeGreaterThan(20 * DEG);
  });
});

describe('autorotation', () => {
  it('with the rotor disengaged at 80 kt the descent is survivable and rotor speed holds', () => {
    const h = createFlyingHeli(0, 0, 0, 2000 * FT, 80);
    h.pitch = -5 * DEG;
    h.lever = h.coll = 0.85;
    run(h, 0.05, () => ({ toggleRotor: true }));
    run(h, 15, hold(-5, 0));
    const fpm = -h.vy / FPM;
    expect(fpm).toBeGreaterThan(1200);
    expect(fpm).toBeLessThan(4000);
    expect(h.rotor).toBeGreaterThan(0.85);
    expect(h.rotor).toBeLessThan(1.25);
  });

  it('rotor stops when engaged to dead engines', () => {
    const h = createFlyingHeli(0, 0, 0, 2000 * FT);
    h.engOn = [false, false];
    run(h, 6, hold(0, 0));
    expect(h.rotor).toBeLessThan(0.2);
  });
});

describe('landing', () => {
  it('a gentle touchdown is perfect', () => {
    const h = createFlyingHeli(0, 0, 0, 2);
    h.vy = -1.5;
    h.lever = h.coll = 0.7;
    const ev = run(h, 3, hold(0, 0));
    expect(ev.find((e) => e.touchdown)?.touchdown).toBe('perfect');
    expect(h.crashed).toBe(false);
  });

  it('a fast descent is a crash', () => {
    const h = createFlyingHeli(0, 0, 0, 30);
    h.vy = -12;
    h.lever = h.coll = 0;
    run(h, 4, hold(0, 0, 0));
    expect(h.crashed).toBe(true);
  });

  it('touching down on a hillside is a crash', () => {
    const hill = makeHill(0, 0, 100, 300, 4, 0, 1, 0);
    const world: World = { ...flat, hills: [hill], grid: new Map([[0, [hill]], [-1 * 10007 + 0, [hill]], [0 * 10007 - 1, [hill]], [-1 * 10007 - 1, [hill]]]) };
    const h = createFlyingHeli(150, 0, 0, 60);
    h.vy = -1;
    h.lever = h.coll = 0.7;
    run(h, 8, hold(0, 0), env(world));
    expect(h.crashed).toBe(true);
    expect(h.crashReason).toContain('SLOPE');
  });

  it('easy landing forgives a firm arrival', () => {
    const h = createFlyingHeli(0, 0, 0, 1);
    h.vy = -5;
    h.vx = 8 * KT;
    const ev = run(h, 2, hold(0, 0), env(), { realisticFlight: true, realisticLanding: false, pedalMode: 'tap' });
    expect(ev.find((e) => e.touchdown)?.touchdown).toBe('perfect');
  });
});

describe('on the ground', () => {
  const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'hold' };
  // a strong crosswind, from the left of a north-facing craft
  const gale: Env = { ...env(), windX: 35 * KT, windZ: 10 * KT };

  it('a parked craft does not drift in the wind', () => {
    const h = createHeli(0, 0, 0);
    run(h, 60, () => ({}), gale);
    expect(Math.hypot(h.x, h.z)).toBeLessThan(0.01);
  });

  for (const [name, s] of [['realistic', REAL], ['easy', EASY]] as const) {
    it(`${name}: turning at flat pitch, the skids hold it against the wind`, () => {
      const h = createFlyingHeli(0, 0, 0, 0);
      h.onGround = true;
      h.lever = h.coll = 0;
      run(h, 60, hold(0, 0, 0), gale, s);
      expect(h.onGround).toBe(true);
      expect(Math.hypot(h.x, h.z)).toBeLessThan(0.01);
    });
  }

  it('a touchdown with some speed slides to a stop', () => {
    const h = createFlyingHeli(0, 0, 0, 0.3);
    h.vy = -0.5;
    h.vz = -3 * KT;
    h.lever = h.coll = 0.4;
    run(h, 3, hold(0, 0, 0.4));
    expect(h.onGround).toBe(true);
    expect(Math.hypot(h.vx, h.vz)).toBe(0);
  });
});

describe('world', () => {
  it('starts on flat ground at the home base', () => {
    const w = generateWorld(1986);
    expect(w.hills.length).toBeGreaterThan(50);
    const h = createHeli(w.home.x, w.home.z, 0);
    run(h, 1, () => ({}), env(w));
    expect(h.crashed).toBe(false);
    expect(h.y).toBe(0);
  });
});

describe('easy mode', () => {
  const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'tap' };

  it('hovers at about 75-85% collective, leaving room to climb', () => {
    let found = -1;
    for (let lever = 0.6; lever <= 1.0; lever += 0.01) {
      const h = createFlyingHeli(0, 0, 0, 300 * FT);
      h.lever = h.coll = lever;
      run(h, 20, () => ({}), env(), EASY);
      if (h.vy > 0) {
        found = lever;
        break;
      }
    }
    expect(found).toBeGreaterThan(0.72);
    expect(found).toBeLessThan(0.86);
  });

  it('holds a steady bank while the stick is held and levels when released', () => {
    const h = createFlyingHeli(0, 0, 0, 500 * FT, 90);
    h.lever = h.coll = 0.85;
    const before = h.heading;
    run(h, 5, () => ({ stickX: 1 }), env(), EASY);
    expect(h.roll / DEG).toBeGreaterThan(27);
    expect(h.roll / DEG).toBeLessThan(31);
    expect((h.heading - before) / DEG).toBeGreaterThan(20);
    run(h, 4, () => ({}), env(), EASY);
    expect(Math.abs(h.roll / DEG)).toBeLessThan(1);
  });

  it('the arrows turn just as briskly at 120 knots as in the hover', () => {
    const rate = (kt: number) => {
      const h = createFlyingHeli(0, 0, 0, 500 * FT, kt);
      h.lever = h.coll = 0.8;
      run(h, 2, () => ({ stickX: 1 }), env(), EASY);
      const before = h.heading;
      run(h, 1, () => ({ stickX: 1 }), env(), EASY);
      return (h.heading - before) / DEG;
    };
    expect(rate(0)).toBeGreaterThan(20);
    expect(rate(120)).toBeGreaterThan(20);
  });

  for (const kt0 of [0, 20, 35]) {
    it(`banking low and slow at ${kt0} kt turns the nose and never builds up speed or a sideways slide`, () => {
      const h = createFlyingHeli(0, 0, 0, 5 * FT, kt0);
      h.lever = h.coll = 0.8;
      let fastest = 0;
      run(h, 3, (x) => {
        fastest = Math.max(fastest, Math.hypot(x.vx, x.vz) / KT);
        return { stickX: 1, collective: (5 * FT - x.y) * 0.02 - x.vy * 0.02 };
      }, env(), EASY);
      expect(h.heading / DEG).toBeGreaterThan(30);
      expect(fastest).toBeLessThan(kt0 + 2);
      const ur = h.vx * Math.cos(h.heading) + h.vz * Math.sin(h.heading);
      expect(Math.abs(ur) / KT).toBeLessThan(2);
    });
  }

  it('turning downwind from a slow crawl into the wind does not throw the wind onto the ground speed', () => {
    // 20 kt from the north, nose north, 5 kt over the ground: a half turn used to leave 40 kt
    const windy: Env = { ...env(), windZ: 20 * KT };
    const h = createFlyingHeli(0, 0, 0, 300 * FT);
    h.vz = -5 * KT;
    h.lever = h.coll = 0.8;
    let fastest = 0;
    run(h, 7.5, (x) => {
      fastest = Math.max(fastest, Math.hypot(x.vx, x.vz) / KT);
      return { stickX: 1 };
    }, windy, EASY);
    expect(h.heading / DEG).toBeGreaterThan(150);
    expect(fastest).toBeLessThan(12);
  });
});

describe('tail rotor modes', () => {
  const hover = () => {
    const h = createFlyingHeli(0, 0, 0, 100 * FT);
    h.lever = h.coll = 0.85;
    return h;
  };
  const EASY_HOLD: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'hold' };
  const EASY_TAP: FlightSettings = { ...EASY_HOLD, pedalMode: 'tap' };

  it('hold mode: turns faster the longer the key is held, slows down on release', () => {
    const h = hover();
    run(h, 0.5, () => ({ pedalHold: 1 }), env(), EASY_HOLD);
    const early = h.yawRate;
    run(h, 1.5, () => ({ pedalHold: 1 }), env(), EASY_HOLD);
    expect(h.yawRate).toBeGreaterThan(early * 2);
    expect(h.yawRate / DEG).toBeGreaterThan(30);
    run(h, 0.5, () => ({}), env(), EASY_HOLD);
    expect(h.yawRate / DEG).toBeGreaterThan(5); // slows down gradually, not instantly
    run(h, 2, () => ({}), env(), EASY_HOLD);
    expect(Math.abs(h.yawRate / DEG)).toBeLessThan(1);
    const left = hover();
    run(left, 1, () => ({ pedalHold: -1 }), env(), EASY_HOLD);
    expect(left.yawRate).toBeLessThan(0);
  });

  it('tap mode: each tap adds turn rate, which stays until X', () => {
    const h = hover();
    run(h, 0.017, () => ({ pedalRight: 1 }), env(), EASY_TAP);
    run(h, 1.5, () => ({}), env(), EASY_TAP);
    const one = h.yawRate;
    run(h, 0.017, () => ({ pedalRight: 1 }), env(), EASY_TAP);
    run(h, 1.5, () => ({}), env(), EASY_TAP);
    expect(h.yawRate).toBeGreaterThan(one * 1.8);
    run(h, 0.017, () => ({ pedalStop: true }), env(), EASY_TAP);
    run(h, 1.5, () => ({}), env(), EASY_TAP);
    expect(Math.abs(h.yawRate / DEG)).toBeLessThan(0.5);
  });

  it('easy: A and D still turn the nose at 120 knots; realistic: they do not', () => {
    const fast = (s: FlightSettings) => {
      const h = createFlyingHeli(0, 0, 0, 500 * FT, 120);
      h.lever = h.coll = 0.85;
      h.pitch = -9 * DEG;
      run(h, 2, (x) => ({ ...hold(-9, 0, 0.85)(x), pedalHold: 1 }), env(), s);
      return h.yawRate / DEG;
    };
    expect(fast(EASY_HOLD)).toBeGreaterThan(25);
    expect(Math.abs(fast({ ...EASY_HOLD, realisticFlight: true }))).toBeLessThan(1);
  });

  it('still works while drifting at 10 knots', () => {
    const h = createFlyingHeli(0, 0, 0, 100 * FT, 10);
    h.lever = h.coll = 0.85;
    run(h, 2, () => ({ pedalHold: 1 }), env(), EASY_HOLD);
    expect(h.yawRate / DEG).toBeGreaterThan(25);
  });
});

describe('collective response', () => {
  /** Climb rate in fpm, sampled each second, after raising the lever by `step` from a steady hover. */
  function response(s: FlightSettings, step: number) {
    let hover = 0;
    for (let l = 0.6; l <= 1; l += 0.002) {
      const h = createFlyingHeli(0, 0, 0, 300 * FT);
      h.lever = h.coll = l;
      run(h, 15, () => ({}), env(), s);
      if (h.vy > 0) {
        hover = l;
        break;
      }
    }
    const h = createFlyingHeli(0, 0, 0, 300 * FT);
    h.lever = h.coll = hover;
    run(h, 5, () => ({}), env(), s);
    h.lever = Math.min(1, hover + step);
    const rates: number[] = [];
    for (let i = 0; i < 10; i++) {
      run(h, 1, () => ({}), env(), s);
      rates.push(h.vy / FPM);
    }
    return rates;
  }

  it('easy: one small tap gives about 100 fpm, settled within 2 seconds', () => {
    const r = response({ realisticFlight: false, realisticLanding: false, pedalMode: 'hold' }, 0.008);
    expect(r[1]).toBeGreaterThan(80);
    expect(r[9]).toBeGreaterThan(90);
    expect(r[9]).toBeLessThan(130);
    expect(r[9] - r[2]).toBeLessThan(10);
  });

  it('easy: full lever climbs at about 2500 fpm', () => {
    const r = response({ realisticFlight: false, realisticLanding: false, pedalMode: 'hold' }, 1);
    expect(r[9]).toBeGreaterThan(2300);
    expect(r[9]).toBeLessThan(2600);
  });

  it('realistic: the climb rate settles within about 6 seconds', () => {
    const r = response(REAL, 0.06);
    expect(r[5]).toBeGreaterThan(0.85 * r[9]);
  });
});

describe('thrust vector', () => {
  /** Climb rate (fpm) and ground speed (kt) after 15 s at full lever, holding a pitch attitude. */
  function fullLever(s: FlightSettings, pitchDeg: number) {
    const h = createFlyingHeli(0, 0, 0, 1000 * FT);
    h.lever = h.coll = 1;
    h.pitch = pitchDeg * DEG;
    run(h, 15, hold(pitchDeg, 0, 1), env(), s);
    return { fpm: h.vy / FPM, kt: Math.hypot(h.vx, h.vz) / KT };
  }

  it('easy: pitch moves the craft but never changes the height', () => {
    const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'hold' };
    const level = fullLever(EASY, 0);
    const steep = fullLever(EASY, -20);
    expect(level.fpm).toBeGreaterThan(2300);
    expect(Math.abs(steep.fpm - level.fpm)).toBeLessThan(30);
    expect(steep.kt).toBeGreaterThan(60);
  });

  it('realistic: nosing down at full lever trades climb for speed', () => {
    const level = fullLever(REAL, 0);
    const down = fullLever(REAL, -25);
    expect(down.kt).toBeGreaterThan(level.kt + 60);
    expect(down.fpm).toBeLessThan(level.fpm + 400);
  });
});

describe('realistic push-over', () => {
  it('nosing down at speed starts a descent within about two seconds', () => {
    const h = createFlyingHeli(0, 0, 0, 2000 * FT, 100);
    h.pitch = -8 * DEG;
    h.lever = h.coll = 0.74;
    run(h, 5, hold(-8, 0, 0.74));
    const before = h.vy / FPM;
    run(h, 2, hold(-20, 0, 0.74));
    expect(h.vy / FPM).toBeLessThan(before - 300);
  });

  it('raising the nose at speed balloons the craft upward', () => {
    const h = createFlyingHeli(0, 0, 0, 2000 * FT, 100);
    h.pitch = -8 * DEG;
    h.lever = h.coll = 0.74;
    run(h, 5, hold(-8, 0, 0.74));
    const before = h.vy / FPM;
    run(h, 3, hold(10, 0, 0.74));
    expect(h.vy / FPM).toBeGreaterThan(before + 300);
  });
});

describe('easy dive', () => {
  const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'hold' };
  /** Level at 100 kt with the lever at the hover, then the nose held at pitchDeg. */
  function dive(pitchDeg: number, seconds: number) {
    const h = createFlyingHeli(0, 0, 0, 5000 * FT, 100);
    h.lever = h.coll = 0.8;
    run(h, 3, hold(0, 0, 0.8), env(), EASY);
    const y0 = h.y;
    run(h, seconds, hold(pitchDeg, 0, 0.8), env(), EASY);
    return { h, fpm: h.vy / FPM, kt: Math.hypot(h.vx, h.vz) / KT, lost: (y0 - h.y) / FT };
  }

  it('down to 25 degrees the nose still never changes the height', () => {
    const d = dive(-25, 10);
    expect(Math.abs(d.fpm)).toBeLessThan(250);
    expect(d.kt).toBeGreaterThan(120);
  });

  it('past 25 degrees the craft dives, the steeper the faster', () => {
    const shallow = dive(-35, 8);
    const steep = dive(-60, 8);
    expect(shallow.fpm).toBeLessThan(-1500);
    expect(steep.fpm).toBeLessThan(-6000);
    expect(steep.fpm).toBeLessThan(shallow.fpm - 3000);
    // a dive pushes no harder forward than full tilt does
    expect(steep.kt).toBeLessThan(dive(-25, 8).kt + 5);
  });

  it('a dive can be pulled out of within a few hundred feet', () => {
    const { h } = dive(-60, 6);
    const y0 = h.y;
    let t = 0;
    while (h.vy < -500 * FPM && t < 15) {
      run(h, 0.1, hold(0, 0, 0.8), env(), EASY);
      t += 0.1;
    }
    expect(t).toBeLessThan(6);
    expect((y0 - h.y) / FT).toBeLessThan(900);
  });
});

describe('attitude limits', () => {
  const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'hold' };

  it('easy: the nose eases into a 25 degree limit up and a 60 degree dive limit down', () => {
    const down = createFlyingHeli(0, 0, 0, 9000 * FT);
    down.lever = down.coll = 0.8;
    run(down, 0.5, () => ({ stickY: 1 }), env(), EASY);
    expect(down.pitch / DEG).toBeLessThan(-3); // it does move
    run(down, 6, () => ({ stickY: 1 }), env(), EASY);
    expect(down.pitch / DEG).toBeGreaterThan(-60.01);
    expect(down.pitch / DEG).toBeLessThan(-58);
    const up = createFlyingHeli(0, 0, 0, 3000 * FT);
    up.lever = up.coll = 0.8;
    run(up, 4, () => ({ stickY: -1 }), env(), EASY);
    expect(up.pitch / DEG).toBeLessThan(25.01);
    expect(up.pitch / DEG).toBeGreaterThan(23);
  });

  it('realistic: the craft can roll all the way round', () => {
    const h = createFlyingHeli(0, 0, 0, 5000 * FT, 100);
    h.lever = h.coll = 0.8;
    let maxRoll = 0;
    let sawInverted = false;
    run(h, 8, (x) => {
      maxRoll = Math.max(maxRoll, Math.abs(x.roll));
      if (Math.abs(x.roll) > 170 * DEG) sawInverted = true;
      return { stickX: 1 };
    });
    expect(sawInverted).toBe(true);
    expect(maxRoll / DEG).toBeGreaterThan(170);
  });

  it('realistic: the nose can go past vertical (a loop)', () => {
    const h = createFlyingHeli(0, 0, 0, 5000 * FT, 120);
    h.lever = h.coll = 0.8;
    let passedVertical = false;
    run(h, 12, (x) => {
      // past vertical the heading flips round and the craft is on its back
      if (Math.abs(x.roll) > 170 * DEG && x.pitch > 30 * DEG) passedVertical = true;
      return { stickY: -1 };
    });
    expect(passedVertical).toBe(true);
  });

  it('realistic: rolling inverted near the ground ends in a crash', () => {
    const h = createFlyingHeli(0, 0, 0, 300 * FT, 80);
    h.lever = h.coll = 0.8;
    const ev = run(h, 20, () => ({ stickX: 1 }));
    expect(ev.some((e) => e.crash)).toBe(true);
  });
});

describe('banked turn', () => {
  for (const rollDeg of [45, 72]) {
    it(`keeps turning for as long as a ${rollDeg} degree bank is held`, () => {
      const h = createFlyingHeli(0, 0, 0, 2000, 100);
      h.lever = h.coll = 0.9;
      h.pitch = -6 * DEG;
      h.roll = rollDeg * DEG;
      for (let second = 0; second < 20; second++) {
        const before = h.heading;
        run(h, 1);
        expect(Math.atan2(Math.sin(h.heading - before), Math.cos(h.heading - before))).toBeGreaterThan(5 * DEG); // heading wraps at 180
        expect(Math.abs(airspeedKt(h, env()))).toBeGreaterThan(45);
      }
    });
  }
});

describe('slow banked turn (realistic)', () => {
  it('a 25 degree bank at 25 knots after a pedal kick keeps turning instead of hanging banked and sliding off', () => {
    const h = createFlyingHeli(0, 0, 0, 2000, 25);
    h.lever = h.coll = 0.82;
    let t = 0;
    for (let second = 0; second < 18; second++) {
      const before = h.heading;
      run(h, 1, (x) => ({ ...hold(-3, 25, 0.82)(x), pedalHold: (t += DT) < 2 ? 1 : 0 }), env(), { ...REAL, pedalMode: 'hold' });
      if (second >= 5) {
        expect(Math.atan2(Math.sin(h.heading - before), Math.cos(h.heading - before))).toBeGreaterThan(5 * DEG);
        // the nose stays with the flight path: no big sideways slide
        const ur = h.vx * Math.cos(h.heading) + h.vz * Math.sin(h.heading);
        const uf = h.vx * Math.sin(h.heading) - h.vz * Math.cos(h.heading);
        expect(Math.abs(Math.atan2(ur, uf))).toBeLessThan(20 * DEG);
      }
    }
  });

  it('a banked dive with the lever down turns gently, not on rails', () => {
    const h = createFlyingHeli(0, 0, 0, 2000, 100);
    h.lever = h.coll = 0.3;
    run(h, 4, hold(-20, 30));
    const ur = h.vx * Math.cos(h.heading) + h.vz * Math.sin(h.heading);
    const uf = h.vx * Math.sin(h.heading) - h.vz * Math.cos(h.heading);
    expect(Math.abs(Math.atan2(ur, uf))).toBeLessThan(15 * DEG);
  });
});

describe('pulling back in a turn', () => {
  const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'tap' };
  /** Turn of the flight path, degrees a second, over `seconds`; also the most g felt and the end speed. */
  const turnOf = (h: Heli, seconds: number, ctl: (h: Heli) => Partial<Controls>, s: FlightSettings) => {
    let turned = 0, peakG = 0;
    for (let t = 0; t < seconds; t += DT) {
      const [vx, vy, vz] = [h.vx, h.vy, h.vz];
      stepHeli(h, { ...noControls(), ...ctl(h) }, env(), s, DT);
      turned += Math.atan2(vx * h.vz - vz * h.vx, vx * h.vx + vz * h.vz);
      peakG = Math.max(peakG, Math.hypot(h.vx - vx, h.vy - vy + 9.81 * DT, h.vz - vz) / DT / 9.81);
    }
    return { rate: Math.abs(turned / seconds) / DEG, peakG, kt: Math.hypot(h.vx, h.vz) / KT };
  };
  const banked = (kt: number) => {
    const h = createFlyingHeli(0, 0, 0, 2000, kt);
    h.lever = h.coll = 1;
    run(h, 2, hold(-kt / 12.5, 60));
    return h;
  };
  const bank60 = (h: Heli) => ({ stickX: Math.max(-1, Math.min(1, (60 * DEG - h.roll) * 8)) });

  it('realistic: aft cyclic in a 60 degree bank at 120 kt pulls about 2.5 g and turns far tighter, losing speed', () => {
    const steady = turnOf(banked(120), 3, (h) => ({ ...hold(-120 / 12.5, 60)(h) }), REAL);
    const h = banked(120);
    const pulled = turnOf(h, 3, (x) => ({ ...bank60(x), stickY: -1 }), REAL);
    expect(pulled.rate).toBeGreaterThan(1.5 * steady.rate);
    expect(pulled.peakG).toBeGreaterThan(2.2);
    expect(pulled.peakG).toBeLessThan(3.1);
    expect(pulled.kt).toBeLessThan(steady.kt - 5);
    // at the end of the pull the path is coming round at a real hard-turn rate
    expect(turnOf(h, 0.5, (x) => ({ ...bank60(x), stickY: -1 }), REAL).rate).toBeGreaterThan(18);
  });

  it('realistic: a hard pull never loads the rotor past MAX_LOAD', () => {
    const h = createFlyingHeli(0, 0, 0, 2000, 150);
    h.lever = h.coll = 1;
    expect(turnOf(h, 4, () => ({ stickY: -1 }), REAL).peakG).toBeLessThan(3.1);
  });

  it('easy: pulling back while banked turns faster, and the nose coming up costs speed', () => {
    const fly = (stickY: number) => {
      const h = createFlyingHeli(0, 0, 0, 500 * FT, 100);
      h.lever = h.coll = 0.8;
      run(h, 1, () => ({ stickX: 1 }), env(), EASY);
      return turnOf(h, 2, () => ({ stickX: 1, stickY }), EASY);
    };
    const plain = fly(0), pulled = fly(-1);
    expect(pulled.rate).toBeGreaterThan(1.3 * plain.rate);
    expect(pulled.kt).toBeLessThan(plain.kt - 4);
  });

  it('easy: in the hover, pulling back does not speed up the turn', () => {
    const spin = (stickY: number) => {
      const h = createFlyingHeli(0, 0, 0, 500 * FT, 0);
      h.lever = h.coll = 0.8;
      run(h, 1, () => ({ stickX: 1 }), env(), EASY);
      const before = h.heading;
      run(h, 1, () => ({ stickX: 1, stickY }), env(), EASY);
      return (h.heading - before) / DEG;
    };
    expect(spin(-1)).toBeLessThan(spin(0) * 1.1);
  });
});

describe('engine out or damaged', () => {
  const EASY: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'tap' };
  /** Fully loaded, flying, with engine 2 off or held to `cap` of its power. */
  const crippled = (kt: number, cap: number) => {
    const h = createFlyingHeli(0, 0, 0, 300 * FT, kt);
    if (cap === 0) h.engOn[1] = false;
    else h.engCap[1] = cap;
    return h;
  };
  const climbAt = (h: Heli, s: FlightSettings, lever: number, pitchDeg = 0) => {
    run(h, 20, hold(pitchDeg, 0, lever), env(), s);
    return h.vy / FPM;
  };
  const topSpeed = (h: Heli) => {
    // nose hard down at the hover lever: the speed it settles at
    run(h, 90, (x) => ({ ...hold(-25, 0)(x), collective: 0.81 - x.lever }), env(), EASY);
    return airspeedKt(h, env());
  };

  it('easy: on one engine more lever is always more climb, and full lever still climbs', () => {
    const rates = [0.85, 0.9, 0.95, 1].map((l) => climbAt(crippled(0, 0), EASY, l));
    for (let i = 1; i < rates.length; i++) expect(rates[i]).toBeGreaterThanOrEqual(rates[i - 1] - 1);
    expect(rates[3]).toBeGreaterThan(1000);
    // but not as hard as on two
    expect(rates[3]).toBeLessThan(climbAt(createFlyingHeli(0, 0, 0, 300 * FT), EASY, 1) - 500);
  });

  it('easy: on one engine the craft flies slower, on a damaged one a little slower', () => {
    const two = topSpeed(createFlyingHeli(0, 0, 0, 300 * FT, 60));
    const damaged = topSpeed(crippled(60, 0.5));
    const one = topSpeed(crippled(60, 0));
    expect(damaged).toBeLessThan(two - 5);
    expect(one).toBeLessThan(damaged - 5);
    expect(one).toBeGreaterThan(two * 0.6);
  });

  it('realistic: a damaged engine still helps, so at cruise speed the craft climbs better than on one', () => {
    const damaged = climbAt(crippled(60, 0.5), REAL, 1, -60 / 12.5);
    const one = climbAt(crippled(60, 0), REAL, 1, -60 / 12.5);
    expect(damaged).toBeGreaterThan(one + 200);
  });
});
