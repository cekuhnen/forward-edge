import { beforeAll, describe, expect, it } from 'vitest';
import { applyFront } from './front';
import { setRegion } from './region';
import { generateWorld, HALF, SECTOR, type World } from './terrain';
import { placeUnits, zoneCap } from './units';
import {
  applyWar, DUG_IN, MINED_ENEMY, MINED_OURS, enemyRear, enemySide, ensurePlan, frontZones, GARRISON, MASS, MAX_ZONES, MIN_ZONES, newWar, planWar, POCKET_HOLD, settleWar, SPOIL_HIT,
  supplied, ATTACK_ODDS, DUG_IN_BY, TAKE_SHAKEN, UNFLOWN_ATTACK, UNFLOWN_DEEP, warFits, warKm, warNews, WAVE_EVERY, WAVE_SIZE, zoneAt, zoneLayout, ZONE_MAX, type Battle, type War, type ZoneState,
  bridgeName, bridgeStates, cutLinks, linkCut, type BridgeRecord, type RiverLink, acrossCut, cutsOf, WAVE_EACH, PONTOON_OURS, REBUILD_TURNS,
} from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
});

const quiet = (over: Partial<Battle> = {}): Battle => ({ kills: [], losses: [], objectives: [], strength: 70, ...over });
/** n tanks destroyed at a zone's place. */
const tanksAt = (id: number, n: number) => Array.from({ length: n }, () => ({ kind: 'tank' as const, x: zoneLayout(world).zones[id].x, z: zoneLayout(world).zones[id].z }));
/** A new war as it stands after a reset: next turn's plans made and massed. */
const fresh = (): War => {
  const w = newWar(world, 0);
  ensurePlan(world, w);
  return w;
};
const area = (poly: [number, number][]) => Math.abs(poly.reduce((a, [x, z], i) => a + x * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * z, 0)) / 2;

describe('zones', () => {
  it('are the same for a sector every time, 12 to 20 of them, each with its own name', () => {
    const a = zoneLayout(world), b = zoneLayout(generateWorld(1986, 'classic'));
    expect(b.zones.map((z) => [z.name, Math.round(z.x), Math.round(z.z)])).toEqual(a.zones.map((z) => [z.name, Math.round(z.x), Math.round(z.z)]));
    expect(b.key).toBe(a.key);
    expect(a.zones.length).toBeGreaterThanOrEqual(MIN_ZONES);
    expect(a.zones.length).toBeLessThanOrEqual(MAX_ZONES);
    expect(new Set(a.zones.map((z) => z.name)).size).toBe(a.zones.length);
    expect(a.zones.some((z) => z.kind === 'town' || z.kind === 'village')).toBe(true);
    expect(a.zones.some((z) => /^HILL \d+$/.test(z.name))).toBe(true);
  });

  it('cover the sector without overlapping, and neighbours share a border both ways', () => {
    const L = zoneLayout(world);
    expect(L.zones.reduce((a, z) => a + area(z.poly), 0)).toBeCloseTo(SECTOR * SECTOR, -3);
    // each sample point is in the cell of the nearest place, and in no other
    const insideOf = (poly: [number, number][], x: number, z: number) => {
      let sign = 0;
      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
        const c = (bx - ax) * (z - az) - (bz - az) * (x - ax);
        if (Math.abs(c) < 1e-3) continue;
        if (sign && Math.sign(c) !== sign) return false;
        sign = Math.sign(c);
      }
      return true;
    };
    for (let x = -HALF + 300; x < HALF; x += 1700) {
      for (let z = -HALF + 300; z < HALF; z += 1700) {
        const holders = L.zones.filter((zone) => insideOf(zone.poly, x, z)).map((zone) => zone.id);
        expect(holders).toEqual([zoneAt(L, x, z)]);
      }
    }
    for (const z of L.zones) for (const n of z.neighbours) expect(L.zones[n].neighbours).toContain(z.id);
  });

  it('gives each base a zone of its own, and the enemy HQ the far north', () => {
    const L = zoneLayout(world);
    const forward = world.bases.filter((b) => b.forward);
    expect(L.zones[L.home].kind).toBe('base');
    expect(new Set([L.home, ...L.forward]).size).toBe(1 + forward.length);
    forward.forEach((b, i) => expect(L.zones[L.forward[i]].name).toBe(b.name));
    expect(L.zones[L.hq].z).toBe(Math.min(...L.zones.map((z) => z.z)));
  });
});

describe('the war on the zones', () => {
  it('starts from the old line: ours south of it, the enemy north, the fighting between', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    const own = (i: number) => war.zones[i].owner;
    expect(own(L.home)).toBe('us');
    for (const f of L.forward) expect(own(f)).toBe('us');
    expect(war.zones[L.hq]).toEqual({ owner: 'enemy', us: 0, enemy: ZONE_MAX });
    expect(war.zones.some((z) => z.owner === 'contested')).toBe(true);
    // further north, more of it is ours; old saves come in this way
    const held = (w: War) => w.zones.filter((z) => z.owner === 'us').length;
    expect(held(newWar(world, 5))).toBeGreaterThan(held(war));
    expect(warFits(world, war)).toBe(true);
    expect(warFits(world, undefined)).toBe(false);
    expect(warFits(world, { ...war, key: 'other' })).toBe(false);
    expect(Math.abs(warKm(world, war))).toBeLessThanOrEqual(2.5);
  });

  it('puts the enemy only in zones not ours, as many groups as each zone fields, and loses bases in zones not ours', () => {
    const war = newWar(world, 0);
    applyFront(world, 0, 70);
    applyWar(world, war);
    expect(world.front).toBeUndefined();
    const L = world.war!.layout;
    for (const seed of [1, 2, 3]) {
      const { groups } = placeUnits(world, seed);
      expect(groups.length).toBeGreaterThanOrEqual(2);
      const count = war.zones.map(() => 0);
      for (const g of groups) count[zoneAt(L, g.x, g.z)]++;
      count.forEach((n, i) => expect(n).toBeLessThanOrEqual(zoneCap(war.zones[i])));
      expect(groups.every((g) => enemySide(world, g.x, g.z))).toBe(true);
      // the first groups stand where the fighting is
      expect(new Set(frontZones(world.war!)).has(zoneAt(L, groups[0].x, groups[0].z))).toBe(true);
    }
    expect(enemySide(world, world.home.x, world.home.z)).toBe(false);
    expect(enemySide(world, L.zones[L.hq].x, L.zones[L.hq].z)).toBe(true);
    // a forward base falls with its zone, and comes back with it
    const alpha = world.bases.find((b) => b.forward)!;
    war.zones[L.forward[0]] = { owner: 'contested', us: 4, enemy: 5 };
    applyWar(world, war);
    expect(alpha.friendly).toBe(false);
    war.zones[L.forward[0]] = { owner: 'us', us: GARRISON, enemy: 0 };
    applyWar(world, war);
    expect(alpha.friendly).toBe(true);
    applyWar(world, null);
    applyFront(world, null);
  });

  it('kills in a contested zone take it; losses there give it up', () => {
    const war = newWar(world, 0);
    const fight = war.zones.findIndex((z) => z.owner === 'contested');
    const name = zoneLayout(world).zones[fight].name;
    // six tanks: 18 points, 2.25 strength off 4; our 4 is more than 1.5 times their 1.75
    const s = settleWar(world, war, quiet({ kills: tanksAt(fight, 6) }));
    expect(war.zones[fight].owner).toBe('us');
    expect(s.taken).toContain(name);
    // the zones next door move up to hold it: a 7 next door keeps the enemy's 7 from taking it straight back
    const neighbours = zoneLayout(world).zones[fight].neighbours.filter((n) => war.zones[n].owner === 'us');
    if (neighbours.length) expect(war.zones[fight].us).toBe(GARRISON);
    settleWar(world, war, quiet());
    expect(war.zones[fight].owner).toBe('us');
    const other = newWar(world, 0);
    const z = zoneLayout(world).zones[fight];
    settleWar(world, other, quiet({ losses: [{ loss: 'wingman', x: z.x, z: z.z }] }));
    expect(other.zones[fight].owner).toBe('enemy');
  });

  it('our zones take a weakened enemy zone next door, or contest it', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    const target = L.zones.find((z) => war.zones[z.id].owner === 'enemy' && z.id !== L.hq && z.neighbours.some((n) => war.zones[n].owner === 'us'))!;
    // one tank: 3 of the 8 points a strength is: nowhere near enough to move
    const calm = newWar(world, 0);
    settleWar(world, calm, quiet({ kills: tanksAt(target.id, 1) }));
    expect(calm.zones[target.id].owner).toBe('enemy');
    // four: 12 points, 7 - 1.5 = 5.5, our 7 is 1.27 times that: contested
    const a = settleWar(world, war, quiet({ kills: tanksAt(target.id, 4) }));
    expect(war.zones[target.id].owner).toBe('contested');
    expect(a.contested).toContain(target.name);
    // one tank and the primary destroyed there: 7 - 0.4 - 3 = 3.6, and 7 is more than 1.5 times that
    const b = newWar(world, 0);
    settleWar(world, b, quiet({ kills: tanksAt(target.id, 1), objectives: [{ x: target.x, z: target.z, done: true, primary: true }] }));
    expect(b.zones[target.id].owner).toBe('us');
  });

  it('a stronger enemy contests our zones, and takes them when half as strong again', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    const ours = L.zones.find((z) => z.id !== L.home && war.zones[z.id].owner === 'us' && z.neighbours.some((n) => war.zones[n].owner === 'enemy'))!;
    // 8 against our 7 is not enough; 9 is 1.29 times it: contested
    for (const n of ours.neighbours) if (war.zones[n].owner === 'enemy') war.zones[n].enemy = 8;
    const calm = structuredClone(war);
    settleWar(world, calm, quiet({ strength: 80 }));
    expect(calm.zones[ours.id].owner).toBe('us');
    for (const n of ours.neighbours) if (war.zones[n].owner === 'enemy') war.zones[n].enemy = 9;
    settleWar(world, war, quiet());
    expect(war.zones[ours.id].owner).toBe('contested');
    const w2 = newWar(world, 0);
    for (const n of ours.neighbours) if (w2.zones[n].owner === 'enemy') w2.zones[n].enemy = 8;
    w2.zones[ours.id].us = 5;
    const s = settleWar(world, w2, quiet());
    expect(w2.zones[ours.id].owner).toBe('enemy');
    if (ours.kind !== 'base') expect(s.lost).toContain(ours.name);
  });

  it('regrows quiet zones: ours to the garrison, the enemy to a tenth of its strength, its HQ never less', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    const deep = L.zones.find((z) => z.id !== L.hq && war.zones[z.id].owner === 'enemy' && z.neighbours.every((n) => war.zones[n].owner === 'enemy'))!;
    // behind our lines: no enemy next door to push into it
    const ours = L.zones.find((z) => war.zones[z.id].owner === 'us' && z.neighbours.every((n) => war.zones[n].owner === 'us'))!;
    war.zones[deep.id].enemy = 5;
    war.zones[ours.id].us = 6;
    settleWar(world, war, quiet({ strength: 70 }));
    expect(war.zones[deep.id].enemy).toBe(6);
    expect(war.zones[ours.id].us).toBe(GARRISON);
    // a weakened enemy cannot hold its zones as they were
    settleWar(world, war, quiet({ strength: 30 }));
    expect(war.zones[deep.id].enemy).toBe(5);
    expect(war.zones[L.hq].enemy).toBe(ZONE_MAX);
  });

  it('wins the region when the enemy HQ falls, and starts again', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    // the HQ alone left against us
    war.zones.forEach((z, i) => i !== L.hq && Object.assign(z, { owner: 'us', us: GARRISON, enemy: 0 }));
    war.zones[L.hq].enemy = 3;
    const s = settleWar(world, war, quiet({ kills: tanksAt(L.hq, 3) }));
    expect(s.won).toBe(true);
    expect(war.zones).toEqual(fresh().zones);
    expect(warNews(s)[0]).toMatch(/region is won/);
  });

  it('collapses the front when both forward bases fall: back to the start', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 3);
    for (const f of L.forward) {
      war.zones[f] = { owner: 'us', us: 1, enemy: 0 };
      for (const n of L.zones[f].neighbours) if (n !== L.home) war.zones[n] = { owner: 'enemy', us: 0, enemy: 9 };
    }
    const s = settleWar(world, war, quiet());
    expect(s.collapsed).toBe(true);
    expect(s.basesLost.length).toBe(2);
    expect(war.collapsed).toBe(1);
    expect(war.zones).toEqual(fresh().zones);
    expect(warNews(s).join(' ')).toMatch(/collapsed/);
  });

  it('does not collapse while the bases are only under attack', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    for (const f of L.forward) {
      war.zones[f] = { owner: 'us', us: 6, enemy: 0 };
      for (const n of L.zones[f].neighbours) if (n !== L.home && war.zones[n].owner !== 'us') war.zones[n] = { owner: 'enemy', us: 0, enemy: 8 };
    }
    const s = settleWar(world, war, quiet());
    expect(s.basesAttacked.length).toBe(2);
    expect(s.collapsed).toBe(false);
    expect(warNews(s).join(' ')).toMatch(/under attack/);
  });

  it('tells what happened in a few lines', () => {
    expect(warNews({ taken: ['ALTDORF', 'HILL 412'], lost: [], contested: ['CROSSROADS'], basesLost: [], basesAttacked: ['FORWARD BASE BRAVO'], basesRetaken: [], won: false, collapsed: false }))
      .toEqual(['We have taken {green:ALTDORF and HILL 412}.', '{blue:CROSSROADS} is contested.', '{red:FORWARD BASE BRAVO} is under attack: no landing there.']);
    expect(warNews({ taken: [], lost: [], contested: [], basesLost: [], basesAttacked: [], basesRetaken: [], won: false, collapsed: false })[0]).toMatch(/held/);
  });
});

describe('the war turn', () => {
  /** Every zone one side's at `n`, but home ours, and the forward bases contested (so the front does not collapse). */
  const board = (owner: 'us' | 'enemy', n: number): War => {
    const L = zoneLayout(world);
    const zones: ZoneState[] = L.zones.map(() => (owner === 'us' ? { owner, us: n, enemy: 0 } : { owner, us: 0, enemy: n }));
    zones[L.home] = { owner: 'us', us: n, enemy: 0 };
    if (owner === 'enemy') for (const f of L.forward) zones[f] = { owner: 'contested', us: n, enemy: n };
    return { key: L.key, zones };
  };

  it('feeds zones linked to their rear: ours to home, the enemy\'s to the north edge', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    const us = supplied(L, war.zones, 'us'), them = supplied(L, war.zones, 'enemy');
    war.zones.forEach((z, i) => {
      if (z.owner === 'us') expect(us[i]).toBe(true);
      if (z.owner === 'enemy') expect(them[i]).toBe(true);
    });
    expect(enemyRear(L)).toContain(L.hq);
    // a zone of ours with only the enemy round it is cut off
    const deep = L.zones.find((z) => z.id !== L.home && !z.neighbours.includes(L.home))!;
    const cut = board('enemy', 1);
    cut.zones[deep.id] = { owner: 'us', us: 3, enemy: 0 };
    expect(supplied(L, cut.zones, 'us')[deep.id]).toBe(false);
  });

  it('a pocket loses 1 a turn and gives up at 0, on either side', () => {
    const L = zoneLayout(world);
    // ours: one zone among the enemy's, as strong as they are, so nobody attacks
    const deep = L.zones.find((z) => z.id !== L.home && z.id !== L.hq && !L.forward.includes(z.id) && ![L.home, ...L.forward].some((n) => z.neighbours.includes(n)))!;
    const war = board('enemy', 2);
    war.zones[deep.id] = { owner: 'us', us: 2, enemy: 0 };
    // (after supply, before next turn's massing)
    const a = settleWar(world, war, quiet({ strength: 20 }));
    expect(a.frames.supply[deep.id].us).toBe(1);
    expect(a.cut).toContainEqual({ name: deep.name, side: 'us' });
    const last = board('enemy', 1);
    last.zones[deep.id] = { owner: 'us', us: 1, enemy: 0 };
    const b = settleWar(world, last, quiet({ strength: 10 }));
    expect(b.frames.supply[deep.id]).toEqual({ owner: 'enemy', us: 0, enemy: POCKET_HOLD });
    expect(b.surrendered).toContainEqual({ name: deep.name, side: 'us' });
    // the enemy's: one zone away from the north edge among ours
    const rear = new Set(enemyRear(L));
    const pocket = L.zones.find((z) => !rear.has(z.id) && z.id !== L.hq && z.id !== L.home && !z.neighbours.some((n) => rear.has(n)))!;
    const ours = board('us', 1);
    ours.zones[L.hq] = { owner: 'enemy', us: 0, enemy: ZONE_MAX };
    ours.zones[pocket.id] = { owner: 'enemy', us: 0, enemy: 1 };
    const c = settleWar(world, ours, quiet({ strength: 10 }));
    expect(c.surrendered).toContainEqual({ name: pocket.name, side: 'enemy' });
    expect(ours.zones[pocket.id]).toEqual({ owner: 'us', us: POCKET_HOLD, enemy: 0 });
    expect(warNews(c).join(' ')).toMatch(/given up/);
  });

  /** Our zones at 7 (the contested ones ours too), the enemy's at 6, one of them at 8 next to one of ours. */
  const massed = () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    war.zones.forEach((z, i) => {
      if (z.owner === 'contested') war.zones[i] = { owner: 'us', us: GARRISON, enemy: 0 };
      else if (z.owner === 'enemy' && i !== L.hq) z.enemy = 6;
    });
    const from = L.zones.find((z) => z.id !== L.hq && war.zones[z.id].owner === 'enemy'
      && z.neighbours.some((n) => n !== L.home && war.zones[n].owner === 'us' && !L.forward.includes(n)))!;
    war.zones[from.id].enemy = 8;
    const plan = ensurePlan(world, war);
    return { L, war, from, plan };
  };

  it('the enemy masses where its odds are best; ignored, its attack goes in', () => {
    const { L, war, from, plan } = massed();
    expect(plan.enemy?.from).toBe(from.id);
    expect(war.zones[from.id].enemy).toBe(8 + MASS);
    expect(planWar(L, war.zones).enemy?.from).toBe(from.id);
    const to = plan.enemy!.to;
    const s = settleWar(world, war, quiet());
    // 10 against 7: contested
    expect(war.zones[to].owner).toBe('contested');
    expect(s.moves).toContainEqual({ side: 'enemy', from: from.id, to, result: 'contested', planned: true });
    expect(s.spoiled).toBeNull();
    // and HQ masses too: one of ours 2 stronger, going in
    expect(s.moves.some((m) => m.side === 'us' && m.planned)).toBe(true);
  });

  it('a strike that hits the massing zone hard enough breaks the attack up', () => {
    const { L, war, from, plan } = massed();
    const to = plan.enemy!.to;
    // one tank is not enough to call it off
    const weak = structuredClone(war);
    expect(settleWar(world, weak, quiet({ kills: tanksAt(from.id, 1) })).spoiled).toBeNull();
    // the primary there is
    const s = settleWar(world, war, quiet({ objectives: [{ x: from.x, z: from.z, done: true, primary: true }] }));
    expect(SPOIL_HIT).toBeLessThanOrEqual(2);
    expect(s.spoiled).toBe(L.zones[to].name);
    expect(war.zones[to].owner).toBe('us');
    expect(s.moves).toContainEqual({ side: 'enemy', from: from.id, to, result: 'held', planned: true });
    expect(warNews(s).join(' ')).toMatch(/broken up/);
  });

  it('supply trucks destroyed starve the enemy\'s zones, the front first', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    war.plan = { enemy: null, ours: null };
    war.zones.forEach((z, i) => z.owner === 'enemy' && i !== L.hq && (z.enemy = 5));
    const fed = structuredClone(war), starved = structuredClone(war);
    const hq = L.zones[L.hq];
    settleWar(world, fed, quiet({ kills: [{ kind: 'tank', x: hq.x, z: hq.z }] }));
    const s = settleWar(world, starved, quiet({ kills: [{ kind: 'tank', x: hq.x, z: hq.z }, { kind: 'truck', x: hq.x, z: hq.z }, { kind: 'truck', x: hq.x, z: hq.z }] }));
    expect(s.interdicted).toBe(2);
    const sum = (w: War) => w.zones.reduce((a, z, i) => a + (i === L.hq ? 0 : z.enemy), 0);
    // the plans made at the end mass the same either way
    expect(sum(fed) - sum(starved)).toBeCloseTo(2, 5);
    expect(warNews(s).join(' ')).toMatch(/no supply/);
  });

  it('their HQ alone is under siege: it loses 1 a turn and falls', () => {
    const L = zoneLayout(world);
    const war = newWar(world, 0);
    war.zones.forEach((z, i) => i !== L.hq && Object.assign(z, { owner: 'us', us: 1, enemy: 0 }));
    war.zones[L.hq].enemy = 3;
    war.plan = { enemy: null, ours: null };
    const a = settleWar(world, war, quiet());
    expect(war.zones[L.hq].enemy).toBe(2);
    expect(a.cut).toContainEqual({ name: L.zones[L.hq].name, side: 'enemy' });
    // too weak round it to attack: it gives up on its own
    war.zones.forEach((z, i) => i !== L.hq && Object.assign(z, { owner: 'us', us: 1, enemy: 0 }));
    war.zones[L.hq].enemy = 1;
    war.plan = { enemy: null, ours: null };
    const b = settleWar(world, war, quiet());
    expect(b.won).toBe(true);
    expect(b.surrendered).toContainEqual({ name: L.zones[L.hq].name, side: 'enemy' });
    // contested, the same
    const fight = newWar(world, 0);
    fight.zones.forEach((z, i) => i !== L.hq && Object.assign(z, { owner: 'us', us: 1, enemy: 0 }));
    fight.zones[L.hq] = { owner: 'contested', us: 10, enemy: 10 };
    fight.plan = { enemy: null, ours: null };
    expect(settleWar(world, fight, quiet()).frames.supply[L.hq]).toEqual({ owner: 'contested', us: 10, enemy: 9 });
    // not while they hold anything else
    const held = newWar(world, 0);
    const hq = held.zones[L.hq].enemy;
    settleWar(world, held, quiet());
    expect(held.zones[L.hq].enemy).toBe(hq);
  });

  it('keeps each step of the turn for the war map, and the plans for the next', () => {
    const { war } = massed();
    const before = structuredClone(war.zones);
    const s = settleWar(world, war, quiet());
    expect(s.frames.start).toEqual(before);
    expect(s.frames.plans).toEqual(war.zones);
    expect(s.plan).toEqual(war.plan);
    expect(s.frames.attacks).not.toEqual(s.frames.mission);
    // a war made before plans existed gets them on first use, massed once
    const old = newWar(world, 0);
    const p = ensurePlan(world, old);
    expect(ensurePlan(world, old)).toBe(p);
    if (p.enemy) expect(old.zones[p.enemy.from].enemy).toBe(Math.min(ZONE_MAX, newWar(world, 0).zones[p.enemy.from].enemy + MASS));
  });
});

describe('fresh enemy formations', () => {
  it('come up on a clock by line: 1st line soonest and strongest', () => {
    expect(WAVE_EVERY[1]).toBeLessThan(WAVE_EVERY[3]);
    expect(WAVE_SIZE[1]).toBeGreaterThan(WAVE_SIZE[3]);
    const a = fresh(), b = fresh();
    const s1 = settleWar(world, a, quiet({ line: 1 }));
    expect(s1.wave.strength).toBe(0);
    expect(s1.nextWave).toBe(1);
    expect(warNews(s1).join(' ')).toMatch(/more of them/);
    // the same war a turn on, with the wave due and without it
    Object.assign(b, structuredClone(a));
    b.turn = 2;
    const s2 = settleWar(world, a, quiet({ line: 1 }));
    const t2 = settleWar(world, b, quiet({ line: 1 }));
    expect(t2.wave.strength).toBe(0);
    expect(s2.wave.strength).toBe(WAVE_SIZE[1]);
    // (compared before next turn's massing, which a zone at the most can't take)
    const sum = (zs: ZoneState[]) => zs.reduce((n, z) => n + z.enemy, 0);
    expect(sum(s2.frames.supply) - sum(t2.frames.supply)).toBeCloseTo(WAVE_SIZE[1]);
    expect(s2.nextWave).toBe(WAVE_EVERY[1]);
    expect(warNews(s2).join(' ')).toMatch(/Fresh enemy formations/);
    // 3rd line: nothing yet after two turns
    const c = fresh();
    settleWar(world, c, quiet({ line: 3 }));
    expect(settleWar(world, c, quiet({ line: 3 })).wave.strength).toBe(0);
  });

  it('go to the front first, and none come up when we hold their whole rear edge', () => {
    const L = zoneLayout(world);
    const a = fresh();
    a.turn = WAVE_EVERY[1] - 1;
    const s = settleWar(world, a, quiet({ line: 1 }));
    const rear = new Set(enemyRear(L));
    const reached = L.zones.filter((z) => s.wave.zones.includes(z.name));
    expect(reached.length).toBeGreaterThan(0);
    expect(reached.every((z) => !rear.has(z.id) || z.neighbours.some((n) => a.zones[n].owner !== 'enemy'))).toBe(true);
    const cut = fresh();
    for (const i of rear) if (i !== L.hq) Object.assign(cut.zones[i], { owner: 'us', us: GARRISON, enemy: 0 });
    if (rear.has(L.hq)) Object.assign(cut.zones[L.hq], { owner: 'us', us: GARRISON, enemy: 0 });
    cut.turn = WAVE_EVERY[1] - 1;
    expect(settleWar(world, cut, quiet({ line: 1 })).wave.strength).toBe(0);
  });
});

describe('missions not flown, troops on their own, a sector lost', () => {
  it('our attack not flown goes in without air cover: its zone loses strength, and it is told', () => {
    const a = fresh(), b = fresh();
    const plan = a.plan!.ours!;
    const flown = settleWar(world, b, quiet());
    const s = settleWar(world, a, quiet({ unflown: [{ kind: 'attack', zone: plan.to }] }));
    expect(s.frames.mission[plan.from].us).toBeCloseTo(flown.frames.mission[plan.from].us - UNFLOWN_ATTACK);
    // half of what it massed, not all of it: passing on an attack for a good reason costs less
    expect(UNFLOWN_ATTACK).toBe(MASS / 2);
    expect(s.elsewhere.map((e) => e.kind)).toEqual(['attack']);
    expect(s.elsewhere[0].name).toBe(zoneLayout(world).zones[plan.to].name);
    expect(warNews(s).join(' ')).toMatch(/Without air cover/);
  });

  it('their attack not spoiled is told; their supply not cut grows its zone', () => {
    const L = zoneLayout(world);
    const a = fresh(), b = fresh();
    expect(settleWar(world, fresh(), quiet({ unflown: [{ kind: 'spoil', zone: 0 }] })).elsewhere.map((e) => e.kind)).toEqual(['spoil']);
    // a fed enemy zone behind the front, quiet this turn
    const fed = supplied(L, a.zones, 'enemy');
    const deep = L.zones.find((z) => a.zones[z.id].owner === 'enemy' && fed[z.id] && a.zones[z.id].enemy < ZONE_MAX - 1 && z.id !== a.plan?.enemy?.from)!;
    const with_ = settleWar(world, a, quiet({ unflown: [{ kind: 'deep', zone: deep.id }] }));
    const without = settleWar(world, b, quiet());
    expect(with_.frames.supply[deep.id].enemy).toBeCloseTo(without.frames.supply[deep.id].enemy + UNFLOWN_DEEP);
    expect(with_.elsewhere).toEqual([{ kind: 'deep', name: deep.name, result: 'supplied' }]);
    // kills there this flight: no supply bonus (they were hit, not left alone)
    const c = fresh();
    expect(settleWar(world, c, quiet({ unflown: [{ kind: 'deep', zone: deep.id }], kills: tanksAt(deep.id, 1) })).elsewhere).toEqual([]);
  });

  it('troops who lost men with no help from the air give way sooner', () => {
    expect(TAKE_SHAKEN).toBeLessThan(1.5);
    const L = zoneLayout(world);
    const setUp = () => {
      const w = fresh();
      w.plan = { enemy: null, ours: null };
      // a zone of ours (not home, not a base) with an enemy zone next door, its other neighbours quiet
      const ours = L.zones.find((z) => z.id !== L.home && !L.forward.includes(z.id) && z.id !== L.hq && z.neighbours.some((n) => n !== L.hq && n !== L.home && !L.forward.includes(n)))!;
      const them = ours.neighbours.find((n) => n !== L.hq && n !== L.home && !L.forward.includes(n))!;
      for (const n of ours.neighbours) if (n !== L.home) Object.assign(w.zones[n], { owner: 'us', us: 1, enemy: 0 });
      Object.assign(w.zones[them], { owner: 'enemy', us: 0, enemy: 7 });
      Object.assign(w.zones[ours.id], { owner: 'us', us: 5.5, enemy: 0 });
      return { w, ours };
    };
    // they lose half a strength: 5 left against 7, 1.4 times: shaken, they give it up
    const a = setUp();
    const s = settleWar(world, a.w, quiet({ troops: [{ zone: a.ours.id, change: -0.5 }] }));
    expect(s.shaken).toEqual([a.ours.name]);
    expect(s.lost).toContain(a.ours.name);
    // the same with a truck of theirs destroyed in the zone: not alone, only contested
    const b = setUp();
    const t = settleWar(world, b.w, quiet({ troops: [{ zone: b.ours.id, change: -0.5 }], kills: [{ kind: 'truck', x: b.ours.x, z: b.ours.z }] }));
    expect(t.shaken).toEqual([]);
    expect(t.contested).toContain(b.ours.name);
  });

  it('a second collapse loses the sector', () => {
    const L = zoneLayout(world);
    const lost = () => {
      const w = fresh();
      w.zones.forEach((z, i) => i !== L.home && Object.assign(z, { owner: 'enemy', us: 0, enemy: 7 }));
      return w;
    };
    const first = lost();
    const s1 = settleWar(world, first, quiet());
    expect(s1.collapsed).toBe(true);
    expect(s1.regionLost).toBe(false);
    expect(first.collapsed).toBe(1);
    expect(warNews(s1).join(' ')).toMatch(/Once more/);
    const second = lost();
    second.collapsed = 1;
    const s2 = settleWar(world, second, quiet());
    expect(s2.regionLost).toBe(true);
    expect(second.collapsed).toBe(0);
    expect(warNews(s2).join(' ')).toMatch(/sector is lost/);
  });
});

describe('the enemy line runs the enemy war', () => {
  const L = () => zoneLayout(world);

  it('1st line plans a second attack from another zone; 2nd line one; 3rd only at good odds', () => {
    const zs = newWar(world, 0).zones;
    const one = planWar(L(), zs, 1);
    expect(one.enemy).not.toBeNull();
    expect(one.second).toBeTruthy();
    expect(one.second!.from).not.toBe(one.enemy!.from);
    expect(one.second!.to).not.toBe(one.enemy!.to);
    expect(planWar(L(), zs, 2).second).toBeUndefined();
    expect(planWar(L(), zs, 2).enemy).toEqual(planWar(L(), zs).enemy);
    // a beaten-down enemy: the 3rd line won't attack at all, the 2nd still does
    const weak = zs.map((z) => (z.owner === 'enemy' ? { ...z, enemy: 3 } : z.owner === 'contested' ? { ...z, enemy: 1 } : z));
    expect(ATTACK_ODDS[3]).toBeGreaterThan(1);
    expect(planWar(L(), weak, 3).enemy).toBeNull();
    expect(planWar(L(), weak, 2).enemy).not.toBeNull();
  });

  it('both attacks mass, and the war map names both', () => {
    const w = newWar(world, 0);
    const before = w.zones.map((z) => z.enemy);
    const plan = ensurePlan(world, w, 1);
    for (const t of [plan.enemy!, plan.second!]) expect(w.zones[t.from].enemy).toBe(Math.min(ZONE_MAX, before[t.from] + MASS));
  });

  it('a zone lost last turn is counter-attacked by the 1st and 2nd lines, not the 3rd', () => {
    const zs = newWar(world, 0).zones;
    const plain = planWar(L(), zs, 2);
    // another zone of ours next to the enemy, attackable at odds of 8 to 6 (1.33): not the best target
    const other = L().zones.find((z) => zs[z.id].owner === 'us' && z.id !== L().home && z.id !== plain.enemy!.to
      && z.neighbours.some((n) => zs[n].owner === 'enemy' && n !== L().hq))!;
    const from = other.neighbours.find((n) => zs[n].owner === 'enemy' && n !== L().hq)!;
    zs[other.id].us = 6;
    for (const n of other.neighbours) if (zs[n].owner === 'enemy') zs[n].enemy = Math.min(zs[n].enemy, 6);
    zs[from].enemy = 6;
    expect(planWar(L(), zs, 2).enemy!.to).not.toBe(other.id);
    expect(planWar(L(), zs, 2, [other.id]).enemy!.to).toBe(other.id);
    expect(planWar(L(), zs, 1, [other.id]).enemy!.to).toBe(other.id);
    expect(planWar(L(), zs, 3, [other.id]).enemy?.to).not.toBe(other.id);
  });

  it('remembers what the enemy lost this turn', () => {
    const war = newWar(world, 0);
    const fight = war.zones.findIndex((z) => z.owner === 'contested');
    settleWar(world, war, quiet({ kills: tanksAt(fight, 6), line: 2 }));
    expect(war.zones[fight].owner).toBe('us');
    expect(war.retake).toContain(fight);
  });

  it('a dug-in column holds harder, and quiet zones regrow faster, for a better line', () => {
    expect(DUG_IN_BY[1]).toBeGreaterThan(DUG_IN_BY[3]);
    const Lz = L();
    const target = Lz.zones.find((z) => newWar(world, 0).zones[z.id].owner === 'enemy' && z.id !== Lz.hq)!;
    const dug = (line: 1 | 3) => {
      const w = newWar(world, 0);
      w.plan = { enemy: null, ours: null };
      w.zones[target.id].enemy = 3;
      return settleWar(world, w, quiet({ line, dugIn: [[target.x, target.z]] })).frames.mission[target.id].enemy;
    };
    expect(dug(1) - dug(3)).toBe(DUG_IN_BY[1] - DUG_IN_BY[3]);
    const grow = (line: 1 | 2) => {
      const w = newWar(world, 0);
      w.plan = { enemy: null, ours: null };
      w.zones[target.id].enemy = 3;
      const s = settleWar(world, w, quiet({ line, strength: 90 }));
      return s.frames.supply[target.id].enemy - s.frames.attacks[target.id].enemy;
    };
    expect(grow(1)).toBeGreaterThan(grow(2));
  });

  it('not in Easy flight: no fresh formations, one attack, no counter-attack, the usual dig-in and regrow', () => {
    const Lz = L();
    // the waves: due, but none come, and none are expected
    const a = fresh(), b = fresh();
    a.turn = b.turn = 1;
    expect(settleWar(world, a, quiet({ line: 1 })).wave.strength).toBe(WAVE_SIZE[1]);
    const easy = settleWar(world, b, quiet({ line: 1, easy: true }));
    expect(easy.wave.strength).toBe(0);
    expect(easy.nextWave).toBeNull();
    // next turn's plan: one attack, as with no line at all
    expect(easy.plan.second ?? null).toBeNull();
    expect(easy.plan.enemy).toEqual(planWar(Lz, b.zones, undefined, b.retake, new Set()).enemy);
    // the dug-in column and the regrow go back to the usual
    const target = Lz.zones.find((z) => newWar(world, 0).zones[z.id].owner === 'enemy' && z.id !== Lz.hq)!;
    const settle = (e: boolean) => {
      const w = newWar(world, 0);
      w.plan = { enemy: null, ours: null };
      w.zones[target.id].enemy = 3;
      return settleWar(world, w, quiet({ line: 1, easy: e, dugIn: [[target.x, target.z]], strength: 90 }));
    };
    expect(settle(true).frames.mission[target.id].enemy).toBe(3 + DUG_IN);
    expect(settle(false).frames.mission[target.id].enemy).toBe(3 + DUG_IN_BY[1]);
  });
});


describe('bridges on the war board (PLAN.md 24.1)', () => {
  let rugged: World;
  beforeAll(() => {
    setRegion('europe');
    rugged = generateWorld(1986, 'rugged');
  });

  it('links zones across a wet river, each with the bridges on that river it uses', () => {
    const layout = zoneLayout(rugged);
    const links = layout.rivers!;
    expect(links.length).toBeGreaterThan(3);
    // which river each bridge spans, as the world lists them
    const riverOf = rugged.channels!.list.flatMap((c, ri) => c.bridges.map(() => ri));
    for (const l of links) {
      expect(l.a).toBeLessThan(l.b);
      expect(layout.zones[l.a].neighbours).toContain(l.b);
      expect(rugged.rivers[l.river].dry).toBeFalsy();
      for (const i of l.bridges) expect(riverOf[i]).toBe(l.river);
    }
    // most bridges serve a link, and some links have none (a river no road crosses: fordable)
    const used = new Set(links.flatMap((l) => l.bridges));
    expect(used.size).toBeGreaterThanOrEqual(rugged.bridges!.length - 1);
    expect(links.some((l) => l.bridges.length === 0)).toBe(true);
  });

  it('has no river links on CLASSIC, which has no bridges', () => {
    expect(zoneLayout(world).rivers).toEqual([]);
  });

  it('keeps each bridge standing until the war says otherwise; an old or mismatched save reads as all standing', () => {
    const n = rugged.bridges!.length;
    expect(bridgeStates(rugged, null)).toEqual(Array.from({ length: n }, () => ({ state: 'up' })));
    const saved = bridgeStates(rugged, null);
    saved[1] = { state: 'down' };
    expect(bridgeStates(rugged, { bridges: saved })[1].state).toBe('down');
    expect(bridgeStates(rugged, { bridges: saved.slice(1) }).every((b) => b.state === 'up')).toBe(true);
    // the war on the world carries them
    const war = { ...newWar(rugged, 0), bridges: saved };
    applyWar(rugged, war);
    expect(rugged.war!.bridges![1].state).toBe('down');
    applyWar(rugged, null);
  });

  it('cuts a river link only when every bridge it uses is down; a pontoon keeps it open; a ford never cuts', () => {
    const link = (bridges: number[]): RiverLink => ({ a: 0, b: 1, river: 0, at: [0, 0], bridges });
    const up: BridgeRecord = { state: 'up' }, down: BridgeRecord = { state: 'down' }, pontoon: BridgeRecord = { state: 'pontoon', turns: 1 };
    expect(linkCut(link([0, 1]), [down, up])).toBe(false);
    expect(linkCut(link([0, 1]), [down, down])).toBe(true);
    expect(linkCut(link([0, 1]), [down, pontoon])).toBe(false);
    expect(linkCut(link([]), [down, down])).toBe(false);
    // on the map: the links of a dropped bridge, and no others
    const layout = zoneLayout(rugged);
    const target = layout.rivers!.find((l) => l.bridges.length === 1)!;
    const states = bridgeStates(rugged, null);
    states[target.bridges[0]] = down;
    const cut = cutLinks({ layout, bridges: states });
    expect(cut).toContain(target);
    for (const l of cut) expect(l.bridges.every((i) => states[i].state === 'down')).toBe(true);
  });

  it('names a bridge by its zone', () => {
    const layout = zoneLayout(rugged);
    for (let i = 0; i < rugged.bridges!.length; i++) expect(bridgeName(rugged, layout, i)).toMatch(/^THE (BRIDGE NEAR [A-Z0-9 ]+|[A-Z ]+ BRIDGE)$/);
  });
});

describe('a cut river in the war turn (PLAN.md 24.3)', () => {
  let rugged: World;
  beforeAll(() => {
    setRegion('europe');
    rugged = generateWorld(1986, 'rugged');
  });
  /** This map's zones, as the tests below know them: ALPHA and BERGHEIM over one bridge (3), HOHENFELD reached over bridges 0, 2 and 3 only. */
  const ALPHA = 1, BERGHEIM = 4, HOHENFELD = 7;
  const down = (...ids: number[]) => bridgeStates(rugged, null).map((b, i) => (ids.includes(i) ? { state: 'down' as const } : b));
  /** Every zone ours at `us`, but these. */
  const board = (us: number, theirs: Record<number, number>): ZoneState[] =>
    zoneLayout(rugged).zones.map((z) => (z.id in theirs ? { owner: 'enemy', us: 0, enemy: theirs[z.id] } : { owner: 'us', us, enemy: 0 }));

  it('is the map the tests expect', () => {
    const l = zoneLayout(rugged);
    expect([l.zones[ALPHA].name, l.zones[BERGHEIM].name, l.zones[HOHENFELD].name]).toEqual(['FORWARD BASE ALPHA', 'BERGHEIM', 'HOHENFELD']);
    expect(l.rivers!.find((k) => k.a === ALPHA && k.b === BERGHEIM)?.bridges).toEqual([3]);
  });

  it('closes a border only when its river link is cut, and never inside a zone', () => {
    const cuts = cutsOf(zoneLayout(rugged), down(3));
    expect(acrossCut(cuts, ALPHA, BERGHEIM)).toBe(true);
    expect(acrossCut(cuts, BERGHEIM, ALPHA)).toBe(true);
    // BERGHEIM to HOHENFELD has bridges 0 and 2 still
    expect(acrossCut(cuts, BERGHEIM, HOHENFELD)).toBe(false);
    expect(acrossCut(cuts, ALPHA, ALPHA)).toBe(false);
    expect(cutsOf(zoneLayout(rugged), undefined).size).toBe(0);
  });

  it('lets no supply across, for either side', () => {
    const layout = zoneLayout(rugged);
    // HOHENFELD theirs, its way north only over bridges: down, it is cut off
    const zs = board(7, { 4: 6, 6: 6, 8: 6, 11: 6, 12: 6, 16: 6, 17: 6, 9: 6, [HOHENFELD]: 6 });
    expect(supplied(layout, zs, 'enemy')[HOHENFELD]).toBe(true);
    expect(supplied(layout, zs, 'enemy', [], cutsOf(layout, down(0, 2, 3)))[HOHENFELD]).toBe(false);
    // and ours: BERGHEIM ours, reached from home only through ALPHA and HOHENFELD's bridges
    const ours = board(7, { 6: 6, 12: 6, 17: 6, 9: 6, [HOHENFELD]: 6 });
    expect(supplied(layout, ours, 'us')[BERGHEIM]).toBe(true);
    expect(supplied(layout, ours, 'us', [], cutsOf(layout, down(3)))[BERGHEIM]).toBe(false);
  });

  it('sends an attack across it in at half strength: the zone that would fall holds', () => {
    const turn = (bridges: ReturnType<typeof down>) => {
      const war: War = { ...newWar(rugged, 0), zones: board(7, { [BERGHEIM]: 8, 6: 3, 12: 3, 17: 3 }), plan: { enemy: { from: BERGHEIM, to: ALPHA }, ours: null }, bridges };
      war.zones[ALPHA].us = 5;
      const s = settleWar(rugged, war, quiet());
      return { owner: war.zones[ALPHA].owner, s };
    };
    expect(turn(down()).owner).toBe('enemy');
    const cut = turn(down(3));
    expect(cut.owner).toBe('us');
    expect(cut.s.river).toEqual([{ name: 'FORWARD BASE ALPHA', side: 'enemy' }]);
    expect(cut.s.moves.find((m) => m.side === 'enemy' && m.to === ALPHA)).toMatchObject({ result: 'held', river: true });
    expect(warNews(cut.s).join(' ')).toContain('Their attack across the river at {blue:FORWARD BASE ALPHA} went in at {green:half strength}.');
  });

  it('makes a side plan its attack elsewhere when the odds across are halved', () => {
    const layout = zoneLayout(rugged);
    const zs = board(5, { [BERGHEIM]: 8, 6: 3, 12: 3 });
    // over the bridge: a forward base wins a tie
    expect(planWar(layout, zs).enemy).toEqual({ from: BERGHEIM, to: ALPHA });
    const cut = planWar(layout, zs, undefined, [], cutsOf(layout, down(3))).enemy;
    expect(cut?.to).not.toBe(ALPHA);
  });

  it('holds fresh formations meant for zones behind it a turn, then they come up', () => {
    const war: War = { ...newWar(rugged, 0), zones: board(7, { 4: 6, 6: 6, 8: 6, 11: 6, 12: 6, 16: 6, 17: 6, 9: 6, [HOHENFELD]: 6 }), plan: { enemy: null, ours: null }, bridges: down(0, 2, 3), turn: WAVE_EVERY[1] - 1 };
    const first = settleWar(rugged, war, quiet({ line: 1 }));
    expect(first.wave.held).toBe(WAVE_EACH);
    expect(first.wave.strength).toBe(WAVE_SIZE[1] - WAVE_EACH);
    expect(war.heldWave).toBe(WAVE_EACH);
    expect(warNews(first).join(' ')).toContain('held at the river');
    // next turn, not a wave's: the held ones come up where they can reach
    war.plan = { enemy: null, ours: null };
    const next = settleWar(rugged, war, quiet({ line: 1 }));
    expect(next.wave.strength).toBe(WAVE_EACH);
    expect(next.wave.held).toBeUndefined();
    expect(war.heldWave).toBeUndefined();
  });

  it('names a pocket the river cut off', () => {
    const war: War = { ...newWar(rugged, 0), zones: board(7, { 4: 6, 6: 6, 8: 6, 11: 6, 12: 6, 16: 6, 17: 6, 9: 6, [HOHENFELD]: 6 }), plan: { enemy: null, ours: null }, bridges: down(0, 2, 3) };
    const s = settleWar(rugged, war, quiet());
    expect(s.cut).toContainEqual({ name: 'HOHENFELD', side: 'enemy', river: true });
    expect(warNews(s).join(' ')).toContain('The river cuts {green:HOHENFELD} off from their rear.');
  });
});

describe('engineers (PLAN.md 24.4)', () => {
  let rugged: World;
  beforeAll(() => {
    setRegion('europe');
    rugged = generateWorld(1986, 'rugged');
  });
  // as in the cut river's tests: bridge 3 carries ALPHA-BERGHEIM, BERGHEIM-HOHENFELD (with 0, 2) and BERGHEIM-HILL 852
  const ALPHA = 1, BERGHEIM = 4, HILL_852 = 9;
  const board = (us: number, theirs: Record<number, number>): ZoneState[] =>
    zoneLayout(rugged).zones.map((z) => (z.id in theirs ? { owner: 'enemy', us: 0, enemy: theirs[z.id] } : { owner: 'us', us, enemy: 0 }));
  const states = (over: Record<number, BridgeRecord>) => bridgeStates(rugged, null).map((b, i) => over[i] ?? b);

  it('the enemy blows the bridge behind it as it falls back, a 1st line far more often than a 3rd', () => {
    const blown = (line: 1 | 2 | 3) => {
      let n = 0;
      for (let turn = 0; turn < 40; turn++) {
        const war: War = { ...newWar(rugged, 0), zones: board(7, { [BERGHEIM]: 2, [HILL_852]: 6, 6: 6, 12: 6, 17: 6 }), plan: { enemy: null, ours: null }, turn };
        const s = settleWar(rugged, war, quiet({ line }));
        expect(war.zones[BERGHEIM].owner).toBe('us');
        if (s.engineers.some((e) => e.kind === 'blown')) {
          n++;
          expect(war.bridges![3].state).toBe('down');
          expect(warNews(s).join(' ')).toContain('they blew the bridge at');
        }
      }
      return n / 40;
    };
    const first = blown(1), third = blown(3);
    expect(first).toBeGreaterThan(0.6);
    expect(third).toBeLessThan(0.4);
  });

  it('never blows a bridge for us, and leaves one with nothing of theirs behind it', () => {
    // BERGHEIM falls, but every zone across its rivers is ours
    const war: War = { ...newWar(rugged, 0), zones: board(7, { [BERGHEIM]: 2, 12: 6 }), plan: { enemy: null, ours: null }, turn: 3 };
    const s = settleWar(rugged, war, quiet({ line: 1 }));
    expect(s.engineers.filter((e) => e.kind === 'blown')).toEqual([]);
  });

  it('their engineers bridge a cut river in a turn at 1st line: a warning, then the pontoon opens it', () => {
    const war: War = { ...newWar(rugged, 0), zones: board(7, { [BERGHEIM]: 6, [HILL_852]: 6, 6: 6, 12: 6, 17: 6 }), plan: { enemy: null, ours: null }, bridges: states({ 3: { state: 'down' } }) };
    const first = settleWar(rugged, war, quiet({ line: 1 }));
    expect(first.engineers).toContainEqual({ kind: 'bridging', side: 'enemy', name: 'BERGHEIM' });
    expect(war.bridges![3]).toMatchObject({ state: 'down', laying: { side: 'enemy', left: 1 } });
    war.plan = { enemy: null, ours: null };
    const second = settleWar(rugged, war, quiet({ line: 1 }));
    expect(second.engineers).toContainEqual({ kind: 'pontoon', side: 'enemy', name: 'BERGHEIM' });
    expect(war.bridges![3].state).toBe('pontoon');
    // the river between ALPHA and BERGHEIM is open again
    expect(acrossCut(cutsOf(zoneLayout(rugged), war.bridges), ALPHA, BERGHEIM)).toBe(false);
  });

  it('ours take two turns, and holding both banks we rebuild the span in six', () => {
    const war: War = { ...newWar(rugged, 0), zones: board(7, { 6: 6, 8: 6, 11: 6, 12: 6, 16: 6, 17: 6 }), plan: { enemy: null, ours: null }, bridges: states({ 3: { state: 'down', spans: [0] } }) };
    const kinds: string[][] = [];
    for (let t = 0; t < REBUILD_TURNS; t++) {
      war.plan = { enemy: null, ours: null };
      // the same ground each turn: only the engineers at work
      war.zones = board(7, { 6: 6, 8: 6, 11: 6, 12: 6, 16: 6, 17: 6 });
      kinds.push(settleWar(rugged, war, quiet()).engineers.map((e) => `${e.kind} ${e.side} ${e.name}`));
      if (t === 0) expect(war.bridges![3].laying).toEqual({ side: 'us', left: PONTOON_OURS });
    }
    expect(kinds[0]).toEqual(['bridging us BERGHEIM']);
    expect(kinds[PONTOON_OURS]).toEqual(['pontoon us BERGHEIM']);
    expect(kinds[REBUILD_TURNS - 1]).toEqual(['rebuilt us BERGHEIM']);
    expect(war.bridges![3]).toEqual({ state: 'up' });
  });

  it('stops laying when the side loses its bank', () => {
    const war: War = { ...newWar(rugged, 0), zones: board(7, { [BERGHEIM]: 6, [HILL_852]: 6, 6: 6, 12: 6, 17: 6 }), plan: { enemy: null, ours: null }, bridges: states({ 3: { state: 'down' } }) };
    settleWar(rugged, war, quiet({ line: 3 }));
    expect(war.bridges![3].laying?.side).toBe('enemy');
    // both banks ours now
    war.zones[BERGHEIM] = { owner: 'us', us: 7, enemy: 0 };
    war.zones[HILL_852] = { owner: 'us', us: 7, enemy: 0 };
    war.plan = { enemy: null, ours: null };
    settleWar(rugged, war, quiet({ line: 3 }));
    expect(war.bridges![3].laying?.side).not.toBe('enemy');
  });
});

describe('our minefields in the war turn (PLAN.md 39.4)', () => {
  it('the enemy attacking into a mined zone of ours is slowed: contested without, held with; the news says so', () => {
    const L = zoneLayout(world);
    const base = newWar(world, 0);
    const ours = L.zones.find((z) => z.id !== L.home && base.zones[z.id].owner === 'us' && z.neighbours.some((n) => base.zones[n].owner === 'enemy'))!;
    const from = ours.neighbours.find((n) => base.zones[n].owner === 'enemy')!;
    const make = () => {
      const w = newWar(world, 0);
      // 9 against our 7: contested (see above), their planned attack
      for (const n of ours.neighbours) if (w.zones[n].owner === 'enemy') w.zones[n].enemy = 9;
      w.plan = { enemy: { from, to: ours.id }, ours: null };
      return w;
    };
    const clean = make();
    settleWar(world, clean, quiet());
    expect(clean.zones[ours.id].owner).toBe('contested');
    // 9 x MINED_ENEMY against 7 is short of CONTEST: it holds
    expect((9 * MINED_ENEMY) / 7).toBeLessThan(1.2);
    const mined = make();
    const s = settleWar(world, mined, quiet({ mines: [[ours.x, ours.z]] }));
    expect(mined.zones[ours.id].owner).toBe('us');
    expect(s.mined).toEqual([{ name: ours.name, side: 'enemy' }]);
    expect(s.moves.find((m) => m.side === 'enemy' && m.to === ours.id)?.mined).toBe(true);
    expect(warNews(s)).toContain(`Their attack on {blue:${ours.name}} ran into {green:our minefield}.`);
    // one turn only: the war keeps nothing of it
    expect(JSON.stringify(mined)).not.toContain('mines');
  });

  it('a field in the zone they attack from slows them too; our own attack into one goes in a little weaker', () => {
    const L = zoneLayout(world);
    const base = newWar(world, 0);
    const ours = L.zones.find((z) => z.id !== L.home && base.zones[z.id].owner === 'us' && z.neighbours.some((n) => base.zones[n].owner === 'enemy'))!;
    const w = newWar(world, 0);
    for (const n of ours.neighbours) if (w.zones[n].owner === 'enemy') w.zones[n].enemy = 9;
    const theirs = ours.neighbours.filter((n) => w.zones[n].owner === 'enemy').map((n) => L.zones[n]);
    settleWar(world, w, quiet({ mines: theirs.map((z): [number, number] => [z.x, z.z]) }));
    expect(w.zones[ours.id].owner).toBe('us');
    // ours: four tanks killed there make 7 against 5.5, contested (above); at MINED_OURS, 5.95 against 5.5 falls short
    const target = L.zones.find((z) => base.zones[z.id].owner === 'enemy' && z.id !== L.hq && z.neighbours.some((n) => base.zones[n].owner === 'us'))!;
    expect((7 * MINED_OURS) / 5.5).toBeLessThan(1.2);
    const a = newWar(world, 0);
    settleWar(world, a, quiet({ kills: tanksAt(target.id, 4), mines: [[target.x, target.z]] }));
    expect(a.zones[target.id].owner).toBe('enemy');
  });
});
