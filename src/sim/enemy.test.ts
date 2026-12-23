import { describe, expect, it } from 'vitest';
import { createCombat, pinUnit, PIN_TIME, stepCombat, type Combat, type CombatInput } from './combat';
import { applyDamage, createDamage, DAMAGED_ENGINE_POWER, engineWorks, hitHeli, SYS } from './damage';
import { createThreatStates, decoyMissiles, FLAK_PUFF_LIFE, SKILL, heliCentre, stepEnemies, visualRange, WING_MISSILE, type EnemyMissile } from './enemy';
import { createWingman } from './wingman';
import { createFlyingHeli, type Heli } from './flight';
import { rng } from './math';
import { generateWorld, makeHill, terrainHeight, type World } from './terrain';
import { UNIT_TYPES, type Unit, type UnitKind } from './units';

const DT = 1 / 60;

function flatWorld(): World {
  return { ...generateWorld(1986), hills: [], grid: new Map() };
}

function idle(): CombatInput {
  return { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 };
}

function unit(id: number, kind: UnitKind, x: number, z: number): Unit {
  const u: Unit = { id, kind, x, y: 0, z, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0 };
  if (kind === 'hind') {
    u.y = 15;
    u.air = { vx: 0, vy: 0, vz: 0, mode: 'wait', modeTime: 0, gunCool: 0, falling: false };
  }
  return u;
}

/** Enemies at the given spots, the helicopter hovering at (0, 0) at `altitude` metres. */
function setup(kinds: [UnitKind, number, number][], altitude: number): { c: Combat; h: Heli; world: World } {
  const world = flatWorld();
  const c = createCombat(world, 3);
  c.units = kinds.map(([k, x, z], i) => unit(i, k, x, z));
  c.los = c.units.map(() => true);
  c.threats = createThreatStates(c.units);
  const h = createFlyingHeli(0, 0, 0, altitude);
  h.agl = altitude;
  return { c, h, world };
}

function enemies(c: Combat, h: Heli, world: World, seconds: number, realistic = false) {
  for (let t = 0; t < seconds; t += DT) {
    c.time += DT;
    c.events = [];
    stepEnemies(c, h, world, DT, realistic);
  }
}

describe('detection', () => {
  it('sees a craft up high but not one hugging the ground at range', () => {
    const { c, h, world } = setup([['zsu', 0, -2000]], 60);
    enemies(c, h, world, 1);
    expect(c.threats[0].seen).toBe(true);
    h.y = 5;
    h.agl = 5;
    enemies(c, h, world, 0.1);
    expect(c.threats[0].seen).toBe(false);
  });

  it('low and slow shrinks the range; firing stretches it', () => {
    const { c, h } = setup([], 10);
    const quiet = visualRange(c, h);
    expect(quiet).toBeLessThan(1500);
    c.firedAt = c.time;
    expect(visualRange(c, h)).toBeGreaterThan(VISUAL_FULL);
  });

  it('cannot track through a hill', () => {
    const { c, h, world } = setup([['zsu', 0, -1500]], 60);
    c.los[0] = false;
    enemies(c, h, world, 10);
    expect(c.threats[0].track).toBe(0);
    expect(c.enemyRounds.length).toBe(0);
  });
});
const VISUAL_FULL = 2500;

describe('enemy fire', () => {
  it('a ZSU tracks, then fires bursts that hit a hovering craft', () => {
    const { c, h, world } = setup([['zsu', 0, -1200]], 60);
    enemies(c, h, world, 3);
    expect(c.enemyRounds.length).toBe(0); // still tracking
    enemies(c, h, world, 20);
    expect(c.damage.hits + (c.hitAt > 0 ? 1 : 0)).toBeGreaterThan(0);
  });

  it('a bunker sometimes launches one of its two shoulder missiles, never closer than 1 km', () => {
    const far = setup([['bunker', 0, -1800]], 60);
    let fired = 0;
    for (let t = 0; t < 600; t += DT) {
      far.c.threats[0].cool = Math.min(far.c.threats[0].cool, 0);
      enemies(far.c, far.h, far.world, DT);
      fired = 2 - far.c.threats[0].sam;
    }
    expect(fired).toBe(2);
    const near = setup([['bunker', 0, -800]], 60);
    for (let t = 0; t < 120; t += DT) enemies(near.c, near.h, near.world, DT);
    expect(near.c.threats[0].sam).toBe(2);
  });

  it('a bunker pinned through its slit holds fire, breaks off its burst, and needs time to aim again', () => {
    const { c, h, world } = setup([['bunker', 0, -1200]], 60);
    // let it find the helicopter and open up
    for (let t = 0; t < 30 && c.threats[0].burst === 0; t += DT) enemies(c, h, world, DT);
    expect(c.threats[0].burst).toBeGreaterThan(0);
    pinUnit(c, c.units[0]);
    const before = c.enemyRounds.length;
    let fired = 0;
    for (let t = 0; t < PIN_TIME - 0.2; t += DT) {
      const rounds = c.enemyRounds.length;
      enemies(c, h, world, DT);
      if (c.enemyRounds.length > rounds) fired++;
    }
    expect(fired).toBe(0);
    expect(c.enemyRounds.length).toBeLessThanOrEqual(before);
    expect(c.threats[0].burst).toBe(0);
    // once the crew looks out again it opens up, but not at once
    let back = -1;
    for (let t = 0; t < 20 && back < 0; t += DT) {
      enemies(c, h, world, DT);
      if (c.threats[0].burst > 0) back = t;
    }
    expect(back).toBeGreaterThan(1);
  });

  it('a bunker rattles out ten rounds a tenth of a second apart, with its own sound', () => {
    const { c, h, world } = setup([['bunker', 0, -1200]], 60);
    const shots: number[] = [];
    let sound = '';
    for (let t = 0; t < 30 && shots.length < 10; t += DT) {
      const left = c.threats[0].burst;
      enemies(c, h, world, DT);
      if (c.events.some((e) => e.sound === 'mg')) sound = 'mg';
      if (c.threats[0].burst < left || (left === 0 && c.threats[0].burst > 0)) shots.push(c.time);
    }
    expect(sound).toBe('mg');
    expect(shots.length).toBe(10);
    expect(shots[9] - shots[0]).toBeCloseTo(0.9, 1);
  });

  it('in realistic mode the ZSU fires a long stream and calls it out', () => {
    const { c, h, world } = setup([['zsu', 0, -1200]], 60);
    let most = 0;
    let longest = 0;
    let run = 0;
    for (let t = 0; t < 12; t += DT) {
      enemies(c, h, world, DT, true);
      run = c.threats[0].stream > 0 ? run + DT : 0;
      longest = Math.max(longest, run);
      most = Math.max(most, c.enemyRounds.length);
    }
    expect(longest).toBeGreaterThan(2.3);
    expect(most).toBeGreaterThan(18); // a stream in the air at once, not ten rounds
    expect(c.aaaCallAt).toBeGreaterThan(0);
  });

  it('chaff cuts a long burst short', () => {
    const { c, h, world } = setup([['zsu', 0, -1200]], 60);
    for (let t = 0; t < 12 && c.threats[0].stream <= 0; t += DT) enemies(c, h, world, DT, true);
    expect(c.threats[0].stream).toBeGreaterThan(0);
    stepCombat(c, h, world, { ...idle(), chaff: true, realistic: true }, DT);
    expect(c.threats[0].stream).toBe(0);
  });

  it('a long burst does about the harm of the short ones to a sitting target', () => {
    const harm = (realistic: boolean) => {
      let hits = 0;
      for (let k = 0; k < 8; k++) {
        const { c, h, world } = setup([['zsu', 0, -1200]], 60);
        c.rand = rng(100 + k);
        enemies(c, h, world, 20, realistic);
        hits += c.damage.hits;
      }
      return hits;
    };
    const short = harm(false);
    const long = harm(true);
    console.log('ZSU hits in 8 x 20 s: short', short, 'long', long);
    expect(long).toBeGreaterThan(short * 0.5);
    expect(long).toBeLessThan(short * 1.6);
  });

  it('an S-60 reaches past the other guns, and calls out as it opens up', () => {
    const { c, h, world } = setup([['s60', 0, -3200]], 150);
    let bursts = 0;
    for (let t = 0; t < 25; t += DT) {
      enemies(c, h, world, DT);
      bursts += c.events.filter((e) => e.sound === 'explosion').length;
    }
    expect(bursts).toBeGreaterThan(8);
    expect(c.aaaCallAt).toBeGreaterThan(0);
  });

  it('S-60 flak is deadly to a craft sitting in range', () => {
    const { c, h, world } = setup([['s60', 0, -1500]], 100);
    enemies(c, h, world, 30);
    expect(c.damage.hits).toBeGreaterThan(1);
  });

  it('only one ZSU round in four is a tracer', () => {
    for (const realistic of [false, true]) {
      const { c, h, world } = setup([['zsu', 0, -1500]], 60);
      const fired = new Set<Combat['enemyRounds'][number]>();
      for (let t = 0; t < 15; t += DT) {
        enemies(c, h, world, DT, realistic);
        for (const r of c.enemyRounds) fired.add(r);
      }
      const lit = [...fired].filter((r) => !r.dark).length;
      expect(fired.size).toBeGreaterThan(20);
      expect(lit / fired.size).toBeCloseTo(0.25, 1);
    }
  });

  it('most S-60 shells burst between the gun and you', () => {
    const { c, h, world } = setup([['s60', 0, -2000]], 100);
    let ahead = 0;
    let all = 0;
    for (let t = 0; t < 200; t += DT) {
      c.blasts = [];
      c.damage = createDamage();
      enemies(c, h, world, DT);
      for (const b of c.blasts.filter((x) => x.kind === 'flak')) {
        all++;
        if (b.p[2] < h.z) ahead++;
      }
    }
    expect(all).toBeGreaterThan(50);
    expect(ahead / all).toBeGreaterThan(0.7);
  });

  it('S-60 shells burst where you were if you turn away', () => {
    const { c, h, world } = setup([['s60', 0, -2000]], 100);
    for (let t = 0; t < 15 && c.shells.length === 0; t += DT) enemies(c, h, world, DT);
    expect(c.shells.length).toBe(1);
    c.threats[0].clip = 0;
    c.threats[0].cool = 99;
    // dash sideways while the shell is in the air
    for (let t = 0; t < 3; t += DT) {
      h.x += 40 * DT;
      enemies(c, h, world, DT);
    }
    expect(c.shells.length).toBe(0);
    expect(c.damage.hits).toBe(0);
    expect(c.blasts.some((b) => b.kind === 'flak')).toBe(true);
    // its black puff hangs in the air a good while
    expect(c.blasts.find((b) => b.kind === 'flak')?.life).toBe(FLAK_PUFF_LIFE);
  });

  it('chaff breaks radar tracking', () => {
    const { c, h, world } = setup([['zsu', 0, -1200]], 60);
    enemies(c, h, world, 3);
    expect(c.threats[0].track).toBeGreaterThan(3);
    stepCombat(c, h, world, { ...idle(), chaff: true }, DT);
    expect(c.threats[0].track).toBeLessThan(0.1);
    expect(c.stores.chaff).toBe(27);
  });

  it('an infantry SAM team launches after tracking and the missile hits a sitting target', () => {
    const { c, h, world } = setup([['infantry', 0, -1500]], 60);
    enemies(c, h, world, 13);
    expect(c.threats[0].ammo).toBe(1);
    enemies(c, h, world, 6);
    expect(c.damage.hits).toBeGreaterThan(0);
  });

  it('a decoyed missile flies on and misses', () => {
    const { c, h, world } = setup([], 60);
    const m: EnemyMissile = { p: [0, 60, -1500], v: [0, 0, 400], seeker: 'poor', decoyed: true, life: 10, closest: Infinity, trail: 0 };
    m.v = [300, 0, 300]; // already pointing away from the craft
    c.enemyMissiles.push(m);
    enemies(c, h, world, 8);
    expect(c.damage.hits).toBe(0);
  });

  it('flares fool most poor seekers and fewer good ones', () => {
    const rate = (seeker: 'poor' | 'good') => {
      const { c } = setup([], 60);
      for (let i = 0; i < 400; i++) c.enemyMissiles.push({ p: [0, 0, 0], v: [0, 0, 1], seeker, decoyed: false, life: 9, closest: Infinity, trail: 0 });
      decoyMissiles(c);
      return c.enemyMissiles.filter((m) => m.decoyed).length / 400;
    };
    expect(rate('poor')).toBeGreaterThan(0.75);
    expect(rate('good')).toBeLessThan(0.6);
  });

  it('a missile that comes up while the flares still burn may take them, once per salvo', () => {
    const { c, h, world } = setup([], 60);
    c.stores.flares = 30;
    stepCombat(c, h, world, { ...idle(), flare: true }, DT);
    expect(c.stores.flares).toBe(27);
    expect(c.flareUntil).toBeGreaterThan(c.time);
    // launched just after the salvo: the first roll fails, and it gets no second one from the same salvo
    const fresh = (): EnemyMissile => ({ p: [0, 62, -1500], v: [0, 0, 60], seeker: 'good', decoyed: false, life: 10, closest: Infinity, trail: 0 });
    const late = fresh();
    c.enemyMissiles.push(late);
    c.rand = () => 0.99;
    stepEnemies(c, h, world, DT);
    expect(late.decoyed).toBe(false);
    expect(late.flareRoll).toBe(c.flareSalvo);
    c.rand = () => 0;
    stepEnemies(c, h, world, DT);
    expect(late.decoyed).toBe(false);
    // another launched while it still burns takes it
    const later = fresh();
    c.enemyMissiles.push(later);
    stepEnemies(c, h, world, DT);
    expect(later.decoyed).toBe(true);
    // once it has burnt out, nothing
    c.time = c.flareUntil + 0.1;
    const after = fresh();
    c.enemyMissiles.push(after);
    stepEnemies(c, h, world, DT);
    expect(after.decoyed).toBe(false);
  });

  it('a late jink can beat a missile, holding course cannot', () => {
    const run = (jink: boolean) => {
      const { c, h, world } = setup([], 60);
      // missile from 900 m to the north; the craft dashes east and reverses at the last moment
      c.enemyMissiles.push({ p: [0, 62, -900], v: [0, 0, 500], seeker: 'poor', decoyed: false, life: 10, closest: Infinity, trail: 0 });
      h.vx = 60;
      for (let t = 0; t < 4; t += DT) {
        const m = c.enemyMissiles[0];
        if (jink && m && Math.hypot(m.p[0] - h.x, m.p[2] - h.z) < 220) h.vx = -60;
        h.x += h.vx * DT;
        c.time += DT;
        stepEnemies(c, h, world, DT);
      }
      return c.damage.hits + (c.hitAt > 0 ? 1 : 0);
    };
    expect(run(false)).toBeGreaterThan(0);
    expect(run(true)).toBe(0);
  });
});

describe('enemy line', () => {
  it('3rd line crews do far less harm than 1st line crews, the 2nd between', () => {
    const world = generateWorld(1986);
    const harm = (line: 1 | 2 | 3) => {
      let hits = 0;
      for (let s = 1; s <= 6; s++) {
        const c = createCombat(world, s * 7919);
        c.skill = SKILL[line];
        const g = c.groups.find((x) => x.label === 'AIR DEFENSE')!;
        const h = createFlyingHeli(g.x, g.z + 1500, 0, 30);
        h.agl = 30;
        for (let t = 0; t < 60; t += DT) stepCombat(c, h, world, idle(), DT);
        hits += c.damage.hits;
      }
      return hits;
    };
    const elite = harm(1);
    expect(elite).toBeGreaterThan(10);
    const third = harm(3), second = harm(2);
    expect(third).toBeLessThan(elite / 4);
    expect(second).toBeGreaterThan(third);
    expect(second).toBeLessThan(elite);
  });
});

describe('Hinds', () => {
  it('climb over a steep hill on their way home, never through it', () => {
    const { c, h, world } = setup([['hind', 0, 0]], 60);
    // a 300 m ridge with steep sides square across its way
    const hill = makeHill(0, -2500, 300, 350, 4, 0, 1, 0);
    world.hills.push(hill);
    for (let ix = -2; ix <= 2; ix++) for (let iz = -8; iz <= 1; iz++) world.grid.set(ix * 10007 + iz, [hill]);
    expect(terrainHeight(world, 0, -2500)).toBeGreaterThan(250);
    const hind = c.units[0];
    Object.assign(hind.air!, { mode: 'return', homeX: 0, homeZ: -5000 });
    h.x = 30000; // far out of its sight
    c.los = [false];
    let lowest = Infinity;
    for (let i = 0; i < 60 * 120; i++) {
      stepEnemies(c, h, world, DT, false);
      lowest = Math.min(lowest, hind.y - terrainHeight(world, hind.x, hind.z));
    }
    expect(hind.z).toBeLessThan(-4500); // over it and home
    expect(lowest).toBeGreaterThan(5);
  });

  it('wait until they see you, then attack and close in', () => {
    const { c, h, world } = setup([['hind', 0, -4000]], 60);
    const hind = c.units[0];
    enemies(c, h, world, 0.5);
    expect(hind.air!.mode).toBe('attack');
    const start = Math.hypot(hind.x - h.x, hind.z - h.z);
    enemies(c, h, world, 40);
    expect(Math.hypot(hind.x - h.x, hind.z - h.z)).toBeLessThan(start - 1000);
  });

  it('looses its two air-to-air missiles from stand-off range, a moment after it sees you', () => {
    const { c, h, world } = setup([['hind', 0, -3000]], 60);
    const hind = c.units[0];
    hind.heading = Math.PI; // nose on you
    let launches = 0;
    let first = -1;
    for (let t = 0; t < 30; t += DT) {
      c.time += DT;
      c.events = [];
      stepEnemies(c, h, world, DT);
      const n = c.events.filter((e) => e.sound === 'launch').length;
      if (n && first < 0) first = t;
      launches += n;
    }
    expect(first).toBeGreaterThan(1);
    expect(first).toBeLessThan(8);
    expect(launches).toBe(2);
    expect(hind.air!.aam).toBe(0);
  });

  it('sends its missiles at our wingman too; your flares do not draw them off', () => {
    const { c, h, world } = setup([['hind', 0, -4000]], 60);
    c.los = [false]; // it can't see you, only WOLF 2
    const w = createWingman(world, h);
    Object.assign(w, { mode: 'fly', x: 0, y: 40, z: -1500 });
    c.wing = w;
    c.units[0].heading = Math.PI;
    c.rand = () => 0.99; // the wingman's flares fail, the gun misses
    let launches = 0;
    for (let t = 0; t < 30; t += DT) {
      c.time += DT;
      c.events = [];
      stepEnemies(c, h, world, DT);
      launches += c.events.filter((e) => e.sound === 'launch').length;
      if (c.enemyMissiles.length) {
        expect(c.enemyMissiles.every((m) => m.at === 'wing')).toBe(true);
        decoyMissiles(c);
        expect(c.enemyMissiles.some((m) => m.decoyed)).toBe(false);
      }
    }
    expect(launches).toBe(2);
    expect(w.hp).toBe(100 - 2 * WING_MISSILE);
  });

  it('cannot see you parked on the ground from far off', () => {
    const { c, h, world } = setup([['hind', 0, -3000]], 0);
    h.onGround = true;
    enemies(c, h, world, 5);
    expect(c.units[0].air!.mode).toBe('wait');
  });

  it('turns back from the air defence of our bases', () => {
    const { c, h, world } = setup([['hind', 0, -4000]], 60);
    const fwd = world.bases.find((b) => b.forward)!;
    const hind = c.units[0];
    enemies(c, h, world, 0.5);
    expect(hind.air!.mode).toBe('attack');
    Object.assign(h, { x: fwd.x, z: fwd.z });
    hind.x = fwd.x;
    hind.z = fwd.z - 3000;
    enemies(c, h, world, 0.5);
    expect(hind.air!.mode).toBe('return');
    enemies(c, h, world, 30);
    expect(c.enemyRounds.length).toBe(0);
    expect(Math.hypot(hind.x - fwd.x, hind.z - fwd.z)).toBeGreaterThan(3000);
  });

  it('leaves you alone on and above the home base', () => {
    const world = generateWorld(1986);
    const home = world.home;
    for (let seed = 1; seed <= 25; seed++) {
      const c = createCombat(world, seed * 7919);
      c.skill = SKILL[1]; // first line crews, the best
      const h = createFlyingHeli(home.x, home.z, 0, 40);
      for (let t = 0; t < 60; t += DT) stepCombat(c, h, world, idle(), DT);
      expect(c.enemyRounds.length + c.enemyMissiles.length, `seed ${seed}`).toBe(0);
      expect(c.hitAt, `seed ${seed}`).toBeLessThan(0);
    }
  });

  it('a Sidewinder brings one down', () => {
    const { c, h, world } = setup([['hind', 0, -2500]], 40);
    const hind = c.units[0];
    hind.y = 40;
    h.pitch = 0;
    stepCombat(c, h, world, { ...idle(), select: 'sidewinder', nextTarget: true }, DT);
    expect(c.lock).toBe(0);
    stepCombat(c, h, world, { ...idle(), firePressed: true, fireHeld: true }, DT);
    expect(c.stores.sidewinder).toBe(1);
    for (let t = 0; t < 8 && hind.alive; t += DT) stepCombat(c, h, world, idle(), DT);
    expect(hind.alive).toBe(false);
    expect(hind.air!.falling || hind.y <= 0.1).toBe(true);
  });
});

describe('damage', () => {
  it('gun hits are often absorbed', () => {
    const d = createDamage();
    const rand = rng(5);
    let damaging = 0;
    for (let i = 0; i < 200; i++) if (hitHeli({ ...createDamage(), systems: [...d.systems] }, 'gun', rand).length) damaging++;
    expect(damaging).toBeGreaterThan(70);
    expect(damaging).toBeLessThan(130);
  });

  it('machine gun rounds can put a system out of action but never wreck one', () => {
    const d = createDamage();
    const rand = rng(7);
    for (let i = 0; i < 500; i++) hitHeli(d, 'mg', rand);
    expect(d.systems.every((s) => s <= 1)).toBe(true);
  });

  it('a bunker burst at point-blank range does harm once at most', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { c, h, world } = setup([['bunker', 0, -150]], 20);
      c.rand = rng(seed);
      // let it open fire, then follow one burst until its rounds are spent
      for (let t = 0; t < 30 && c.threats[0].burst === 0; t += DT) enemies(c, h, world, DT);
      enemies(c, h, world, 1.4);
      expect(c.damage.hits).toBeLessThanOrEqual(1);
    }
  });

  it('near misses crack past', () => {
    const { c, h, world } = setup([['zsu', 0, -800]], 60);
    let cracks = 0;
    for (let t = 0; t < 30; t += DT) {
      enemies(c, h, world, DT, true);
      cracks += c.events.filter((e) => e.sound === 'flyby').length;
    }
    expect(cracks).toBeGreaterThan(0);
  });

  it('four damaging hits cost all power', () => {
    const d = createDamage();
    const rand = rng(9);
    while (d.hits < 4) hitHeli(d, 'missile', rand);
    expect(d.powerLost).toBe(true);
    const h = createFlyingHeli(0, 0, 0, 100);
    applyDamage(d, h, 0, DT);
    expect(h.engOn).toEqual([false, false]);
  });

  it('a damaged engine runs at reduced power; a destroyed one shuts down', () => {
    const d = createDamage();
    d.systems[SYS.portEngine] = 1;
    expect(engineWorks(d, 0)).toBe(true);
    const h = createFlyingHeli(0, 0, 0, 100);
    applyDamage(d, h, 0, DT);
    expect(h.engOn).toEqual([true, true]);
    expect(h.engCap).toEqual([DAMAGED_ENGINE_POWER, 1]);
    d.systems[SYS.portEngine] = 2;
    expect(engineWorks(d, 0)).toBe(false);
    applyDamage(d, h, 0, DT);
    expect(h.engOn).toEqual([false, true]);
    expect(h.engCap).toEqual([0, 1]);
  });

  it('losing the main rotor in the air is fatal', () => {
    const d = createDamage();
    d.systems[SYS.mainRotor] = 2;
    const h = createFlyingHeli(0, 0, 0, 100);
    expect(applyDamage(d, h, 0, DT)).toMatch(/MAIN ROTOR/);
  });

  it('a destroyed tail rotor spins the craft', () => {
    const d = createDamage();
    d.systems[SYS.tailRotor] = 2;
    const h = createFlyingHeli(0, 0, 0, 100);
    for (let i = 0; i < 60; i++) applyDamage(d, h, i * DT, DT);
    expect(h.heading).toBeGreaterThan(1);
  });

  it('a leaking tank loses fuel', () => {
    const d = createDamage();
    d.systems[SYS.fwdFuel] = 1;
    const h = createFlyingHeli(0, 0, 0, 100);
    const before = h.fuel[0];
    for (let i = 0; i < 600; i++) applyDamage(d, h, i * DT, DT);
    expect(h.fuel[0]).toBeLessThan(before - 5);
  });

  it('enemy fire never hits the craft from inside it', () => {
    const { h } = setup([], 60);
    expect(heliCentre(h)[1]).toBeCloseTo(h.y + 2);
  });
});

describe('missile launch warning', () => {
  it('calls the launch on the radio with a clock bearing and range', () => {
    const world: World = { ...generateWorld(1986), hills: [], grid: new Map() };
    const c = createCombat(world, 7);
    c.units = [{ id: 0, kind: 'sa9', x: 2000, y: 0, z: 0, heading: 0, hp: 6, alive: true, enemy: true, group: 0 }];
    c.los = [true];
    c.threats = createThreatStates(c.units);
    const h = createFlyingHeli(0, 0, 0, 80, 100);
    for (let t = 0; t < 30 && c.enemyMissiles.length === 0; t += DT) {
      h.x = 0; h.z = 0; h.agl = 80;
      stepCombat(c, h, world, { firePressed: false, fireHeld: false, nextTarget: false, select: null, look: 0 }, DT);
    }
    expect(c.enemyMissiles.length).toBe(1);
    expect(c.alert).toMatch(/^MISSILE LAUNCH 3 O'CLOCK 2\.0 KM/);
  });
});

describe('night', () => {
  it('enemy eyes reach well under half as far by night', () => {
    const world: World = { ...generateWorld(1986), hills: [], grid: new Map() };
    const c = createCombat(world, 7);
    const h = createFlyingHeli(0, 0, 0, 80, 60);
    h.agl = 80;
    const day = visualRange(c, h);
    c.night = true;
    expect(visualRange(c, h)).toBeCloseTo(day * 0.4);
    expect(visualRange(c, h)).toBeLessThanOrEqual(1000);
  });
});
