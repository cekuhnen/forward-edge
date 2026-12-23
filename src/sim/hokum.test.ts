import { describe, expect, it } from 'vitest';
import { createCombat, stepCombat, type Combat, type CombatInput } from './combat';
import { createThreatStates } from './enemy';
import { createFlyingHeli, type Heli } from './flight';
import { HOKUM_GROUND_VIKHR, HOKUM_VIKHR, hokumsFor, LASE_TIME, PEDAL_TURN, VIKHR_MAX } from './hokum';
import { startSweep } from './radar';
import { scramble } from './scramble';
import { generateWorld, makeHill, terrainHeight, type World } from './terrain';
import { placeUnits, UNIT_TYPES, type Unit, type UnitKind } from './units';

// PLAN.md section 33: the Ka-50 Hokum, a helicopter hunter with laser beam-riding Vikhrs.

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

/** A hill `ahead` metres north of us, `tall` metres high: hovering low behind it hides us from the north. */
function hillWorld(ahead: number, tall: number): World {
  const world = flatWorld();
  const hill = makeHill(0, -ahead, tall, 80, 6, 0, 1, 0);
  world.hills.push(hill);
  const iz = Math.floor(-ahead / 600);
  for (let ix = -2; ix <= 1; ix++) for (let k = iz - 2; k <= iz + 2; k++) world.grid.set(ix * 10007 + k, [hill]);
  return world;
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

function unit(world: World, kind: UnitKind, id: number, x: number, z: number, heading: number, air = false): Unit {
  return {
    id, kind, x, y: terrainHeight(world, x, z) + (air ? 15 : 0), z, heading, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0,
    ...(air ? { air: { vx: 0, vy: 0, vz: 0, mode: 'attack' as const, modeTime: 0, gunCool: 99, falling: false } } : {}),
  };
}

/** A Hokum `range` north of us facing `heading` (PI: toward us), in attack; we hover at `agl` (60 m: seen to 4.5 km). */
function face(world: World, seed: number, range: number, heading = Math.PI, agl = 60): { c: Combat; h: Heli; hk: Unit } {
  const c = createCombat(world, seed);
  const hk = unit(world, 'hokum', 0, 0, -range, heading, true);
  c.units = [hk];
  c.los = [true];
  c.threats = createThreatStates(c.units);
  c.react.on = false;
  const h = createFlyingHeli(0, 0, 0, agl);
  h.agl = agl;
  return { c, h, hk };
}

function run(c: Combat, h: Heli, world: World, secs: number, each?: () => void) {
  for (let t = 0; t < secs; t += DT) {
    stepCombat(c, h, world, idle(), DT);
    each?.();
  }
}

describe('where the Hokum flies', () => {
  it('1997 cockpit in Western Europe only; a pair on hazardous duty; none once shot down', () => {
    expect(hokumsFor('europe', 'modern', 'regular', false)).toBe(1);
    expect(hokumsFor('europe', 'modern', 'volunteer', false)).toBe(1);
    expect(hokumsFor('europe', 'modern', 'hazardous', false)).toBe(2);
    expect(hokumsFor('europe', 'classic', 'hazardous', false)).toBe(0);
    expect(hokumsFor('mideast', 'modern', 'regular', false)).toBe(0);
    expect(hokumsFor('europe', 'modern', 'regular', true)).toBe(0);
  });

  it('the sector places one, or a pair flying with its lead, and leaves the rest as it was', () => {
    const world = generateWorld(4242);
    world.hokums = 0;
    const plain = placeUnits(world, 7).units;
    expect(plain.some((u) => u.kind === 'hokum')).toBe(false);
    world.hokums = 1;
    const one = placeUnits(world, 7).units;
    expect(one.filter((u) => u.kind === 'hokum')).toHaveLength(1);
    // the other units are where they were
    expect(one.filter((u) => u.kind !== 'hokum').map((u) => [u.kind, u.x, u.z])).toEqual(plain.map((u) => [u.kind, u.x, u.z]));
    world.hokums = 2;
    const pair = placeUnits(world, 7).units.filter((u) => u.kind === 'hokum');
    expect(pair).toHaveLength(2);
    expect(pair[1].air!.lead).toBe(pair[0].id);
    expect(pair[0].air!.lead).toBeUndefined();
    for (const u of pair) for (const b of world.bases.filter((k) => k.friendly)) expect(Math.hypot(u.x - b.x, u.z - b.z)).toBeGreaterThan(3500);
  });
});

describe('the Vikhr', () => {
  it('lases first, then the missile rides the beam into a helicopter in the open: flares do nothing', () => {
    const world = flatWorld();
    let hits = 0, lasedFirst = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { c, h, hk } = face(world, seed, 4000);
      const hit0 = c.hitAt;
      let lasedAt = -1, launchedAt = -1;
      for (let t = 0; t < 14; t += DT) {
        // every flare we have, all the time
        c.flareUntil = c.time + 1;
        c.flareSalvo++;
        stepCombat(c, h, world, idle(), DT);
        if (lasedAt < 0 && c.time < c.lasedUntil) lasedAt = c.time;
        if (launchedAt < 0 && c.vikhrs.length) launchedAt = c.time;
        if (c.hitAt !== hit0) break;
      }
      if (lasedAt >= 0 && launchedAt - lasedAt >= LASE_TIME * 0.9) lasedFirst++;
      if (c.hitAt !== hit0) hits++;
      expect(hk.air!.vikhr).toBe(HOKUM_VIKHR - 1);
    }
    expect(lasedFirst).toBe(20);
    expect(hits).toBeGreaterThanOrEqual(18);
  });

  it('dropping behind a hill while it flies takes it off the beam: it misses', () => {
    const world = hillWorld(300, 14);
    let hits = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { c, h } = face(world, seed, 4000);
      const hit0 = c.hitAt;
      run(c, h, world, 6, () => undefined);
      // wait for the launch, then get down behind the hill
      for (let t = 0; t < 4 && !c.vikhrs.length; t += DT) stepCombat(c, h, world, idle(), DT);
      expect(c.vikhrs.length).toBe(1);
      h.y = terrainHeight(world, 0, 0) + 2;
      h.agl = 2;
      run(c, h, world, 0.5);
      expect(c.vikhrs.every((m) => m.lost)).toBe(true);
      run(c, h, world, 8);
      if (c.hitAt !== hit0) hits++;
    }
    expect(hits).toBe(0);
  });

  it('smoke laid between breaks the beam', () => {
    const world = flatWorld();
    // low and close, so the beam runs under the top of a smoke cloud laid just in front of us
    const { c, h } = face(world, 3, 2000, Math.PI, 14);
    for (let t = 0; t < 6 && !c.vikhrs.length; t += DT) stepCombat(c, h, world, idle(), DT);
    expect(c.vikhrs.length).toBe(1);
    const hit0 = c.hitAt;
    world.smoke = [{ x: 0, y: terrainHeight(world, 0, -60), z: -60, age: 5 }];
    run(c, h, world, 0.3);
    expect(c.vikhrs.every((m) => m.lost)).toBe(true);
    run(c, h, world, 8);
    expect(c.hitAt).toBe(hit0);
  });

  it('killing the Hokum while its Vikhr flies leaves the missile without a beam', () => {
    const world = flatWorld();
    const { c, h, hk } = face(world, 5, 4400);
    for (let t = 0; t < 6 && !c.vikhrs.length; t += DT) stepCombat(c, h, world, idle(), DT);
    expect(c.vikhrs.length).toBe(1);
    const hit0 = c.hitAt;
    hk.alive = false;
    hk.air!.falling = true;
    run(c, h, world, 10);
    expect(c.hitAt).toBe(hit0);
  });

  it('never fires from beyond its reach, and a pair never has two in the air', () => {
    const world = flatWorld();
    const { c, h } = face(world, 2, VIKHR_MAX + 400);
    run(c, h, world, 0.2);
    // out of reach it comes closer; held still, it would not fire
    c.units[0].air!.mode = 'wait';
    expect(c.vikhrs.length).toBe(0);
    const two = face(world, 4, 3500);
    const b = unit(world, 'hokum', 1, 300, -3500, Math.PI, true);
    b.air!.lead = 0;
    two.c.units.push(b);
    two.c.los = [true, true];
    two.c.threats = createThreatStates(two.c.units);
    let most = 0;
    run(two.c, two.h, world, 30, () => (most = Math.max(most, two.c.vikhrs.length)));
    expect(most).toBe(1);
  });
});

describe('how it flies', () => {
  it('swings its nose round on the spot in about two seconds', () => {
    const world = flatWorld();
    // facing straight away from us, in a hover
    const { c, h, hk } = face(world, 1, 3000, 0);
    let t = 0;
    while (t < 5) {
      stepCombat(c, h, world, idle(), DT);
      t += DT;
      const off = Math.abs(Math.atan2(Math.sin(hk.heading - Math.PI), Math.cos(hk.heading - Math.PI)));
      if (off < 0.06) break;
    }
    expect(t).toBeLessThan(Math.PI / PEDAL_TURN + 0.3);
    // and it stayed put: no Hind-style charge
    expect(Math.hypot(hk.x, hk.z + 3000)).toBeLessThan(40);
  });

  it('hears our radar sweep: it goes to look where it came from', () => {
    const world = flatWorld();
    const { c, h, hk } = face(world, 1, 7000);
    hk.air!.mode = 'wait';
    // too far to see us, near enough for the sweep
    run(c, h, world, 0.5);
    expect(c.threats[0].seen).toBe(false);
    expect(startSweep(c, h)).toBe(true);
    run(c, h, world, 4);
    expect(hk.air!.mode).toBe('search');
    expect(Math.hypot(hk.air!.searchX! - h.x, hk.air!.searchZ! - h.z)).toBeLessThan(50);
  });

  it('a sweep the other way tells it nothing', () => {
    const world = flatWorld();
    const { c, h, hk } = face(world, 1, 7000);
    hk.air!.mode = 'wait';
    h.heading = Math.PI;
    expect(startSweep(c, h)).toBe(true);
    run(c, h, world, 4);
    expect(hk.air!.mode).not.toBe('search');
  });
});

describe('its place among the enemy', () => {
  it('a free Hokum answers a scramble before a nearer Hind', () => {
    const world = flatWorld();
    const c = createCombat(world, 1);
    const hind = unit(world, 'hind', 0, 0, -2000, 0, true);
    const hk = unit(world, 'hokum', 1, 0, -9000, 0, true);
    hind.air!.mode = 'wait';
    hk.air!.mode = 'patrol';
    c.units = [hind, hk];
    c.threats = createThreatStates(c.units);
    expect(scramble(c, world, [0, 0, -1000])?.kind).toBe('hokum');
  });

  it('at our troops: no more than its two Vikhrs at armour, and none at men', () => {
    const world = flatWorld();
    const c = createCombat(world, 1);
    const hk = unit(world, 'hokum', 0, 0, -6000, Math.PI, true);
    hk.air!.mode = 'patrol';
    const ours: Unit[] = [];
    for (let k = 0; k < 6; k++) {
      const kind: UnitKind = k < 4 ? 'm1' : 'gi';
      ours.push({ ...unit(world, kind, k + 1, -300 + k * 120, -2500, 0), enemy: false, troop: { role: 'hold', zone: 0, value: 1 } });
    }
    c.units = [hk, ...ours];
    c.los = c.units.map(() => true);
    c.threats = createThreatStates(c.units);
    c.react.on = false;
    // we are far away and low behind nothing it can see: no helicopter to hunt
    const h = createFlyingHeli(0, 20000, 0, 2);
    h.agl = 2;
    let launches = 0, was = hk.air!.atgm ?? HOKUM_GROUND_VIKHR;
    run(c, h, world, 120, () => {
      const now = hk.air!.atgm ?? HOKUM_GROUND_VIKHR;
      if (now < was) launches += was - now;
      was = now;
    });
    expect(launches).toBeLessThanOrEqual(HOKUM_GROUND_VIKHR);
    expect(hk.air!.vikhr ?? HOKUM_VIKHR).toBeGreaterThanOrEqual(HOKUM_VIKHR - HOKUM_GROUND_VIKHR);
  });

  it('our gun does two thirds of its harm to it', async () => {
    const { damage } = await import('./combat');
    const world = flatWorld();
    const c = createCombat(world, 1);
    const hind = unit(world, 'hind', 0, 0, -2000, 0, true);
    const hk = unit(world, 'hokum', 1, 0, -2100, 0, true);
    c.units = [hind, hk];
    c.threats = createThreatStates(c.units);
    damage(c, hind, 'round', 1);
    damage(c, hk, 'round', 1);
    expect(UNIT_TYPES.hokum.hp - hk.hp).toBeCloseTo(((UNIT_TYPES.hind.hp - hind.hp) * 2) / 3);
  });
});
