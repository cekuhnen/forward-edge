// The opening: at dusk the AH-64A rises over a treeline, the gunner brings the chin gun to life,
// and two bursts walked across the bottom of the picture leave the title behind. Then it fires
// two Hellfires at the viewer; their blast fills the screen and the pilot roster comes up. Any
// key or click skips it.
//
// The gun behaves like the real M230: the turret follows the gunner's sight with a servo's
// quick, rate-limited moves, it fires 625 rounds a minute in bursts, and each round kicks the
// barrel back and drops a spent case.
//
// Browsers allow sound only after a key or click, so a first visit waits for one over the empty
// sky before the helicopter comes up; coming back from the roster it plays at once.

import { clamp, rng, smoothstep } from '../sim/math';
import {
  caseChute, GUN, hellfireRail, M, muzzle, paintApache, paintBlast, paintCase, paintHills,
  paintImpact, paintIncoming, paintLaunch, paintMuzzleFlash, paintSky, paintTitle, paintTrees, titleLayout,
  type HeliPose,
} from '../ui/art/intro';
import { Gfx, H, PIXEL_ASPECT, W } from '../ui/gfx';
import { pixelArt } from '../ui/art/pixel';
import { area } from '../ui/widgets';
import type { App } from './app';
import { Menu } from './menu';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------- the timeline, in seconds

const RISE = [0.4, 5.2];
/**
 * Arriving at the top of its climb it rides up a little past the hover, dips, rises again and
 * settles: a damped swing, logical pixels and seconds, that starts just before the climb ends.
 */
const SWING = { from: RISE[1] - 0.2, height: 5, period: 1.4, decay: 1.1 };
/** Out of stow, the gunner swings the gun straight onto the start of the title. */
const ON_TARGET = 5.9;
/** The first burst opens fire here; the gun walks it across each word at this speed. */
const FIRE = 6.7;
const WALK = 88; // logical pixels a second
const BETWEEN = 0.45;
/** 625 rounds a minute. */
const RATE = 625 / 60;

/** Where the wheels hang once it has risen, and how far below that it starts, behind the trees. */
const HOVER = 158;
const BELOW = 178;
/** The gun's pivot when hovering, logical pixels: aim is worked out from here. */
const PIVOT: [number, number] = [W / 2, HOVER - (GUN[1] * M) / PIXEL_ASPECT];
/** Stowed, the gun points ahead and a little up. */
const STOW: [number, number] = [0, 5 * DEG];

interface Burst {
  t0: number;
  t1: number;
  x0: number;
  x1: number;
}

interface Round {
  t: number;
  /** Where the gun was walking the burst (x), and where this round actually struck. */
  walk: number;
  x: number;
  y: number;
}

const title = titleLayout();
const TITLE_Y = title.top + (title.rows * title.cell) / 2;

/** One burst per word, walked from its first letter to its last. */
const BURSTS: Burst[] = (() => {
  const out: Burst[] = [];
  let t = FIRE;
  const words = new Map<number, number[]>();
  title.letters.forEach((L, i) => words.set(L.word, [...(words.get(L.word) ?? []), i]));
  for (const idx of words.values()) {
    const first = title.letters[idx[0]];
    const last = title.letters[idx[idx.length - 1]];
    const x0 = first.x - 2;
    const x1 = last.x + last.w * title.cell + 2;
    const t1 = t + (x1 - x0) / WALK;
    out.push({ t0: t, t1, x0, x1 });
    t = t1 + BETWEEN;
  }
  return out;
})();

const walkX = (b: Burst, t: number) => b.x0 + (b.x1 - b.x0) * clamp((t - b.t0) / (b.t1 - b.t0), 0, 1);

/** Every round fired, evenly spaced through each burst, scattered a little as a real gun is. */
const ROUNDS: Round[] = (() => {
  const r = rng(625);
  const out: Round[] = [];
  for (const b of BURSTS) {
    const n = Math.ceil((b.t1 - b.t0) * RATE);
    for (let k = 0; k <= n; k++) {
      const t = b.t0 + ((b.t1 - b.t0) * k) / n;
      const walk = walkX(b, t);
      out.push({ t, walk, x: walk + (r() - 0.5) * 5, y: TITLE_Y + (r() - 0.5) * 7 });
    }
  }
  return out;
})();

const WRITTEN = ROUNDS[ROUNDS.length - 1].t + 0.1;
const STOWED = WRITTEN + 0.35;
const GLINT = [WRITTEN + 0.45, WRITTEN + 1.25];
const LAUNCH = [GLINT[1] + 0.25, GLINT[1] + 0.5];
const FLIGHT = 0.95;
const HIT = [LAUNCH[0] + FLIGHT, LAUNCH[1] + FLIGHT];
const WHITE = [HIT[0] + 0.5, HIT[0] + 0.8];
const END = WHITE[1] + 0.12;

/** When the burst first reaches each letter: it flashes white there. */
const REACHED = title.letters.map((L) => ROUNDS.find((rd) => rd.walk >= L.x - 3)?.t ?? WRITTEN);

/** Where each Hellfire meets the viewer. */
const IMPACT: [number, number][] = [[112, 92], [208, 102]];

// ---------------------------------------------------------------- the gun turret

/**
 * Gun angles that put a round on a point of the picture. The title sits about halfway to the
 * viewer and the helicopter hovers above the trees, so the gun points down and only a little
 * to either side: aimed at the viewer's half of the scene, a real gun barely seems to move.
 */
function aimAt(sx: number, sy: number): [number, number] {
  const RANGE = 9; // metres out to where the rounds land
  const dx = ((sx - PIVOT[0]) / M) * 0.5;
  const dy = ((-(sy - PIVOT[1]) * PIXEL_ASPECT) / M) * 0.5;
  return [Math.atan2(dx, RANGE), Math.atan2(dy, Math.hypot(dx, RANGE)) - 7 * DEG];
}

/** What the gunner's sight asks of the turret at time `t`. */
function command(t: number): [number, number] {
  if (t < ON_TARGET || t >= STOWED) return STOW;
  for (let k = BURSTS.length - 1; k >= 0; k--) {
    const b = BURSTS[k];
    if (t >= b.t0) return aimAt(walkX(b, t), TITLE_Y);
  }
  return aimAt(BURSTS[0].x0, TITLE_Y);
}

/**
 * The turret's angles through the whole intro, worked out once: it chases the sight like a
 * servo, fast but limited in rate and acceleration, so it starts and stops crisply.
 */
const TRACK_STEP = 1 / 120;
const TRACK: [number, number][] = (() => {
  const MAX_RATE = [100 * DEG, 60 * DEG];
  const ACCEL = 700 * DEG;
  const GAIN = 9;
  const dt = 1 / 240;
  const pos = [...STOW];
  const vel = [0, 0];
  const out: [number, number][] = [];
  for (let i = 0; i * dt <= END + 0.5; i++) {
    if (i % 2 === 0) out.push([pos[0], pos[1]]);
    const want = command(i * dt);
    for (let a = 0; a < 2; a++) {
      const rate = clamp((want[a] - pos[a]) * GAIN, -MAX_RATE[a], MAX_RATE[a]);
      vel[a] += clamp(rate - vel[a], -ACCEL * dt, ACCEL * dt);
      pos[a] += vel[a] * dt;
    }
  }
  return out;
})();

function turret(t: number): [number, number] {
  const k = clamp(t / TRACK_STEP, 0, TRACK.length - 1.001);
  const i = Math.floor(k);
  const f = k - i;
  return [TRACK[i][0] + (TRACK[i + 1][0] - TRACK[i][0]) * f, TRACK[i][1] + (TRACK[i + 1][1] - TRACK[i][1]) * f];
}

/** The turret slews: a whir for each move the gunner makes. */
const SLEWS: [number, number][] = [[ON_TARGET, 0.4], [STOWED, 0.6]];

// ---------------------------------------------------------------- the screen

const easeOut = (k: number) => 1 - (1 - k) ** 3;

export class IntroScreen extends Menu {
  /** Seconds into the intro. */
  private t = 0;
  /** It waits for a first key or click unless sound is already playing. */
  private started: boolean;
  private done = false;
  private readonly cues: [number, () => void][] = [];
  private cued = 0;

  /** The first screen everyone sees: the full-screen button is in its corner (fullscreen.ts). */
  fullscreenButton() {
    return true;
  }

  /** On a tablet, the tap that starts the intro also turns full screen on. */
  fullscreenOnTap() {
    return true;
  }

  constructor(app: App) {
    super(app);
    const sound = app.ctx.sound;
    this.started = sound.running;
    for (const [at, len] of SLEWS) this.cues.push([at, () => sound.whir(len)]);
    for (const rd of ROUNDS) this.cues.push([rd.t, () => sound.sfx('cannon', 0)]);
    for (const at of LAUNCH) this.cues.push([at, () => sound.sfx('hellfire', 0)]);
    for (const at of HIT) this.cues.push([at, () => sound.sfx('explosion', 0)]);
    this.cues.sort((a, b) => a[0] - b[0]);
  }

  protected key() {
    this.press();
  }

  private press() {
    if (!this.started) this.started = true;
    else this.finish(false);
  }

  /** On to the roster: out of a white flash at the end, straight there when skipped. */
  private finish(blast: boolean) {
    if (this.done) return;
    this.done = true;
    this.app.ctx.sound.update(null);
    this.app.rosterScreen();
    if (blast) this.app.fadeFrom('#ffffff', 0.6);
  }

  update(dt: number) {
    super.update(dt);
    if (this.done || this.app.current !== this || !this.started) return;
    this.t += dt;
    const t = this.t;
    while (this.cued < this.cues.length && this.cues[this.cued][0] <= t) this.cues[this.cued++][1]();
    this.app.ctx.sound.hover(t < HIT[0] ? 0.3 + 0.7 * this.risen(t) : 0);
    if (t >= END) this.finish(true);
  }

  private risen(t: number) {
    return easeOut(clamp((t - RISE[0]) / (RISE[1] - RISE[0]), 0, 1));
  }

  /** How far above the hover the settling swing has it, logical pixels. */
  private swing(t: number) {
    const s = t - SWING.from;
    if (s <= 0) return 0;
    return SWING.height * smoothstep(0, 0.3, s) * Math.exp(-s / SWING.decay) * Math.sin((2 * Math.PI * s) / SWING.period);
  }

  private pose(t: number): HeliPose {
    // each round kicks the barrel back and shakes the airframe a little
    let recoil = 0;
    let shake = 0;
    for (const rd of ROUNDS) {
      const age = t - rd.t;
      if (age >= 0 && age < 0.07) {
        recoil = Math.max(recoil, 0.05 * (1 - age / 0.07));
        shake = Math.max(shake, 1 - age / 0.07);
      }
    }
    const jolt = (k: number) => Math.sin(t * 97 + k) * 0.35 * shake;
    const [az, el] = turret(t);
    return {
      x: W / 2 + jolt(0),
      ground: HOVER + BELOW * (1 - this.risen(t)) - this.swing(t) + jolt(2),
      rotor: this.clock * 14,
      gun: { az, el, recoil },
      firedL: t >= LAUNCH[0],
      firedR: t >= LAUNCH[1],
    };
  }

  /** How far the bursts have written: up to where the latest round was walked. */
  private reach(t: number) {
    let x = -Infinity;
    for (const rd of ROUNDS) if (rd.t <= t) x = rd.walk;
    return t > WRITTEN ? Infinity : x + 3;
  }

  protected draw(g: Gfx) {
    area(this.hits, { x: 0, y: 0, w: W, h: H }, () => this.press());
    const t = this.t;
    const c = g.ctx;
    const screen = { x: 0, y: 0, w: W, h: H };
    c.save();
    // the blast shakes the picture
    const since = t - HIT[0];
    if (since > 0) {
      const a = 4 * Math.exp(-since / 0.35);
      c.translate((Math.random() - 0.5) * 2 * a, (Math.random() - 0.5) * 2 * a);
    }
    // in hard pixels like the menu pictures: the sky and hills never change, so they are baked
    // once; what moves in front is baked afresh each frame, at fewer samples a pixel (and once
    // while the picture waits to start)
    pixelArt(g, screen, 'intro:back', (g) => {
      paintSky(g);
      paintHills(g);
    }, 8);
    pixelArt(g, screen, this.started ? null : 'intro:waiting', (g) => this.paintFront(g, t), 4, 2);
    c.restore();
    const white = smoothstep(WHITE[0], WHITE[1], t);
    if (white > 0) {
      c.globalAlpha = white;
      g.rect(0, 0, W, H, '#ffffff');
      c.globalAlpha = 1;
    }
    if (!this.started) {
      if (this.blink) g.text('PRESS ANY KEY OR CLICK', W / 2, 96, '#ffffff', 'bold', 'center');
    } else if (t < 4.5) g.text('ANY KEY SKIPS', 4, 5, 'rgba(255,255,255,0.55)', 'small');
  }

  /** What stands in front of the hills: the Apache, the trees, the title and the fire. */
  private paintFront(g: Gfx, t: number) {
    const p = this.pose(t);
    if (this.started) {
      paintApache(g, p);
      // spent cases falling from the gun, behind the trees
      ROUNDS.forEach((rd, k) => {
        const age = t - rd.t;
        if (age < 0 || age > 1) return;
        const [cx, cy] = caseChute(this.pose(rd.t));
        paintCase(g, cx, cy, age, k + 1);
      });
    }
    paintTrees(g);
    const reach = this.reach(t);
    const { letters, cell } = title;
    const glint = t >= GLINT[0] && t < GLINT[1] ? -30 + ((t - GLINT[0]) / (GLINT[1] - GLINT[0])) * (W + 60) : null;
    paintTitle(
      g,
      (i) => clamp((reach - letters[i].x) / (letters[i].w * cell), 0, 1),
      (i) => (t < REACHED[i] ? 0 : clamp(1 - (t - REACHED[i]) / 0.45, 0, 1)),
      glint,
    );
    ROUNDS.forEach((rd, k) => {
      const age = t - rd.t;
      if (age >= 0 && age < 1) paintImpact(g, rd.x, rd.y, age, k * 31 + 1);
    });
    // the muzzle flash, on the frame each round leaves
    for (const [k, rd] of ROUNDS.entries()) {
      const age = t - rd.t;
      if (age >= 0 && age < 0.035) paintMuzzleFlash(g, ...muzzle(p), 4.5, k + 3);
    }
    // two Hellfires straight at the viewer, and the fireball that fills the screen
    LAUNCH.forEach((at, k) => {
      const rail = hellfireRail(p, k === 0 ? -1 : 1);
      paintLaunch(g, rail[0], rail[1], t - at);
      paintIncoming(g, rail, IMPACT[k], (t - at) / FLIGHT, (t - at) * 2.5);
    });
    HIT.forEach((at, k) => paintBlast(g, IMPACT[k][0], IMPACT[k][1], t - at, 11 + k * 17));
  }
}

