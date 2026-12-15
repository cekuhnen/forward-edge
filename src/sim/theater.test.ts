import { describe, expect, it } from 'vitest';
import { FRONT_MIN, FRONT_WIN, START_STRENGTH } from './front';
import { rng } from './math';
import { COST_LOST, ensureTheater, HELP_TAKEN, newTheater, rollTheater, SIDES, theaterNews, type Neighbour } from './theater';

const none = { taken: [], lost: [] };
/** Turns until the first neighbour wins its sector, over many seeds, sorted. */
function winTurns(line: 1 | 2 | 3): number[] {
  const out: number[] = [];
  for (let s = 1; s <= 40; s++) {
    const t = newTheater();
    const r = rng(s * 101);
    let k = 0;
    while (k < 300 && t[0].sector === 0) {
      rollTheater(t, line, none, r);
      k++;
    }
    out.push(k);
  }
  return out.sort((a, b) => a - b);
}

describe('the theater (PLAN.md 21.2)', () => {
  it('four neighbours, made level with our line in an older save', () => {
    const f: { km: number; theater?: Neighbour[] } = { km: 3.4 };
    const t = ensureTheater(f);
    expect(t.length).toBe(SIDES.length);
    expect(t.every((n) => n.km === 3.4 && n.sector === 0 && n.strength === START_STRENGTH)).toBe(true);
    expect(ensureTheater(f)).toBe(t);
  });

  it('a neighbour wins its sector in time, sooner against a weaker line', () => {
    const median = (l: 1 | 2 | 3) => winTurns(l)[20];
    const [m1, m2, m3] = [median(1), median(2), median(3)];
    expect(m1).toBeGreaterThan(m2);
    expect(m2).toBeGreaterThanOrEqual(m3);
    expect(m1).toBeGreaterThan(12);
    expect(m1).toBeLessThan(40);
    expect(m3).toBeGreaterThan(5);
    // none stalls for good
    expect(winTurns(1).every((k) => k < 300)).toBe(true);
  });

  it('a win starts the next sector; pushed back, it holds at the furthest south', () => {
    const t = newTheater();
    t[0].km = FRONT_WIN - 0.5;
    t[0].strength = 20;
    const c = rollTheater(t, 3, none, () => 0);
    expect(c[0].won).toBe(true);
    expect(t[0]).toMatchObject({ sector: 1, km: 0, strength: START_STRENGTH });
    const u = newTheater(FRONT_MIN);
    u.forEach((n) => (n.strength = 100));
    rollTheater(u, 1, none, () => 0.99);
    expect(u.every((n) => n.km === FRONT_MIN)).toBe(true);
  });

  it('our war nudges the brigades next door only', () => {
    const roll = (ours: { taken: { x: number }[]; lost: { x: number }[] }) => rollTheater(newTheater(), 2, ours, () => 0.99).map((c) => c.km);
    const base = roll(none);
    const took = roll({ taken: [{ x: 100 }], lost: [] });
    expect(took[1] - base[1]).toBeCloseTo(HELP_TAKEN);
    expect(took[2] - base[2]).toBeCloseTo(HELP_TAKEN);
    expect(took[0]).toBe(base[0]);
    expect(took[3]).toBe(base[3]);
    // a zone of ours lost in the west costs the brigade on the left
    const lost = roll({ taken: [], lost: [{ x: -5000 }] });
    expect(base[1] - lost[1]).toBeCloseTo(COST_LOST);
    expect(lost[2]).toBe(base[2]);
  });

  it('news: the brigades next door each turn, the outer ones when they break through', () => {
    expect(theaterNews([
      { name: '4TH BDE', side: -2, km: 1, won: false },
      { name: '1ST BDE', side: -1, km: 1.5, won: false },
      { name: '2ND BDE', side: 1, km: -0.5, won: false },
      { name: '5TH BDE', side: 2, km: 1, won: true },
    ])).toEqual(['ON YOUR LEFT, 1ST BDE GAINED 1.5 KM', 'ON YOUR RIGHT, 2ND BDE WAS PUSHED BACK 0.5 KM', 'ON YOUR RIGHT, 5TH BDE HAS BROKEN THROUGH']);
  });
});
