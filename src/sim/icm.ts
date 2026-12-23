// ICM: the M109s' cluster shell (PLAN.md 39.1, 39.2).
//
// The M483A1 DPICM (1975): each shell opens over the target and scatters 88 small shaped-charge
// grenades. They come down on the thin roofs of APCs, SAM and gun carriers; a tank's roof is pierced
// now and then (ROOF). A wider, weaker burst than HE: no crater, a rattle of small bursts.
//
// The battery's shell setting (Redleg.shell): HE, or ICM while it has ICM missions left. Semicolon
// with the sector map up steps it (in flight Semicolon is the Copperhead); pad: hold L3 on the map.
// K with ICM set goes to the guns, not the mortars. The ranging shell is HE, as in real practice;
// the fire for effect is ICM, a fire mission only (a barrage stays HE). The setting goes back to HE
// once a mission is fired. Two ICM missions a flight.
//
// Southeast Asia (1966) has the M449 APICM, an anti-personnel shell: soft targets only, and the
// rest as HE. Central America's airborne has no guns. MINES (39.4) is in mines.ts.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { MATE_TIMEOUT, type Body } from './coop';
import { hasMines } from './mines';
import { shelledAt } from './react';
import { KILL_REACH as HE_KILL, NEAR_REACH as HE_NEAR, shellHits, SUPPRESS_RANGE, SUPPRESS_TIME, type ShellOptions } from './redleg';
import { REGION, type RegionId } from './region';
import type { Armor } from './units';
import type { Vec3 } from './vec';
import { len, sub } from './vec';
import { heliCentre, hurt } from './enemy';

export type Shell = 'he' | 'icm' | 'mines';

/** ICM missions a flight. */
export const ICM_MISSIONS = 2;
/** What each region's guns have: DPICM, the anti-personnel APICM, or none. */
export const ICM_KIND: Record<RegionId, 'dpicm' | 'apicm' | null> = { europe: 'dpicm', mideast: 'dpicm', seasia: 'apicm', camerica: null };
/** The effect's sheaf (1 sigma, metres): the grenades spread wider than HE's 30. */
export const ICM_SHEAF = 40;

/** DPICM's reach by armour, metres: within KILL it may destroy, in the ring to NEAR it damages (redleg.ts shellHits). */
export const ICM_KILL: Record<Armor, number> = { soft: 40, light: 35, field: 10, bunker: 0, heavy: 0 };
export const ICM_NEAR: Partial<Record<Armor, number>> = { light: 45, heavy: 30 };
/** A tank within ROOF.reach is killed through the roof with ROOF.chance; otherwise near-miss damage at a higher chance. */
export const ROOF = { reach: 25, chance: 0.15 };
const DPICM: ShellOptions = {
  killChance: { light: 0.7 },
  nearChance: { heavy: 0.9 },
  // the grenades come down from above: lying flat helps little
  prone: 0.8,
  roof: ROOF,
};
/** APICM: soft targets as DPICM, everything else as HE (made when first needed: redleg.ts and this file import each other). */
const apicmKill = (): Record<Armor, number> => ({ ...HE_KILL, soft: ICM_KILL.soft });
const APICM: ShellOptions = { prone: 0.8 };

/** Can the guns here fire ICM at all? */
export function hasIcm(): boolean {
  return ICM_KIND[REGION.id] !== null;
}

/** Does the battery still have this shell for a call (HE always)? */
function canFire(c: Combat, s: Shell): boolean {
  if (s === 'icm') return hasIcm() && c.redleg.icmLeft > 0;
  if (s === 'mines') return hasMines() && c.redleg.mines.left > 0;
  return true;
}

/** The shell set for the next call; one with none left falls back to HE. */
export function shellSet(c: Combat): Shell {
  return canFire(c, c.redleg.shell) ? c.redleg.shell : 'he';
}

const CYCLE: Shell[] = ['he', 'icm', 'mines'];

/** Semicolon on the map: the next shell the battery still has, HE > ICM > MINES > HE. Returns the radio line. */
export function stepShell(c: Combat): string {
  const r = c.redleg;
  if (!hasIcm() && !hasMines()) return 'HE ONLY';
  const at = CYCLE.indexOf(shellSet(c));
  for (let k = 1; k <= CYCLE.length; k++) {
    const s = CYCLE[(at + k) % CYCLE.length];
    if (!canFire(c, s)) continue;
    if (s === shellSet(c)) break;
    r.shell = s;
    return s === 'icm' ? `ICM, ${r.icmLeft} LEFT` : s === 'mines' ? `MINES, ${r.mines.left} LEFT` : 'HE';
  }
  r.shell = 'he';
  const out = [hasIcm() ? 'ICM' : '', hasMines() ? 'MINES' : ''].filter(Boolean).join(' OR ');
  return `NO ${out} LEFT. HE`;
}

/** An ICM shell opens over `p`: small bursts over the area, the grenades on every enemy unit below, and you if near. */
export function icmBurst(c: Combat, h: Body, p: Vec3) {
  const n = 12 + Math.floor(c.rand() * 9);
  for (let k = 0; k < n; k++) {
    const a = c.rand() * Math.PI * 2, r = Math.sqrt(c.rand()) * 30;
    const q: Vec3 = [p[0] + Math.sin(a) * r, p[1] + 0.5, p[2] + Math.cos(a) * r];
    c.blasts.push({ kind: 'hedp', p: q, age: 0, life: 0.3 + c.rand() * 0.4 });
  }
  c.blasts.push({ kind: 'dust', p: [p[0], p[1] + 1.5, p[2]], age: 0, life: 3 });
  c.events.push({ sound: 'explosion', p });
  const co = c.coop;
  if (co?.role === 'host' && co.mates.some((m) => m.age < MATE_TIMEOUT)) co.fire.push({ k: 'mortar', p });
  // a grenade or two your way, close in
  if (!h.crashed && len(sub(heliCentre(h), p)) < 35 && c.rand() < 0.3) hurt(c, 'gun');
  const apicm = ICM_KIND[REGION.id] === 'apicm' ? apicmKill() : null;
  for (const u of c.units) {
    if (!u.alive || !u.enemy || u.air) continue;
    const d = Math.hypot(u.x - p[0], u.z - p[2]);
    if (d < SUPPRESS_RANGE) c.redleg.suppressed.set(u.id, Math.max(c.redleg.suppressed.get(u.id) ?? 0, c.time + SUPPRESS_TIME));
    if (apicm) shellHits(c, u, d, apicm, HE_NEAR, 1, APICM);
    else shellHits(c, u, d, ICM_KILL, ICM_NEAR, 1, DPICM);
  }
  shelledAt(c, p);
}
