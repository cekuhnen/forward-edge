import { describe, expect, it } from 'vitest';
import { createCombat, stepCombat, type Combat, type CombatInput, type Missile } from './combat';
import { SYS } from './damage';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { CONTACT_LIFE, heardBeam, storeContacts } from './radar';
import { isSpotted } from './spotting';
import { generateWorld, type World } from './terrain';
import { SCAN_TIME, startScan, stepThermal } from './thermal';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

/** Units around a helicopter hovering at (0, 0) facing north (-z), all in sight, by day. */
function setup(kinds: [UnitKind, number, number][]): { c: Combat; h: Heli; world: World } {
  const world: World = { ...generateWorld(1986), hills: [], grid: new Map() };
  const c = createCombat(world, 7);
  c.units = kinds.map(([kind, x, z], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: id }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  c.night = false;
  return { c, h: createFlyingHeli(0, 0, 0, 20), world };
}

function scan(c: Combat, h: Heli, world: World, secs = SCAN_TIME + 0.2, move?: () => void): string | null {
  let said: string | null = null;
  for (let t = 0; t < secs; t += DT) {
    c.time += DT;
    move?.();
    said = stepThermal(c, h, world) ?? said;
  }
  return said;
}

describe('the thermal scan', () => {
  it('finds a running tank at 5.5 km and spots it, and nobody hears it', () => {
    const { c, h, world } = setup([['tank', 500, -5400], ['zsu', -500, -3000]]);
    c.rand = () => 0.99;
    expect(startScan(c, h)).toBe(null);
    expect(scan(c, h, world, undefined, () => (c.units[0].x += 0.05))).toBe('THERMAL: 1 CONTACT');
    expect([...c.thermal.contacts.keys()]).toEqual([0]);
    expect(isSpotted(c, 0)).toBe(true);
    expect(c.radar.contacts.size).toBe(0);
    expect(heardBeam(c)).toEqual([]);
  });

  it('sees men close in, not bunkers, nothing past 6 km, behind or out of sight', () => {
    const { c, h, world } = setup([['infantry', 0, -2000], ['infantry', 0, -3000], ['bunker', 200, -1500], ['truck', 300, -6500], ['truck', 0, 2000], ['truck', -300, -2000]]);
    c.los[5] = false;
    c.rand = () => 0;
    startScan(c, h);
    scan(c, h, world);
    expect([...c.thermal.contacts.keys()]).toEqual([0]);
  });

  it('finds parked ones less surely the further off they are', () => {
    const found = (z: number) => {
      const { c, h, world } = setup([['tank', 0, z]]);
      c.rand = () => 0.7;
      startScan(c, h);
      scan(c, h, world);
      return c.thermal.contacts.has(0);
    };
    expect(found(-2500)).toBe(true);
    expect(found(-5800)).toBe(false);
  });

  it('takes its time: half way through it has only seen the left', () => {
    const { c, h, world } = setup([['truck', -1000, -2000], ['truck', 1000, -2000]]);
    c.rand = () => 0;
    startScan(c, h);
    scan(c, h, world, SCAN_TIME / 2);
    expect([...c.thermal.contacts.keys()]).toEqual([0]);
    expect(startScan(c, h)).toBe('SCAN STOPPED');
    scan(c, h, world);
    expect(c.thermal.contacts.has(1)).toBe(false);
  });

  it('lets go of the lock, unless a missile rides it; a new lock ends it; no optics, no scan', () => {
    const { c, h, world } = setup([['tank', 0, -2000]]);
    c.lock = 0;
    c.missiles.push({ kind: 'hellfire', laser: true, target: 0, p: [0, 50, -500], v: [0, 0, -300], life: 20, travelled: 0, trail: 0 } as Missile);
    expect(startScan(c, h)).toBe('NO SCAN: GUIDING A MISSILE');
    expect(c.lock).toBe(0);
    c.missiles = [];
    expect(startScan(c, h)).toBe(null);
    expect(c.lock).toBe(null);
    c.lock = 0;
    expect(scan(c, h, world, DT)).toBe('SCAN STOPPED');
    c.damage.systems[SYS.optics] = 2;
    expect(startScan(c, h)).toBe('TADS FAILED');
  });

  it('its contacts store from their own page and fade; from the combat step', () => {
    const { c, h, world } = setup([['tank', 0, -3000]]);
    c.rand = () => 0;
    const input: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0, realistic: true, thermalScan: true };
    stepCombat(c, h, world, input, DT);
    input.thermalScan = false;
    for (let t = 0; t < SCAN_TIME + 0.2; t += DT) stepCombat(c, h, world, input, DT);
    expect(c.note).toBe('THERMAL: 1 CONTACT');
    expect(storeContacts(c, h)).toBe('NO RADAR CONTACTS');
    stepCombat(c, h, world, { ...input, storeRadar: true, scanPage: 'thermal' }, DT);
    expect(c.stored.map((e) => e.id)).toEqual([0]);
    c.time += CONTACT_LIFE;
    stepThermal(c, h, world);
    expect(c.thermal.contacts.size).toBe(0);
  });
});
