import { beforeAll, describe, expect, it } from 'vitest';
import { applyFront } from './front';
import { setRegion } from './region';
import { generateWorld, HALF, SECTOR, type World } from './terrain';
import { placeUnits, zoneCap } from './units';
import {
  applyWar, enemySide, frontZones, GARRISON, MAX_ZONES, MIN_ZONES, newWar, settleWar, warFits, warKm, warNews, zoneAt, zoneLayout, ZONE_MAX,
  type Battle, type War,
} from './war';

let world: World;
beforeAll(() => {
  setRegion('europe');
  world = generateWorld(1986, 'classic');
});

const quiet = (over: Partial<Battle> = {}): Battle => ({ kills: [], losses: [], objectives: [], strength: 70, ...over });
/** n tanks destroyed at a zone's place. */
const tanksAt = (id: number, n: number) => Array.from({ length: n }, () => ({ kind: 'tank' as const, x: zoneLayout(world).zones[id].x, z: zoneLayout(world).zones[id].z }));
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
    // two tanks: 6 points, 2 strength off 4; our 4 is 1.5 times their 2
    const s = settleWar(world, war, quiet({ kills: tanksAt(fight, 2) }));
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
    // one tank: 7 - 1 = 6 against our 7: not enough to move
    const calm = newWar(world, 0);
    settleWar(world, calm, quiet({ kills: tanksAt(target.id, 1) }));
    expect(calm.zones[target.id].owner).toBe('enemy');
    // two: 7 - 2 = 5, our 7 is 1.4 times that: contested
    const a = settleWar(world, war, quiet({ kills: tanksAt(target.id, 2) }));
    expect(war.zones[target.id].owner).toBe('contested');
    expect(a.contested).toContain(target.name);
    // the primary destroyed there as well: 7 - 1 - 2 = 4, and 7 is more than 1.5 times 4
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
    expect(war.zones).toEqual(newWar(world, 0).zones);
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
    expect(war.zones).toEqual(newWar(world, 0).zones);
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
