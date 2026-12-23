import { describe, expect, it } from 'vitest';
import { BLIND_WEAR, createCombat, damage, gunAspect, gunBites, gunHit, gunSights, gunState, HELLFIRE_SMOKE_LIFE, IMMOBILE_HP, pinnedNow, PIN_TIME, throughSlit, TRACK_SHARE, lineOfSight, stepCombat, eyePos, unitCentre, rocketCue, easyRocketCue, gunSigma, sheafShare, FLECHETTE_STANDOFF, FLECHETTE_REACH, STARSTREAK_LUCK, type Blast, type Combat, type CombatInput, type Weapon } from './combat';
import { createThreatStates } from './enemy';
import { SYS } from './damage';
import { createFlyingHeli, type Heli } from './flight';
import { generateWorld, makeHill, SCALE, onLowland, terrainHeight, type World } from './terrain';
import { armorOf, placeUnits, UNIT_TYPES, type Unit, type UnitKind } from './units';
import { setRegion } from './region';
import { spot } from './spotting';
import { CONTACT_LIFE } from './radar';
import { rng } from './math';
import { norm, type Vec3 } from './vec';
import { copyLoadout, DEFAULT_KIOWA, DEFAULT_LOADOUT, oneSided, stingersAboard, storesFor, type Loadout } from './loadout';

const DT = 1 / 60;

/** Same sector without hills, so line of sight is never in question unless a test adds one. */
function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

/** A combat with only the given units, all north of a hovering helicopter at (0, 0). */
function setup(world: World, kinds: [UnitKind, number, number][], altitude = 20): { c: Combat; h: Heli } {
  const c = createCombat(world, 7);
  c.units = kinds.map(([kind, x, z], id): Unit => ({ id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0 }));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  // these tests are about the weapons; reactions to being hit have their own (react.test.ts)
  c.react.on = false;
  // and about the weapons, not finding the targets (spotting.test.ts): all found already
  for (const u of c.units) spot(c, u.id);
  const h = createFlyingHeli(0, 0, 0, altitude);
  return { c, h };
}

/** Point the nose at a unit (heading and pitch), as the pilot would. */
function aimAt(h: Heli, u: Unit) {
  const e = eyePos(h);
  const dx = u.x - e[0], dz = u.z - e[2], dy = u.y + UNIT_TYPES[u.kind].height - e[1];
  h.heading = Math.atan2(dx, -dz);
  h.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

function run(c: Combat, h: Heli, world: World, seconds: number, input: Partial<CombatInput> = {}) {
  for (let t = 0; t < seconds; t += DT) stepCombat(c, h, world, { ...idle(), ...input }, DT);
}

function press(c: Combat, h: Heli, world: World, extra: Partial<CombatInput> = {}) {
  stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true, ...extra }, DT);
  stepCombat(c, h, world, { ...idle(), ...extra }, DT);
}

function select(c: Combat, h: Heli, world: World, w: Weapon) {
  stepCombat(c, h, world, { ...idle(), select: w }, DT);
}

describe('Starstreak', () => {
  /** A Hind hovering ahead at this range, locked, with Starstreaks up. */
  const hind = (range: number, n = 4) => {
    const world = flatWorld();
    const { c, h } = setup(world, [['hind', 0, -range]]);
    const u = c.units[0];
    u.y = 60;
    u.air = { vx: 0, vy: 0, vz: 0, mode: 'lift', modeTime: 0, gunCool: 0, falling: false };
    aimAt(h, u);
    c.stores.starstreak = n;
    select(c, h, world, 'sidewinder');
    select(c, h, world, 'sidewinder');
    c.lock = 0;
    c.candidate = null;
    return { world, c, h, u };
  };

  it('4 again brings up the Starstreak after the AIM-9; with no AIM-9 aboard, at once', () => {
    const { world, c, h } = hind(3000);
    expect(c.selected).toBe('starstreak');
    expect(c.note).toBe('STARSTREAK');
    select(c, h, world, 'sidewinder');
    expect(c.selected).toBe('sidewinder');
    c.stores.sidewinder = 0;
    select(c, h, world, 'cannon');
    select(c, h, world, 'sidewinder');
    expect(c.selected).toBe('starstreak');
    // none aboard: 4 is the AIM-9 as before
    c.stores.starstreak = 0;
    select(c, h, world, 'cannon');
    select(c, h, world, 'sidewinder');
    expect(c.selected).toBe('sidewinder');
  });

  it('rides the beam to a Hind 4 km out in about four seconds and kills it', () => {
    const { world, c, h, u } = hind(4000);
    press(c, h, world);
    expect(c.stores.starstreak).toBe(3);
    expect(c.missiles.some((m) => m.kind === 'starstreak')).toBe(true);
    let t = 0;
    while (u.alive && t < 8) {
      stepCombat(c, h, world, idle(), DT);
      t += DT;
    }
    expect(u.alive).toBe(false);
    expect(t).toBeGreaterThan(3);
    expect(t).toBeLessThan(5);
  });

  it('follows a crossing Hind as long as the lock holds', () => {
    const { world, c, h, u } = hind(3000);
    u.air!.vx = 50;
    press(c, h, world);
    for (let t = 0; t < 6 && u.alive; t += DT) {
      u.x += 50 * DT;
      stepCombat(c, h, world, idle(), DT);
    }
    expect(u.alive).toBe(false);
  });

  it('let go of the lock mid-flight and it flies on and misses', () => {
    const { world, c, h, u } = hind(4000);
    press(c, h, world);
    run(c, h, world, 1);
    c.lock = null;
    stepCombat(c, h, world, idle(), DT);
    expect(c.note).toBe('STARSTREAK OFF THE BEAM');
    u.y = 200; // and the Hind climbs out of the way of the unguided darts
    run(c, h, world, 8);
    expect(u.alive).toBe(true);
    expect(c.missiles.filter((m) => m.kind === 'starstreak')).toHaveLength(0);
  });

  it('light armour on the ground falls to one hit at times, to two always (section 37); it only dents a tank', () => {
    const world = flatWorld();
    const shoot = (kind: UnitKind, shots: number, seed = 1) => {
      const { c, h } = setup(world, [[kind, 0, -2500]], 40);
      aimAt(h, c.units[0]);
      c.rand = rng(seed * 7919);
      c.stores.starstreak = 2;
      c.stores.sidewinder = 0;
      select(c, h, world, 'sidewinder');
      c.lock = 0;
      for (let i = 0; i < shots; i++) {
        press(c, h, world);
        let told = false;
        for (let t = 0; t < 3; t += DT) {
          stepCombat(c, h, world, idle(), DT);
          told ||= c.note === 'TARGET DAMAGED';
        }
        if (i === 0) expect(told).toBe(c.units[0].alive);
      }
      return c.units[0];
    };
    let one = 0, n = 0;
    for (const kind of ['bmp', 'btr', 'zsu', 'sa9', 's60'] as UnitKind[]) {
      for (let seed = 1; seed <= 40; seed++, n++) if (!shoot(kind, 1, seed).alive) one++;
      for (let seed = 1; seed <= 8; seed++) expect(shoot(kind, 2, seed).alive, kind).toBe(false);
    }
    expect(one / n).toBeGreaterThan(STARSTREAK_LUCK - 0.1);
    expect(one / n).toBeLessThan(STARSTREAK_LUCK + 0.1);
    const tank = shoot('tank', 1);
    expect(tank.alive).toBe(true);
    expect(tank.hp).toBeLessThan(UNIT_TYPES.tank.hp);
  });

  it('is sure of a ground target to 4 km, chancy beyond; a Hind it hits far out too (section 37)', () => {
    const world = flatWorld();
    const share = (kind: UnitKind, range: number) => {
      let hits = 0;
      const N = 60;
      for (let i = 0; i < N; i++) {
        const { c, h } = setup(world, [[kind, 0, -range]], 60);
        const u = c.units[0];
        if (kind === 'hind') {
          u.y = 60;
          u.air = { vx: 0, vy: 0, vz: 0, mode: 'lift', modeTime: 0, gunCool: 0, falling: false };
        }
        aimAt(h, u);
        c.rand = rng(i * 7919 + 1);
        c.stores.starstreak = 1;
        c.stores.sidewinder = 0;
        select(c, h, world, 'sidewinder');
        c.lock = 0;
        press(c, h, world);
        run(c, h, world, 7);
        // a full strike, not the edge of the splash
        if (UNIT_TYPES[kind].hp - u.hp >= 4) hits++;
      }
      return hits / N;
    };
    const s = [share('sa9', 3900), share('sa9', 5000), share('sa9', 5900), share('hind', 5900)];
    expect(s[0]).toBeGreaterThan(0.95);
    expect(s[1]).toBeLessThan(s[0]);
    expect(s[2]).toBeGreaterThan(0.3);
    expect(s[2]).toBeLessThan(0.7);
    expect(s[3]).toBeGreaterThan(0.95);
  });

  it('gives your place away as any other shot does: 1st line, Realistic (section 37)', () => {
    const { world, c, h } = hind(3000);
    c.line = 1;
    c.react.on = true;
    const at = eyePos(h);
    c.react.searched.set(7, { at, until: 999 });
    stepCombat(c, h, world, { ...idle(), realistic: true, firePressed: true, fireHeld: true }, DT);
    expect(c.stores.starstreak).toBe(3);
    expect(c.react.laid.has(7)).toBe(true);
  });

  it('is not fired at troops or a bunker of any kind, and its darts do them no harm', () => {
    const at = (kind: UnitKind) => {
      const world = flatWorld();
      const { c, h } = setup(world, [[kind, 0, -2500]], 40);
      aimAt(h, c.units[0]);
      c.stores.starstreak = 2;
      c.stores.sidewinder = 0;
      select(c, h, world, 'sidewinder');
      c.lock = 0;
      press(c, h, world);
      return c;
    };
    const troops = at('infantry');
    expect(troops.note).toBe('NO STARSTREAK ON TROOPS');
    expect(troops.stores.starstreak).toBe(2);
    const bunker = at('bunker');
    expect(bunker.note).toBe('NO STARSTREAK ON BUNKERS');
    expect(bunker.stores.starstreak).toBe(2);
    for (const c of [troops, bunker]) {
      damage(c, c.units[0], 'starstreak', 1);
      expect(c.units[0].hp).toBe(UNIT_TYPES[c.units[0].kind].hp);
    }
    // sandbag and log works too
    try {
      setRegion('mideast');
      expect(armorOf('bunker')).toBe('field');
      const field = at('bunker');
      expect(field.note).toBe('NO STARSTREAK ON BUNKERS');
      damage(field, field.units[0], 'starstreak', 1);
      expect(field.units[0].hp).toBe(UNIT_TYPES.bunker.hp);
    } finally {
      setRegion('europe');
    }
  });

  it('needs a lock (so no farther than the TADS holds one) and 300 m', () => {
    const far = hind(7500);
    press(far.c, far.h, far.world);
    expect(far.c.note).toBe('STARSTREAK NEEDS A LOCK');
    expect(far.c.stores.starstreak).toBe(4);
    const near = hind(200);
    press(near.c, near.h, near.world);
    expect(near.c.note).toBe('TOO CLOSE');
    const none = hind(3000);
    none.c.lock = null;
    stepCombat(none.c, none.h, none.world, { ...idle(), firePressed: true, fireHeld: true }, DT);
    expect(none.c.stores.starstreak).toBe(4);
  });
});

describe('unit placement', () => {
  const world = generateWorld(1986);
  const { units, groups } = placeUnits(world, 1986);

  it('places several groups away from the home base', () => {
    expect(groups.length).toBe(6 * SCALE);
    for (const g of groups) expect(Math.hypot(g.x - world.home.x, g.z - world.home.z)).toBeGreaterThan(2400);
  });

  it('parks every unit on flat ground', () => {
    expect(units.length).toBeGreaterThan(20);
    for (const u of units) expect(terrainHeight(world, u.x, u.z)).toBe(0);
  });

  it('has two Hinds waiting', () => {
    expect(units.filter((u) => u.kind === 'hind' && u.air?.mode === 'wait').length).toBe(2 * SCALE);
  });

  it('is the same for the same seed', () => {
    expect(placeUnits(world, 1986).units).toEqual(units);
  });
});

describe('line of sight', () => {
  it('is blocked by a hill between low points and clear over its top', () => {
    const world = flatWorld();
    const hill = makeHill(0, -1000, 120, 300, 4, 0, 1, 0);
    world.hills.push(hill);
    for (let ix = -2; ix <= 2; ix++) for (let iz = -3; iz <= 0; iz++) world.grid.set(ix * 10007 + iz, [hill]);
    expect(lineOfSight(world, [0, 10, 0], [0, 2, -2000])).toBe(false);
    expect(lineOfSight(world, [0, 400, 0], [0, 2, -2000])).toBe(true);
  });
});

describe('TADS', () => {
  it('prompts for a target near the crosshair and locks it with Space', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -900]]);
    aimAt(h, c.units[0]);
    stepCombat(c, h, world, idle(), DT);
    expect(c.candidate).toBe(0);
    press(c, h, world);
    expect(c.lock).toBe(0);
    expect(c.stores.cannon).toBe(1200); // the press that locks does not fire
  });

  it('gives no prompt for a target far off the crosshair', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 400, -900]]);
    h.heading = 0;
    stepCombat(c, h, world, idle(), DT);
    expect(c.candidate).toBeNull();
  });

  it('Tab locks what can hit you first, most dangerous first, then the rest nearest first; Shift+Tab steps back', () => {
    const world = flatWorld();
    // 0 a truck dead ahead, 1 a tank off to the left, 2 an APC, 3 a SAM far off to the right
    const { c, h } = setup(world, [['truck', 0, -1500], ['tank', -300, -900], ['bmp', 100, -1200], ['sa9', 900, -2500]]);
    h.pitch = -1.5 * (Math.PI / 180);
    const tab = (prev = false) => stepCombat(c, h, world, { ...idle(), nextTarget: !prev, prevTarget: prev }, DT);
    tab();
    expect(c.lock).toBe(3); // the SAM, though it is the farthest: you are in its reach
    tab();
    expect(c.lock).toBe(2); // the APC's missile reaches you too
    tab();
    expect(c.lock).toBe(1); // the tank has nothing to fire at you: nearest first from here
    tab();
    expect(c.lock).toBe(0);
    tab();
    expect(c.lock).toBe(3); // and round again
    tab(true);
    expect(c.lock).toBe(0);
  });

  it('Tab puts a SAM out of its own range behind a gun that can reach you', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['sa9', 0, -5000], ['zsu', 200, -1500], ['infantry', -100, -1000]]);
    h.pitch = -0.5 * (Math.PI / 180);
    const tab = () => stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    tab();
    expect(c.lock).toBe(1); // the ZSU
    tab();
    expect(c.lock).toBe(2); // the infantry's missiles reach you
    tab();
    expect(c.lock).toBe(0); // the far SAM last
  });

  it('B locks the enemy nearest the crosshair, steps outward when pressed again soon, and starts over later', () => {
    const world = flatWorld();
    // the tank is the farthest but dead ahead
    const { c, h } = setup(world, [['tank', 0, -2000], ['truck', 250, -800], ['sa9', -200, -1200]]);
    h.pitch = -1 * (Math.PI / 180);
    const near = () => {
      stepCombat(c, h, world, { ...idle(), nearestTarget: true }, DT);
      return c.lock;
    };
    expect([near(), near(), near(), near()]).toEqual([0, 2, 1, 0]);
    c.lock = 1;
    c.nearAt = c.time - 5;
    expect(near()).toBe(0);
  });

  it('B and Space never take our own troops, even in realistic flight; Tab and a click still can', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['m1', 0, -1000], ['tank', 120, -1000]]);
    c.units[0].enemy = false;
    c.units[0].troop = { role: 'hold', zone: 0, value: 0 };
    h.pitch = -1 * (Math.PI / 180);
    const go = (k: Partial<CombatInput>) => {
      stepCombat(c, h, world, { ...idle(), realistic: true, ...k }, DT);
      return c.lock;
    };
    go({});
    expect(c.candidate).toBe(1); // not the M1 on the nose
    expect(go({ firePressed: true })).toBe(1);
    c.lock = null;
    expect([go({ nearestTarget: true }), go({ nearestTarget: true })]).toEqual([1, 1]);
    c.lock = null;
    expect([go({ nextTarget: true }), go({ nextTarget: true })].sort()).toEqual([0, 1]);
    c.lock = null;
    expect(go({ lockUnit: 0 })).toBe(0);
    // with only our own in view, B leaves the lock alone and says so
    c.units[1].alive = false;
    c.lock = null;
    expect(go({ nearestTarget: true })).toBeNull();
    expect(c.note).toBe('NO ENEMY IN VIEW');
  });

  it('/ locks what is nearest the crosshair, ours too, and steps out from it when pressed again soon', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 300, -1000], ['m1', 20, -1000], ['truck', -150, -1000]]);
    c.units[1].enemy = false;
    c.units[1].troop = { role: 'hold', zone: 0, value: 0 };
    h.pitch = -1 * (Math.PI / 180);
    const ahead = () => stepCombat(c, h, world, { ...idle(), aheadTarget: true }, DT);
    ahead();
    expect(c.lock).toBe(1); // our own M1, right on the nose
    ahead();
    expect(c.lock).toBe(2);
    c.aheadAt = c.time - 5;
    ahead();
    expect(c.lock).toBe(1); // a while later: the one ahead again
  });

  it(', steps left to right; [ takes only the enemy; ] only our own', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 300, -1000], ['m1', 20, -1000], ['truck', -150, -1000], ['gi', -300, -900]]);
    for (const id of [1, 3]) {
      c.units[id].enemy = false;
      c.units[id].troop = { role: 'hold', zone: 0, value: 0 };
    }
    h.pitch = -1 * (Math.PI / 180);
    const go = (k: Partial<CombatInput>) => {
      stepCombat(c, h, world, { ...idle(), ...k }, DT);
      return c.lock;
    };
    // easy flight: , goes through the enemy only, as Tab does
    expect([go({ frontTarget: true }), go({ frontTarget: true }), go({ frontTarget: true })]).toEqual([2, 0, 2]);
    // realistic: our own too
    c.lock = null;
    expect([1, 2, 3, 4].map(() => go({ frontTarget: true, realistic: true }))).toEqual([3, 2, 1, 0]);
    // [ never lands on one of ours, even in realistic flight
    c.lock = null;
    const enemy = [1, 2, 3].map(() => go({ enemyTarget: true, realistic: true }));
    expect(enemy.every((id) => id === 0 || id === 2)).toBe(true);
    // ] only ours, nearest first
    c.lock = null;
    expect([go({ friendTarget: true }), go({ friendTarget: true }), go({ friendTarget: true })]).toEqual([3, 1, 3]);
  });

  it('a click on a unit locks it; one out of sight is not locked', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 300, -1000], ['truck', -150, -1000], ['bmp', 0, 1000]]);
    h.pitch = -1 * (Math.PI / 180);
    stepCombat(c, h, world, { ...idle(), lockUnit: 1 }, DT);
    expect(c.lock).toBe(1);
    stepCombat(c, h, world, { ...idle(), lockUnit: 2 }, DT); // behind: TADS can't turn that far
    expect(c.lock).toBe(1);
    expect(c.note).toBe('NO LOCK THERE');
  });

  it('with Hellfire selected, infantry and trucks can still be locked and fired on, with a note', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['infantry', 0, -800], ['truck', 50, -1000], ['tank', -400, -1600]]);
    h.pitch = -1 * (Math.PI / 180);
    select(c, h, world, 'hellfire');
    expect(c.candidate).toBe(0); // the infantry under the cross
    stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    expect(c.lock).toBe(0); // in missile reach of you
    expect(c.note).toBe('SOFT TARGET: GUN/ROCKETS');
    stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    expect(c.lock).toBe(1);
    stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    expect(c.lock).toBe(2);
    c.lock = 0;
    const before = c.stores.hellfire;
    press(c, h, world);
    expect(c.stores.hellfire).toBe(before - 1);
  });

  it('a Hellfire leaves a trail of smoke that hangs for most of its flight', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -2500]]);
    h.pitch = -1 * (Math.PI / 180);
    select(c, h, world, 'hellfire');
    stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    press(c, h, world);
    run(c, h, world, 0.5);
    const puffs = c.blasts.filter((b) => b.kind === 'smoke');
    expect(puffs.length).toBeGreaterThan(5);
    for (const b of puffs) expect(b.life).toBe(HELLFIRE_SMOKE_LIFE);
  });

  it('prompts within 12 degrees of the crosshair', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 150, -1000]]); // about 8.5 degrees right
    h.pitch = -1 * (Math.PI / 180);
    stepCombat(c, h, world, idle(), DT);
    expect(c.candidate).toBe(0);
  });

  it('keeps the lock through a 90-degree turn, drops it past the turret limit', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -900]]);
    aimAt(h, c.units[0]);
    stepCombat(c, h, world, idle(), DT);
    press(c, h, world);
    expect(c.lock).toBe(0);
    h.heading += Math.PI / 2;
    stepCombat(c, h, world, idle(), DT);
    expect(c.lock).toBe(0);
    h.heading += Math.PI / 3; // 150 degrees off the nose
    stepCombat(c, h, world, idle(), DT);
    expect(c.lock).toBeNull();
  });
});

/** A Hip 700 m out and 100 m up, crossing left to right at `speed` m/s (a Hip flies its own way, so the test moves it). */
function crossing(speed: number) {
  const world = flatWorld();
  const { c, h } = setup(world, [['hip', -150, -700]]);
  const u = c.units[0];
  u.y = 100;
  u.air = { vx: speed, vy: 0, vz: 0, mode: 'lift', modeTime: 0, gunCool: 0, falling: false };
  aimAt(h, u);
  const step = (input: Partial<CombatInput> = {}) => {
    if (u.alive) u.x += speed * DT;
    stepCombat(c, h, world, { ...idle(), ...input }, DT);
  };
  step();
  step({ firePressed: true, fireHeld: true }); // lock
  step();
  return { c, u, step };
}

describe('the gun leads a moving target', () => {
  it('TADS tracks the lock\'s speed and the gun brings down a Hip crossing at 60 m/s', () => {
    const { c, u, step } = crossing(60);
    expect(c.lock).toBe(0);
    for (let i = 0; i < 30; i++) step();
    expect(c.lockTrack?.v[0]).toBeCloseTo(60, 0);
    for (let burst = 0; burst < 3 && u.alive; burst++) {
      step({ firePressed: true, fireHeld: true });
      for (let t = 0; t < 2.2; t += DT) step();
    }
    expect(u.alive).toBe(false);
  });

  it('aimed only where it is, the same bursts all pass behind it', () => {
    const { c, u, step } = crossing(60);
    // a fire control that sees no movement: the old gun
    u.air!.vx = 0;
    const blind = (input: Partial<CombatInput> = {}) => {
      c.lockTrack = null;
      step(input);
    };
    for (let i = 0; i < 30; i++) blind();
    for (let burst = 0; burst < 3; burst++) {
      blind({ firePressed: true, fireHeld: true });
      for (let t = 0; t < 2.2; t += DT) blind();
    }
    expect(u.alive).toBe(true);
    expect(u.hp).toBe(UNIT_TYPES.hip.hp);
  });

  it('leads a truck driving across too', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', -60, -600]]);
    const u = c.units[0];
    aimAt(h, u);
    const step = (input: Partial<CombatInput> = {}) => {
      if (u.alive) u.x += 15 * DT;
      stepCombat(c, h, world, { ...idle(), ...input }, DT);
    };
    step();
    step({ firePressed: true, fireHeld: true });
    // a vehicle starts from rest and the rate settles in about a second
    for (let i = 0; i < 90; i++) step();
    expect(c.lockTrack?.v[0]).toBeCloseTo(15, 0);
    for (let burst = 0; burst < 4 && u.alive; burst++) {
      step({ firePressed: true, fireHeld: true });
      for (let t = 0; t < 1.2; t += DT) step();
    }
    expect(u.alive).toBe(false);
  });
});

describe('weapons', () => {
  it('cannon destroys a truck at 600 m', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -600]]);
    aimAt(h, c.units[0]);
    stepCombat(c, h, world, idle(), DT);
    press(c, h, world); // lock
    for (let i = 0; i < 4 && c.units[0].alive; i++) {
      press(c, h, world);
      run(c, h, world, 1.2);
    }
    expect(c.units[0].alive).toBe(false);
    expect(c.kills).toBe(1);
  });

  it('cannon destroys an S-60 gun', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['s60', 0, -600]]);
    aimAt(h, c.units[0]);
    stepCombat(c, h, world, idle(), DT);
    press(c, h, world); // lock
    for (let i = 0; i < 5 && c.units[0].alive; i++) {
      press(c, h, world);
      run(c, h, world, 2.1);
    }
    expect(c.units[0].alive).toBe(false);
  });

  /** Fire `bursts` presses at unit 0 (locking it first), letting each burst land. */
  function hose(c: Combat, h: Heli, world: World, bursts: number) {
    aimAt(h, c.units[0]);
    stepCombat(c, h, world, idle(), DT);
    press(c, h, world); // lock
    for (let i = 0; i < bursts && c.units[0].alive; i++) {
      press(c, h, world);
      run(c, h, world, 2.1);
    }
  }

  it('cannon from the front does not hurt a tank, but shoots its sights away and blinds it', () => {
    const world = flatWorld();
    // the helicopter is south of it: facing PI points the tank's front at it
    const { c, h } = setup(world, [['tank', 0, -400]]);
    c.units[0].heading = Math.PI;
    hose(c, h, world, 3);
    expect(c.units[0].hp).toBe(UNIT_TYPES.tank.hp);
    expect(c.stores.cannon).toBe(1200 - 60);
    expect(c.units[0].blind).toBe(true);
    expect(c.units[0].immobile).toBeFalsy();
    expect(gunState(c, c.units[0])).toBe('BLINDED');
    // nothing more for the gun to do from there
    expect(gunBites(c.units[0], [0, 0, -800])).toBe(false);
  });

  it('cannon from behind does not touch the sights', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -400]]); // facing north, away from the helicopter
    const u = c.units[0];
    for (let i = 0; i < 30; i++) gunHit(c, u, [0, 0, -800], null);
    expect(u.immobile).toBe(true);
    expect(u.blind).toBeFalsy();
    expect(u.sights ?? 0).toBe(0);
  });

  it('a tank both immobilized and blinded is out of action, and a Hellfire still finishes it', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -400]], 600);
    const u = c.units[0];
    // steeply down onto the roof: the engine deck and the sights both
    for (let i = 0; i < 30; i++) gunHit(c, u, [0, -800, -300], null);
    expect(u.alive).toBe(true);
    expect(u.immobile).toBe(true);
    expect(u.blind).toBe(true);
    expect(u.sights).toBeGreaterThanOrEqual(BLIND_WEAR);
    expect(gunState(c, u)).toBe('OUT OF ACTION');
    expect(gunBites(u, [0, -800, -300])).toBe(false);
    damage(c, u, 'hellfire', 1);
    expect(u.alive).toBe(false);
  });

  it('gunSights: the front quarters and the roof, not the sides or the back; only tanks', () => {
    const tank = { kind: 'tank', heading: 0 } as Unit; // faces -z
    expect(gunSights(tank, [0, 0, 800])).toBe(1); // head on
    expect(gunSights(tank, [-500, 0, 600])).toBe(1); // a front quarter
    expect(gunSights(tank, [800, 0, 0])).toBe(0); // its side
    expect(gunSights(tank, [0, 0, -800])).toBe(0); // its back
    expect(gunSights(tank, [0, -600, -600])).toBe(1); // down onto the roof from behind
    expect(gunSights({ kind: 'bmp', heading: 0 } as Unit, [0, 0, 800])).toBe(0);
  });

  it('cannon into a tank\'s side wears down its tracks until it is immobilized, but never destroys it', () => {
    const world = flatWorld();
    for (const heading of [Math.PI / 2, -Math.PI / 2]) {
      const { c, h } = setup(world, [['tank', 0, -400]]);
      c.units[0].heading = heading;
      hose(c, h, world, 12);
      expect(c.units[0].alive).toBe(true);
      expect(c.units[0].immobile).toBe(true);
      expect(c.units[0].hp).toBe(IMMOBILE_HP);
    }
  });

  it('cannon immobilizes a tank from behind, and a Hellfire finishes it', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -400]]); // facing north, away from the helicopter
    hose(c, h, world, 8);
    const u = c.units[0];
    expect(u.alive).toBe(true);
    expect(u.immobile).toBe(true);
    // the gun can do no more
    expect(gunBites(u, [0, 0, -800])).toBe(false);
    damage(c, u, 'round', 1);
    expect(u.hp).toBe(IMMOBILE_HP);
    damage(c, u, 'hellfire', 1);
    expect(u.alive).toBe(false);
  });

  it('two rockets finish an immobilized tank', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -400]]);
    const u = c.units[0];
    u.hp = IMMOBILE_HP;
    u.immobile = true;
    damage(c, u, 'rocket', 1);
    expect(u.alive).toBe(true);
    damage(c, u, 'rocket', 1);
    expect(u.alive).toBe(false);
  });

  it('a tank worn down by rockets is immobilized too', () => {
    const world = flatWorld();
    const { c } = setup(world, [['tank', 0, -400]]);
    const u = c.units[0];
    damage(c, u, 'rocket', 1);
    expect(u.immobile).toBeFalsy();
    damage(c, u, 'rocket', 1);
    expect(u.immobile).toBe(true);
    expect(u.alive).toBe(true);
  });

  it('rounds through a bunker\'s slit pin it down; on its back they do not', () => {
    const world = flatWorld();
    // the helicopter is south of it: facing PI turns the bunker's slits toward it
    const front = setup(world, [['bunker', 0, -400]]);
    front.c.units[0].heading = Math.PI;
    hose(front.c, front.h, world, 2);
    expect(pinnedNow(front.c, front.c.units[0])).toBe(true);
    // the crew dares look out again after a while
    run(front.c, front.h, world, PIN_TIME + 0.5);
    expect(pinnedNow(front.c, front.c.units[0])).toBe(false);
    const back = setup(world, [['bunker', 0, -400]]);
    hose(back.c, back.h, world, 2);
    expect(pinnedNow(back.c, back.c.units[0])).toBe(false);
  });

  it('throughSlit: the front the bunker faces, at the slit\'s height, fired at that front', () => {
    const b = { kind: 'bunker', x: 0, y: 0, z: 0, heading: 0 } as Unit; // faces -z
    expect(throughSlit(b, [0, 1.3, -4.5], [0, 0, 800])).toBe(true);
    expect(throughSlit(b, [2.5, 1.3, -4], [0, -50, 800])).toBe(true); // a front quarter, a little downhill
    expect(throughSlit(b, [0, 1.3, 4.5], [0, 0, -800])).toBe(false); // its back
    expect(throughSlit(b, [0, 4, -3], [0, -400, 600])).toBe(false); // the roof
    expect(throughSlit(b, [-4.5, 1.3, -1], [800, 0, 0])).toBe(false); // across its side
    expect(throughSlit({ ...b, kind: 'tank' } as Unit, [0, 1.3, -4.5], [0, 0, 800])).toBe(false);
  });

  it('cannon immobilizes a tank through the roof when fired steeply down', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -250]], 350);
    c.units[0].heading = Math.PI; // front towards the helicopter
    hose(c, h, world, 5);
    expect(c.units[0].alive).toBe(true);
    expect(c.units[0].immobile).toBe(true);
  });

  it('gunAspect: a tank front turns rounds, its sides take some, its roof and rear all; other targets take it all', () => {
    const tank = { kind: 'tank', heading: 0 } as Unit; // faces -z
    expect(gunAspect(tank, [0, 0, 800])).toBe(0); // into its front
    expect(gunAspect(tank, [800, 0, 0])).toBe(TRACK_SHARE); // into its side
    expect(gunAspect(tank, [0, 0, -800])).toBe(1); // into its back
    expect(gunAspect(tank, [0, -600, 600])).toBe(1); // down onto the roof at 45 degrees
    expect(gunAspect(tank, [0, -200, 800])).toBe(0); // 14 degrees down is still the front
    expect(gunAspect({ kind: 'bmp', heading: 0 } as Unit, [0, 0, 800])).toBe(1);
  });

  it('cannon only chips a concrete bunker but wears down sandbags and logs', () => {
    const world = flatWorld();
    try {
      setRegion('europe');
      expect(armorOf('bunker')).toBe('bunker');
      const concrete = setup(world, [['bunker', 0, -400]]);
      hose(concrete.c, concrete.h, world, 4);
      expect(concrete.c.units[0].hp).toBe(UNIT_TYPES.bunker.hp);
      for (const region of ['mideast', 'seasia', 'camerica'] as const) {
        setRegion(region);
        expect(armorOf('bunker')).toBe('field');
        const field = setup(world, [['bunker', 0, -400]]);
        hose(field.c, field.h, world, 6);
        expect(field.c.units[0].alive).toBe(false);
      }
    } finally {
      setRegion('europe');
    }
  });

  it('burst mode gives 20 rounds a press, however long Space is held', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
    run(c, h, world, 4, { fireHeld: true });
    expect(c.stores.cannon).toBe(1200 - 20);
  });

  it('auto fire runs while Space is held and stops on release', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    stepCombat(c, h, world, { ...idle(), autoFire: true, firePressed: true, fireHeld: true }, DT);
    run(c, h, world, 4, { autoFire: true, fireHeld: true });
    const used = 1200 - c.stores.cannon;
    expect(used).toBeGreaterThanOrEqual(40);
    expect(used).toBeLessThanOrEqual(43);
    run(c, h, world, 1, { autoFire: true });
    expect(c.stores.cannon).toBe(1200 - used);
    // and answers again at once
    press(c, h, world, { autoFire: true });
    expect(c.stores.cannon).toBe(1200 - used - 1);
  });

  it('fires only the rounds that are left', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    c.stores.cannon = 7;
    press(c, h, world);
    run(c, h, world, 3);
    expect(c.stores.cannon).toBe(0);
  });

  for (const autoFire of [false, true]) {
    it(`ceases fire when the target dies (${autoFire ? 'auto' : 'burst'})`, () => {
      const world = flatWorld();
      const { c, h } = setup(world, [['truck', 0, -300]]);
      c.units[0].hp = 0.5;
      aimAt(h, c.units[0]);
      stepCombat(c, h, world, idle(), DT);
      press(c, h, world); // lock
      stepCombat(c, h, world, { ...idle(), autoFire, firePressed: true, fireHeld: true }, DT);
      run(c, h, world, 1, { autoFire, fireHeld: true });
      expect(c.units[0].alive).toBe(false);
      const left = c.stores.cannon;
      expect(1200 - left).toBeLessThan(12);
      run(c, h, world, 3, { autoFire, fireHeld: true });
      expect(c.stores.cannon).toBe(left);
    });
  }

  it('the chain gun fires at 625 rounds a minute, each round heard', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
    let shots = c.events.filter((e) => e.sound === 'cannon').length;
    for (let t = DT; t < 1; t += DT) {
      stepCombat(c, h, world, idle(), DT);
      shots += c.events.filter((e) => e.sound === 'cannon').length;
    }
    expect(shots).toBeGreaterThanOrEqual(10);
    expect(shots).toBeLessThanOrEqual(11);
  });

  it('a Hellfire kills a tank at 2 km', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -2000]], 40);
    aimAt(h, c.units[0]);
    select(c, h, world, 'hellfire');
    press(c, h, world); // lock
    press(c, h, world); // launch
    expect(c.stores.hellfire).toBe(7);
    run(c, h, world, 8);
    expect(c.units[0].alive).toBe(false);
  });

  it('a Hellfire does not arm inside 250 m', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -150]], 15);
    aimAt(h, c.units[0]);
    select(c, h, world, 'hellfire');
    press(c, h, world);
    press(c, h, world);
    run(c, h, world, 3);
    expect(c.units[0].alive).toBe(true);
    expect(c.note).toBe('HELLFIRE DID NOT ARM');
  });

  it('a Hellfire needs a lock', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    select(c, h, world, 'hellfire');
    press(c, h, world);
    expect(c.stores.hellfire).toBe(8);
    expect(c.note).toBe('HELLFIRE NEEDS A LOCK');
  });

  it('rockets fly at the crosshair without a lock and kill infantry', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['infantry', 0, -800]]);
    aimAt(h, c.units[0]);
    h.pitch += 0.002; // allow for drop
    select(c, h, world, 'rockets');
    c.candidate = null;
    c.lock = 0; // already locked, so Space fires
    for (let i = 0; i < 3 && c.units[0].alive; i++) {
      press(c, h, world);
      run(c, h, world, 2);
    }
    expect(c.units[0].alive).toBe(false);
  });

  it('rockets fired at a far target come down and burst on the ground', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -3500]]);
    c.units[0].hp = 1e6;
    aimAt(h, c.units[0]);
    select(c, h, world, 'rockets');
    c.lock = 0;
    press(c, h, world);
    run(c, h, world, 9);
    expect(c.missiles.filter((m) => m.kind === 'rocket')).toHaveLength(0);
    expect(c.blasts.filter((b) => b.kind === 'earth' && b.p[2] < -2500).length).toBeGreaterThanOrEqual(1);
  });

  it('flechettes: the rockets key again switches the warhead, when both are aboard', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -800]]);
    c.stores.flechette = 14;
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('he');
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('flechette');
    expect(c.note).toBe('FLECHETTES');
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('he');
    // with none aboard it stays on high explosive
    c.stores.flechette = 0;
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('he');
    // all flechettes: rockets come up with them
    c.stores.flechette = c.stores.rockets;
    select(c, h, world, 'cannon');
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('flechette');
  });

  it('a flechette pair bursts short of the aim point and clears soldiers and trucks spread over 40 m; armour shrugs it off', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -800], ['infantry', -14, -790], ['infantry', 14, -810], ['truck', 10, -830], ['bmp', -10, -820], ['tank', 6, -790]]);
    aimAt(h, c.units[0]);
    c.stores.flechette = 38;
    select(c, h, world, 'rockets');
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('flechette');
    c.lock = 0;
    press(c, h, world);
    expect(c.stores.rockets).toBe(36);
    expect(c.stores.flechette).toBe(36);
    let puff: Blast | undefined;
    for (let t = 0; t < 2 && !puff; t += DT) {
      stepCombat(c, h, world, idle(), DT);
      puff = c.blasts.find((b) => b.kind === 'darts');
    }
    run(c, h, world, 1);
    // the expelling charge goes off about FLECHETTE_STANDOFF short, in the air
    expect(puff).toBeDefined();
    expect(-puff!.p[2]).toBeGreaterThan(800 - FLECHETTE_STANDOFF - 40);
    expect(-puff!.p[2]).toBeLessThan(800 - FLECHETTE_STANDOFF + 40);
    expect(puff!.p[1]).toBeGreaterThan(5);
    expect(c.units.slice(0, 4).every((u) => !u.alive)).toBe(true);
    expect(c.units[4].hp).toBe(UNIT_TYPES.bmp.hp);
    expect(c.units[5].hp).toBe(UNIT_TYPES.tank.hp);
  });

  it('the weapons page picks exactly the weapon and warhead clicked, if any is left', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -800]]);
    c.stores.flechette = 10;
    c.stores.starstreak = 2;
    const pick = (weapon: Weapon, warhead?: 'he' | 'flechette') => stepCombat(c, h, world, { ...idle(), pick: { weapon, warhead } }, DT);
    pick('rockets', 'flechette');
    expect([c.selected, c.warhead]).toEqual(['rockets', 'flechette']);
    pick('starstreak');
    expect(c.selected).toBe('starstreak');
    // a rocket pick with no warhead keeps the one up
    pick('rockets');
    expect(c.warhead).toBe('flechette');
    c.stores.hellfire = 0;
    pick('hellfire');
    expect(c.selected).toBe('rockets');
    expect(c.note).toBe('NO HELLFIRES');
  });

  it('a Kiowa with a flechette pod fires them the same way', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['infantry', 0, -700], ['infantry', 12, -690]]);
    h.frame = 'kiowa';
    c.stores = storesFor({ ...DEFAULT_KIOWA, left: 'gun', right: 'flechette7' });
    aimAt(h, c.units[0]);
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('flechette');
    c.lock = 0;
    press(c, h, world);
    expect(c.stores.flechette).toBe(5);
    let burst = false;
    for (let t = 0; t < 2; t += DT) {
      stepCombat(c, h, world, idle(), DT);
      burst ||= c.blasts.some((b) => b.kind === 'darts');
    }
    expect(burst).toBe(true);
    expect(c.units.every((u) => !u.alive)).toBe(true);
  });

  it('high explosive at the same spread group leaves men standing that flechettes would get', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -800], ['infantry', -16, -790], ['infantry', 16, -812]]);
    aimAt(h, c.units[0]);
    select(c, h, world, 'rockets');
    c.lock = 0;
    press(c, h, world);
    run(c, h, world, 2);
    expect(c.units.slice(1).some((u) => u.alive)).toBe(true);
  });

  it('flechettes hurt a helicopter and the towed gun\'s crew, not a ZSU or a bunker', () => {
    const world = flatWorld();
    const sheaf = (kind: UnitKind) => {
      const { c, h } = setup(world, [[kind, 0, -600]]);
      c.units[0].hp = 100;
      aimAt(h, c.units[0]);
      c.stores.flechette = c.stores.rockets;
      select(c, h, world, 'rockets');
      c.lock = 0;
      press(c, h, world);
      run(c, h, world, 2);
      return 100 - c.units[0].hp;
    };
    expect(sheaf('hind')).toBeGreaterThan(2);
    expect(sheaf('s60')).toBeGreaterThan(2);
    expect(sheaf('zsu')).toBe(0);
    expect(sheaf('bunker')).toBe(0);
  });

  it('a hill between the burst and the target stops the darts', () => {
    const world = flatWorld();
    const { c } = setup(world, [['infantry', 0, -800]]);
    const p: Vec3 = [0, 30, -680];
    const dir = norm([0, UNIT_TYPES.infantry.height - 30, -120]);
    expect(sheafShare(world, p, dir, c.units[0])).toBeGreaterThan(0.5);
    const hill = makeHill(0, -740, 60, 40, 6, 0, 1, 0);
    world.hills.push(hill);
    for (let ix = -2; ix <= 2; ix++) for (let iz = -3; iz <= 0; iz++) world.grid.set(ix * 10007 + iz, [hill]);
    expect(sheafShare(world, p, dir, c.units[0])).toBe(0);
    // behind the burst, or past the darts' reach: nothing
    expect(sheafShare(flatWorld(), [0, 30, -900], [0, 0, -1], c.units[0])).toBe(0);
    expect(sheafShare(flatWorld(), [0, 2, -800 + FLECHETTE_REACH + 50], [0, 0, -1], c.units[0])).toBe(0);
  });

  it('out of the warhead chosen, the trigger brings up the other', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -800]]);
    aimAt(h, c.units[0]);
    c.stores.rockets = 2;
    c.stores.flechette = 2;
    select(c, h, world, 'rockets');
    expect(c.warhead).toBe('flechette');
    c.lock = 0;
    press(c, h, world);
    expect(c.stores.rockets).toBe(0);
    c.stores.rockets = 2;
    press(c, h, world);
    expect(c.warhead).toBe('he');
    expect(c.note).toBe('NO FLECHETTES. HE ROCKETS');
    expect(c.stores.rockets).toBe(2);
  });

  it('rockets and Hellfires only fire looking ahead', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    select(c, h, world, 'rockets');
    press(c, h, world, { look: 1 });
    expect(c.stores.rockets).toBe(38);
    expect(c.note).toBe('LOOK AHEAD TO FIRE');
  });

  it('the cannon follows the lock to the side', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', -350, -30]]);
    h.pitch = 0;
    stepCombat(c, h, world, { ...idle(), look: -1, nextTarget: true }, DT);
    expect(c.lock).toBe(0);
    for (let i = 0; i < 6 && c.units[0].alive; i++) {
      press(c, h, world, { look: -1 });
      run(c, h, world, 1, { look: -1 });
    }
    expect(c.units[0].alive).toBe(false);
  });

  it('sidewinders have nothing to shoot at without Hinds', () => {
    const world = flatWorld();
    const { c, h } = setup(world, []);
    select(c, h, world, 'sidewinder');
    press(c, h, world);
    expect(c.stores.sidewinder).toBe(2);
    expect(c.note).toBe('NO AIR TARGETS');
  });
});

describe('aiming', () => {
  it('rocket pairs and unlocked cannon land on the crosshair, moving or not', () => {
    const world = flatWorld();
    for (const weapon of ['rockets', 'cannon'] as Weapon[]) {
      for (const kt of [0, 80]) {
        let hit = 0;
        for (let trial = 0; trial < 10; trial++) {
          const { c, h } = setup(world, [['truck', 0, -600]], 40);
          c.rand = (() => { let s = trial + 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
          c.units[0].hp = 1e6;
          h.vz = -kt * 0.5144;
          aimAt(h, c.units[0]);
          c.stores.rockets = 10;
          // the first press locks what is under the cross, the second fires
          stepCombat(c, h, world, { ...idle(), select: weapon }, DT);
          stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
          stepCombat(c, h, world, idle(), DT);
          stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
          run(c, h, world, 3);
          if (c.units[0].hp < 1e6) hit++;
        }
        expect(hit, `${weapon} at ${kt} kt`).toBeGreaterThanOrEqual(8);
      }
    }
  });

  /** Fire one pair at a locked truck 800 m out and say whether it was hit. */
  function rocketShot(realistic: boolean, setUp: (h: Heli) => void): boolean {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -800]], 40);
    c.units[0].hp = 1e6;
    aimAt(h, c.units[0]);
    setUp(h);
    select(c, h, world, 'rockets');
    c.lock = 0;
    press(c, h, world, { realistic });
    run(c, h, world, 3, { realistic });
    return c.units[0].hp < 1e6;
  }

  it('easy rockets are pulled onto a lock near the nose, realistic ones are not', () => {
    const off = (h: Heli) => { h.heading += 0.044; }; // 2.5 degrees: about 35 m at 800 m
    expect(rocketShot(false, off)).toBe(true);
    expect(rocketShot(true, off)).toBe(false);
    // up to 6 degrees either side in easy flight, but no further
    expect(rocketShot(false, (h) => { h.heading += 5.5 * Math.PI / 180; })).toBe(true);
    expect(rocketShot(false, (h) => { h.heading -= 5.5 * Math.PI / 180; })).toBe(true);
    expect(rocketShot(false, (h) => { h.heading += 7 * Math.PI / 180; })).toBe(false);
  });

  it('realistic pylons still set the range for a lock', () => {
    const low = (h: Heli) => { h.pitch += 0.04; }; // nose well above the target
    expect(rocketShot(true, low)).toBe(true);
  });

  it('realistic rockets drift with the helicopter, and the cue allows for it', () => {
    const drift = (h: Heli) => { h.vx = 15; };
    expect(rocketShot(false, drift)).toBe(true);
    expect(rocketShot(true, drift)).toBe(false);
    let steer = 0;
    expect(rocketShot(true, (h) => {
      drift(h);
      const { c } = setup(flatWorld(), [['truck', 0, -800]]);
      c.lock = 0;
      steer = rocketCue(c, h)!.steer;
      h.heading += steer;
    })).toBe(true);
    expect(steer).toBeLessThan(0); // drifting right, so aim left
  });

  it('the cue says which way to turn and when the shot is on', () => {
    const { c, h } = setup(flatWorld(), [['truck', 0, -800]], 40);
    expect(rocketCue(c, h)).toBeNull();
    c.lock = 0;
    aimAt(h, c.units[0]);
    expect(rocketCue(c, h)).toMatchObject({ pitch: 0, onTarget: true });
    h.heading += 0.1;
    expect(rocketCue(c, h)!.steer).toBeCloseTo(-0.1, 2);
    expect(rocketCue(c, h)!.onTarget).toBe(false);
    h.pitch += 0.4;
    expect(rocketCue(c, h)!.pitch).toBe(-1);
  });

  it('the easy cue goes green inside the 6 degree window', () => {
    const { c, h } = setup(flatWorld(), [['truck', 0, -800]], 40);
    expect(easyRocketCue(c, h)).toBeNull();
    c.lock = 0;
    aimAt(h, c.units[0]);
    expect(easyRocketCue(c, h)).toMatchObject({ pitch: 0, onTarget: true });
    h.heading += 5.5 * Math.PI / 180;
    expect(easyRocketCue(c, h)!.onTarget).toBe(true);
    expect(easyRocketCue(c, h)!.steer).toBeCloseTo(-5.5 * Math.PI / 180, 2);
    h.heading += 1.5 * Math.PI / 180;
    expect(easyRocketCue(c, h)!.onTarget).toBe(false);
    aimAt(h, c.units[0]);
    h.pitch += 0.1;
    expect(easyRocketCue(c, h)).toMatchObject({ pitch: -1, onTarget: false });
  });

  it('a Hellfire flies a lofted arc and still hits, near or far, from either rail', () => {
    const world = flatWorld();
    for (const range of [600, 1500, 3500]) {
      for (const shot of [0, 1]) {
        const { c, h } = setup(world, [['tank', 0, -range]], 40);
        aimAt(h, c.units[0]);
        c.lock = 0;
        c.stores.hellfire = 4;
        if (shot) c.nextSide = -c.nextSide;
        stepCombat(c, h, world, { ...idle(), select: 'hellfire', firePressed: true, fireHeld: true }, DT);
        const m = c.missiles[0];
        const y0 = m.p[1];
        let peak = 0;
        let side = 0;
        for (let t = 0; t < 20 && c.missiles.length; t += DT) {
          stepCombat(c, h, world, idle(), DT);
          peak = Math.max(peak, m.p[1] - y0);
          side = Math.max(side, Math.abs(m.p[0]));
        }
        expect(c.units[0].alive, `range ${range}`).toBe(false);
        expect(side, `range ${range}`).toBeGreaterThan(range >= 1500 ? 5 : 2.5);
        if (range >= 1500) expect(peak, `range ${range}`).toBeGreaterThan(25);
      }
    }
  });
});

describe('Hellfire targets', () => {
  /** Two tanks ahead, 2 and 2.6 km out, a little apart. */
  function pair(world: World, altitude = 40) {
    const r = setup(world, [['tank', -150, -2000], ['tank', 200, -2600]], altitude);
    aimAt(r.h, r.c.units[0]);
    r.c.selected = 'hellfire';
    return r;
  }

  it('easy: fire and forget, lock one, fire, lock the next, fire', () => {
    const world = flatWorld();
    const { c, h } = pair(world);
    c.lock = 0;
    press(c, h, world);
    stepCombat(c, h, world, { ...idle(), nextTarget: true }, DT);
    expect(c.lock).toBe(1);
    press(c, h, world);
    c.lock = null; // nobody keeps either in sight
    run(c, h, world, 12);
    expect(c.stores.hellfire).toBe(6);
    expect(c.units.map((u) => u.alive)).toEqual([false, false]);
  });

  it('T stores the lock, up to four, and again clears it; Shift+T clears them all', () => {
    const world = flatWorld();
    const kinds: [UnitKind, number, number][] = [0, 1, 2, 3, 4].map((k) => ['tank', k * 100 - 200, -1500]);
    const { c, h } = setup(world, kinds);
    const store = () => stepCombat(c, h, world, { ...idle(), storeTarget: true }, DT);
    store();
    expect(c.note).toBe('LOCK A TARGET TO STORE');
    for (const id of [0, 1, 2, 3]) {
      c.lock = id;
      store();
    }
    expect(c.stored.map((e) => e.id)).toEqual([0, 1, 2, 3]);
    c.lock = 4;
    store();
    expect(c.note).toBe('STORE FULL');
    c.lock = 1;
    store();
    expect(c.note).toBe('TARGET 2 CLEARED');
    expect(c.stored.map((e) => e.id)).toEqual([0, 2, 3]);
    c.units[2].hp = 0.1;
    c.units[2].alive = false;
    stepCombat(c, h, world, idle(), DT);
    expect(c.stored.map((e) => e.id)).toEqual([0, 3]); // the dead drop out
    stepCombat(c, h, world, { ...idle(), clearStored: true }, DT);
    expect(c.stored).toEqual([]);
  });

  for (const realistic of [false, true]) {
    it(`${realistic ? 'realistic' : 'easy'}: held Space ripples one Hellfire onto each stored target, then stops`, () => {
      const world = flatWorld();
      const { c, h } = pair(world);
      c.lock = 0;
      stepCombat(c, h, world, { ...idle(), storeTarget: true }, DT);
      c.lock = 1;
      stepCombat(c, h, world, { ...idle(), storeTarget: true }, DT);
      c.lock = 0;
      // hold the trigger for 9 s: two go, a third would have no target of its own
      stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true, realistic }, DT);
      run(c, h, world, 9, { fireHeld: true, realistic });
      expect(c.stores.hellfire).toBe(6);
      run(c, h, world, 10, { realistic });
      expect(c.units.map((u) => u.alive)).toEqual([false, false]);
      expect(c.stored).toEqual([]);
    });
  }

  for (const realistic of [false, true]) {
    it(`${realistic ? 'realistic' : 'easy'}: three stored, three quick presses, each Hellfire kills its own`, () => {
      const world = flatWorld();
      const { c, h } = setup(world, [['tank', -40, -2000], ['tank', 0, -2020], ['tank', 40, -2000]], 40);
      aimAt(h, c.units[1]);
      c.selected = 'hellfire';
      for (const id of [0, 1, 2]) {
        c.lock = id;
        stepCombat(c, h, world, { ...idle(), storeTarget: true, realistic }, DT);
      }
      // the third press comes after the lock's tank is dead: it still fires, at the last one waiting
      for (const gap of [0.3, 6, 0]) {
        press(c, h, world, { realistic });
        run(c, h, world, gap, { realistic });
      }
      run(c, h, world, 20, { realistic });
      expect(c.stores.hellfire).toBe(5);
      expect(c.units.map((u) => u.alive)).toEqual([false, false, false]);
    });
  }

  it('realistic: a press too soon for the laser is queued, and goes 3 s after the last', () => {
    const world = flatWorld();
    const { c, h } = pair(world);
    c.stored = [{ id: 0, p: [-150, 1.4, -2000] }, { id: 1, p: [200, 1.4, -2600] }];
    c.lock = 0;
    press(c, h, world, { realistic: true });
    press(c, h, world, { realistic: true });
    expect(c.note).toBe('HELLFIRE QUEUED (1)');
    expect(c.stores.hellfire).toBe(7);
    run(c, h, world, 3, { realistic: true });
    expect(c.stores.hellfire).toBe(6);
    expect(c.hellfireQueue).toBe(0);
  });

  it('realistic: the laser moves on to the next missile\'s target after the first hits', () => {
    const world = flatWorld();
    const { c, h } = pair(world);
    c.stored = [{ id: 0, p: [-150, 1.4, -2000] }, { id: 1, p: [200, 1.4, -2600] }];
    c.lock = 0;
    press(c, h, world, { realistic: true });
    run(c, h, world, 3, { realistic: true });
    press(c, h, world, { realistic: true });
    let movedOn = false;
    for (let t = 0; t < 15; t += DT) {
      stepCombat(c, h, world, { ...idle(), realistic: true }, DT);
      if (!c.units[0].alive && c.lock === 1) movedOn = true;
    }
    expect(movedOn).toBe(true);
    expect(c.units.map((u) => u.alive)).toEqual([false, false]);
  });

  it('realistic: with the laser gone at the end the missile misses; easy, it still hits', () => {
    for (const realistic of [true, false]) {
      const world = flatWorld();
      const { c, h } = setup(world, [['tank', 0, -2500]], 40);
      aimAt(h, c.units[0]);
      c.selected = 'hellfire';
      c.lock = 0;
      press(c, h, world, { realistic });
      run(c, h, world, 2, { realistic });
      c.damage.systems[SYS.optics] = 2; // TADS gone: no laser, no new lock
      run(c, h, world, 12, { realistic });
      expect(c.units[0].alive, realistic ? 'realistic' : 'easy').toBe(realistic);
    }
  });

  it('realistic: fired from behind a hill at a stored target, it hits if you pop up to lase at the end', () => {
    for (const popUp of [true, false]) {
      const world = flatWorld();
      const hill = makeHill(0, -1500, 40, 200, 6, 0, 1, 0);
      world.hills.push(hill);
      for (let ix = -2; ix <= 2; ix++) for (let iz = -4; iz <= 0; iz++) world.grid.set(ix * 10007 + iz, [hill]);
      const { c, h } = setup(world, [['tank', 0, -2500]], 8);
      expect(lineOfSight(world, eyePos(h), [0, 1.4, -2500])).toBe(false);
      h.heading = 0;
      c.selected = 'hellfire';
      c.stored = [{ id: 0, p: [0, 1.4, -2500] }];
      press(c, h, world, { realistic: true });
      expect(c.stores.hellfire).toBe(7);
      expect(c.lock).toBeNull();
      for (let t = 0; t < 14 && c.missiles.length; t += DT) {
        const m = c.missiles[0];
        if (popUp && m && Math.hypot(m.p[0], m.p[2] + 2500) < 1600) h.y = 150;
        stepCombat(c, h, world, { ...idle(), realistic: true }, DT);
      }
      expect(c.units[0].alive, popUp ? 'popped up' : 'stayed down').toBe(!popUp);
    }
  });
});

describe('weapon accuracy for the TADS box', () => {
  it('brightens as the range suits the weapon', async () => {
    const { weaponAccuracy } = await import('./combat');
    expect(weaponAccuracy('cannon', 500, 0, false)).toBe(3);
    expect(weaponAccuracy('cannon', 1000, 0, false)).toBe(2);
    expect(weaponAccuracy('cannon', 1400, 0, false)).toBe(1);
    expect(weaponAccuracy('cannon', 1600, 0, false)).toBe(0);
    expect(weaponAccuracy('cannon', 500, 1.5, false)).toBeLessThan(3);
    expect(weaponAccuracy('rockets', 500, 0, false)).toBe(3);
    expect(weaponAccuracy('rockets', 1900, 0, false)).toBe(0);
    expect(weaponAccuracy('rockets', 500, 0.5, false)).toBe(0);
    expect(weaponAccuracy('hellfire', 200, 0, false)).toBe(0);
    expect(weaponAccuracy('hellfire', 3000, 0, false)).toBe(3);
    expect(weaponAccuracy('sidewinder', 3000, 0, false)).toBe(0);
    expect(weaponAccuracy('sidewinder', 3000, 0, true)).toBe(3);
  });
});

describe('chain gun dispersion', () => {
  it('is about 4.5 m across at 1.5 km and tightens as the range closes', () => {
    expect(gunSigma(1500) * 1500).toBeCloseTo(4.5, 1);
    expect(gunSigma(500)).toBeLessThan(gunSigma(1500));
    expect(gunSigma(500) * 500).toBeLessThan(1.5);
    expect(gunSigma(50) * 50).toBeLessThan(0.1);
  });
});

describe('chain gun high explosive', () => {
  /** A round dropping onto the ground `dx` metres east of the first unit. */
  function dropRound(c: Combat, world: World, dx: number) {
    const u = c.units[0];
    const x = u.x + dx, z = u.z;
    c.rounds.push({ p: [x, terrainHeight(world, x, z) + 0.5, z], v: [0, -300, 0], life: 1 });
  }

  it('bursts on the ground every time, with a flash and dust', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -600]]);
    for (let i = 0; i < 5; i++) dropRound(c, world, 40 + i * 3);
    run(c, h, world, DT * 2);
    expect(c.blasts.filter((b) => b.kind === 'hedp').length).toBe(5);
    expect(c.blasts.filter((b) => b.kind === 'dust').length).toBe(5);
  });

  it('leaves its dust hanging for a few seconds', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['truck', 0, -600]]);
    dropRound(c, world, 40);
    run(c, h, world, 3);
    expect(c.blasts.filter((b) => b.kind === 'dust').length).toBe(1);
    run(c, h, world, 1.5);
    expect(c.blasts.filter((b) => b.kind === 'dust').length).toBe(0);
  });

  it('harms troops close to the burst, less the farther off, and none past its reach', () => {
    const world = flatWorld();
    const r = UNIT_TYPES.infantry.radius;
    const hpAfter = (dx: number) => {
      const { c, h } = setup(world, [['infantry', 0, -600]]);
      c.units[0].y = terrainHeight(world, 0, -600);
      dropRound(c, world, dx);
      run(c, h, world, DT * 2);
      return c.units[0].hp;
    };
    const full = UNIT_TYPES.infantry.hp;
    const near = hpAfter(r + 1), farther = hpAfter(r + 3), beyond = hpAfter(r + 6);
    expect(near).toBeLessThan(farther);
    expect(farther).toBeLessThan(full);
    expect(beyond).toBe(full);
  });

  it('barely scratches a tank', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -600]]);
    c.units[0].y = terrainHeight(world, 0, -600);
    dropRound(c, world, UNIT_TYPES.tank.radius + 1);
    run(c, h, world, DT * 2);
    expect(UNIT_TYPES.tank.hp - c.units[0].hp).toBeLessThan(0.1);
  });
});

describe('rugged terrain and the enemy', () => {
  it('parks every unit on the ground in open country, and mountains block the view between some of them', () => {
    const world = generateWorld(1986, 'rugged');
    const c = createCombat(world, 3);
    for (const u of c.units) {
      if (u.kind === 'hind') expect(u.y).toBeCloseTo(terrainHeight(world, u.x, u.z) + 15, 5);
      else expect(u.y).toBeCloseTo(terrainHeight(world, u.x, u.z), 5);
      // observation posts sit on summits; everyone else in open country
      if (!u.post) expect(onLowland(world, u.x, u.z)).toBe(true);
    }
    // looking 20 m up from the home base toward every unit, at least one is behind a mountain
    const eye: [number, number, number] = [world.home.x, terrainHeight(world, world.home.x, world.home.z) + 20, world.home.z];
    const hidden = c.units.filter((u) => !lineOfSight(world, eye, [u.x, u.y + 2, u.z]));
    expect(hidden.length).toBeGreaterThan(0);
  });
});

describe('the Apache\'s loads, station by station', () => {
  const tankAhead = () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -2500], ['tank', 60, -2500]], 40);
    aimAt(h, c.units[0]);
    return { world, c, h };
  };
  /** Which way from the eye each new missile of this kind started: -1 left, 1 right (facing north, right is +x). */
  const sidesOf = (c: Combat, h: Heli, kind: string) => c.missiles.filter((m) => m.kind === kind).map((m) => Math.sign(m.p[0] - eyePos(h)[0]));

  it('Hellfires on the left wing only all leave from the left; on both, by turns', () => {
    for (const pylons of [['empty', 'hellfire', 'empty', 'empty'], ['empty', 'hellfire', 'hellfire', 'empty']] as Loadout['pylons'][]) {
      const { world, c, h } = tankAhead();
      c.sides = oneSided(copyLoadout(DEFAULT_LOADOUT, { pylons }));
      c.selected = 'hellfire';
      c.lock = 0;
      press(c, h, world);
      c.lock = 1;
      press(c, h, world);
      expect(sidesOf(c, h, 'hellfire'), pylons.join()).toEqual(pylons[2] === 'empty' ? [-1, -1] : [-1, 1]);
    }
  });

  it('a rocket pod on the right wing only fires its pair from the right', () => {
    const { world, c, h } = tankAhead();
    const l = copyLoadout(DEFAULT_LOADOUT, { pylons: ['empty', 'hellfire', 'hellfire', 'rockets19'] });
    c.stores = storesFor(l);
    c.sides = oneSided(l);
    c.selected = 'rockets';
    c.lock = 0;
    press(c, h, world);
    expect(sidesOf(c, h, 'rocket')).toEqual([1, 1]);
  });

  it('Stingers on the tips fly as Stingers, and are named so', () => {
    const world = flatWorld();
    const { c, h } = setup(world, [['hind', 0, -2500]]);
    const u = c.units[0];
    u.y = 60;
    u.air = { vx: 0, vy: 0, vz: 0, mode: 'lift', modeTime: 0, gunCool: 0, falling: false };
    aimAt(h, u);
    const l = copyLoadout(DEFAULT_LOADOUT, { tips: 'stinger' });
    c.stores = storesFor(l);
    c.stingers = stingersAboard(l);
    select(c, h, world, 'sidewinder');
    c.lock = 0;
    press(c, h, world);
    expect(c.missiles.find((m) => m.kind === 'sidewinder')?.stinger).toBe(true);
    expect(c.stores.sidewinder).toBe(3);
    c.stores.sidewinder = 0;
    press(c, h, world);
    expect(c.note).toBe('NO STINGERS');
  });
});

describe('laser Hellfires and Longbows', () => {
  /** A tank ahead, the given Hellfires aboard (laser and Longbow), Hellfire up, the tank locked. */
  const armed = (laser: number, longbow: number) => {
    const world = flatWorld();
    const { c, h } = setup(world, [['tank', 0, -2500], ['tank', 300, -2600]], 40);
    aimAt(h, c.units[0]);
    c.stores = { ...c.stores, hellfire: laser + longbow, longbow };
    select(c, h, world, 'hellfire');
    c.lock = 0;
    return { world, c, h };
  };
  /** The mast radar found these, now (radar.ts contacts). */
  const swept = (c: Combat, ...ids: number[]) => {
    for (const id of ids) c.radar.contacts.set(id, { id, kind: 'tracked', p: unitCentre(c.units[id]), at: c.time, moving: false });
  };

  it('6 again switches between them while both are aboard; with only Longbows, they come up at once', () => {
    const { world, c, h } = armed(4, 4);
    expect(c.hellfireKind).toBe('laser');
    select(c, h, world, 'hellfire');
    expect(c.hellfireKind).toBe('longbow');
    expect(c.note).toBe('LONGBOW');
    select(c, h, world, 'hellfire');
    expect(c.hellfireKind).toBe('laser');
    const only = armed(0, 4);
    expect(only.c.hellfireKind).toBe('longbow');
  });

  it('realistic: with the TADS gone mid-flight a laser Hellfire misses and a Longbow still hits', () => {
    for (const kind of ['laser', 'longbow'] as const) {
      const { world, c, h } = kind === 'laser' ? armed(4, 0) : armed(0, 4);
      swept(c, 0);
      press(c, h, world, { realistic: true });
      expect(c.stores.hellfire).toBe(3);
      expect(c.stores.longbow).toBe(kind === 'longbow' ? 3 : 0);
      run(c, h, world, 2, { realistic: true });
      c.damage.systems[SYS.optics] = 2;
      run(c, h, world, 12, { realistic: true });
      expect(c.units[0].alive, kind).toBe(kind === 'laser');
    }
  });

  it('realistic: Longbows are not queued for the laser; two quick presses send two', () => {
    const { world, c, h } = armed(0, 8);
    c.stored = [{ id: 0, p: [0, 1.4, -2500] }, { id: 1, p: [300, 1.4, -2600] }];
    swept(c, 0, 1);
    press(c, h, world, { realistic: true });
    press(c, h, world, { realistic: true });
    expect(c.stores.longbow).toBe(6);
    expect(c.hellfireQueue).toBe(0);
    run(c, h, world, 15, { realistic: true });
    expect(c.units.map((u) => u.alive)).toEqual([false, false]);
    expect(c.spent).toMatchObject({ hellfire: 0, longbow: 2 });
  });

  it('realistic: a Longbow fires only at what the radar found in the last 30 s; in Easy at any lock', () => {
    const { world, c, h } = armed(0, 8);
    press(c, h, world, { realistic: true });
    expect(c.note).toBe('LONGBOW: NO RADAR CONTACT');
    expect(c.stores.longbow).toBe(8);
    // the lock was not found, a stored one was: it goes for that one
    c.stored = [{ id: 1, p: [300, 1.4, -2600] }];
    swept(c, 1);
    press(c, h, world, { realistic: true });
    expect(c.missiles.find((m) => m.kind === 'hellfire')?.target).toBe(1);
    // a contact fades after 30 s
    c.missiles = [];
    c.stored = [];
    swept(c, 0);
    run(c, h, world, CONTACT_LIFE + 1, { realistic: true });
    press(c, h, world, { realistic: true });
    expect(c.note).toBe('LONGBOW: NO RADAR CONTACT');
    // Easy flight has no radar: the lock is enough
    press(c, h, world);
    expect(c.missiles.some((m) => m.kind === 'hellfire' && m.target === 0)).toBe(true);
  });

  it('out of the kind up, the other comes up; the weapons page picks either', () => {
    const { world, c, h } = armed(4, 0);
    c.hellfireKind = 'longbow';
    press(c, h, world);
    expect(c.note).toBe('NO LONGBOWS. LASER HELLFIRES');
    expect(c.hellfireKind).toBe('laser');
    stepCombat(c, h, world, { ...idle(), pick: { weapon: 'hellfire', hellfire: 'longbow' } }, DT);
    expect(c.note).toBe('NO LONGBOWS');
    expect(c.hellfireKind).toBe('laser');
  });
});
