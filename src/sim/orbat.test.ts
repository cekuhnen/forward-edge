import { beforeAll, describe, expect, it } from 'vitest';
import { createCombat, damage, killUnit } from './combat';
import { generateMission } from './mission';
import { warOffers } from './offers';
import { evolveOrbat, FORM_PER_TURN, GUNS_MAX, MOVE_MAX, MOVE_MIN, orbatAfter, seedOrbat, WRECKS_MAX, type Orbat } from './orbat';
import { learn, newHabits, type FlightStyle, type Habits } from './learn';
import { rng } from './math';
import { setRegion } from './region';
import { generateWorld, terrainHeight, type World } from './terrain';
import { IN_WAIT, placeUnits, type Unit } from './units';
import { troopsFrom } from '../ui/mapdraw';
import { applyWar, ensurePlan, newWar, settleWar, supplied, zoneAt, zoneLayout, type War } from './war';

const SEED = 11;
const STRENGTH = 70;
const line = { z: 0 } as never;

/** A fresh war in a fresh world, its order of battle seeded and applied. */
function start(world: World, habits?: Habits): War {
  const war = newWar(world, 0);
  ensurePlan(world, war);
  war.habits = habits;
  applyWar(world, war);
  war.orbat = seedOrbat(world, SEED);
  applyWar(world, war);
  return war;
}

/** The group's own units in a battle (not Hinds or posts). */
const groundOf = (units: Unit[], gi: number) => units.filter((u) => u.group === gi && u.enemy && !u.air && !u.post);
const clone = (o: Orbat): Orbat => JSON.parse(JSON.stringify(o));
const r1 = (v: number) => Math.round(v * 10) / 10;

/** A flight's style, as many times as asked. */
function taught(f: Partial<FlightStyle>, times: number, h: Habits = newHabits()): Habits {
  for (let i = 0; i < times; i++) h = learn(h, { far: 0, close: 0, all: 0, cross: null, won: false, ...f });
  return h;
}

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
});

describe('the enemy remembers its groups between missions', () => {
  it('places from the stored order of battle, whatever the seed', () => {
    const war = start(world);
    const a = placeUnits(world, 1), b = placeUnits(world, 999);
    expect(a.groups.map((g) => [g.x, g.z, g.label])).toEqual(b.groups.map((g) => [g.x, g.z, g.label]));
    expect(a.groups.length).toBe(war.orbat!.groups.length);
    war.orbat!.groups.forEach((sg, gi) => {
      expect(groundOf(a.units, gi).map((u) => [u.kind, u.x, u.z])).toEqual(sg.units.map((u) => [u.kind, u.x, u.z]));
    });
    // and the first time, the seed's placement aimed where the plans point
    const L = zoneLayout(world);
    expect(zoneAt(L, a.groups[0].x, a.groups[0].z)).toBe(war.plan!.enemy!.from);
  });

  it('keeps what you destroyed destroyed, the wrecks where they fell', () => {
    const war = start(world);
    const c = createCombat(world, SEED);
    const before = groundOf(c.units, 0).length;
    const dead = groundOf(c.units, 0).slice(0, 2);
    for (const u of dead) killUnit(c, u);
    war.orbat = orbatAfter(c.units, c.groups, war.orbat!);
    applyWar(world, war);
    const next = createCombat(world, SEED + 5);
    expect(groundOf(next.units, 0)).toHaveLength(before - 2);
    expect(next.units.every((u) => u.alive)).toBe(true);
    // the wrecks are scenery in the next battle, burnt out where they were
    expect(next.wrecks!.map((w) => [w.kind, w.x, w.z])).toEqual(dead.map((u) => [u.kind, r1(u.x), r1(u.z)]));
    expect(next.wrecks![0].y).toBeCloseTo(terrainHeight(world, dead[0].x, dead[0].z));
  });

  it('forgets a group wiped out, keeps the ones you missed where they ended up', () => {
    const war = start(world);
    const c = createCombat(world, SEED);
    for (const u of groundOf(c.units, 1)) killUnit(c, u);
    const moved = groundOf(c.units, 2)[0];
    moved.x += 40;
    const after = orbatAfter(c.units, c.groups, war.orbat!);
    expect(after.groups).toHaveLength(war.orbat!.groups.length - 1);
    expect(after.groups.some((g) => g.label === war.orbat!.groups[1].label && g.x === war.orbat!.groups[1].x)).toBe(false);
    expect(after.groups[1].units.some((u) => u.x === r1(moved.x))).toBe(true);
  });

  it('keeps no more than WRECKS_MAX wrecks, the oldest going first', () => {
    const war = start(world);
    let o = war.orbat!;
    for (let flight = 0; flight < 8; flight++) {
      applyWar(world, { ...war, orbat: o });
      const c = createCombat(world, SEED);
      for (const u of c.units.filter((u) => u.enemy && !u.air && !u.post).slice(0, 8)) killUnit(c, u);
      const last = c.units.filter((u) => !u.alive).at(-1)!;
      o = orbatAfter(c.units, c.groups, o);
      expect(o.wrecks.at(-1)!.x).toBe(r1(last.x));
      // refill so there is something to shoot at
      applyWar(world, { ...war, orbat: o });
      evolveOrbat(world, { ...war, orbat: o }, STRENGTH, rng(flight));
    }
    expect(o.wrecks).toHaveLength(WRECKS_MAX);
  });

  it('moves a group that was hit, 600 m to 2 km, in its own zone', () => {
    const war = start(world);
    const c = createCombat(world, SEED);
    killUnit(c, groundOf(c.units, 2)[0]);
    war.orbat = orbatAfter(c.units, c.groups, war.orbat!);
    const was = { ...war.orbat.groups[2] };
    const still = { ...war.orbat.groups[3] };
    applyWar(world, war);
    const news = evolveOrbat(world, war, STRENGTH, rng(3));
    expect(news.moved).toBe(1);
    const now = war.orbat.groups[2];
    const d = Math.hypot(now.x - was.x, now.z - was.z);
    expect(d).toBeGreaterThanOrEqual(MOVE_MIN - 1);
    expect(d).toBeLessThanOrEqual(MOVE_MAX + 1);
    const L = zoneLayout(world);
    expect(zoneAt(L, now.x, now.z)).toBe(zoneAt(L, was.x, was.z));
    // one it missed stays put
    expect([war.orbat.groups[3].x, war.orbat.groups[3].z]).toEqual([still.x, still.z]);
  });

  it('pulls a group out of a zone we took into their ground next door', () => {
    const war = start(world);
    const L = zoneLayout(world);
    const g = war.orbat!.groups[1];
    const zi = zoneAt(L, g.x, g.z);
    war.zones[zi] = { owner: 'us', us: 6, enemy: 0 };
    applyWar(world, war);
    const news = evolveOrbat(world, war, STRENGTH, rng(4));
    expect(news.withdrawn + news.disbanded).toBeGreaterThanOrEqual(1);
    for (const sg of war.orbat!.groups) expect(war.zones[zoneAt(L, sg.x, sg.z)].owner).not.toBe('us');
  });

  it('rebuilds where its zones are linked to the rear: a unit to each hurt group, new groups (two a turn)', () => {
    const war = start(world);
    const L = zoneLayout(world);
    const c = createCombat(world, SEED);
    // hurt one group, wipe out three
    killUnit(c, groundOf(c.units, 0)[0]);
    for (const gi of [3, 4, 5]) for (const u of groundOf(c.units, gi)) killUnit(c, u);
    war.orbat = orbatAfter(c.units, c.groups, war.orbat!);
    const hurt = war.orbat.groups[0];
    const fed = supplied(L, war.zones, 'enemy')[zoneAt(L, hurt.x, hurt.z)];
    const had = hurt.units.length;
    const groups = war.orbat.groups.length;
    applyWar(world, war);
    const news = evolveOrbat(world, war, STRENGTH, rng(5));
    if (fed) expect(war.orbat.groups[0].units.length).toBe(had + 1);
    expect(news.formed).toBeGreaterThanOrEqual(1);
    expect(news.formed).toBeLessThanOrEqual(FORM_PER_TURN + 1);
    expect(war.orbat.groups.length).toBe(groups + news.formed);
    // new groups stand on their ground, in fed zones
    const fedZones = supplied(L, war.zones, 'enemy');
    for (const g of war.orbat.groups.slice(groups)) expect(fedZones[zoneAt(L, g.x, g.z)]).toBe(true);
  });

  it('always has a group where it masses, and two in the field for a mission', () => {
    const war = start(world);
    const L = zoneLayout(world);
    const c = createCombat(world, SEED);
    for (const u of c.units.filter((u) => u.enemy && !u.air && !u.post)) killUnit(c, u);
    war.orbat = orbatAfter(c.units, c.groups, war.orbat!);
    expect(war.orbat.groups).toHaveLength(0);
    applyWar(world, war);
    evolveOrbat(world, war, STRENGTH, rng(6));
    expect(war.orbat.groups.length).toBeGreaterThanOrEqual(2);
    expect(war.orbat.groups.some((g) => zoneAt(L, g.x, g.z) === war.plan!.enemy!.from)).toBe(true);
    applyWar(world, war);
    const groups = placeUnits(world, SEED).groups;
    const m = generateMission(SEED, world, groups, line);
    expect(m.primary).toBeDefined();
    expect(m.secondary).toBeDefined();
  });

  it('starts over with fresh groups when the war is won or collapses', () => {
    const war = start(world);
    // every enemy zone but the HQ ours, the HQ empty: the region falls
    const L = zoneLayout(world);
    war.zones = war.zones.map((_, i) => (i === L.hq ? { owner: 'enemy', us: 0, enemy: 0.1 } : { owner: 'us', us: 8, enemy: 0 }));
    war.plan = undefined;
    applyWar(world, war);
    const s = settleWar(world, war, { kills: [{ kind: 'tank', x: L.zones[L.hq].x, z: L.zones[L.hq].z }], losses: [], objectives: [], strength: 10 });
    expect(s.won).toBe(true);
    expect(war.orbat).toBeUndefined();
  });
});

describe('the enemy learns how you fight', () => {
  it('kills from cover: air defence onto the high ground, and one more Hind', () => {
    setRegion('europe');
    const rugged = generateWorld(1986, 'rugged');
    const plain = start(rugged);
    const hinds = placeUnits(rugged, SEED).units.filter((u) => u.kind === 'hind').length;
    const air = plain.orbat!.groups.filter((g) => g.label === 'AIR DEFENSE');
    const height = (gs: { x: number; z: number }[]) => gs.reduce((a, g) => a + terrainHeight(rugged, g.x, g.z), 0) / gs.length;
    const war = start(rugged, taught({ far: 3, all: 4 }, 2));
    war.orbat = clone(plain.orbat!);
    applyWar(rugged, war);
    expect(rugged.war!.lessons!.ridges).toBe(true);
    const news = evolveOrbat(rugged, war, STRENGTH, rng(7));
    expect(news.high).toBeGreaterThanOrEqual(1);
    const nowAir = war.orbat!.groups.filter((g) => g.label === 'AIR DEFENSE');
    expect(height(nowAir)).toBeGreaterThan(height(air) + 20);
    applyWar(rugged, war);
    expect(placeUnits(rugged, SEED).units.filter((u) => u.kind === 'hind').length).toBe(hinds + 1);
  });

  it('kills with the gun and rockets: ZSUs and S-60s in place of carriers (a few groups)', () => {
    const plain = start(world);
    const war = start(world, taught({ close: 3, all: 3 }, 2));
    war.orbat = clone(plain.orbat!);
    applyWar(world, war);
    const count = (o: Orbat, kinds: string[]) => o.groups.flatMap((g) => g.units).filter((u) => kinds.includes(u.kind)).length;
    const guns = count(war.orbat, ['zsu', 's60']), carriers = count(war.orbat, ['btr', 'bmp']);
    const news = evolveOrbat(world, war, STRENGTH, rng(8));
    expect(news.guns).toBeGreaterThanOrEqual(1);
    expect(news.guns).toBeLessThanOrEqual(GUNS_MAX);
    expect(count(war.orbat, ['zsu', 's60'])).toBe(guns + news.guns);
    expect(count(war.orbat, ['btr', 'bmp'])).toBe(carriers - news.guns);
    // and it stays capped next time
    applyWar(world, war);
    const again = evolveOrbat(world, war, STRENGTH, rng(9));
    expect(war.orbat.groups.filter((g) => g.guns).length).toBeLessThanOrEqual(GUNS_MAX);
    expect(again.guns).toBeLessThanOrEqual(GUNS_MAX - news.guns);
  });

  it('the same way in three times: an ambush waits there, on their side, hidden from the orders and the maps', () => {
    const war = start(world);
    // where the enemy's ground starts, straight out from home
    const L = zoneLayout(world);
    const front = L.zones[war.plan!.ours!.to];
    const at: [number, number] = [front.x, front.z];
    war.habits = taught({ cross: at }, 2);
    expect(learn(war.habits, { far: 0, close: 0, all: 0, cross: [at[0] + 300, at[1] - 200], won: false })).toBeTruthy();
    war.habits = learn(war.habits, { far: 0, close: 0, all: 0, cross: [at[0] + 300, at[1] - 200], won: false });
    applyWar(world, war);
    expect(world.war!.lessons!.ambush).not.toBeNull();
    const news = evolveOrbat(world, war, STRENGTH, rng(10));
    expect(news.ambush).not.toBeNull();
    const amb = war.orbat!.groups.find((g) => g.label === IN_WAIT)!;
    expect(Math.hypot(amb.x - at[0], amb.z - at[1])).toBeLessThan(2000);
    expect(amb.units.map((u) => u.kind).sort()).toEqual(['infantry', 'infantry', 'infantry', 'zsu']);
    // the lesson is spent: it takes three more crossings for another
    applyWar(world, war);
    expect(world.war!.lessons!.ambush).toBeNull();
    // in the battle, but never a target and never on the maps
    const { units, groups } = placeUnits(world, SEED);
    const ai = groups.findIndex((g) => g.label === IN_WAIT);
    expect(units.filter((u) => u.group === ai && !u.post).every((u) => u.ambush)).toBe(true);
    for (let s = 0; s < 20; s++) {
      const m = generateMission(s, world, groups, line);
      expect(m.primary.group).not.toBe(ai);
      expect(m.secondary.group).not.toBe(ai);
    }
    for (const o of warOffers(world, SEED, groups)) if (o.aim.group !== null) expect(groups[o.aim.group].label).not.toBe(IN_WAIT);
    const amid = (t: { x: number; z: number }) => Math.hypot(t.x - amb.x, t.z - amb.z) < 150;
    expect(troopsFrom(units).some(amid)).toBe(false);
  });

  it('a run of successes brings more air defence against you, capped; a run of failures eases off', () => {
    let h = taught({ won: true }, 3);
    expect(h.attention).toBe(1);
    h = taught({ won: true }, 20, h);
    expect(h.attention).toBe(2);
    h = taught({ won: false }, 3, h);
    expect(h.attention).toBe(1);
    h = taught({ won: false }, 20, h);
    expect(h.attention).toBe(-1);

    // more air defence groups formed while it has its eye on you
    const airAfter = (habits: Habits) => {
      const war = start(world, habits);
      const c = createCombat(world, SEED);
      for (const u of c.units.filter((u) => u.enemy && !u.air && !u.post)) killUnit(c, u);
      war.orbat = orbatAfter(c.units, c.groups, war.orbat!);
      for (let t = 0; t < 4; t++) {
        applyWar(world, war);
        evolveOrbat(world, war, STRENGTH, rng(20 + t));
      }
      return war.orbat.groups.filter((g) => g.label === 'AIR DEFENSE').length;
    };
    expect(airAfter(taught({ won: true }, 30))).toBeGreaterThan(airAfter(newHabits()));
    // struggling: an air defence group pulled back (one is kept)
    const war = start(world, taught({ won: false }, 3));
    const before = war.orbat!.groups.filter((g) => g.label === 'AIR DEFENSE').length;
    const news = evolveOrbat(world, war, STRENGTH, rng(30));
    if (before > 1) expect(news.pulledBack).toBe(1);
    expect(war.orbat!.groups.filter((g) => g.label === 'AIR DEFENSE').length).toBeGreaterThanOrEqual(Math.min(1, before));
  });

  it('records the weapon and the range of your kills, not the wingman’s', () => {
    start(world);
    const c = createCombat(world, SEED);
    const [a, b] = groundOf(c.units, 0);
    c.react.shooter = [a.x, 30, a.z + 4000];
    damage(c, a, 'hellfire', 99);
    damage(c, b, 'round', 99, 'wing');
    expect(a.downBy).toBe('hellfire');
    expect(a.downFrom).toBeCloseTo(4000, -1);
    expect(b.downBy).toBeUndefined();
  });
});
