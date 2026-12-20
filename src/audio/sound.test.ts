import { describe, expect, it } from 'vitest';
import { outdoorIR, weaponBuffers } from './sound';

// Node has no Web Audio; the buffers only need sampleRate and createBuffer.
function fakeCtx(sampleRate = 48000) {
  return {
    sampleRate,
    createBuffer(ch: number, n: number) {
      const data = Array.from({ length: ch }, () => new Float32Array(n));
      return { length: n, numberOfChannels: ch, sampleRate, getChannelData: (c: number) => data[c] };
    },
  } as unknown as BaseAudioContext;
}

/** RMS level and zero crossings a second (a rough brightness) of a stretch of a buffer. */
function window(d: Float32Array, from: number, to: number, sr = 48000) {
  const a = Math.round(from * sr);
  const b = Math.min(d.length, Math.round(to * sr));
  let sq = 0;
  let zc = 0;
  for (let i = a; i < b; i++) {
    sq += d[i] * d[i];
    if (i > a && Math.sign(d[i]) !== Math.sign(d[i - 1])) zc++;
  }
  return { rms: Math.sqrt(sq / (b - a)), hz: (zc / 2) * (sr / (b - a)) };
}

describe('weapon sounds', () => {
  const ctx = fakeCtx();
  const b = weaponBuffers(ctx);

  it('every variant is finite and not clipping wildly', () => {
    for (const [kind, list] of Object.entries(b)) {
      expect(list.length, kind).toBeGreaterThan(0);
      for (const buf of list) {
        const d = buf.getChannelData(0);
        let peak = 0;
        for (const x of d) {
          expect(Number.isFinite(x), kind).toBe(true);
          peak = Math.max(peak, Math.abs(x));
        }
        expect(peak, kind).toBeGreaterThan(0.1);
        expect(peak, kind).toBeLessThan(4);
      }
    }
  });

  it('the chain gun has variants, each round over before the next but one', () => {
    expect(b.cannon.length).toBeGreaterThan(1);
    for (const buf of b.cannon) {
      const d = buf.getChannelData(0);
      expect(window(d, 0.15, 0.32).rms).toBeLessThan(window(d, 0, 0.02).rms / 20);
    }
  });

  it('rockets and missiles fall in pitch and fade as they go', () => {
    for (const kind of ['rocket', 'hellfire', 'sidewinder', 'launch'] as const) {
      const d = b[kind][0].getChannelData(0);
      const early = window(d, 0.05, 0.25);
      const late = window(d, 0.8, 1.0);
      expect(late.rms, kind).toBeLessThan(early.rms / 2);
      expect(late.hz, kind).toBeLessThan(early.hz * 0.8);
    }
  });

  it('a Hellfire roars on longer than a Hydra', () => {
    const at = (kind: 'rocket' | 'hellfire') => {
      const d = b[kind][0].getChannelData(0);
      return window(d, 0.8, 1.0).rms / window(d, 0, 0.1).rms;
    };
    expect(at('hellfire')).toBeGreaterThan(at('rocket'));
  });
});

describe('outdoor echo', () => {
  const ir = outdoorIR(fakeCtx(), 4, 5);

  it('is stereo and carries unit energy', () => {
    expect(ir.numberOfChannels).toBe(2);
    let e = 0;
    for (let ch = 0; ch < 2; ch++) for (const x of ir.getChannelData(ch)) e += x * x;
    expect(e / 2).toBeCloseTo(1, 3);
  });

  it('is open country, not a hall: nothing comes back at once, and the echoes are a few short bursts', () => {
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      expect(window(d, 0, 0.3).rms).toBe(0);
      const sq = Array.from(d, (x) => x * x).sort((a, b) => b - a);
      const total = sq.reduce((a, b) => a + b, 0);
      let acc = 0;
      let i = 0;
      while (acc < 0.9 * total) acc += sq[i++];
      expect(i / d.length).toBeLessThan(0.15);
    }
  });

  it("rolls after the chain gun: no single echo stands out to repeat the burst like a second gun", () => {
    const roll = outdoorIR(fakeCtx(), 4, 7, true);
    let e = 0;
    for (let ch = 0; ch < 2; ch++) for (const x of roll.getChannelData(ch)) e += x * x;
    expect(e / 2).toBeCloseTo(1, 3);
    const loudest = (d: Float32Array) => {
      let max = 0;
      for (let t = 0; t < 3.9; t += 0.01) max = Math.max(max, window(d, t, t + 0.05).rms ** 2 * 0.05 * 48000);
      return max;
    };
    for (let ch = 0; ch < 2; ch++) {
      expect(window(roll.getChannelData(ch), 0, 0.3).rms).toBe(0);
      // the sharp echoes put a third or more of it in one 50 ms stretch; the roll half that at most
      const sharp = loudest(ir.getChannelData(ch));
      expect(sharp).toBeGreaterThan(0.3);
      expect(loudest(roll.getChannelData(ch))).toBeLessThan(sharp / 2);
    }
  });
});
