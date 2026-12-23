import { describe, expect, it } from 'vitest';
import { paired, storesFor } from './loadout';
import { textWidth } from '../ui/font';
import {
  afterFlight, AIRCRAFT, fixCompany, companyLine, depotLine, shortOf, trimToDepot, DEPOT_REFILL, DEPOT_START, grounded, inDepot, newCompany, nextTurn, ready, REPLACEMENT, WING_CREW, wingReady, type Flight,
} from './company';

const none = { hellfire: 0, longbow: 0, rockets: 0, sidewinder: 0, starstreak: 0 };
const flight = (over: Partial<Flight> = {}): Flight => ({ spent: none, aboard: none, lost: false, hits: 0, wounded: false, wingLost: false, ...over });
/** The debrief's order: the war turn passes, then the flight is charged. */
const turn = (c: ReturnType<typeof newCompany>, f: Flight, o = {}) => {
  nextTurn(c, o);
  afterFlight(c, f);
};

describe('the company', () => {
  it('starts with four Apaches ready and a full depot', () => {
    const c = newCompany();
    expect(ready(c)).toBe(AIRCRAFT);
    expect(c.depot).toEqual(DEPOT_START);
    expect(grounded(c)).toBeNull();
    expect(wingReady(c)).toBe(true);
    expect(companyLine(c)).toBe('4 OF 4 AIRCRAFT READY, 24 HELLFIRES');
  });

  it('pays for what was fired, and for what went down with the aircraft', () => {
    const c = newCompany();
    turn(c, flight({ spent: { hellfire: 6, longbow: 0, rockets: 38, sidewinder: 0, starstreak: 0 }, aboard: { hellfire: 2, longbow: 0, rockets: 0, sidewinder: 2, starstreak: 0 } }));
    expect(c.depot).toEqual({ hellfire: 18, longbow: DEPOT_START.longbow, rockets: DEPOT_START.rockets - 38, sidewinder: 8, starstreak: DEPOT_START.starstreak });
    turn(c, flight({ spent: { hellfire: 2, longbow: 0, rockets: 0, sidewinder: 0, starstreak: 0 }, aboard: { hellfire: 6, longbow: 0, rockets: 0, sidewinder: 2, starstreak: 0 }, lost: true }));
    // 18 + 8 refill (to the 24 cap) - 2 fired - 6 lost
    expect(c.depot.hellfire).toBe(16);
    expect(c.depot.sidewinder).toBe(6);
    expect(inDepot(c, { hellfire: 16, longbow: 0, rockets: 0, sidewinder: 0, starstreak: 0 })).toBe(true);
    expect(inDepot(c, { hellfire: 17, longbow: 0, rockets: 0, sidewinder: 0, starstreak: 0 })).toBe(false);
  });

  it('refills each turn to its start, faster in Easy, slower after a raid', () => {
    const c = newCompany();
    c.depot = { ...none };
    nextTurn(c);
    expect(c.depot).toEqual(DEPOT_REFILL);
    c.depot = { ...none };
    nextTurn(c, { easy: true });
    expect(c.depot.hellfire).toBe(2 * DEPOT_REFILL.hellfire);
    c.depot = { ...none };
    nextTurn(c, { raided: true });
    expect(c.depot.hellfire).toBe(DEPOT_REFILL.hellfire / 2);
    for (let i = 0; i < 10; i++) nextTurn(c, { easy: true });
    expect(c.depot).toEqual(DEPOT_START);
  });

  it('a damaged Apache is down a turn a hit; a lost one until its replacement', () => {
    const c = newCompany();
    turn(c, flight({ hits: 2 }));
    expect(ready(c)).toBe(3);
    turn(c, flight({ lost: true }));
    expect(ready(c)).toBe(2);
    expect(c.aircraft.filter((t) => t === REPLACEMENT)).toHaveLength(1);
    nextTurn(c);
    nextTurn(c);
    expect(ready(c)).toBe(3);
    nextTurn(c);
    expect(ready(c)).toBe(4);
  });

  it('a wounded pilot misses the next turn; a downed wingman takes an Apache and its crew', () => {
    const c = newCompany();
    turn(c, flight({ wounded: true }));
    expect(grounded(c)).toBe('wounded');
    nextTurn(c);
    expect(grounded(c)).toBeNull();
    turn(c, flight({ wingLost: true }));
    expect(ready(c)).toBe(3);
    expect(wingReady(c)).toBe(false);
    for (let i = 0; i < WING_CREW; i++) nextTurn(c);
    expect(wingReady(c)).toBe(true);
  });

  it('with no Apache ready, you are grounded', () => {
    const c = newCompany();
    c.aircraft = c.aircraft.map(() => 2);
    expect(grounded(c)).toBe('aircraft');
    expect(wingReady(c)).toBe(false);
  });
});

describe('the arming screen and the depot', () => {
  it('takes off what the depot can not fill, a station at a time, outboard first', () => {
    const c = newCompany();
    const l = paired('hellfire', 'hellfire');
    expect(shortOf(c, l)).toBeNull();
    // 16 Hellfires aboard; the depot has 10: stations 1 and 4 come off, 8 are left
    c.depot.hellfire = 10;
    expect(shortOf(c, l)).toBe(0);
    trimToDepot(c, l);
    expect([l.pylons, l.tips]).toEqual([['empty', 'hellfire', 'hellfire', 'empty'], 'aim9']);
    // one quad short: only station 1 comes off
    const one = paired('hellfire', 'hellfire');
    c.depot.hellfire = 12;
    trimToDepot(c, one);
    expect(one.pylons).toEqual(['empty', 'hellfire', 'hellfire', 'hellfire']);
    c.depot.hellfire = 10;
    // no Sidewinders left
    c.depot.sidewinder = 0;
    expect(shortOf(c, l)).toBe('tips');
    trimToDepot(c, l);
    expect(l.tips).toBe('empty');
    expect(l.pylons[1]).toBe('hellfire');
    // Longbows are few: a full set of four quads is cut to the depot's stock
    const lb = paired('longbow', 'longbow');
    const d = newCompany();
    trimToDepot(d, lb);
    expect(lb.pylons).toEqual(['empty', 'longbow', 'longbow', 'empty']);
    expect(d.depot.longbow).toBe(8);
    expect(depotLine(c)).toBe(`HF10 LB${DEPOT_START.longbow} STK${DEPOT_START.starstreak} R${DEPOT_START.rockets} AA0`);
    expect(depotLine(c, false)).toBe(`HF 10 RKT ${DEPOT_START.rockets} AIM 0`);
    // full, both lines fit the 96 pixels under the station name
    const full = newCompany();
    expect(textWidth(depotLine(full), 'small')).toBeLessThanOrEqual(96);
    expect(textWidth(depotLine(full, false), 'small')).toBeLessThanOrEqual(96);
  });

  it('Starstreaks (section 36): fired and lost ones come out of the depot, a launcher that is not there comes off', () => {
    const c = newCompany();
    turn(c, flight({ spent: { ...none, starstreak: 5 }, aboard: { ...none, starstreak: 3 }, lost: true }));
    // the turn's refill can't top up a full depot; then 5 fired and 3 lost
    expect(c.depot.starstreak).toBe(DEPOT_START.starstreak - 8);
    nextTurn(c);
    expect(c.depot.starstreak).toBe(DEPOT_START.starstreak - 8 + DEPOT_REFILL.starstreak);
    c.depot.starstreak = 6;
    const l = paired('starstreak', 'starstreak');
    trimToDepot(c, l);
    // outboard ones first, then the left inboard: one launcher of six is left
    expect(l.pylons).toEqual(['empty', 'empty', 'starstreak', 'empty']);
    expect(storesFor(l).starstreak).toBe(6);
    // a company saved before the depot kept them gets its stock
    const old = newCompany();
    delete (old.depot as Partial<typeof old.depot>).starstreak;
    expect(fixCompany(old).depot.starstreak).toBe(DEPOT_START.starstreak);
  });
});

