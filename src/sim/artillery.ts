// Artillery: the battery behind the observation posts.
//
// A post that sends a grid (enemy.ts) also calls its battery onto it, if the battery is free.
// After the call and the time of flight (DELAY, by the enemy line) one ranging shell lands near
// the grid. The post watches it land: if it still sees you, it moves the aim onto you; if not,
// the battery fires on the grid. ADJUST seconds later comes the fire for effect: SHELLS shells
// a fraction of a second apart, scattered about SHEAF metres round the aim. Each shell whistles in
// for the last WHISTLE seconds.
//
// The ranging shell bursts on the ground. The fire for effect is fuzed to burst in the air, at
// the height the post saw you (PLAN.md 19.3): HOB_MIN to HOB_MAX, give or take HOB_ERROR. Within
// SHELL_LETHAL of the helicopter a burst hurts like a missile warhead; out to SHELL_REACH the
// splinters may hit, more likely closer. So climbing does not save you, moving does: a few
// hundred metres is enough. Only well above HOB_MAX are you out of reach.
// They don't fire within DANGER_CLOSE of their own troops. After a mission the battery rests
// REST seconds before it takes another call. One battery in the sector.
//
// Part of the enemy reactions (reality page): with them off, no post calls the battery.
//
// Pure simulation: no three.js, no DOM.

import type { Combat } from './combat';
import { MATE_TIMEOUT, type Body, type EnemyFire } from './coop';
import { clockBearing, heliCentre, hurt } from './enemy';
import { gauss } from './math';
import { terrainHeight, type World } from './terrain';
import { len, sub, type Vec3 } from './vec';

export interface FireMission {
  /** The observation post that called it (unit id). */
  post: number;
  /** The grid the post sent. */
  grid: Vec3;
  /** Where the fire for effect is aimed: the grid, or where the post saw the ranging shell land near you. */
  aim: Vec3;
  phase: 'ranging' | 'effect';
  /** Combat time the next shell lands, where, and whether its whistle has begun. */
  next: number;
  p: Vec3;
  whistled: boolean;
  /** Shells of the fire for effect still to come. */
  left: number;
  /** Height above the ground the fire for effect is fuzed for, metres. */
  hob: number;
}

export interface Artillery {
  mission: FireMission | null;
  /** The battery takes no call before this (combat time). */
  readyAt: number;
}

/**
 * The battery by enemy line: seconds from the call to the ranging shell, seconds from it to the
 * fire for effect, shells in that, and the scatter (1 sigma, metres) of the ranging shell and of
 * the fire for effect about their aim.
 */
export const BATTERY: Record<1 | 2 | 3, { delay: number; adjust: number; shells: number; ranging: number; sheaf: number }> = {
  1: { delay: 25, adjust: 8, shells: 12, ranging: 90, sheaf: 50 },
  2: { delay: 32, adjust: 10, shells: 10, ranging: 120, sheaf: 65 },
  3: { delay: 40, adjust: 12, shells: 8, ranging: 160, sheaf: 80 },
};
/** The post's correction onto a helicopter it still sees is off by about this much, metres. */
const ADJUST_ERROR = 40;
/** Seconds between shells of the fire for effect, fewest and most. */
const GAP_MIN = 0.3;
const GAP_MAX = 0.9;
/** Seconds a shell is heard coming before it lands. */
export const WHISTLE = 2.2;
/** No fire within this of their own troops, metres. */
export const DANGER_CLOSE = 250;
/** Seconds the battery rests after a mission. */
export const REST = 60;
/** A burst this near the helicopter hurts like a warhead; splinters reach this far, metres. */
export const SHELL_LETHAL = 25;
export const SHELL_REACH = 80;
/** An air burst throws its splinters all round, none into the ground: farther, metres. */
export const AIR_LETHAL = 30;
export const AIR_REACH = 110;
/** Chance splinters connect from a burst just outside SHELL_LETHAL; it falls to none at SHELL_REACH. */
const SPLINTERS = 0.9;
/** The burst's column of earth: clods, metres between them up the column, and how far off the line each sits. */
const EARTH_CLODS = 4;
const EARTH_STEP = 4;
const EARTH_JITTER = 2.5;
/** Puffs of dust kicked up under an air burst. */
const AIR_DUST = 5;
/** Seconds the smoke of a shell hangs: the pall over a ground burst, the black puff of an air burst. */
const PALL_LIFE = 20;
const PUFF_LIFE = 10;
/** The fuzes: burst height without a post watching, the lowest and highest it can be set, and its error (1 sigma), metres. */
export const HOB_BLIND = 15;
export const HOB_MIN = 8;
export const HOB_MAX = 60;
const HOB_ERROR = 12;
/** An air burst no lower than this over the ground, metres. */
const HOB_FLOOR = 3;
/** A ranging shell this near is called on the radio, metres. */
const CALL_RANGE = 3000;

export function createArtillery(): Artillery {
  return { mission: null, readyAt: 0 };
}

/** How high to fuze for a helicopter seen at `agl` metres over the ground. */
export function fuzeFor(agl: number): number {
  return Math.min(HOB_MAX, Math.max(HOB_MIN, agl));
}

/**
 * A post calls the battery onto `grid`, with the height it saw you at (none: a grid by direction
 * finding). False if the battery is busy or resting, or it would be danger close.
 */
export function callFire(c: Combat, world: World, post: number, grid: Vec3, agl?: number): boolean {
  const a = c.arty;
  if (!c.react.on || a.mission || c.time < a.readyAt || dangerClose(c, grid)) return false;
  const b = BATTERY[c.line];
  a.mission = { post, grid, aim: grid, phase: 'ranging', next: c.time + b.delay, p: scatter(c, world, grid, b.ranging), whistled: false, left: b.shells, hob: agl === undefined ? HOB_BLIND : fuzeFor(agl) };
  return true;
}

/** The battery's shells: whistle, land, and the post's correction after the ranging shell. */
export function stepArtillery(c: Combat, h: Body, world: World) {
  const a = c.arty;
  const m = a.mission;
  if (!m) return;
  if (!m.whistled && c.time >= m.next - WHISTLE) {
    m.whistled = true;
    c.events.push({ sound: 'incoming', p: m.p });
    toMate(c, { k: 'sound', sound: 'incoming', p: m.p });
  }
  if (c.time < m.next) return;
  const b = BATTERY[c.line];
  const ranging = m.phase === 'ranging';
  // the fire for effect bursts in the air over the point it falls on
  const ground = m.p[1];
  const burst: Vec3 = ranging ? m.p : [m.p[0], ground + Math.max(HOB_FLOOR, m.hob + gauss(c.rand) * HOB_ERROR), m.p[2]];
  shellBurst(c, h, burst, true, ranging ? undefined : ground);
  toMate(c, { k: 'sound', sound: 'explosion', p: burst });
  toMate(c, { k: 'arty', p: burst, call: ranging, air: !ranging });
  if (ranging) {
    callShell(c, h, m.p);
    // the post watches where it lands: onto you if it still sees you (and fuzes for your height), else the grid
    const seen = seenBy(c, h, m.post);
    m.aim = seen ? scatter(c, world, [seen.x, 0, seen.z], ADJUST_ERROR) : m.grid;
    if (seen) m.hob = fuzeFor(seen.agl);
    if (dangerClose(c, m.aim)) return rest(c);
    m.phase = 'effect';
    m.next = c.time + b.adjust;
  } else {
    m.left--;
    if (m.left <= 0) return rest(c);
    m.next = c.time + GAP_MIN + c.rand() * (GAP_MAX - GAP_MIN);
  }
  m.p = scatter(c, world, m.aim, b.sheaf);
  m.whistled = false;
}

/**
 * A shell bursts at `p`, near helicopter `h`. `local`: the burst is drawn and heard here (on a
 * co-op guest the host's picture brings it, and its sound comes separately). `ground`: an air
 * burst, with the ground's height under it; left out, the shell bursts on the ground. `airBurst`:
 * for a co-op guest, which is told it is one but doesn't draw it.
 */
export function shellBurst(c: Combat, h: Body, p: Vec3, local: boolean, ground?: number, airBurst = ground !== undefined) {
  if (local && ground !== undefined) {
    // a black puff, its flash, and the splinters kicking up dust below
    c.blasts.push({ kind: 'flak', p: [...p] as Vec3, age: 0, life: PUFF_LIFE });
    c.blasts.push({ kind: 'flash', p: [...p] as Vec3, age: 0, life: 0.2 });
    for (let k = 0; k < AIR_DUST; k++) {
      const a = (k / AIR_DUST) * Math.PI * 2 + c.rand(), r = (p[1] - ground) * 0.6 + 4;
      c.blasts.push({ kind: 'dust', p: [p[0] + Math.sin(a) * r, ground + 1, p[2] + Math.cos(a) * r], age: 0, life: 1.5 });
    }
    c.events.push({ sound: 'explosion', p });
  } else if (local) {
    // a fountain of earth: clods stacked up a column, each a little off the line
    for (let k = 0; k < EARTH_CLODS; k++) {
      const off = () => (c.rand() - 0.5) * 2 * EARTH_JITTER;
      c.blasts.push({ kind: 'earth', p: [p[0] + off(), p[1] + k * EARTH_STEP, p[2] + off()], age: 0, life: 3 - k * 0.3 });
    }
    // the fireball, and the dust and smoke left hanging over the spot
    c.blasts.push({ kind: 'shell', p: [p[0], p[1] + 2, p[2]], age: 0, life: 0.7 });
    c.blasts.push({ kind: 'pall', p: [p[0], p[1] + 4, p[2]], age: 0, life: PALL_LIFE });
    c.events.push({ sound: 'explosion', p });
  }
  if (h.crashed) return;
  const d = len(sub(heliCentre(h), p));
  const lethal = airBurst ? AIR_LETHAL : SHELL_LETHAL, reach = airBurst ? AIR_REACH : SHELL_REACH;
  if (d < lethal) hurt(c, 'missile');
  else if (d < reach && c.rand() < SPLINTERS * (1 - (d - lethal) / (reach - lethal))) hurt(c, 'gun');
}

/** The ranging shell on the radio, if it landed near enough to notice. */
export function callShell(c: Combat, h: Body, p: Vec3) {
  const d = Math.hypot(p[0] - h.x, p[2] - h.z);
  if (h.crashed || d > CALL_RANGE || c.time - c.alertAt < 2) return;
  c.alert = `ARTILLERY ${clockBearing(h, p[0], p[2])} ${(d / 1000).toFixed(1)} KM`;
  c.alertAt = c.time;
}

/** Is the battery firing or resting (for tests and the drawing)? */
export function batteryBusy(c: Combat): boolean {
  return !!c.arty.mission || c.time < c.arty.readyAt;
}

function rest(c: Combat) {
  c.arty.mission = null;
  c.arty.readyAt = c.time + REST;
}

/** The helicopter the post sees right now: you, or in co-op the other player; null if none. */
function seenBy(c: Combat, h: Body, post: number): Body | null {
  const u = c.units[post];
  const st = c.threats[post];
  if (!u?.alive || !st?.seen) return null;
  const id = st.mark ?? 0;
  if (id === 0) return h.crashed ? null : h;
  const mate = c.coop?.mates[id - 1];
  return mate && mate.age < MATE_TIMEOUT && !mate.h.crashed ? mate.h : null;
}

function dangerClose(c: Combat, p: Vec3): boolean {
  return c.units.some((u) => u.alive && u.enemy && !u.air && Math.hypot(u.x - p[0], u.z - p[2]) < DANGER_CLOSE);
}

/** A point on the ground about `sigma` metres from `at`. */
function scatter(c: Combat, world: World, at: Vec3, sigma: number): Vec3 {
  const x = at[0] + gauss(c.rand) * sigma, z = at[2] + gauss(c.rand) * sigma;
  return [x, terrainHeight(world, x, z), z];
}

/** Co-op host: the shells reach the other player's computer too. */
function toMate(c: Combat, e: EnemyFire) {
  const co = c.coop;
  if (co?.role === 'host' && co.mates.some((m) => m.age < MATE_TIMEOUT)) co.fire.push(e);
}
