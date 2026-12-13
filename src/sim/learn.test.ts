import { describe, expect, it } from 'vitest';
import { FAR, flightStyle, intelHints, learn, lessons, newHabits, sameWayIn, spendWayIn, type FlightStyle, type Habits } from './learn';

const flight = (f: Partial<FlightStyle>): FlightStyle => ({ far: 0, close: 0, all: 0, cross: null, won: false, ...f });
const after = (fs: Partial<FlightStyle>[]): Habits => fs.reduce<Habits>((h, f) => learn(h, flight(f)), newHabits());

describe('what the enemy reads from your flights', () => {
  it('reads a flight: kills from cover, with the gun and rockets, and where you crossed', () => {
    const units = [
      { enemy: true, alive: false, downBy: 'hellfire', downFrom: FAR + 500 },
      { enemy: true, alive: false, downBy: 'round', downFrom: 900 },
      { enemy: true, alive: false, downBy: 'rocket', downFrom: 1500 },
      // the wingman's, a living one, and one of ours
      { enemy: true, alive: false, killer: 'wing', downFrom: 5000 },
      { enemy: true, alive: true },
      { enemy: false, alive: false, downBy: 'round', downFrom: 300 },
    ];
    const track = [{ x: 0, z: 0 }, { x: 0, z: -900 }, { x: 0, z: -2000 }];
    const f = flightStyle(units, track, (_x, z) => z < -1000, true);
    expect(f).toEqual({ far: 1, close: 2, all: 3, cross: [0, -2000], won: true });
    expect(flightStyle(units, track, () => false, false).cross).toBeNull();
  });

  it('kills mostly from cover (over four flights): the ridges', () => {
    expect(lessons(after([{ far: 2, all: 3 }])).ridges).toBe(false);
    expect(lessons(after([{ far: 2, all: 3 }, { far: 3, all: 3 }])).ridges).toBe(true);
    // mixed: not enough of them from far off
    expect(lessons(after([{ far: 2, close: 3, all: 5 }, { far: 2, close: 3, all: 5 }])).ridges).toBe(false);
    // and it is forgotten once you change
    expect(lessons(after([{ far: 4, all: 4 }, { close: 3, all: 3 }, { close: 3, all: 3 }, { close: 3, all: 3 }, { close: 3, all: 3 }])).ridges).toBe(false);
  });

  it('kills mostly with the gun and rockets: more AA guns', () => {
    const l = lessons(after([{ close: 3, all: 4 }, { close: 2, all: 2 }]));
    expect(l.guns).toBe(true);
    expect(l.ridges).toBe(false);
  });

  it('the same way in three times in five: there, and not before', () => {
    const a: [number, number] = [1000, -3000];
    expect(sameWayIn([flight({ cross: a }), flight({ cross: [1400, -2600] })])).toBeNull();
    const three = [flight({ cross: a }), flight({ cross: [9000, 0] }), flight({ cross: [1400, -2600] }), flight({ cross: [600, -3300] })];
    const at = sameWayIn(three)!;
    expect(Math.hypot(at[0] - 1000, at[1] + 3000)).toBeLessThan(500);
    // spread wide: no habit
    expect(sameWayIn([flight({ cross: [0, 0] }), flight({ cross: [3000, 0] }), flight({ cross: [6000, 0] })])).toBeNull();
    // once the ambush is laid, those crossings are spent
    const h = spendWayIn({ flights: three, attention: 0 }, at);
    expect(sameWayIn(h.flights)).toBeNull();
    expect(h.flights[1].cross).toEqual([9000, 0]);
  });

  it('keeps the last six flights', () => {
    const h = after(Array.from({ length: 10 }, (_, i) => ({ all: i })));
    expect(h.flights.map((f) => f.all)).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it('G-2 hints at what changed, not where an ambush is', () => {
    expect(intelHints(lessons(newHabits()))).toEqual([]);
    const hints = intelHints({ ridges: true, guns: true, ambush: [1, 2], attention: 1 }).join(' ');
    expect(hints).toMatch(/air defence onto the ridges/);
    expect(hints).toMatch(/another Hind/);
    expect(hints).toMatch(/AA guns/);
    expect(hints).toMatch(/watching your way in/);
    expect(hints).not.toMatch(/\d/);
    expect(intelHints({ ridges: false, guns: false, ambush: null, attention: -1 }).join(' ')).toMatch(/pulled air defence back/);
  });
});
