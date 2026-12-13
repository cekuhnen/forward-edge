// Units and small math helpers. The simulation works in SI units internally
// (metres, seconds, kilograms, radians); gauges convert for display.

export const KT = 0.514444; // metres per second in one knot
export const FT = 0.3048; // metres in one foot
export const FPM = FT / 60; // metres per second in one foot per minute
export const LB = 0.45359237; // kilograms in one pound
export const G = 9.80665;
export const DEG = Math.PI / 180;

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** First-order lag: move `cur` toward `target` with time constant `tau` seconds. */
export function lag(cur: number, target: number, tau: number, dt: number): number {
  return cur + (target - cur) * Math.min(1, dt / tau);
}

/** Move toward target by at most `rate * dt`. */
export function approach(cur: number, target: number, rate: number, dt: number): number {
  const d = target - cur;
  const s = rate * dt;
  return Math.abs(d) <= s ? target : cur + Math.sign(d) * s;
}

/** Wrap an angle in radians to [0, 2π). */
export function wrap2pi(a: number): number {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}

/** Wrap an angle in radians to (-π, π]. */
export function wrapPi(a: number): number {
  let t = wrap2pi(a);
  if (t > Math.PI) t -= 2 * Math.PI;
  return t;
}

/** Roughly normal random number, mean 0, deviation about 1. */
export function gauss(rand: () => number): number {
  return (rand() + rand() + rand() + rand() - 2) * 1.73;
}

/** Deterministic PRNG (mulberry32). Returns floats in [0, 1). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
