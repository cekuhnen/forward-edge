import { afterAll, describe, expect, it } from 'vitest';
import { sectorSeed, setRegion, type RegionId } from './region';
import { generateWorld, type TerrainKind, type World } from './terrain';
import { newWar, settleWar, zoneLayout } from './war';

// A region won moves the war on to the region's next sector: a new map with other town names,
// and a war that works on it like on the first.
const build = (id: RegionId, n: number, terrain: TerrainKind): World => {
  setRegion(id);
  const w = generateWorld(sectorSeed(id, n), terrain);
  w.sector = n;
  return w;
};

describe('new sectors', () => {
  afterAll(() => setRegion('europe'));

  it('keep the first sector as it always was', () => {
    for (const id of ['europe', 'mideast', 'seasia', 'camerica'] as RegionId[]) expect(sectorSeed(id, 0)).toBe({ europe: 1986, mideast: 1991, seasia: 1966, camerica: 1983 }[id]);
  });

  for (const terrain of ['classic', 'rugged'] as TerrainKind[]) {
    for (const id of ['europe', 'mideast', 'seasia', 'camerica'] as RegionId[]) {
      it(`give ${id} (${terrain}) new ground, new towns and a working war`, () => {
        const first = zoneLayout(build(id, 0, terrain));
        const towns = (l: typeof first) => l.zones.filter((z) => z.kind === 'town' || z.kind === 'village').map((z) => z.name);
        for (let n = 1; n <= 3; n++) {
          const world = build(id, n, terrain);
          const layout = zoneLayout(world);
          expect(layout.key).not.toBe(first.key);
          expect(world.bases.find((b) => !b.forward)).toBeTruthy();
          expect(layout.hq).not.toBe(layout.home);
          expect(layout.forward.length).toBe(world.bases.filter((b) => b.forward).length);
          // mostly other towns than the first sector's
          const shared = towns(layout).filter((t) => towns(first).includes(t));
          expect(shared.length).toBeLessThanOrEqual(Math.ceil(towns(layout).length / 2));
          const war = newWar(world, 0);
          expect(war.zones[layout.home].owner).toBe('us');
          expect(war.zones[layout.hq].owner).toBe('enemy');
          expect(war.zones.some((z) => z.owner === 'contested')).toBe(true);
          // a turn settles on it
          const s = settleWar(world, war, { kills: [], losses: [], objectives: [], strength: 70 });
          expect(s.won).toBe(false);
        }
      });
    }
  }
});
