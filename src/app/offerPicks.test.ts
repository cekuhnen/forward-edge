import { describe, expect, it } from 'vitest';
import { offerPick } from './offerPicks';

describe('a run of target picks', () => {
  it('a new run starts at the first (the second when it is chosen); again steps on', () => {
    expect(offerPick([2, 1, 0], 0, false)).toBe(2);
    expect(offerPick([2, 1, 0], 2, false)).toBe(1);
    expect(offerPick([2, 1, 0], 1, true)).toBe(0);
    expect(offerPick([2, 1, 0], 0, true)).toBe(2);
    expect(offerPick([1], 1, false)).toBe(1);
    expect(offerPick([], 0, false)).toBeNull();
  });
});
