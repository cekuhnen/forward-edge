// Helicopter sound, synthesized with Web Audio (no sample files):
//
// - Turbines: a whine (two detuned tones) plus jet hiss, both following engine spool, so
//   start-up and shutdown wind up and down.
// - Main rotor: one revolution of four blade thumps, rendered once into a buffer and looped.
//   Its playback rate follows rotor speed, so the beat slows and drops in pitch as the rotor
//   spools. Under heavy load and in descents the thump gets louder and brighter.
// - Tail rotor: a fast buzz from a second, quicker loop.
// - Wind: rushing air growing with airspeed.
//
// - Weapons: cannon and machine gun bursts, rocket and missile launches, impacts and explosions, each a short
//   buffer rendered once. Distant guns and bangs arrive late (sound travels 340 m/s), quieter
//   and duller (the air soaks up the highs), so a far gun is a dull thud after its rounds
//   have already arrived, and a near one a sharp report.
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
const KT = 0.514444;

/** Render one rotor revolution: `blades` pulses, each a filtered noise burst plus a low thump. */
function rotorLoop(ctx: BaseAudioContext, revS: number, blades: number, opts: { decay: number; lowpass: number; thumpHz: number; thump: number; noise: number }, seed: number): AudioBuffer {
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
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const env = Math.exp(-t / opts.decay) * Math.min(1, t * 2000); // fast attack, exponential decay
      lp = a * lp + (1 - a) * (rand() * 2 - 1);
      const thump = Math.sin(2 * Math.PI * opts.thumpHz * t) * Math.exp(-t / (opts.decay * 1.6));
      d[(start + i) % n] += env * opts.noise * lp * 4 + thump * opts.thump;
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

function weaponBuffers(ctx: BaseAudioContext): Record<CombatSound, AudioBuffer> {
  const sr = ctx.sampleRate;
  // our chain gun, one round: a hard muzzle crack, a deep chest thump, and the clack of the
  // chain bringing up the next round
  const crackLp = onePole(sr);
  const boomLp = onePole(sr);
  const boomLp2 = onePole(sr);
  const cannon = render(ctx, 0.3, 21, (t, n) => {
    const crack = crackLp(n, 3500) * 2.6 * Math.exp(-t / 0.006);
    const boom = boomLp2(boomLp(n, 500), 500) * 7 * Math.min(1, t / 0.002) * Math.exp(-t / 0.07);
    const thump = Math.sin(2 * Math.PI * (55 + 50 * Math.exp(-t / 0.02)) * t) * Math.exp(-t / 0.045) * 0.9;
    const u = t - 0.055;
    const clack = u > 0 ? n * 0.35 * Math.exp(-u / 0.003) : 0;
    // rounds overlap at 10 a second, so leave headroom
    return (crack + boom + thump + clack) * 0.6;
  });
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
  // launches: a roaring hiss that falls away
  const launch = (seconds: number, seed: number) => {
    const lp = onePole(sr);
    return render(ctx, seconds, seed, (t, n) => {
      const env = Math.min(1, t / 0.02) * Math.exp(-t / (seconds * 0.35));
      return lp(n, 2500 - 1800 * (t / seconds)) * 2.4 * env;
    });
  };
  // bangs: low rumbling noise
  const bang = (seconds: number, seed: number, hz: number) => {
    const lp = onePole(sr);
    const lp2 = onePole(sr);
    return render(ctx, seconds, seed, (t, n) => {
      const env = Math.min(1, t / 0.005) * Math.exp(-t / (seconds * 0.28));
      return lp2(lp(n, hz * (1 - 0.6 * (t / seconds))), hz) * 6 * env;
    });
  };
  const rocket = launch(0.7, 22);
  const impact = bang(0.8, 24, 700);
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
    hellfire: launch(1.4, 23),
    impact,
    explosion: bang(1.8, 25, 420),
    enemyGun,
    mg,
    launch: launch(1.2, 28),
    hit,
    decoy,
    flyby,
    incoming,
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
  private sfxBuffers: Record<CombatSound, AudioBuffer> | null = null;
  private warnGain: GainNode | null = null;
  enabled = true;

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
    this.thump = loop(rotorLoop(ctx, ROTOR_REV_S, BLADES, { decay: 0.018, lowpass: 400, thumpHz: 55, thump: 0.9, noise: 0.8 }, 11), this.thumpFilter);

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
  }

  /** Sound has been allowed and is playing (the browser lets it start only after a key or click). */
  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** A helicopter at flight rpm heard from outside, `level` 0 (silent) to 1 (close by): the intro. */
  hover(level: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau = 0.15) => p.setTargetAtTime(v, t, tau);
    set(this.thump.playbackRate, 1, 0.05);
    set(this.tail.playbackRate, 1, 0.05);
    set(this.thumpGain.gain, 0.6 * level);
    set(this.thumpFilter.frequency, 450 + 350 * level);
    set(this.tailGain.gain, 0.07 * level);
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
    src.buffer = this.sfxBuffers[kind];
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
    const near = kind === 'cannon' || kind === 'rocket' || kind === 'hellfire' || kind === 'hit' || kind === 'decoy';
    g.gain.value = near ? 0.55 : Math.min(0.9, 0.9 / (1 + distance / 300));
    src.playbackRate.value = near ? 1 : 0.9 + Math.random() * 0.2;
    if (near) src.connect(g);
    else {
      // the air takes the highs out of a distant report
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = clamp(20000 / (1 + distance / 250), 500, 20000);
      src.connect(lp);
      lp.connect(g);
    }
    g.connect(this.master);
    src.start(ctx.currentTime + (near ? 0 : distance / 340));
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
      for (const g of [this.whineGain, this.hissGain, this.thumpGain, this.tailGain, this.windGain]) set(g.gain, 0, 0.05);
      return;
    }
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

    // tail rotor is geared to the main rotor
    set(this.tail.playbackRate, rate, 0.05);
    set(this.tailGain.gain, 0.12 * rotor * rotor);

    // wind
    set(this.windFilter.frequency, 300 + speed * 8);
    set(this.windGain.gain, 0.12 * smoothstep(10, 160, speed));
  }
}
