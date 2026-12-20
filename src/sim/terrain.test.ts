import { describe, expect, it } from 'vitest';
import { bridgeAt, generateWorld, gridRef, groundAt, hillHeight, makeHill, nearChannel, onLowland, onWater, terrainHeight, HALF } from './terrain';
import { setRegion } from './region';
import { fieldHeight, fieldValue } from './heightfield';
import { nearStrip } from './scenery';

describe('pyramid hills', () => {
  it('peak at the centre, zero on the base edge and outside', () => {
    const hill = makeHill(100, 200, 80, 300, 4, 0.3, 1.7, 1.1);
    expect(hillHeight(hill, 100, 200).h).toBeCloseTo(80, 5);
    for (const [x, z] of hill.verts) expect(hillHeight(hill, x, z).h).toBeCloseTo(0, 5);
    expect(hillHeight(hill, 100 + 2000, 200).h).toBe(0);
  });

  it('heights fall linearly toward each side', () => {
    const hill = makeHill(0, 0, 100, 300, 3, 0, 1, 0);
    const s = hill.sides[0];
    const mid = hillHeight(hill, (s.nx * s.d) / 2, (s.nz * s.d) / 2).h;
    expect(mid).toBeCloseTo(50, 5);
  });
});

describe('generated world', () => {
  it('is the same for the same seed', () => {
    const a = generateWorld(7);
    const b = generateWorld(7);
    expect(a.hills.map((h) => h.cx)).toEqual(b.hills.map((h) => h.cx));
  });

  it('reports terrain height and slope on a hill', () => {
    const w = generateWorld(1986);
    const hill = w.hills[0];
    const g = groundAt(w, hill.cx, hill.cz);
    expect(g.h).toBeGreaterThanOrEqual(hill.h - 1e-6);
    expect(g.slope).toBeGreaterThan(0);
  });

  it('uses right-then-up grid references', () => {
    expect(gridRef(-HALF + 1, HALF - 1)).toBe('01-01');
    expect(gridRef(-HALF + 1, -HALF + 1)).toBe('01-12');
    expect(gridRef(HALF - 1, -HALF + 1)).toBe('12-12');
  });
});

describe('rugged terrain', () => {
  const classic = generateWorld(1986);
  const rugged = generateWorld(1986, 'rugged');
  const inside = ([x, z]: [number, number]) => Math.abs(x) < HALF - 1500 && Math.abs(z) < HALF - 1500;

  it('leaves CLASSIC as it was: pyramid hills, no height grid', () => {
    expect(classic.heights ?? null).toBeNull();
    expect(classic.hills.length).toBeGreaterThan(50);
  });

  it('is the same for the same seed; same rivers and bases as CLASSIC, roads joining the same places', () => {
    const again = generateWorld(1986, 'rugged');
    expect(Array.from(again.heights!.h)).toEqual(Array.from(rugged.heights!.h));
    expect(again.roads).toEqual(rugged.roads);
    expect(rugged.hills.length).toBe(0);
    // the same rivers, their legs rounded into curves: same ends, never far from CLASSIC's course
    rugged.rivers.forEach((r, i) => {
      const c = classic.rivers[i];
      expect([r.width, r.dry]).toEqual([c.width, c.dry]);
      expect(r.pts[0]).toEqual(c.pts[0]);
      expect(r.pts[r.pts.length - 1]).toEqual(c.pts[c.pts.length - 1]);
      for (const [x, z] of r.pts) expect(nearStrip([{ ...c, width: 0 }], x, z, 60)).toBe(true);
    });
    expect(rugged.bases).toEqual(classic.bases);
    rugged.roads.forEach((r, i) => {
      const c = classic.roads[i].pts;
      expect(r.pts[0]).toEqual(c[0]);
      expect(r.pts[r.pts.length - 1]).toEqual(c[c.length - 1]);
    });
  });

  it('has mountain ranges over a good part of the sector, and rolling country between them', () => {
    const f = rugged.heights!;
    let up = 0, tot = 0, max = 0, swell = 0;
    for (let x = -HALF; x < HALF; x += 200) {
      for (let z = -HALF; z < HALF; z += 200) {
        const r = fieldValue(f, f.rise, x, z);
        tot++;
        if (r > 15) up++;
        else swell = Math.max(swell, terrainHeight(rugged, x, z));
        max = Math.max(max, r);
      }
    }
    expect(up / tot).toBeGreaterThan(0.25);
    expect(up / tot).toBeLessThan(0.7);
    expect(max).toBeGreaterThan(400);
    // the open country is not dead level
    expect(swell).toBeGreaterThan(15);
  });

  it('levels each base pad', () => {
    for (const b of rugged.bases) {
      const mid = terrainHeight(rugged, b.x, b.z);
      for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        expect(terrainHeight(rugged, b.x + (dx * b.w) / 2, b.z + (dz * b.l) / 2)).toBeCloseTo(mid, 0);
      }
      expect(groundAt(rugged, b.x, b.z).slope).toBeLessThan(0.02);
    }
  });

  it('routes roads along gentle grades, and keeps the rivers below their banks', () => {
    for (const r of rugged.roads) {
      for (let i = 0; i < r.pts.length - 1; i++) {
        if (!inside(r.pts[i])) continue;
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
        const grade = Math.abs(terrainHeight(rugged, bx, bz) - terrainHeight(rugged, ax, az)) / Math.hypot(bx - ax, bz - az);
        expect(grade).toBeLessThan(0.15);
      }
    }
    for (const r of rugged.rivers) {
      for (let i = 1; i < r.pts.length - 1; i++) {
        if (!inside(r.pts[i])) continue;
        const [x, z] = r.pts[i];
        const [px, pz] = r.pts[i - 1];
        const len = Math.hypot(x - px, z - pz);
        const nx = -(z - pz) / len, nz = (x - px) / len;
        const bed = terrainHeight(rugged, x, z);
        expect(bed).toBeLessThanOrEqual(terrainHeight(rugged, x + nx * 400, z + nz * 400) + 1);
        expect(bed).toBeLessThanOrEqual(terrainHeight(rugged, x - nx * 400, z - nz * 400) + 1);
      }
    }
  });

  it('matches the mesh: exact at grid vertices, linear on each triangle, slope reported', () => {
    const f = rugged.heights!;
    const row = f.n + 1;
    // find a raised cell
    let k = 0;
    while (f.rise[k] < 100) k++;
    const i = k % row, j = Math.floor(k / row);
    const x = f.x0 + i * f.cell, z = f.z0 + j * f.cell;
    expect(terrainHeight(rugged, x + 1e-6, z + 1e-6)).toBeCloseTo(f.h[k], 3);
    // half way along the shared diagonal
    const mid = terrainHeight(rugged, x + f.cell / 2, z + f.cell / 2);
    expect(mid).toBeCloseTo((f.h[k] + f.h[k + row + 1]) / 2, 3);
    expect(groundAt(rugged, x + 30, z + 10).slope).toBeGreaterThan(0);
  });

  it('puts fields on open country and stands buildings on the ground', () => {
    expect(rugged.fields.length).toBeGreaterThan(5);
    for (const fl of rugged.fields) expect(onLowland(rugged, fl.cx, fl.cz)).toBe(true);
    for (const b of rugged.buildings) {
      const under = terrainHeight(rugged, b.x, b.z);
      expect(b.y).toBeLessThanOrEqual(under + 1e-6);
      expect(b.y).toBeGreaterThan(under - 6);
      // the roof is solid at its height
      expect(groundAt(rugged, b.x, b.z).h).toBeCloseTo(b.y! + b.h, 3);
    }
  });

  it('sinks every river into a channel: water below its banks', () => {
    const chs = rugged.channels!;
    expect(chs.list.length).toBe(rugged.rivers.length);
    for (const c of chs.list) {
      for (let i = 0; i < c.pts.length; i += 7) {
        const [x, z] = c.pts[i];
        if (bridgeAt(rugged, x, z)) continue;
        const g = fieldHeight(rugged.heights!, x, z);
        // the bed lies under the surrounding ground, by the full depth (no fords on a river)
        expect(terrainHeight(rugged, x, z)).toBeLessThanOrEqual(g + 1e-6);
        expect(terrainHeight(rugged, x, z)).toBeCloseTo(Math.min(g, c.level[i]), 3);
        expect(c.depth[i]).toBeGreaterThan(3);
      }
      if (!c.dry) expect(onWater(rugged, c.pts[1][0], c.pts[1][1])).toBe(true);
    }
    // the river and its banks are not open country
    const c0 = chs.list.find((c) => !c.dry)!;
    const [mx, mz] = c0.pts[Math.floor(c0.pts.length / 2)];
    expect(onLowland(rugged, mx, mz)).toBe(false);
  });

  it('carries every road over a river on a bridge, its deck the ground there and above the water', () => {
    const bridges = rugged.bridges!;
    expect(bridges.length).toBeGreaterThanOrEqual(3);
    // nowhere does a road (its middle or near its edges) run over open water off a deck
    for (const r of rugged.roads) {
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
        const l = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / l, nz = (bx - ax) / l;
        for (let t = 0; t < l; t += 4) {
          for (const o of [-3, 0, 3]) {
            const x = ax + ((bx - ax) * t) / l + nx * o, z = az + ((bz - az) * t) / l + nz * o;
            if (nearChannel(rugged, x, z, 0, true)) expect(bridgeAt(rugged, x, z)).not.toBeNull();
          }
        }
      }
    }
    for (const b of bridges) {
      const deck = (b.ya + b.yb) / 2;
      // a vehicle, a landing or a line of sight meets the deck, not the water under it
      expect(terrainHeight(rugged, b.x, b.z)).toBeCloseTo(deck, 3);
      expect(groundAt(rugged, b.x, b.z).h).toBeCloseTo(deck, 3);
      expect(deck - b.water).toBeGreaterThan(2.5);
      expect(onWater(rugged, b.x, b.z)).toBe(false);
      // off its side, the river as before
      expect(terrainHeight(rugged, b.x - b.uz * 9, b.z + b.ux * 9)).toBeLessThan(deck - 2);
    }
    // roads cross square on, more or less, and so on short decks
    for (const b of bridges) expect(b.half).toBeLessThan(40);
  });

  it('keeps a shallow ford where a road crosses a dry wadi', () => {
    setRegion('mideast');
    try {
      const w = generateWorld(1986, 'rugged');
      const wadis = w.channels!.list.filter((c) => c.dry);
      expect(wadis.length).toBeGreaterThan(0);
      expect(wadis.some((c) => Math.min(...c.depth) < FORD + 0.01 && Math.max(...c.depth) > 2)).toBe(true);
      for (const c of wadis) expect(c.bridges.length).toBe(0);
    } finally {
      setRegion('europe');
    }
  });
});

/** A ford's depth (terrain.ts FORD_DEPTH). */
const FORD = 0.5;
