// The intro's music: the main theme of Wagner's Ride of the Valkyries (Die Walküre, 1856; public
// domain), arranged for a small synth band. Synthesized like every other sound, no recordings.
//
// It is laid out around the intro's own timeline: a second of string trill and one rising run,
// then the theme in the brass over a galloping bass from the start of the Apache's climb, first in
// B minor and again a third up in D major, a timpani roll while the gun stows, and one big B minor
// chord on the Hellfire hit. The tempo stretches so the theme fills the time in between.
//
// The score is plain data (score()), so it can be checked without Web Audio; playScore() turns it
// into oscillators scheduled on the audio clock.

export type Voice = 'brass' | 'bass' | 'trill' | 'run' | 'timp';

export interface NoteEvent {
  voice: Voice;
  /** Seconds from the start of the intro. */
  t: number;
  dur: number;
  /** MIDI note number. For a trill, the lower of the two notes. */
  midi: number;
  /** 0..1 */
  vel: number;
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 'F#3' → 54 */
export function midi(name: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  return 12 * (Number(m[3]) + 1) + STEP[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** The time is 9/8: three dotted-quarter beats a bar, six sixteenths a beat. */
const SIXTEENTHS = 6;

/** The galloping cell: a rising pickup, the long note, and the note that leads on. */
const cell = (x: string, y: string, z: string): [string, number][] => [[x, 3], [y, 1], [x, 2], [y, 4], [z, 2]];

/** One statement of the theme, rising on the notes of a chord: four beats of cells, four of held notes. */
const phrase = (a: string, b: string, c: string, d: string): [string, number][] => [
  ...cell(a, b, c),
  ...cell(b, c, d),
  [c, 3], [d, 1], [c, 2], [d, 6],
  [c, 12],
];

const THEME = [
  { root: 'B', bass: ['B1', 'B2'], trill: 'F#5', notes: phrase('F#3', 'B3', 'D4', 'F#4') },
  { root: 'D', bass: ['D2', 'D3'], trill: 'A5', notes: phrase('A3', 'D4', 'F#4', 'A4') },
];
const THEME_BEATS = THEME.reduce((s, p) => s + p.notes.reduce((n, [, u]) => n + u, 0), 0) / SIXTEENTHS;

/** The final chord, B minor from the bass up. */
const CHORD = ['B2', 'F#3', 'B3', 'D4', 'F#4', 'B4'];

/** Seconds of trill and run before the theme comes in. */
const LEAD = 1;

/**
 * The whole score, in seconds from the start of the intro, for an intro whose Hellfires hit at
 * `hit`. The theme starts `LEAD` seconds in and ends a beat before the hit.
 */
export function score(hit: number): NoteEvent[] {
  // a dotted quarter at about 90 for the intro as it is, near Wagner's own tempo
  const beat = Math.min(0.7, Math.max(0.3, (hit - LEAD) / (THEME_BEATS + 1)));
  const s = beat / SIXTEENTHS;
  const themeAt = hit - (THEME_BEATS + 1) * beat;
  const out: NoteEvent[] = [];
  const add = (voice: Voice, t: number, dur: number, note: string | number, vel: number) =>
    out.push({ voice, t, dur, midi: typeof note === 'number' ? note : midi(note), vel });

  // while it climbs: trills high in the strings, swelling, and a low pedal under them
  add('trill', 0, themeAt, 'F#5', 0.35);
  add('bass', 0.2, themeAt - 0.2, 'B1', 0.3);
  // a rising run each bar, ending on the bar line, the last one into the theme
  const RUN = ['B2', 'C#3', 'D3', 'E3', 'F#3', 'G3', 'A3', 'B3'];
  for (let end = themeAt; end - 0.6 > 0.3; end -= 3 * beat) {
    const len = Math.min(0.55, beat * 1.4);
    RUN.forEach((n, i) => add('run', end - len + (i * len) / RUN.length, len / RUN.length, n, 0.25 + (0.35 * i) / RUN.length));
  }

  // the theme in the brass, the bass galloping long-short on the root, trills above
  let t = themeAt;
  for (const p of THEME) {
    const start = t;
    for (const [n, units] of p.notes) {
      const long = units >= 4;
      add('brass', t, units * s, n, long ? 1 : 0.85);
      t += units * s;
    }
    for (let b = start; b < t - 1e-6; b += beat) {
      add('bass', b, 4 * s, p.bass[0], 0.9);
      add('bass', b + 4 * s, 2 * s, p.bass[1], 0.7);
    }
    add('trill', start, t - start, p.trill, 0.25);
    add('timp', start, 0.5, p.bass[0], 0.9);
  }

  // a timpani roll swelling into the hit
  for (let r = t; r < hit - 0.02; r += 1 / 18) add('timp', r, 0.15, 'B1', 0.25 + (0.6 * (r - t)) / (hit - t));
  add('trill', t, hit - t, 'F#5', 0.4);

  // the hit: the whole band on one B minor chord
  for (const n of CHORD) add('brass', hit, 2.4, n, 1);
  add('bass', hit, 2.4, 'B1', 1);
  add('timp', hit, 1.2, 'B1', 1);
  return out.sort((a, b) => a.t - b.t);
}

export interface Music {
  /** Fade out over about `seconds` and let go of everything still scheduled. */
  stop(seconds: number): void;
}

/** Schedule a score on `ctx`, intro time 0 at audio time `t0`, through a bus into `out`. */
export function playScore(ctx: AudioContext, out: AudioNode, events: NoteEvent[], t0: number, level = 0.3): Music {
  const bus = ctx.createGain();
  bus.gain.value = level;
  bus.connect(out);
  const sources: AudioScheduledSourceNode[] = [];
  const noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.5), ctx.sampleRate);
  {
    const d = noise.getChannelData(0);
    let x = 12345;
    for (let i = 0; i < d.length; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      d[i] = (x / 0x3fffffff) - 1;
    }
  }
  const osc = (type: OscillatorType, f: number, to: AudioNode, at: number, end: number, detune = 0) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    o.connect(to);
    o.start(at);
    o.stop(end);
    sources.push(o);
    return o;
  };
  const envelope = (at: number, dur: number, peak: number, attack: number, sustain: number, release: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.setTargetAtTime(peak * sustain, at + attack, 0.12);
    g.gain.setTargetAtTime(0, at + Math.max(dur, attack), release);
    return g;
  };

  for (const e of events) {
    const at = t0 + e.t;
    if (at + e.dur < ctx.currentTime) continue;
    const f = hz(e.midi);
    const end = at + e.dur + 0.6;
    if (e.voice === 'brass') {
      // two detuned saws and a square an octave down, through a filter that opens with the blow
      const g = envelope(at, e.dur, 0.3 * e.vel, 0.03, 0.75, e.dur > 1.5 ? 0.4 : 0.06);
      g.connect(bus);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 2;
      lp.frequency.setValueAtTime(f * 1.5, at);
      lp.frequency.linearRampToValueAtTime(Math.min(f * 9, 6000), at + 0.05);
      lp.frequency.setTargetAtTime(Math.min(f * 4.5, 3500), at + 0.05, 0.2);
      lp.connect(g);
      osc('sawtooth', f, lp, at, end, -7);
      osc('sawtooth', f, lp, at, end, 7);
      const sub = ctx.createGain();
      sub.gain.value = 0.45;
      sub.connect(lp);
      osc('square', f / 2, sub, at, end);
      // and the octave above, softer, for the shine of the horns
      const hi = ctx.createGain();
      hi.gain.value = 0.3;
      hi.connect(lp);
      osc('sawtooth', f * 2, hi, at, end, 3);
    } else if (e.voice === 'bass') {
      const g = envelope(at, e.dur, 0.45 * e.vel, 0.01, 0.8, 0.05);
      g.connect(bus);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700;
      lp.connect(g);
      osc('sawtooth', f, lp, at, end);
      osc('sine', f, g, at, end);
    } else if (e.voice === 'run') {
      const g = envelope(at, e.dur, 0.25 * e.vel, 0.005, 0.7, 0.03);
      g.connect(bus);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2500;
      lp.connect(g);
      osc('sawtooth', f, lp, at, end, -5);
      osc('sawtooth', f, lp, at, end, 5);
    } else if (e.voice === 'trill') {
      // strings trilling a whole tone up, swelling over their length
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.06 * e.vel, at + Math.min(0.3, e.dur / 2));
      g.gain.linearRampToValueAtTime(0.12 * e.vel, at + e.dur);
      g.gain.setTargetAtTime(0, at + e.dur, 0.05);
      g.connect(bus);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3200;
      lp.connect(g);
      for (const det of [-8, 8]) {
        const o = osc('sawtooth', f, lp, at, at + e.dur + 0.3, det);
        const up = hz(e.midi + 2);
        let k = 0;
        for (let u = at; u < at + e.dur; u += 1 / 15) o.frequency.setValueAtTime(k++ % 2 ? up : f, u);
      }
    } else {
      // timpani: a pitched thud that settles from sharp, and the felt hitting the skin
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.9 * e.vel, at);
      g.gain.setTargetAtTime(0, at + 0.01, e.dur / 3);
      g.connect(bus);
      const o = osc('sine', f * 2, g, at, at + e.dur + 0.5);
      o.frequency.setValueAtTime(f * 2.4, at);
      o.frequency.setTargetAtTime(f * 2, at, 0.03);
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 350;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.8 * e.vel, at);
      ng.gain.setTargetAtTime(0, at, 0.025);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(bus);
      src.start(at);
      src.stop(at + 0.3);
      sources.push(src);
    }
  }

  let stopped = false;
  return {
    stop(seconds: number) {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.setTargetAtTime(0, now, seconds / 4);
      for (const src of sources) {
        try {
          src.stop(now + seconds);
        } catch {
          // already stopped
        }
      }
      setTimeout(() => bus.disconnect(), (seconds + 0.5) * 1000);
    },
  };
}
