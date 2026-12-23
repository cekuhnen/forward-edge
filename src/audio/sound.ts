// Helicopter sound, synthesized with Web Audio (no sample files):
//
// - Turbines: a whine (two detuned tones) plus jet hiss, both following engine spool, so
//   start-up and shutdown wind up and down.
// - Main rotor: one revolution of four blade thumps, rendered once into a buffer and looped.
//   Its playback rate follows rotor speed, so the beat slows and drops in pitch as the rotor
//   spools. Under heavy load and in descents the thump gets louder and brighter.
// - Tail rotor: a fast buzz from a second, quicker loop.
// - Wind: rushing air growing with airspeed.
// - In the cockpit: the main gearbox whine, a few tones geared to the rotor (so they sweep up
//   as the rotor spools and grow with torque), and a deep cabin rumble throbbing at the blade
//   rate, 19 times a second.
//
// - Weapons: cannon and machine gun bursts, rocket and missile launches, impacts and explosions, each a short
//   buffer rendered once. Distant guns and bangs arrive late (sound travels 340 m/s), quieter
//   and duller (the air soaks up the highs), so a far gun is a dull thud after its rounds
//   have already arrived, and a near one a sharp report.
// - Our chain gun: each round a hard crack, a deep boom and the clack of the mechanism, in a
//   few variants so a burst does not sound like one sample repeated.
// - Rockets and missiles: an ignition bang, then a crackling roar that falls in pitch and fades
//   as the round accelerates away (Doppler). Hydras go in pairs, one from each pod.
// - Outdoor echo: no room reverb, just a few separate, dull echoes off tree lines and hills a
//   third of a second and more after the report (a shared convolution). At range the echoes
//   fall off more slowly than the report, so they make up more of what you hear. The chain gun
//   has its own: separate echoes of ten rounds a second would sound like a second gun, so its
//   echo is a smooth roll. Our own weapons, heard at the airframe, get none.
// - The closed canopy: in the cockpit, outside sounds (bangs, enemy guns, launches) come through
//   quieter and without their highs. Our own guns and rockets are on the airframe and stay loud.
// - Fly-by: enemy rounds are faster than sound, so a near miss cracks past before the gun's
//   report reaches you.
//
// Browsers block audio until the user interacts, so this starts on the first key press.

import type { CombatSound } from '../sim/combat';
import { WHISTLE } from '../sim/artillery';
import type { Heli } from '../sim/flight';
import { clamp, rng, smoothstep } from '../sim/math';

const ROTOR_REV_S = 60 / 289; // AH-64 main rotor, 289 rpm
const BLADES = 4;
const TAIL_REV_S = 60 / 1403; // tail rotor, 1403 rpm, 4 blades
const BLADE_HZ = BLADES / ROTOR_REV_S; // blade passing, about 19 a second
// main gearbox mesh tones at flight rpm, with their levels: they scale with rotor speed
const GEAR_TONES: [number, number][] = [[610, 0.5], [1235, 1], [1810, 0.55], [2470, 0.4]];
const KT = 0.514444;
const SOUND_SPEED = 340;

/** How much of each sound goes to the outdoor echo. */
const ECHO: Partial<Record<CombatSound, number>> = { cannon: 0.55, rocket: 0.5, hellfire: 0.5, impact: 0.2, explosion: 0.22, enemyGun: 0.5, mg: 0.5, launch: 0.45, cookoff: 0.2 };
/** The closed canopy: what gets through of an outside sound, and the highest it lets through. */
const CANOPY_GAIN = 0.7;
const CANOPY_HZ = 2200;

/** Render one rotor revolution: `blades` pulses, each a filtered noise burst plus a low thump.
 *  `balance` scales each blade, so a slightly uneven set gives the once-a-revolution beat of a real rotor. */
function rotorLoop(ctx: BaseAudioContext, revS: number, blades: number, opts: { decay: number; lowpass: number; thumpHz: number; thump: number; noise: number; balance?: number[] }, seed: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const n = Math.round(revS * rate);
  const buf = ctx.createBuffer(1, n, rate);
  const d = buf.getChannelData(0);
  const rand = rng(seed);
  const a = Math.exp((-2 * Math.PI * opts.lowpass) / rate); // one-pole lowpass coefficient
  let lp = 0;
  for (let b = 0; b < blades; b++) {
    const start = Math.round((b * n) / blades);
    const len = Math.round(opts.decay * 6 * rate);
    const k = opts.balance?.[b] ?? 1;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const env = Math.exp(-t / opts.decay) * Math.min(1, t * 2000); // fast attack, exponential decay
      lp = a * lp + (1 - a) * (rand() * 2 - 1);
      const thump = Math.sin(2 * Math.PI * opts.thumpHz * t) * Math.exp(-t / (opts.decay * 1.6));
      d[(start + i) % n] += k * (env * opts.noise * lp * 4 + thump * opts.thump);
    }
  }
  return buf;
}

/** Render a mono buffer sample by sample: f(time in seconds, white noise -1..1). */
function render(ctx: BaseAudioContext, seconds: number, seed: number, f: (t: number, n: number) => number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rand = rng(seed);
  for (let i = 0; i < d.length; i++) d[i] = f(i / ctx.sampleRate, rand() * 2 - 1);
  return buf;
}

/** One-pole lowpass state, for filtering noise inside render(). */
function onePole(rate: number) {
  let y = 0;
  return (x: number, hz: number) => {
    const a = Math.exp((-2 * Math.PI * hz) / rate);
    y = a * y + (1 - a) * x;
    return y;
  };
}

/** State-variable band-pass (stable at any cutoff), for filtering noise inside render(). Gain at the centre is q. */
function bandPass(rate: number) {
  let ic1 = 0;
  let ic2 = 0;
  return (x: number, hz: number, q: number) => {
    const g = Math.tan((Math.PI * Math.min(hz, rate * 0.45)) / rate);
    const a1 = 1 / (1 + g * (g + 1 / q));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    return v1;
  };
}

/** Scale a buffer so its first 100 ms has the given RMS level: keeps the mix steady while the sounds change. */
function fit(buf: AudioBuffer, rms: number): AudioBuffer {
  const d = buf.getChannelData(0);
  const n = Math.min(d.length, Math.round(buf.sampleRate * 0.1));
  let sq = 0;
  for (let i = 0; i < n; i++) sq += d[i] * d[i];
  const k = rms / Math.max(1e-9, Math.sqrt(sq / n));
  for (let i = 0; i < d.length; i++) d[i] *= k;
  return buf;
}

/** One round of our M230 chain gun, 30 mm at 625 a minute: the supersonic crack of the muzzle blast,
 *  a deep boom, the thump through the airframe, then the clack of the chain bringing up the next round. */
function cannonRound(ctx: BaseAudioContext, seed: number, bodyHz: number, clackAt: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const crackLp = onePole(sr);
  const body = bandPass(sr);
  const bodyLp = onePole(sr);
  const clackLp = onePole(sr);
  let phase = 0;
  return render(ctx, 0.32, seed, (t, n) => {
    const nWave = t < 0.0012 ? 1 - (2 * t) / 0.0012 : 0;
    const crack = crackLp(n, 5500) * 2.4 * Math.exp(-t / 0.005);
    const boom = (body(n, bodyHz, 0.7) * 6 + bodyLp(n, 400) * 4) * Math.min(1, t / 0.0015) * Math.exp(-t / 0.03);
    phase += (2 * Math.PI * (46 + 75 * Math.exp(-t / 0.014))) / sr;
    const thump = Math.sin(phase) * Math.exp(-t / 0.032) * 1.1;
    const u = t - clackAt;
    const clack = u > 0 ? (clackLp(n, 7000) * 0.7 + (Math.sin(2 * Math.PI * 1870 * u) + 0.7 * Math.sin(2 * Math.PI * 2930 * u) + 0.45 * Math.sin(2 * Math.PI * 4410 * u)) * 0.08) * Math.exp(-u / 0.0035) : 0;
    return nWave * 1.3 + crack + boom + thump + clack;
  });
}

interface Motor {
  seconds: number;
  /** ignition: sharp crack and low boom */
  ignite: number;
  boom: number;
  /** centre of the roar at the rail, Hz */
  roarHz: number;
  /** crackle of the burning motor, and how many crackles a second */
  crackle: number;
  crackles: number;
  /** m/s² off the rail, top speed, burn time: they set the Doppler fall and the fade */
  accel: number;
  vmax: number;
  burn: number;
  /** distance at which the roar has halved, metres */
  r0: number;
}

/** A rocket or missile leaving us: an ignition bang, then a roar and crackle that fall in pitch
 *  (Doppler) and fade as it accelerates away. `starts` are launch times within the buffer, one per round. */
function motor(ctx: BaseAudioContext, o: Motor, starts: number[], seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const voices = starts.map((at, i) => ({ at, rand: rng(seed * 31 + i), crack: onePole(sr), body: bandPass(sr), hiss: onePole(sr), hiss2: onePole(sr), crk: onePole(sr), phase: 0 }));
  const tv = o.vmax / o.accel; // time to top speed
  return render(ctx, o.seconds, seed, (t) => {
    let sum = 0;
    for (const v of voices) {
      const u = t - v.at;
      if (u < 0) continue;
      const w = v.rand() * 2 - 1;
      const speed = Math.min(o.vmax, o.accel * u);
      const dist = 2 + (u < tv ? 0.5 * o.accel * u * u : 0.5 * o.accel * tv * tv + o.vmax * (u - tv));
      const dop = SOUND_SPEED / (SOUND_SPEED + speed);
      const fall = Math.pow(1 + dist / o.r0, -0.85);
      const air = 1 / (1 + dist / 600);
      const on = Math.min(1, u / 0.012) * (u < o.burn ? 1 : Math.exp(-(u - o.burn) / 0.06));
      const hissHz = 300 + 6500 * dop * air;
      const hiss = v.hiss2(v.hiss(w, hissHz), hissHz * 1.5);
      const body = v.body(w, o.roarHz * dop, 0.9);
      const pop = v.rand() < (o.crackles * dop) / sr ? 0.5 + v.rand() : 0;
      const crk = v.crk(pop, 4500 * dop * air + 400);
      const roar = (hiss * 1.5 + body * 3.5 + crk * o.crackle) * on * fall;
      v.phase += (2 * Math.PI * (55 + 90 * Math.exp(-u / 0.012))) / sr;
      const ignition = v.crack(w, 7000) * o.ignite * Math.exp(-u / 0.004) + Math.sin(v.phase) * o.boom * Math.exp(-u / 0.05);
      sum += roar + ignition;
    }
    return sum;
  });
}

/** Reflectors for the outdoor echo: range in metres and strength. */
const REFLECTORS = [[60, 0.5], [110, 1], [190, 0.6], [280, 0.45], [420, 0.35], [600, 0.3]];
/** For a gun firing ten rounds a second, a few sharp echoes would each repeat the burst a little off
 *  its beat, a ghost gun. Many weaker, longer reflections overlap instead and roll away. */
const ROLLING = Array.from({ length: 20 }, (_, i) => [70 + i * 27, 0.8 + 0.2 * Math.sin(i * 2.3)]);

/** Stereo impulse response of open country. Nothing is near enough to make a room's dense reverb:
 *  the report comes back as a few separate echoes off tree lines and hills 60 to 600 m away (there
 *  and back, so a third of a second to three and a half seconds later), each smeared and duller the
 *  farther it went, then a faint low rumble from far ridges. `rolling` gives the gun's version, a
 *  smooth roll of many overlapping echoes. Scaled to unit energy. */
export function outdoorIR(ctx: BaseAudioContext, seconds: number, seed: number, rolling = false): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.round(seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  // add a burst of filtered noise into d, scaled to the given energy
  const burst = (d: Float32Array, rand: () => number, at: number, len: number, hz: number, energy: number, shape: (u: number) => number) => {
    const lp = onePole(sr);
    const lp2 = onePole(sr);
    const a = Math.round(at * sr);
    const m = Math.min(n - a, Math.round(len * sr));
    const tmp = new Float32Array(Math.max(0, m));
    let e = 0;
    for (let i = 0; i < m; i++) {
      tmp[i] = lp2(lp((rand() * 2 - 1) * shape(i / m), hz), hz);
      e += tmp[i] * tmp[i];
    }
    const k = Math.sqrt(energy / Math.max(1e-12, e));
    for (let i = 0; i < m; i++) d[a + i] += tmp[i] * k;
  };
  const smear = (u: number) => Math.sin(Math.PI * u) ** 2;
  let total = 0;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const rand = rng(seed + ch * 101);
    // reflectors: range in metres and strength; each ear hears them a little differently
    for (const [range0, strength] of rolling ? ROLLING : REFLECTORS) {
      const range = range0 * (0.9 + rand() * 0.2);
      const delay = (2 * range) / SOUND_SPEED;
      if (delay > seconds - 0.2) continue;
      // the roll fades gently with time rather than falling off with each echo's distance
      const amp = strength * (0.6 + rand() * 0.6) * (rolling ? Math.exp(-range / 350) : 100 / range);
      const len = rolling ? 0.06 + (range / SOUND_SPEED) * 0.25 : 0.015 + (range / SOUND_SPEED) * 0.05;
      burst(d, rand, delay, len, 2500 / (1 + range / 150), amp * amp, smear);
    }
    // far ridges: a faint low roll that swells after a second and dies away
    burst(d, rand, 0.9, seconds - 0.9, 300, 0.08, (u) => Math.min(1, u * 6) * Math.exp(-u * 3));
    for (const x of d) total += x * x;
  }
  const k = 1 / Math.sqrt(total / 2);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  return buf;
}

/** Every weapon sound, each as one or more variants (one is picked at random each time). */
export function weaponBuffers(ctx: BaseAudioContext): Record<CombatSound, AudioBuffer[]> {
  const sr = ctx.sampleRate;
  const cannon = [cannonRound(ctx, 21, 180, 0.045), cannonRound(ctx, 41, 160, 0.05), cannonRound(ctx, 61, 200, 0.041)].map((b) => fit(b, 0.32));
  // enemy guns (ZSU-23-4, Vulcan): a fast ripping burst, each round a crack and a low thump
  const gunLp = onePole(sr);
  const enemyGun = render(ctx, 0.45, 21, (t, n) => {
    const k = Math.floor(t / 0.0167);
    if (k >= 20) return 0;
    const u = t - k * 0.0167;
    return gunLp(n, 3000) * 3 * Math.exp(-u / 0.004) + Math.sin(2 * Math.PI * 95 * u) * Math.exp(-u / 0.012) * 0.7;
  });
  // bunker machine gun: ten separate reports, in step with its tracers (MG_GAP in enemy.ts)
  const mgLp = onePole(sr);
  const mg = render(ctx, 1.1, 29, (t, n) => {
    const k = Math.min(9, Math.floor(t / 0.1));
    const u = t - k * 0.1;
    return mgLp(n, 1800) * 3.5 * Math.exp(-u / 0.012) + Math.sin(2 * Math.PI * 80 * u) * Math.exp(-u / 0.025) * 0.8;
  });
  // Hydra 70: two rockets, one from each pod a moment apart; a light motor that is gone in a second
  const hydra: Motor = { seconds: 1.5, ignite: 3, boom: 1, roarHz: 1100, crackle: 2.2, crackles: 900, accel: 650, vmax: 740, burn: 1.05, r0: 12 };
  const rocket = [motor(ctx, hydra, [0, 0.07], 22), motor(ctx, hydra, [0, 0.055], 33)].map((b) => fit(b, 0.45));
  // Hellfire: a heavier motor off the rail, a deeper, rougher roar that takes longer to go
  const hellfire = fit(motor(ctx, { seconds: 2.8, ignite: 3.5, boom: 1.6, roarHz: 700, crackle: 3.2, crackles: 1400, accel: 190, vmax: 450, burn: 2.4, r0: 25 }, [0], 23), 0.5);
  // Sidewinder: a light, hot motor off the wingtip rail that tears away to twice the speed of sound,
  // a sharp hiss falling fast in pitch and gone in a second and a half. No echo near us: the roar
  // is long enough that the outdoor echoes smeared it into a hall.
  const sidewinder = fit(motor(ctx, { seconds: 1.6, ignite: 3, boom: 1.1, roarHz: 950, crackle: 2, crackles: 1200, accel: 420, vmax: 850, burn: 1.3, r0: 15 }, [0], 29), 0.48);
  // enemy missile launches, heard from afar
  const launch = fit(motor(ctx, { seconds: 1.8, ignite: 2, boom: 1, roarHz: 800, crackle: 2.5, crackles: 1100, accel: 250, vmax: 600, burn: 1.6, r0: 15 }, [0], 28), 0.44);
  // bangs: low rumbling noise
  const bang = (seconds: number, seed: number, hz: number) => {
    const lp = onePole(sr);
    const lp2 = onePole(sr);
    return render(ctx, seconds, seed, (t, n) => {
      const env = Math.min(1, t / 0.005) * Math.exp(-t / (seconds * 0.28));
      return lp2(lp(n, hz * (1 - 0.6 * (t / seconds))), hz) * 6 * env;
    });
  };
  const impact = bang(0.8, 24, 700);
  // ammunition cooking off: a sharp pop, then a crackle of smaller rounds going off in the fire
  const cookoff = [41, 42, 43].map((seed) => {
    const lp = onePole(sr);
    const crackLp = onePole(sr);
    const pops = rng(seed + 100);
    const at = Array.from({ length: 7 }, () => 0.06 + pops() * 0.6);
    return render(ctx, 0.8, seed, (t, n) => {
      const pop = lp(n, 1500 * (1 - 0.5 * t)) * 5 * Math.min(1, t / 0.003) * Math.exp(-t / 0.07);
      let crackle = 0;
      for (const a of at) if (t >= a && t < a + 0.03) crackle += Math.exp(-(t - a) / 0.006);
      return pop + crackLp(n, 4000) * 2.2 * crackle;
    });
  });
  // a hit on our own airframe: a hard metallic crack
  const hitLp = onePole(sr);
  const hit = render(ctx, 0.35, 26, (t, n) => (hitLp(n, 5000) * 3 + Math.sin(2 * Math.PI * 180 * t) * 0.8) * Math.exp(-t / 0.06));
  // a round cracking past: the sharp N-wave of a supersonic bullet, then a short hiss
  const flyLp = onePole(sr);
  const flyby = render(ctx, 0.12, 31, (t, n) => {
    const wave = t < 0.0024 ? 1 - (2 * t) / 0.0024 : 0;
    return wave * 1.6 + flyLp(n, 6000) * 1.4 * Math.min(1, t / 0.001) * Math.exp(-t / 0.018);
  });
  const decoyLp = onePole(sr);
  const decoy = render(ctx, 0.25, 27, (t, n) => decoyLp(n, 4000) * 2 * Math.exp(-t / 0.05));
  // an artillery shell coming in: a whistle falling in pitch and swelling, cut off as it lands
  const W = WHISTLE;
  const whistleLp = onePole(sr);
  const incoming = render(ctx, W, 32, (t, n) => {
    const phase = 2 * Math.PI * (1300 * t - (700 * t * t) / (2 * W)) + 0.4 * Math.sin(2 * Math.PI * 6 * t);
    const env = Math.pow(t / W, 1.6) * Math.min(1, (W - t) / 0.03);
    return (Math.sin(phase) * 0.9 + whistleLp(n, 3000) * 0.5) * env;
  });
  return {
    cannon,
    rocket,
    hellfire: [hellfire],
    sidewinder: [sidewinder],
    impact: [impact],
    explosion: [bang(1.8, 25, 420)],
    cookoff,
    enemyGun: [enemyGun],
    mg: [mg],
    launch: [launch],
    hit: [hit],
    decoy: [decoy],
    flyby: [flyby],
    incoming: [incoming],
  };
}

function noiseBuffer(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rand = rng(seed);
  for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1;
  return buf;
}

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private whineA!: OscillatorNode;
  private whineB!: OscillatorNode;
  private whineGain!: GainNode;
  private hissFilter!: BiquadFilterNode;
  private hissGain!: GainNode;
  private thump!: AudioBufferSourceNode;
  private thumpGain!: GainNode;
  private thumpFilter!: BiquadFilterNode;
  private tail!: AudioBufferSourceNode;
  private tailGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private gearOsc: OscillatorNode[] = [];
  private gearGain!: GainNode;
  private blade!: OscillatorNode;
  private rumbleGain!: GainNode;
  private echo!: ConvolverNode;
  /** The same country heard after a gun firing ten rounds a second: a roll rather than separate echoes. */
  private gunEcho!: ConvolverNode;
  private sfxBuffers: Record<CombatSound, AudioBuffer[]> | null = null;
  /** In the cockpit (outside sounds come through the canopy) or outside it, as in the intro. */
  private inside = false;
  private warnGain: GainNode | null = null;
  private laserGain: GainNode | null = null;
  enabled = true;

  /**
   * Start (or wake) the sound inside the player's own tap, click or key press. Safari on an iPad
   * or iPhone lets audio begin only from within such a handler, and only while the press is still
   * fresh: the game loop's later start() came a frame too late on an iPad, whose first tap had
   * already been spent turning full screen on. Window capture listeners run ahead of every other
   * listener, the full-screen one on the game's box included. iPadOS also stops the sound
   * ('interrupted') after a call or a switch to another app; the next press wakes it.
   */
  listenForGestures(target: Window = window) {
    const wake = () => {
      if (this.ctx?.state === 'running') return;
      this.start();
      const ctx = this.ctx;
      if (!ctx) return;
      // an empty sound played inside the press is what older iOS needs to let the rest through
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      src.connect(ctx.destination);
      src.start();
    };
    for (const type of ['touchend', 'pointerup', 'mousedown', 'keydown'] as const) target.addEventListener(type, wake, { capture: true, passive: true });
  }

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(comp);
    const gain = (to: AudioNode) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(to);
      return g;
    };
    const noise = noiseBuffer(ctx, 3, 7);
    const loop = (buf: AudioBuffer, to: AudioNode) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = 0.001;
      src.connect(to);
      src.start();
      return src;
    };

    // turbine whine: two slightly detuned tones through a gentle lowpass
    this.whineGain = gain(this.master);
    const whineLp = ctx.createBiquadFilter();
    whineLp.type = 'lowpass';
    whineLp.frequency.value = 5000;
    whineLp.connect(this.whineGain);
    this.whineA = ctx.createOscillator();
    this.whineA.type = 'triangle';
    this.whineB = ctx.createOscillator();
    this.whineB.type = 'sine';
    this.whineA.connect(whineLp);
    this.whineB.connect(whineLp);
    this.whineA.start();
    this.whineB.start();

    // jet hiss
    this.hissGain = gain(this.master);
    this.hissFilter = ctx.createBiquadFilter();
    this.hissFilter.type = 'bandpass';
    this.hissFilter.Q.value = 0.7;
    this.hissFilter.connect(this.hissGain);
    loop(noise, this.hissFilter).playbackRate.value = 1;

    // main rotor: blade thumps through a lowpass that opens up under load
    this.thumpFilter = ctx.createBiquadFilter();
    this.thumpFilter.type = 'lowpass';
    this.thumpFilter.frequency.value = 500;
    this.thumpGain = gain(this.master);
    this.thumpFilter.connect(this.thumpGain);
    this.thump = loop(rotorLoop(ctx, ROTOR_REV_S, BLADES, { decay: 0.018, lowpass: 400, thumpHz: 55, thump: 0.9, noise: 0.8, balance: [1, 0.9, 0.96, 0.86] }, 11), this.thumpFilter);

    // blade-passing beat: modulates the gearbox whine and the cabin rumble
    this.blade = ctx.createOscillator();
    this.blade.frequency.value = BLADE_HZ;
    this.blade.start();
    const throb = (to: AudioNode, depth: number) => {
      const am = ctx.createGain();
      am.gain.value = 1;
      am.connect(to);
      const d = ctx.createGain();
      d.gain.value = depth;
      this.blade.connect(d);
      d.connect(am.gain);
      return am;
    };

    // main gearbox whine: mesh tones that follow the rotor
    this.gearGain = gain(this.master);
    const gearAm = throb(this.gearGain, 0.3);
    for (const [hz, level] of GEAR_TONES) {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g);
      g.connect(gearAm);
      o.start();
      this.gearOsc.push(o);
    }

    // cabin rumble: deep noise that throbs with the blades
    this.rumbleGain = gain(this.master);
    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.value = 140;
    rumbleLp.connect(throb(this.rumbleGain, 0.6));
    loop(noise, rumbleLp).playbackRate.value = 0.41;

    // tail rotor buzz
    const tailBp = ctx.createBiquadFilter();
    tailBp.type = 'bandpass';
    tailBp.frequency.value = 500;
    tailBp.Q.value = 0.8;
    this.tailGain = gain(this.master);
    tailBp.connect(this.tailGain);
    this.tail = loop(rotorLoop(ctx, TAIL_REV_S, 4, { decay: 0.002, lowpass: 1800, thumpHz: 180, thump: 0.3, noise: 1 }, 13), tailBp);

    // wind
    this.windGain = gain(this.master);
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 0.5;
    this.windFilter.connect(this.windGain);
    const windSrc = loop(noise, this.windFilter);
    windSrc.playbackRate.value = 0.73; // different start point from the hiss

    this.sfxBuffers = weaponBuffers(ctx);
    this.echo = ctx.createConvolver();
    this.echo.normalize = false;
    this.echo.buffer = outdoorIR(ctx, 4, 5);
    this.echo.connect(this.master);
    this.gunEcho = ctx.createConvolver();
    this.gunEcho.normalize = false;
    this.gunEcho.buffer = outdoorIR(ctx, 4, 7, true);
    this.gunEcho.connect(this.master);

    // missile warning: a 1 kHz tone gated on and off four times a second
    const tone = ctx.createOscillator();
    tone.type = 'square';
    tone.frequency.value = 1000;
    const gate = ctx.createGain();
    gate.gain.value = 0;
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 4;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.5;
    lfo.connect(lfoDepth);
    const gated = ctx.createGain();
    gated.gain.value = 0.5;
    lfoDepth.connect(gated.gain);
    tone.connect(gated);
    gated.connect(gate);
    gate.connect(this.master);
    tone.start();
    lfo.start();
    this.warnGain = gate;

    // laser warning (a Hokum ranging you): a fast warble between two high notes, eight times a second
    const lt = ctx.createOscillator();
    lt.type = 'triangle';
    lt.frequency.value = 1900;
    const wob = ctx.createOscillator();
    wob.type = 'square';
    wob.frequency.value = 8;
    const wobDepth = ctx.createGain();
    wobDepth.gain.value = 350;
    wob.connect(wobDepth);
    wobDepth.connect(lt.frequency);
    const lgate = ctx.createGain();
    lgate.gain.value = 0;
    lt.connect(lgate);
    lgate.connect(this.master);
    lt.start();
    wob.start();
    this.laserGain = lgate;
  }

  /** Sound has been allowed and is playing (the browser lets it start only after a key or click). */
  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** A helicopter at flight rpm heard from outside, `level` 0 (silent) to 1 (close by): the intro. */
  hover(level: number) {
    if (!this.ctx) return;
    this.inside = false;
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau = 0.15) => p.setTargetAtTime(v, t, tau);
    set(this.thump.playbackRate, 1, 0.05);
    set(this.tail.playbackRate, 1, 0.05);
    set(this.thumpGain.gain, 0.6 * level);
    set(this.thumpFilter.frequency, 450 + 350 * level);
    set(this.tailGain.gain, 0.07 * level);
    this.gearOsc.forEach((o, i) => set(o.frequency, GEAR_TONES[i][0]));
    set(this.blade.frequency, BLADE_HZ);
    set(this.gearGain.gain, 0.003 * level);
    set(this.rumbleGain.gain, 0);
    set(this.whineA.frequency, 3900);
    set(this.whineB.frequency, 3900 * 1.503);
    set(this.whineGain.gain, 0.018 * level);
    set(this.hissFilter.frequency, 3200);
    set(this.hissGain.gain, 0.035 * level);
    set(this.windGain.gain, 0);
  }

  /** The electric whir of the gun turret slewing, for `seconds`. */
  whir(seconds: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(200, t0);
    o.frequency.linearRampToValueAtTime(330, t0 + seconds * 0.35);
    o.frequency.linearRampToValueAtTime(170, t0 + seconds);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.05, t0 + 0.04);
    g.gain.setValueAtTime(0.05, t0 + Math.max(0.05, seconds - 0.06));
    g.gain.linearRampToValueAtTime(0, t0 + seconds);
    o.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + seconds + 0.02);
  }

  /** Missile warning tone on or off. */
  warning(on: boolean) {
    if (!this.ctx || !this.warnGain) return;
    this.warnGain.gain.setTargetAtTime(on ? 0.05 : 0, this.ctx.currentTime, 0.02);
  }

  /** Laser warning warble on or off (PLAN.md section 33). */
  laser(on: boolean) {
    if (!this.ctx || !this.laserGain) return;
    this.laserGain.gain.setTargetAtTime(on ? 0.06 : 0, this.ctx.currentTime, 0.02);
  }

  /** Two short beeps: a radio message has come in. */
  chirp() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    for (const [at, hz] of [[0, 1320], [0.12, 1760]] as const) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = hz;
      const g = ctx.createGain();
      const t0 = ctx.currentTime + at;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.06, t0 + 0.005);
      g.gain.setValueAtTime(0.06, t0 + 0.07);
      g.gain.linearRampToValueAtTime(0, t0 + 0.09);
      o.connect(g);
      g.connect(this.master);
      o.start(t0);
      o.stop(t0 + 0.1);
    }
  }

  /** A weapon sound, `distance` metres away. */
  sfx(kind: CombatSound, distance: number) {
    if (!this.ctx || !this.sfxBuffers) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    const variants = this.sfxBuffers[kind];
    src.buffer = variants[Math.floor(Math.random() * variants.length)];
    const g = ctx.createGain();
    if (kind === 'incoming') {
      // only a shell coming down near you is heard, and it is heard as it comes, not after
      if (distance > 1500) return;
      g.gain.value = 0.5 / (1 + distance / 200);
      src.playbackRate.value = 0.95 + Math.random() * 0.1;
      src.connect(g);
      g.connect(this.master);
      src.start();
      return;
    }
    if (kind === 'flyby') {
      // distance is the miss distance: a round a few metres off is loud
      g.gain.value = Math.min(0.7, 0.7 / (1 + distance / 6));
      src.playbackRate.value = 0.85 + Math.random() * 0.3;
      src.connect(g);
      g.connect(this.master);
      src.start();
      return;
    }
    // our own guns, rockets and hits are on the airframe; a wingman's or the other crew's are out there
    const near = kind === 'hit' || ((kind === 'cannon' || kind === 'rocket' || kind === 'hellfire' || kind === 'sidewinder' || kind === 'decoy') && distance < 30);
    g.gain.value = near ? 0.55 : Math.min(0.9, 0.9 / (1 + distance / 300)) * (this.inside ? CANOPY_GAIN : 1);
    src.playbackRate.value = near ? 0.97 + Math.random() * 0.06 : 0.9 + Math.random() * 0.2;
    let out: AudioNode = src;
    if (!near) {
      // the air takes the highs out of a distant report
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      // and from the cockpit the canopy takes the rest
      lp.frequency.value = clamp(20000 / (1 + distance / 250), 500, this.inside ? CANOPY_HZ : 20000);
      src.connect(lp);
      out = lp;
    }
    out.connect(g);
    g.connect(this.master);
    // the echo falls off far more slowly than the report, so a distant fight is mostly rumble
    // our own guns, rockets and missiles are dry: over the rotor and the roar, the echoes of a
    // launch or a burst at our elbow blurred into a hall rather than sounding like open country
    const wet = near ? 0 : ECHO[kind];
    if (wet) {
      const e = ctx.createGain();
      e.gain.value = wet * Math.min(0.45, 0.45 / (1 + distance / 1500)) * (this.inside ? CANOPY_GAIN : 1);
      out.connect(e);
      e.connect(kind === 'cannon' ? this.gunEcho : this.echo);
    }
    src.start(ctx.currentTime + (near ? 0 : distance / SOUND_SPEED));
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  /** Call every frame with the current craft (null mutes everything, e.g. while paused). */
  update(h: Heli | null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau = 0.08) => p.setTargetAtTime(v, t, tau);
    if (!h) {
      for (const g of [this.whineGain, this.hissGain, this.thumpGain, this.tailGain, this.windGain, this.gearGain, this.rumbleGain]) set(g.gain, 0, 0.05);
      return;
    }
    this.inside = true;
    const eng = (h.eng[0] + h.eng[1]) / 2;
    const rotor = clamp(h.rotor, 0, 1.2);
    const load = clamp(h.coll, 0, 1);
    const speed = Math.hypot(h.vx, h.vy, h.vz) / KT;
    const sink = clamp(-h.vy / 6, 0, 1); // 0 at level flight, 1 at about 1200 fpm down

    // turbines
    set(this.whineA.frequency, 300 + 3600 * eng * eng);
    set(this.whineB.frequency, (300 + 3600 * eng * eng) * 1.503);
    set(this.whineGain.gain, 0.03 * smoothstep(0.02, 0.3, eng) * (0.6 + 0.4 * load));
    set(this.hissFilter.frequency, 600 + 2600 * eng);
    set(this.hissGain.gain, 0.07 * eng * (0.5 + 0.5 * load));

    // main rotor: playback rate follows rotor speed
    const rate = Math.max(0.001, rotor);
    set(this.thump.playbackRate, rate, 0.05);
    // heavy load and descents make the beat a little louder and brighter, never a separate click
    const effort = clamp(Math.max(load - 0.7, 0) * 2 + sink * 0.5, 0, 1);
    set(this.thumpGain.gain, 0.55 * rotor * rotor * (0.55 + 0.35 * load + 0.15 * effort), 0.25);
    set(this.thumpFilter.frequency, 500 + 500 * effort, 0.3);

    // tail rotor is geared to the main rotor; from the front seat it is a faint buzz far behind
    set(this.tail.playbackRate, rate, 0.05);
    set(this.tailGain.gain, 0.07 * rotor * rotor);

    // gearbox: the mesh tones sweep up with the rotor and whine harder under torque
    this.gearOsc.forEach((o, i) => set(o.frequency, GEAR_TONES[i][0] * rate, 0.05));
    set(this.blade.frequency, BLADE_HZ * rate, 0.05);
    set(this.gearGain.gain, 0.028 * smoothstep(0.1, 0.8, rotor) * (0.55 + 0.45 * load) * (1 + 0.3 * effort));
    set(this.rumbleGain.gain, 1.4 * rotor * rotor * (0.6 + 0.4 * load), 0.25);

    // wind
    set(this.windFilter.frequency, 300 + speed * 8);
    set(this.windGain.gain, 0.12 * smoothstep(10, 160, speed));
  }
}
