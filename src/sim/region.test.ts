import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { World } from './terrain';
import { createCombat, lineOfSight } from './combat';
import { generateMission } from './mission';
import { REGION, REGIONS, setRegion } from './region';
import { nearStrip } from './scenery';
import { CAMP_CLEARING, forestAt, generateWorld, groundAt, IRRIGATED, solidHeight, terrainHeight, TREE_H } from './terrain';
import { inForest } from './heightfield';
import { threatOf, THREATS, unitName } from './units';

describe('Middle East', () => {
  let world: World;
  let wet: World['rivers'];
  beforeAll(() => {
    setRegion('mideast');
    world = generateWorld(1991, 'rugged');
    wet = world.rivers.filter((r) => !r.dry);
  });
  afterAll(() => setRegion('europe'));

  it('has one river with water and dry wadis', () => {
    expect(wet.length).toBe(1);
    expect(world.rivers.filter((r) => r.dry).length).toBeGreaterThan(0);
  });

  it('grows fields, crops and palms only along the river', () => {
    expect(world.fields.length).toBeGreaterThan(0);
    for (const f of world.fields) expect(nearStrip(wet, f.cx, f.cz, IRRIGATED)).toBe(true);
    const f = world.woods!;
    let palms = 0;
    for (let j = 0; j < f.n; j++) {
      for (let i = 0; i < f.n; i++) {
        if (!f.forest![j * f.n + i]) continue;
        palms++;
        expect(nearStrip(wet, f.x0 + (i + 0.5) * f.cell, f.z0 + (j + 0.5) * f.cell, 500)).toBe(true);
      }
    }
    expect(palms).toBeGreaterThan(100);
  });

  it('fields its own enemy: armour first, one Hind per six groups', () => {
    const c = createCombat(world, 1991);
    expect(c.groups.length).toBe(REGION.themes.length * 2);
    expect(c.groups.filter((g) => g.label === 'ARMOR').length).toBeGreaterThanOrEqual(6);
    expect(c.units.filter((u) => u.kind === 'hind').length).toBeLessThanOrEqual(2);
  });

  it('writes Middle East orders on hot days', () => {
    const c = createCombat(world, 3);
    for (let s = 1; s < 40; s++) {
      const m = generateMission(s, world, c.groups, 3);
      expect(m.region).toBe('MIDDLE EAST');
      expect(m.unit).toBe(REGIONS.mideast.unit);
      expect(m.tempF).toBeGreaterThanOrEqual(70);
      expect(m.tempF).toBeLessThanOrEqual(108);
    }
  });
});

describe('Southeast Asia', () => {
  let world: World;
  beforeAll(() => {
    setRegion('seasia');
    world = generateWorld(1966, 'rugged');
  });
  afterAll(() => setRegion('europe'));

  it('is mostly jungle, with clearings for paddies and villages', () => {
    const f = world.woods!;
    const wooded = f.forest!.reduce((a, b) => a + b, 0) / f.forest!.length;
    expect(wooded).toBeGreaterThan(0.35);
    expect(world.rivers.every((r) => !r.dry)).toBe(true);
    expect(world.fields.length).toBeGreaterThan(0);
    for (const fl of world.fields) {
      expect(nearStrip(world.rivers, fl.cx, fl.cz, IRRIGATED)).toBe(true);
      expect(inForest(f, fl.cx, fl.cz)).toBe(false);
    }
    const houses = world.buildings.filter((b) => b.kind === 'house');
    expect(houses.length).toBeGreaterThan(0);
    for (const b of houses) expect(inForest(f, b.x, b.z)).toBe(false);
  });

  it('fields a light enemy without helicopters', () => {
    const c = createCombat(world, 1966);
    expect(c.units.some((u) => u.kind === 'hind')).toBe(false);
    expect(c.units.some((u) => u.kind === 'tank')).toBe(false);
    expect(c.units.filter((u) => u.kind === 'infantry' || u.kind === 'bunker').length).toBeGreaterThan(20);
  });

  it('aims the 3rd line\'s 57 mm guns by eye, the better lines\' by radar', () => {
    expect(threatOf('s60', 3)?.track).toBe('optical');
    expect(threatOf('s60', 1)?.track).toBe('radar');
    expect(threatOf('zsu', 3)?.track).toBe('optical'); // a towed ZPU-4
  });

  it('is misty or hazy on most real-weather days', () => {
    const c = createCombat(world, 2);
    const skies = Array.from({ length: 200 }, (_, i) => generateMission(i + 1, world, c.groups, 3, { weather: 'real' }).sky);
    expect(skies.filter((s) => s === 'mist' || s === 'haze').length / skies.length).toBeGreaterThan(0.5);
  });
});

describe('Central America', () => {
  let world: World;
  let europe: World;
  beforeAll(() => {
    setRegion('europe');
    europe = generateWorld(1983, 'rugged');
    setRegion('camerica');
    world = generateWorld(1983, 'rugged');
  });
  afterAll(() => setRegion('europe'));
  const high = (w: World) => w.heights!.rise.filter((r) => r > 150).length;

  it('is rougher than Europe on the same seed', () => {
    expect(high(world)).toBeGreaterThan(high(europe) * 1.3);
    // a loop, not Math.max(...): the grid has too many points to spread as arguments
    const top = (a: Float32Array) => a.reduce((m, v) => Math.max(m, v), 0);
    expect(top(world.heights!.rise)).toBeGreaterThan(top(europe.heights!.rise));
  });

  it('keeps its villages and farms out of the forest, farms anywhere in the valleys', () => {
    const f = world.heights!;
    expect(world.fields.length).toBeGreaterThanOrEqual(5);
    expect(world.fields.some((fl) => !nearStrip(world.rivers, fl.cx, fl.cz, IRRIGATED))).toBe(true);
    for (const fl of world.fields) expect(inForest(f, fl.cx, fl.cz)).toBe(false);
    for (const b of world.buildings) expect(inForest(f, b.x, b.z)).toBe(false);
  });

  it('arms its guerrillas with the newer missile', () => {
    expect(threatOf('infantry', 3)?.seeker).toBe('fair');
    expect(threatOf('infantry', 3)!.range).toBeGreaterThan(3500);
    const c = createCombat(world, 1983);
    expect(c.units.some((u) => u.kind === 'tank')).toBe(false);
    expect(c.units.filter((u) => u.kind === 'infantry').length).toBeGreaterThan(20);
  });
});

describe('woods on the CLASSIC look', () => {
  afterAll(() => setRegion('europe'));

  it('grows jungle and highland forest on the flat, clear of villages, fields, rivers and bases', () => {
    for (const [id, seed] of [['seasia', 1966], ['camerica', 1983]] as const) {
      setRegion(id);
      const world = generateWorld(seed, 'classic');
      const f = world.woods!;
      const share = f.forest!.reduce((a, b) => a + b, 0) / f.forest!.length;
      expect(share).toBeGreaterThan(0.25);
      for (let j = 0; j < f.n; j += 3) {
        for (let i = 0; i < f.n; i += 3) {
          if (!f.forest![j * f.n + i]) continue;
          const x = f.x0 + (i + 0.5) * f.cell, z = f.z0 + (j + 0.5) * f.cell;
          expect(terrainHeight(world, x, z)).toBe(0);
          expect(nearStrip(world.rivers, x, z, 70)).toBe(false);
        }
      }
      for (const b of world.buildings) expect(forestAt(world, b.x, b.z)).toBe(false);
      for (const fl of world.fields) expect(forestAt(world, fl.cx, fl.cz)).toBe(false);
      for (const b of world.bases) expect(forestAt(world, b.x, b.z)).toBe(false);
      // the canopy is solid, as on RUGGED
      const k = f.forest!.indexOf(1);
      const g = groundAt(world, f.x0 + ((k % f.n) + 0.5) * f.cell, f.z0 + (Math.floor(k / f.n) + 0.5) * f.cell);
      expect(g.trees).toBe(true);
    }
  });

  it('leaves Europe and the Middle East as plain as before', () => {
    for (const [id, seed] of [['europe', 1986], ['mideast', 1991]] as const) {
      setRegion(id);
      expect(generateWorld(seed, 'classic').woods ?? null).toBeNull();
    }
  });
});

describe('Western Europe', () => {
  it('keeps every river wet and its fields anywhere', () => {
    setRegion('europe');
    const world = generateWorld(1986, 'rugged');
    expect(world.rivers.every((r) => !r.dry)).toBe(true);
    // (fewer on RUGGED, where none may lie across a river's channel)
    expect(world.fields.length).toBeGreaterThan(25);
    expect(threatOf('s60', 3)?.track).toBe('radar');
    expect(threatOf('infantry', 3)?.seeker).toBe('poor');
  });
});

describe('enemy names and equipment by region', () => {
  afterAll(() => setRegion('europe'));

  it('names units as each region fields them', () => {
    setRegion('europe');
    expect(unitName('tank')).toBe('T-74 TANK');
    expect(unitName('zsu')).toBe('ZSU-23-4');
    setRegion('mideast');
    expect(unitName('tank')).toBe('T-62 TANK');
    setRegion('seasia');
    expect(unitName('zsu')).toBe('ZPU-4 14.5MM');
    expect(unitName('bunker')).toBe('LOG BUNKER');
    setRegion('camerica');
    expect(unitName('infantry')).toBe('GUERRILLAS');
    expect(unitName('hind')).toBe('MI-25 HIND');
  });

  it('towed light guns have no radar; the ZSU does', () => {
    setRegion('europe');
    expect(threatOf('zsu', 1)!.track).toBe('radar');
    setRegion('mideast');
    expect(threatOf('zsu', 1)!.track).toBe('radar');
    for (const id of ['seasia', 'camerica'] as const) {
      setRegion(id);
      const t = threatOf('zsu', 1)!;
      expect(t.track).toBe('optical');
      expect(t.range).toBe(THREATS.zsu!.range);
    }
  });

  it('every region names each kind it fields', () => {
    for (const id of Object.keys(REGIONS) as (keyof typeof REGIONS)[]) {
      setRegion(id);
      for (const th of REGION.themes) for (const k of th.kinds) expect(unitName(k).length).toBeGreaterThan(2);
    }
  });
});

describe('camps and trails in the woods', () => {
  afterAll(() => setRegion('europe'));

  for (const [id, seed] of [['seasia', 1966], ['camerica', 1983]] as const) {
    for (const terrain of ['rugged', 'classic'] as const) {
      it(`${id} ${terrain}: camps deep in the woods, each with a trail to a road`, () => {
        setRegion(id);
        const w = generateWorld(seed, terrain);
        const camps = w.camps!;
        expect(camps.length).toBeGreaterThanOrEqual(10);
        expect(w.trails!.length).toBe(camps.length);
        for (const c of camps) {
          // a clearing in the middle, mostly trees round it
          expect(forestAt(w, c.x, c.z)).toBe(false);
          let trees = 0;
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            if (forestAt(w, c.x + Math.sin(a) * 300, c.z - Math.cos(a) * 300)) trees++;
          }
          expect(trees).toBeGreaterThanOrEqual(8);
          // huts round its edge
          expect(w.buildings.filter((b) => !b.friendly && Math.hypot(b.x - c.x, b.z - c.z) < CAMP_CLEARING).length).toBeGreaterThanOrEqual(3);
        }
        for (const t of w.trails!) {
          const [ex, ez] = t.pts[t.pts.length - 1];
          expect(w.roads.some((r) => r.pts.some(([x, z]) => Math.hypot(x - ex, z - ez) < 1))).toBe(true);
        }
      });

      it(`${id} ${terrain}: infantry, bunkers and supplies set up in the camps`, () => {
        setRegion(id);
        const w = generateWorld(seed, terrain);
        for (const s of [1, 7]) {
          const c = createCombat(w, s);
          const hidden = c.groups.filter((g) => ['INFANTRY', 'BUNKERS', 'SUPPLY'].includes(g.label));
          expect(hidden.length).toBeGreaterThan(0);
          for (const g of hidden) expect(w.camps!.some((k) => k.x === g.x && k.z === g.z)).toBe(true);
          // every unit of theirs stands in the clearing, not in the trees
          for (const u of c.units) if (!u.post && !u.air && hidden.some((g) => g.id === u.group)) expect(forestAt(w, u.x, u.z)).toBe(false);
          // the guns stay in the open
          for (const g of c.groups.filter((g) => g.label === 'AIR DEFENSE')) expect(w.camps!.some((k) => k.x === g.x && k.z === g.z)).toBe(false);
        }
      });
    }
  }

  it('Western Europe and the Middle East have no camps', () => {
    for (const [id, seed] of [['europe', 1986], ['mideast', 1991]] as const) {
      setRegion(id);
      const w = generateWorld(seed, 'rugged');
      expect(w.camps ?? []).toEqual([]);
      expect(w.trails ?? []).toEqual([]);
    }
  });
});

describe('the trees block sight and fire', () => {
  afterAll(() => setRegion('europe'));

  for (const terrain of ['rugged', 'classic'] as const) {
    it(`${terrain}: a camp is hidden from low down beyond the trees, seen from above`, () => {
      setRegion('seasia');
      const w = generateWorld(1966, terrain);
      let hidden = 0, seen = 0;
      for (const c of w.camps!) {
        const at: [number, number, number] = [c.x, terrainHeight(w, c.x, c.z) + 1.5, c.z];
        // from right above the clearing, always in sight
        if (lineOfSight(w, [c.x + 40, at[1] + 300, c.z], at)) seen++;
        // skimming the canopy 600 m out, with woods between: hidden
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const x = c.x + Math.sin(a) * 600, z = c.z - Math.cos(a) * 600;
          const mid = [0.4, 0.5, 0.6].every((t) => forestAt(w, c.x + (x - c.x) * t, c.z + (z - c.z) * t));
          // (from higher ground you would look down over the trees)
          if (!mid || forestAt(w, x, z) || Math.abs(terrainHeight(w, x, z) - terrainHeight(w, c.x, c.z)) > 3) continue;
          expect(lineOfSight(w, [x, terrainHeight(w, x, z) + 5, z], at)).toBe(false);
          hidden++;
        }
      }
      expect(seen).toBe(w.camps!.length);
      expect(hidden).toBeGreaterThan(0);
    });
  }

  it('the canopy is solid to shot; open ground is not raised', () => {
    setRegion('seasia');
    const w = generateWorld(1966, 'rugged');
    const c = w.camps![0];
    expect(solidHeight(w, c.x, c.z)).toBe(terrainHeight(w, c.x, c.z));
    const f = w.woods!;
    const k = f.forest!.indexOf(1);
    const x = f.x0 + ((k % f.n) + 0.5) * f.cell, z = f.z0 + (Math.floor(k / f.n) + 0.5) * f.cell;
    expect(solidHeight(w, x, z)).toBe(terrainHeight(w, x, z) + TREE_H);
  });
});
