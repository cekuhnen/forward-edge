// Damage to the helicopter: fourteen systems, each OK, damaged or destroyed, shown on the
// lamp strip in the order R O A G F W W E E F A L L R.
//
// Gun hits are often absorbed; a missile hit damages two or three systems. A damaged engine
// runs on at reduced power; a destroyed one stops. After about four damaging hits the airframe
// loses all power and only autorotation saves it.

import type { Heli } from './flight';

export const SYSTEMS = [
  'MAIN ROTOR', 'NOSE OPTICS', 'FWD AVIONICS', 'CHAIN GUN', 'FWD FUEL TANK', 'PORT WING', 'STBD WING',
  'PORT ENGINE', 'STBD ENGINE', 'AFT FUEL TANK', 'AFT AVIONICS', 'CHAFF LAUNCHER', 'FLARE LAUNCHER', 'TAIL ROTOR',
] as const;
export const LAMP_LETTERS = 'ROAGFWWEEFALLR';

export const SYS = {
  mainRotor: 0, optics: 1, fwdAvionics: 2, gun: 3, fwdFuel: 4, portWing: 5, stbdWing: 6,
  portEngine: 7, stbdEngine: 8, aftFuel: 9, aftAvionics: 10, chaff: 11, flare: 12, tailRotor: 13,
} as const;

/** 0 = working, 1 = damaged, 2 = destroyed. */
export type SystemState = 0 | 1 | 2;

export interface Damage {
  systems: SystemState[];
  /** Damaging hits taken (absorbed hits don't count). */
  hits: number;
  /** Power lost to accumulated damage. */
  powerLost: boolean;
  /** Stores lost from a wrecked wing station, already removed. */
  wingLost: [boolean, boolean];
}

export const POWER_LOSS_HITS = 4;
/** Most a damaged (not destroyed) engine can give, as a share of its full power. */
export const DAMAGED_ENGINE_POWER = 0.5;
/** Chance a gun hit does no harm. */
export const ABSORB = 0.5;

export function createDamage(): Damage {
  return { systems: SYSTEMS.map(() => 0 as SystemState), hits: 0, powerLost: false, wingLost: [false, false] };
}

export function sysState(d: Damage, i: number): SystemState {
  return d.systems[i];
}

/**
 * Apply one hit. Returns the systems that got worse (empty when absorbed).
 * `kind` gun = a cannon round or splinter connecting, missile = a warhead going off close by,
 * mg = a rifle-calibre machine gun round: it can put a system out of action but never wreck one.
 */
export function hitHeli(d: Damage, kind: 'gun' | 'mg' | 'missile', rand: () => number): number[] {
  if (kind !== 'missile' && rand() < ABSORB) return [];
  const n = kind === 'missile' ? 2 + (rand() < 0.4 ? 1 : 0) : 1;
  const hurt: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = Math.floor(rand() * SYSTEMS.length);
    const step = kind === 'missile' && rand() < 0.35 ? 2 : 1;
    const before = d.systems[i];
    d.systems[i] = Math.min(kind === 'mg' ? 1 : 2, before + step) as SystemState;
    if (d.systems[i] !== before && !hurt.includes(i)) hurt.push(i);
  }
  if (hurt.length) {
    d.hits++;
    if (d.hits >= POWER_LOSS_HITS) d.powerLost = true;
  }
  return hurt;
}

/** Can this engine run? A destroyed engine stops until repaired; a damaged one runs weakly. */
export function engineWorks(d: Damage, i: 0 | 1): boolean {
  return !d.powerLost && d.systems[i === 0 ? SYS.portEngine : SYS.stbdEngine] < 2;
}

/** Most this engine can give, 0..1: full when working, DAMAGED_ENGINE_POWER when damaged, 0 when it cannot run. */
export function engineCap(d: Damage, i: 0 | 1): number {
  if (!engineWorks(d, i)) return 0;
  return d.systems[i === 0 ? SYS.portEngine : SYS.stbdEngine] === 1 ? DAMAGED_ENGINE_POWER : 1;
}

/**
 * Ongoing effects on the craft, every step: dead engines stop, tanks leak, a damaged tail
 * rotor wobbles and a destroyed one spins the craft. Returns a crash reason, or null.
 */
export function applyDamage(d: Damage, h: Heli, time: number, dt: number): string | null {
  for (const i of [0, 1] as const) {
    h.engCap[i] = engineCap(d, i);
    if (!engineWorks(d, i)) h.engOn[i] = false;
  }
  const tanks: [number, number][] = [[SYS.fwdFuel, 0], [SYS.aftFuel, 1]];
  for (const [sys, tank] of tanks) {
    if (d.systems[sys] === 1) h.fuel[tank] = Math.max(0, h.fuel[tank] - 0.6 * dt);
    else if (d.systems[sys] === 2) h.fuel[tank] = 0;
  }
  const tail = d.systems[SYS.tailRotor];
  if (tail === 1 && !h.onGround) h.heading += Math.sin(time * 1.7) * 0.12 * dt;
  else if (tail === 2 && h.rotor > 0.3) h.heading += 1.4 * h.rotor * dt;
  if (d.systems[SYS.mainRotor] === 2 && !h.onGround) return 'THE MAIN ROTOR WAS SHOT AWAY';
  return null;
}
