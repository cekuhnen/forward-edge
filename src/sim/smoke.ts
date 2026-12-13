// Smoke screens: what a tank or an APC fires from its grenade launchers when the vehicle
// next to it is hit. A cloud stands on the ground, grows for a few seconds, drifts with the
// wind and thins away after about twenty seconds. While it is thick it blocks every line of
// sight through it: your TADS and laser, the ground team's and the scout's eyes, and the
// enemy's own eyes and guns.
//
// The clouds live on the World (world.smoke), so lineOfSight sees them without every caller
// having to pass them; createCombat starts each flight with none.
//
// Pure simulation: no three.js, no DOM.

import type { Vec3 } from './vec';

export interface SmokeCloud {
  x: number;
  /** The ground under the cloud's centre. */
  y: number;
  z: number;
  /** Seconds since it was fired. */
  age: number;
}

/** Full-grown cloud: half-width across the ground and height, metres. */
export const SMOKE_RADIUS = 24;
export const SMOKE_HEIGHT = 18;
/** Seconds to grow to full size, to live, and to thin away at the end. */
export const SMOKE_GROW = 3;
export const SMOKE_LIFE = 20;
export const SMOKE_FADE = 5;
/** Thick enough to see nothing through. */
const OPAQUE = 0.5;
/** The cloud rides this fraction of the wind (a full screen of grenades hangs as a wall; more and it leaves the vehicles at once). */
const DRIFT = 0.25;

/** How thick a cloud is: 0 to 1, rising as it grows and falling as it thins. */
export function smokeDensity(s: SmokeCloud): number {
  if (s.age >= SMOKE_LIFE) return 0;
  const rise = Math.min(1, s.age / SMOKE_GROW);
  const fall = Math.min(1, (SMOKE_LIFE - s.age) / SMOKE_FADE);
  return Math.min(rise, fall);
}

/** Size now, as a fraction of full: it billows out quickly and then hangs. */
export function smokeSize(s: SmokeCloud): number {
  return 0.35 + 0.65 * Math.min(1, Math.sqrt(s.age / SMOKE_GROW));
}

/** Age the clouds, drift them with the wind (m/s), and drop the spent ones. */
export function stepSmoke(clouds: SmokeCloud[], windX: number, windZ: number, dt: number): SmokeCloud[] {
  const keep: SmokeCloud[] = [];
  for (const s of clouds) {
    s.age += dt;
    s.x += windX * DRIFT * dt;
    s.z += windZ * DRIFT * dt;
    if (s.age < SMOKE_LIFE) keep.push(s);
  }
  return keep;
}

/**
 * Does the segment a-b pass through a thick part of a cloud? The cloud is a half-ellipsoid
 * on the ground; the segment is tested against it in scaled space (a sphere).
 */
export function smokeBlocks(clouds: readonly SmokeCloud[] | undefined, a: Vec3, b: Vec3): boolean {
  if (!clouds?.length) return false;
  for (const s of clouds) {
    if (smokeDensity(s) < OPAQUE) continue;
    const k = smokeSize(s);
    const r = SMOKE_RADIUS * k, h = SMOKE_HEIGHT * k;
    // quick reject on the ground plan
    const minX = Math.min(a[0], b[0]) - r, maxX = Math.max(a[0], b[0]) + r;
    const minZ = Math.min(a[2], b[2]) - r, maxZ = Math.max(a[2], b[2]) + r;
    if (s.x < minX || s.x > maxX || s.z < minZ || s.z > maxZ) continue;
    // to unit-sphere space: x and z over r, y over h, centred on the cloud
    const ax = (a[0] - s.x) / r, ay = (a[1] - s.y) / h, az = (a[2] - s.z) / r;
    const dx = (b[0] - a[0]) / r, dy = (b[1] - a[1]) / h, dz = (b[2] - a[2]) / r;
    const dd = dx * dx + dy * dy + dz * dz;
    if (dd === 0) continue;
    // closest point of the segment to the centre
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy + az * dz) / dd));
    const px = ax + dx * t, py = ay + dy * t, pz = az + dz * t;
    // above the ground only: a line that dips under the cloud is underground anyway
    if (px * px + py * py + pz * pz < 1 && a[1] + (b[1] - a[1]) * t >= s.y - 1) return true;
  }
  return false;
}
