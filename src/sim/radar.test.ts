import { describe, expect, it } from 'vitest';
import { createCombat, eyePos, lineOfSight, MAX_STORED, unitCentre, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates, stepEnemies } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, solidHeight, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';
import { isSpotted } from './spotting';
import { CONTACT_LIFE, HEARD, heardBeam, MAST_UP, mastPos, mastView, startSweep, stepRadar, storeContact, storeContacts, SWEEP_TIME } from './radar';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

/** Units around a helicopter hovering at (0, 0) facing north (-z), all in sight. */
function setup(kinds: [UnitKind, number, number][]): { c: Combat; h: Heli; world: World } {
  const world = flatWorld();
  const c = createCombat(world, 7);
  c.units = kinds.map(([kind, x, z], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: id }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  return { c, h: createFlyingHeli(0, 0, 0, 20), world };
}

/** Sweep once; `move` runs every step (to drive units along). */
function sweep(c: Combat, h: Heli, world: World, move?: () => void) {
  expect(startSweep(c, h)).toBe(true);
  for (let t = 0; t < SWEEP_TIME + 0.2; t += DT) {
    c.time += DT;
    move?.();
    stepRadar(c, h, world);
  }
  expect(c.radar.sweepAt).toBeNull();
}

describe('the radar sweep', () => {
  it('finds a moving tank at 7 km ahead, beyond the camera and the eye', () => {
    const { c, h, world } = setup([['tank', 500, -7000]]);
    sweep(c, h, world, () => (c.units[0].x += 0.1));
    expect(c.radar.contacts.get(0)?.kind).toBe('tracked');
    expect(c.radar.contacts.get(0)?.moving).toBe(true);
    expect(isSpotted(c, 0)).toBe(true);
  });

  it('sees metal only: no infantry, bunkers or observation posts', () => {
    const { c, h, world } = setup([['infantry', 0, -2000], ['bunker', 300, -2000], ['truck', -300, -2000], ['tank', 600, -2000]]);
    c.units[3].post = true;
    c.rand = () => 0;
    sweep(c, h, world);
    expect([...c.radar.contacts.keys()]).toEqual([2]);
    expect(c.radar.contacts.get(2)?.kind).toBe('wheeled');
  });

  it('covers 90 degrees ahead out to 8 km, and needs a line of sight', () => {
    const { c, h, world } = setup([['tank', 0, 2000], ['tank', -2500, -1000], ['tank', 0, -8500], ['tank', 1000, -3000], ['tank', -1000, -3000]]);
    // smoke over the last one
    world.smoke = [{ x: -985, y: 0, z: -2955, age: 8 }];
    c.rand = () => 0;
    sweep(c, h, world);
    expect([...c.radar.contacts.keys()]).toEqual([3]);
  });

  it('finds a still vehicle by chance, a moving one always', () => {
    const { c, h, world } = setup([['tank', -500, -3000], ['bmp', 500, -3000]]);
    c.rand = () => 0.99;
    sweep(c, h, world, () => (c.units[1].z += 0.1));
    expect(c.radar.contacts.has(0)).toBe(false);
    expect(c.radar.contacts.has(1)).toBe(true);
  });

  it('finds still vehicles about 70 % of the time, the towed gun about half', () => {
    let tanks = 0, guns = 0;
    for (let seed = 0; seed < 200; seed++) {
      const { c, h, world } = setup([['tank', -500, -3000], ['s60', 500, -3000]]);
      const r = createCombat(world, seed).rand;
      c.rand = r;
      sweep(c, h, world);
      if (c.radar.contacts.has(0)) tanks++;
      if (c.radar.contacts.has(1)) guns++;
    }
    expect(tanks / 200).toBeGreaterThan(0.58);
    expect(tanks / 200).toBeLessThan(0.82);
    expect(guns / 200).toBeGreaterThan(0.38);
    expect(guns / 200).toBeLessThan(0.62);
  });

  it('always finds a Hind in the air', () => {
    const { c, h, world } = setup([['hind', 1000, -5000]]);
    c.units[0].y = 150;
    c.units[0].air = { vx: 0, vy: 0, vz: 0, mode: 'attack' } as Unit['air'];
    c.rand = () => 0.99;
    sweep(c, h, world);
    expect(c.radar.contacts.get(0)?.kind).toBe('air');
  });

  it('keeps a contact on the page 30 s, and drops the dead', () => {
    const { c, h, world } = setup([['tank', 0, -3000], ['truck', 300, -3000]]);
    c.rand = () => 0;
    sweep(c, h, world);
    expect(c.radar.contacts.size).toBe(2);
    c.units[1].alive = false;
    c.time += 1;
    stepRadar(c, h, world);
    expect([...c.radar.contacts.keys()]).toEqual([0]);
    c.time += CONTACT_LIFE;
    stepRadar(c, h, world);
    expect(c.radar.contacts.size).toBe(0);
  });

  it('is heard by the radar units it passes over, which search your way for 20 s', () => {
    const { c, h, world } = setup([['zsu', 0, -5000], ['tank', 600, -5000], ['zsu', 0, 5000]]);
    sweep(c, h, world);
    expect(heardBeam(c)).toEqual([0]);
    stepEnemies(c, h, world, DT, true);
    expect(c.alerted[0]).toBeGreaterThan(c.time);
    expect(c.alerted[1] ?? -99).toBeLessThan(c.time);
    expect(c.alerted[2] ?? -99).toBeLessThan(c.time);
    c.time += HEARD;
    stepRadar(c, h, world);
    expect(heardBeam(c)).toEqual([]);
  });

  it('cannot start again while the beam is still moving', () => {
    const { c, h } = setup([]);
    expect(startSweep(c, h)).toBe(true);
    expect(startSweep(c, h)).toBe(false);
  });

  it('runs from the combat step and says what it found', () => {
    const { c, h, world } = setup([['tank', 0, -3000]]);
    c.rand = () => 0;
    const input: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0, realistic: true, radarSweep: true };
    stepCombat(c, h, world, input, DT);
    input.radarSweep = false;
    for (let t = 0; t < SWEEP_TIME + 0.2; t += DT) {
      c.los = c.units.map(() => true);
      stepCombat(c, h, world, input, DT);
    }
    expect(c.note).toBe('RADAR: 1 CONTACT');
  });
});

describe('the dome on the mast', () => {
  /** Hovering behind a rise in the real terrain with the dome over it and the eye not. */
  function behindCrest(kind: UnitKind) {
    const world = generateWorld(1986, 'rugged');
    for (let i = 0; i < 4000; i++) {
      const x = Math.sin(i * 12.9) * 9000, z = Math.sin(i * 78.2) * 9000, heading = i;
      const h = createFlyingHeli(x, z, heading, 0);
      h.y = solidHeight(world, x, z) + 5;
      h.agl = 5;
      const tx = x + Math.sin(heading) * 3000, tz = z - Math.cos(heading) * 3000;
      const u: Unit = { id: 0, kind, x: tx, y: terrainHeight(world, tx, tz), z: tz, heading: 0, hp: 100, alive: true, enemy: true, group: 0 };
      if (!lineOfSight(world, mastPos(h), unitCentre(u)) || lineOfSight(world, eyePos(h), unitCentre(u)) || mastView(world, h, tx, tz) !== 'peek') continue;
      const c = createCombat(world, 7);
      c.units = [u];
      c.los = [false];
      c.threats = createThreatStates(c.units);
      c.rand = () => 0;
      return { c, h, world, u };
    }
    throw new Error('no such place');
  }

  it('finds a gun over the crest that cannot see the body, though it hears the beam', () => {
    const { c, h, world } = behindCrest('zsu');
    sweep(c, h, world);
    expect(c.radar.contacts.has(0)).toBe(true);
    expect(heardBeam(c)).toEqual([0]);
    stepEnemies(c, h, world, DT, true);
    expect(c.threats[0].seen).toBe(false);
  });

  it('says peek there, blocked lower down, open higher up, and nothing behind you', () => {
    const { h, world, u } = behindCrest('tank');
    expect(mastView(world, h, u.x, u.z)).toBe('peek');
    expect(mastView(world, { ...h, y: h.y + 60 }, u.x, u.z)).toBe('open');
    expect(mastView(world, { ...h, y: h.y - 5 - MAST_UP }, u.x, u.z)).toBe('blocked');
    expect(mastView(world, { ...h, heading: h.heading + Math.PI }, u.x, u.z)).toBe(null);
  });
});

describe('storing radar contacts', () => {
  it('fills the empty slots with the most dangerous contacts, where the radar saw them', () => {
    const { c, h, world } = setup([['truck', 0, -2000], ['tank', 200, -3000], ['zsu', -200, -1500], ['bmp', 400, -2500], ['tank', -400, -4000]]);
    c.rand = () => 0;
    sweep(c, h, world);
    c.stored.push({ id: 0, p: [0, 0, -2000] });
    expect(storeContacts(c, h)).toBe('TARGETS 2-4 STORED');
    expect(c.stored.length).toBe(MAX_STORED);
    // the ZSU reaches the helicopter: first; the truck was stored already
    expect(c.stored[1].id).toBe(2);
    expect(c.stored.map((e) => e.id)).not.toContain(4);
    expect(storeContacts(c, h)).toBe('STORE FULL');
  });

  it('says so with nothing found', () => {
    const { c, h } = setup([]);
    expect(storeContacts(c, h)).toBe('NO RADAR CONTACTS');
  });
});

describe('picking a contact on the page', () => {
  const pick = (c: Combat, h: Heli, world: World, id: number) => {
    const input: CombatInput = { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0, realistic: true, radarPick: id };
    stepCombat(c, h, world, input, DT);
  };

  it('locks a contact within the camera, and stores one beyond it where the radar saw it', () => {
    const { c, h, world } = setup([['tank', 200, -3000], ['tank', -300, -7500]]);
    c.rand = () => 0;
    sweep(c, h, world);
    pick(c, h, world, 0);
    expect(c.lock).toBe(0);
    pick(c, h, world, 1);
    expect(c.lock).toBe(0);
    expect(c.stored.map((e) => e.id)).toContain(1);
    expect(c.stored.find((e) => e.id === 1)!.p).toEqual(c.radar.contacts.get(1)!.p);
  });

  it('says so when the store is full, already holds it, or the contact is gone', () => {
    const { c } = setup([['tank', 0, -7500], ['bmp', 300, -7500]]);
    c.radar.contacts.set(0, { id: 0, kind: 'tracked', p: [0, 0, -7500], at: 0, moving: false });
    c.radar.contacts.set(1, { id: 1, kind: 'tracked', p: [300, 0, -7500], at: 0, moving: false });
    expect(storeContact(c, 0)).toBe('TARGET 1 STORED');
    expect(storeContact(c, 0)).toBe('TARGET 1 ALREADY STORED');
    while (c.stored.length < MAX_STORED) c.stored.push({ id: 99, p: [0, 0, 0] });
    expect(storeContact(c, 1)).toBe('STORE FULL');
    c.units[1].alive = false;
    expect(storeContact(c, 1)).toBe('CONTACT LOST');
  });
});
