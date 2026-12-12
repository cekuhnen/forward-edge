import { describe, expect, it } from 'vitest';
import { createLog, heightBand, logEnd, mark, positionAt, sample } from './flightlog';
import { trackRuns } from '../app/replay';

describe('flight log', () => {
  it('samples once a second', () => {
    const log = createLog();
    for (let t = 0; t < 5; t += 1 / 60) sample(log, { t, x: t * 10, z: 0, agl: 10, kt: 20 });
    expect(log.track.length).toBe(5);
  });

  it('merges a long burst into one mark but keeps kills', () => {
    const log = createLog();
    for (let t = 0; t < 2; t += 0.1) mark(log, { t, x: 0, z: 0, kind: 'fired', label: '30MM GUN' });
    mark(log, { t: 2, x: 0, z: 0, kind: 'kill', label: 'TANK' });
    mark(log, { t: 2, x: 0, z: 0, kind: 'kill', label: 'TANK' });
    mark(log, { t: 6, x: 0, z: 0, kind: 'fired', label: '30MM GUN' });
    expect(log.marks.map((m) => m.kind)).toEqual(['fired', 'kill', 'kill', 'fired']);
  });

  it('finds the position between samples', () => {
    const log = createLog();
    sample(log, { t: 0, x: 0, z: 0, agl: 0, kt: 0 });
    sample(log, { t: 1, x: 100, z: 0, agl: 0, kt: 0 });
    const p = positionAt(log, 0.5)!;
    expect(p.x).toBeCloseTo(50);
    expect(p.heading).toBeCloseTo(Math.PI / 2);
    expect(logEnd(log)).toBe(1);
  });

  it('colours by height and splits the track where the band changes', () => {
    expect([heightBand(10), heightBand(50), heightBand(200)]).toEqual(['low', 'mid', 'high']);
    const log = createLog();
    [10, 10, 50, 50, 10].forEach((agl, t) => sample(log, { t, x: t, z: 0, agl, kt: 0 }));
    const runs = trackRuns(log, 99);
    expect(runs.map((r) => r.band)).toEqual(['low', 'mid', 'low']);
    // each run starts where the last ended, so the line has no gaps
    expect(runs[1].pts[0]).toEqual(runs[0].pts[runs[0].pts.length - 1]);
    expect(trackRuns(log, 1.5).flatMap((r) => r.pts).length).toBe(2);
  });
});
