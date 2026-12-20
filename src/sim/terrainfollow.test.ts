import { describe, expect, it } from 'vitest';
import { createCombat, type Combat } from './combat';
import { masked, stepEnemies, ALERT_TIME } from './enemy';
import { createFlyingHeli, createHeli, noControls, stepHeli, type Env, type FlightSettings } from './flight';
import { fieldValue } from './heightfield';
import { KT } from './math';
import { objectiveDone } from './mission';
import { heightHoldCollective, startHeightHold, terrainWarning } from './terrainfollow';
import { forestAt, generateWorld, groundAt, inTreeCover, onLowland, terrainHeight, TREE_H } from './terrain';

const DT = 1 / 60;
const world = generateWorld(1986, 'rugged');
const f = world.heights!;

/** The centre of some wooded cell. */
function aWood(): [number, number] {
  const w = world.woods!;
  const k = w.forest!.indexOf(1);
  return [w.x0 + ((k % w.n) + 0.5) * w.cell, w.z0 + (Math.floor(k / w.n) + 0.5) * w.cell];
}

/** The highest grid point in the sector, and the nearest spot 3 to 5 km away on open country. */
function ridgeRun(): { from: [number, number]; to: [number, number] } {
  let best = 0;
  for (let k = 0; k < f.h.length; k++) if (f.h[k] > f.h[best]) best = k;
  const row = f.n + 1;
  const to: [number, number] = [f.x0 + (best % row) * f.cell, f.z0 + Math.floor(best / row) * f.cell];
  for (let r = 3000; r <= 5000; r += 500) {
    for (let a = 0; a < 64; a++) {
      const from: [number, number] = [to[0] + Math.sin(a) * r, to[1] + Math.cos(a) * r];
      if (onLowland(world, from[0], from[1])) return { from, to };
    }
  }
  throw new Error('no open ground near the peak');
}

/**
 * A 5 km run from open country over a ridge at least 150 m high, nowhere steeper than the
 * hold can climb at 60 kt (about 30%).
 */
function passableRun(): { from: [number, number]; to: [number, number] } {
  for (let x = -5000; x <= 5000; x += 500) {
    for (let z = -5000; z <= 5000; z += 500) {
      if (!onLowland(world, x, z)) continue;
      for (let a = 0; a < 16; a++) {
        const to: [number, number] = [x + Math.sin(a * 0.39) * 5000, z + Math.cos(a * 0.39) * 5000];
        let top = 0, steep = 0, prev = groundAt(world, x, z).h;
        for (let t = 50; t <= 5000; t += 50) {
          const g = groundAt(world, x + ((to[0] - x) * t) / 5000, z + ((to[1] - z) * t) / 5000).h;
          steep = Math.max(steep, (g - prev) / 50);
          top = Math.max(top, g - groundAt(world, x, z).h);
          prev = g;
        }
        if (top > 150 && steep < 0.3) return { from: [x, z], to };
      }
    }
  }
  throw new Error('no passable ridge');
}

describe('forests', () => {
  it('grow on RUGGED only, clear of bases, rivers and roads', () => {
    expect(generateWorld(1986).heights ?? null).toBeNull();
    const cells = world.woods!.forest!.reduce((a, b) => a + b, 0);
    expect(cells).toBeGreaterThan(300);
    for (const b of world.bases) expect(forestAt(world, b.x, b.z)).toBe(false);
    for (const s of [...world.roads, ...world.rivers]) for (const [x, z] of s.pts) expect(forestAt(world, x, z)).toBe(false);
  });

  it('have a solid canopy that is no open country, and give cover low down', () => {
    const [x, z] = aWood();
    const g = groundAt(world, x, z);
    expect(g.trees).toBe(true);
    expect(g.h).toBeCloseTo(terrainHeight(world, x, z) + TREE_H, 5);
    expect(onLowland(world, x, z)).toBe(false);
    const ground = terrainHeight(world, x, z);
    expect(inTreeCover(world, x, ground + TREE_H + 5, z)).toBe(true);
    expect(inTreeCover(world, x, ground + 200, z)).toBe(false);
  });

  it('crash you if you try to set down on the treetops', () => {
    const [x, z] = aWood();
    const env: Env = { world, windX: 0, windZ: 0, tempF: 59, turbulence: false };
    const s: FlightSettings = { realisticFlight: false, realisticLanding: false, pedalMode: 'hold' };
    const h = createFlyingHeli(x, z, 0, groundAt(world, x, z).h + 1, 0);
    h.vy = -0.5;
    let crash = '';
    for (let t = 0; t < 5 && !crash; t += DT) crash = stepHeli(h, noControls(), env, s, DT).crash ?? '';
    expect(crash).toBe('FLEW INTO THE TREES');
  });
});

describe('the enemy in the hills', () => {
  const c: Combat = createCombat(world, 3);

  it('puts observation posts high up, hidden from the objective count', () => {
    const posts = c.units.filter((u) => u.post);
    expect(posts.length).toBeGreaterThan(3);
    for (const p of posts) expect(fieldValue(f, f.rise, p.x, p.z)).toBeGreaterThan(100);
    // every other unit of a group dead: the objective is met with the post still watching
    const g = posts[0].group;
    const fresh = createCombat(world, 3);
    for (const u of fresh.units) if (u.group === g && !u.post) u.alive = false;
    expect(objectiveDone(fresh, g)).toBe(true);
  });

  it('sets the air defence up beside a road in a valley', () => {
    const ad = c.groups.find((gr) => gr.label === 'AIR DEFENSE')!;
    const near = world.roads.some((r) => r.pts.some(([x, z]) => Math.hypot(x - ad.x, z - ad.z) < 250));
    expect(near).toBe(true);
  });

  it('a post that watches you for a few seconds puts its group on the alert', () => {
    const cc = createCombat(world, 3);
    const post = cc.units.find((u) => u.post)!;
    const h = createHeli(post.x + 600, post.z, 0, post.y + 80);
    h.onGround = false;
    h.agl = 80;
    cc.los = cc.units.map((u) => u === post);
    for (let t = 0; t < 6; t += 0.1) {
      cc.time += 0.1;
      stepEnemies(cc, h, world, 0.1);
    }
    expect(cc.alerted[post.group]).toBeGreaterThan(cc.time + ALERT_TIME - 10);
  });

  it('MASKED: no enemy within 6 km has a line of sight', () => {
    const cc = createCombat(world, 3);
    const u = cc.units.find((x) => x.enemy && !x.air)!;
    const h = createHeli(u.x + 1000, u.z, 0, u.y + 50);
    h.agl = 50;
    cc.los = cc.units.map(() => false);
    expect(masked(cc, h)).toBe(true);
    cc.los[u.id] = true;
    expect(masked(cc, h)).toBe(false);
    // low down, clutter hides you from far off
    h.agl = 5;
    h.x = u.x + 2000;
    expect(masked(cc, h)).toBe(true);
  });
});

describe('flying low', () => {
  it('PULL UP warns of rising ground ahead, not in level flight high up or in a hover', () => {
    const { from, to } = ridgeRun();
    const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const h = createFlyingHeli(from[0], from[1], 0, terrainHeight(world, from[0], from[1]) + 20, 0);
    h.vx = ((to[0] - from[0]) / d) * 50;
    h.vz = ((to[1] - from[1]) / d) * 50;
    // run toward the peak until it warns
    let warned = false;
    for (let t = 0; t < d / 50 && !warned; t += 0.25) {
      h.x += h.vx * 0.25;
      h.z += h.vz * 0.25;
      warned = terrainWarning(world, h);
      if (h.y < groundAt(world, h.x, h.z).h) break;
    }
    expect(warned).toBe(true);
    const high = createFlyingHeli(from[0], from[1], 0, 2000, 100);
    expect(terrainWarning(world, high)).toBe(false);
    const hover = createFlyingHeli(from[0], from[1], 0, terrainHeight(world, from[0], from[1]) + 3, 0);
    expect(terrainWarning(world, hover)).toBe(false);
    // settling from 25 m toward a low hold over level ground, 5 m/s down: no alarm yet
    const settle = createFlyingHeli(from[0], from[1], 0, groundAt(world, from[0], from[1]).h + 25, 0);
    settle.vx = 0.1;
    settle.vz = -30;
    settle.vy = -5;
    // level ground ahead for this check
    const flatWorld = generateWorld(1986);
    settle.y = 25;
    settle.x = flatWorld.home.x;
    settle.z = flatWorld.home.z;
    expect(terrainWarning(flatWorld, settle)).toBe(false);
    settle.y = 10;
    expect(terrainWarning(flatWorld, settle)).toBe(true);
  });

  for (const realistic of [false, true]) {
    it(`height hold carries you over a ridge at 60 kt without touching it (${realistic ? 'realistic' : 'easy'})`, () => {
      const { from, to } = passableRun();
      const env: Env = { world, windX: 0, windZ: 0, tempF: 59, turbulence: false };
      const s: FlightSettings = { realisticFlight: realistic, realisticLanding: false, pedalMode: 'hold' };
      const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const vx = ((to[0] - from[0]) / d) * 60 * KT, vz = ((to[1] - from[1]) / d) * 60 * KT;
      const h = createFlyingHeli(from[0], from[1], Math.atan2(vx, -vz), groundAt(world, from[0], from[1]).h + 30, 60);
      h.lever = 0.6;
      h.coll = 0.6;
      const hold = startHeightHold(h);
      let minAgl = Infinity, crash = '';
      for (let t = 0; t < d / (60 * KT); t += DT) {
        const ctl = { ...noControls(), collective: heightHoldCollective(hold, world, h, s, DT) };
        // the test steers: ground speed held, so only the height is the autopilot's
        h.vx = vx;
        h.vz = vz;
        h.pitch = 0;
        h.roll = 0;
        crash = stepHeli(h, ctl, env, s, DT).crash ?? crash;
        if (t > 3) minAgl = Math.min(minAgl, h.y - groundAt(world, h.x, h.z).h);
      }
      expect(crash).toBe('');
      expect(minAgl).toBeGreaterThan(4);
      // and settles back near the set height
      expect(h.y - groundAt(world, h.x, h.z).h).toBeLessThan(hold.agl + 40);
    });
  }
});
