import { describe, expect, it } from 'vitest';
import type { Flank, Flanks } from '../sim/theater';
import type { TheaterColumn } from '../ui/theatermap';
import { theaterLines, theaterPickOrder } from './theaterPicks';

const col = (name: string, km: number, strength: number, sector = 0, ours = false): TheaterColumn => ({ name, sector, km, strength, ours });
const flank = (state: Flank['state'], name: string, gap: number): Flank => ({ state, name, gap });

// west to east: 4TH well ahead (a sector on), 1ST behind us and leaving our left open, us, 2ND level, 5TH
const cols = [col('4TH BDE', 1, 50, 1), col('1ST BDE', -1, 90), col('YOU', 3, 70, 0, true), col('2ND BDE', 3, 60), col('5TH BDE', 4, 85)];
const flanks: Flanks = { west: flank('open', '1ST BDE', -4), east: flank('even', '2ND BDE', 0) };

describe('the theater map\'s target picks (a closer look at a brigade)', () => {
  it('AHEAD furthest forward, L-R west to east', () => {
    expect(theaterPickOrder('Slash', cols, flanks)).toEqual([0, 4, 2, 3, 1]);
    expect(theaterPickOrder('Comma', cols, flanks)).toEqual([0, 1, 2, 3, 4]);
  });

  it('ENEMY: an open flank first, then the strongest enemy; OURS: us, then a covering brigade first', () => {
    expect(theaterPickOrder('BracketLeft', cols, flanks)).toEqual([1, 4, 2, 3, 0]);
    expect(theaterPickOrder('BracketRight', cols, flanks)).toEqual([2, 1, 3]);
    expect(theaterPickOrder('BracketRight', cols, { ...flanks, east: flank('covered', '2ND BDE', 4) })).toEqual([2, 3, 1]);
  });

  it('say where a brigade stands against us and what it does to our flank', () => {
    expect(theaterLines(1, cols, flanks, 0.35)).toEqual(['1ST BDE: 4 KM BEHIND US, {red:ENEMY 90}, 35% TO GAIN GROUND NEXT TURN', '{red:LEAVES OUR LEFT FLANK OPEN}: THEY CAN COME ROUND IT']);
    expect(theaterLines(3, cols, flanks, 0.5)[0]).toBe('2ND BDE: LEVEL WITH US, ENEMY 60, 50% TO GAIN GROUND NEXT TURN');
    expect(theaterLines(3, cols, flanks, 0.5)[1]).toContain('NEITHER OPEN NOR COVERED');
    // a sector on counts its whole sector: 8 km, and 1 into the next, against our 3
    expect(theaterLines(0, cols, flanks, 0.6)[0]).toContain('6 KM AHEAD OF US');
    expect(theaterLines(4, cols, flanks, 0.6)[1]).toContain('TWO OVER ON THE RIGHT');
    expect(theaterLines(2, cols, flanks, 0)).toEqual(['{blue:YOU}: +3 KM INTO SECTOR 1, ENEMY 70', 'LEFT FLANK {red:OPEN}, RIGHT FLANK EVEN']);
  });
});
