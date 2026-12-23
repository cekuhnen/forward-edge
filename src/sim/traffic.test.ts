import { beforeAll, describe, expect, it } from 'vitest';
import { dropSpan, setBridges } from './bridges';
import { createCombat } from './combat';
import { makePath, pointAt, type Path } from './drive';
import { createFlyingHeli } from './flight';
import { stepConvoy } from './onpad';
import { setRegion } from './region';
import { generateWorld, pontoonBounds, type World, type XZ } from './terrain';
import { BUNCH, crossings, driveOn, MINE_IN, newJam, placeAt, routeCut, STOP_BACK, stopAhead, TURN_BACK } from './traffic';
import { stepTroops, type GroundPlan } from './troops';
import { placeUnits, UNIT_TYPES } from './units';

let w: World;
/** Along the road over bridge 3, from 300 m before it to 300 m past it. */
let path: Path;
beforeAll(() => {
  setRegion('europe');
  w = generateWorld(1986, 'rugged');
  const b = w.bridges![3];
  const at = (k: number): XZ => [b.x + b.ux * k, b.z + b.uz * k];
  path = makePath([at(-300), at(300)]);
});

const reset = () => setBridges(w, undefined);

describe('traffic at a bridge down (PLAN.md 24.6)', () => {
  it('finds where a route runs over a bridge', () => {
    const b = w.bridges![3];
    const list = crossings(w, path);
    expect(list).toHaveLength(1);
    expect(list[0].bridge).toBe(3);
    expect(list[0].s0).toBeCloseTo(300 - b.half, -1);
    expect(list[0].s1).toBeCloseTo(300 + b.half, -1);
    // worked out once
    expect(crossings(w, path)).toBe(list);
  });

  it('stops short of a bridge down, not of one standing or with a pontoon', () => {
    reset();
    expect(stopAhead(w, path, 0)).toBeNull();
    expect(routeCut(w, path)).toBe(false);
    dropSpan(w, 3, 0);
    const k = crossings(w, path)[0];
    expect(stopAhead(w, path, 0)).toEqual({ bridge: 3, stop: k.s0 - STOP_BACK });
    expect(routeCut(w, path)).toBe(true);
    // already across: nothing ahead
    expect(stopAhead(w, path, k.s1 + 1)).toBeNull();
    expect(routeCut(w, path, k.s1 + 1)).toBe(false);
    // on it already: where it is
    expect(stopAhead(w, path, k.s0 + 2)!.stop).toBe(k.s0 + 2);
    // a pontoon beside it: open
    w.bridges![3].pontoon = true;
    expect(stopAhead(w, path, 0)).toBeNull();
    reset();
  });

  it('the lead holds at the river, the rest close up behind; the enemy turns back after 2 minutes', () => {
    reset();
    dropSpan(w, 3, 0);
    const stop = crossings(w, path)[0].s0 - STOP_BACK;
    const jam = newJam();
    let s = 3 * 40;
    let pos: number[] = [];
    let t = 0;
    while (t < TURN_BACK + 60 && !jam.back) {
      const d = driveOn(w, path, s, 4, 40, 5, 1, jam, true);
      s = d.s;
      pos = d.pos;
      t += 1;
    }
    expect(s).toBe(stop);
    // bunched
    pos.forEach((p, i) => expect(p).toBeCloseTo(stop - i * BUNCH, 5));
    expect(jam.back).not.toBeNull();
    expect(jam.held).toBeGreaterThanOrEqual(TURN_BACK);
    // then back the way they came
    const back = driveOn(w, path, s, 4, 40, 50, 10, jam, true);
    back.pos.forEach((p, i) => expect(p).toBeCloseTo(stop - i * BUNCH - 50, 5));
    expect(placeAt(w, path, back.pos[0], true).heading).toBeCloseTo(placeAt(w, path, back.pos[0]).heading + Math.PI, 5);
    // ours hold: never turned
    const ours = newJam();
    for (let k = 0; k < 400; k++) driveOn(w, path, stop, 4, 40, 5, 1, ours, false);
    expect(ours.back).toBeNull();
    reset();
  });

  it('those already across go on; the rest wait on the near bank', () => {
    reset();
    const k = crossings(w, path)[0];
    // the lead just across when it falls
    dropSpan(w, 3, 0);
    const d = driveOn(w, path, k.s1 + 5, 3, 40, 5, 1, newJam(), true);
    expect(d.held).toBe(false);
    expect(d.pos[0]).toBe(k.s1 + 10);
    // the second was on the deck (where it is), the third short of it
    expect(d.pos[1]).toBeLessThanOrEqual(k.s1 + 10 - 40);
    expect(d.pos[2]).toBeLessThanOrEqual(k.s0 - STOP_BACK);
    reset();
  });

  it('over a pontoon: swung out onto its line, riding on the floats', () => {
    reset();
    dropSpan(w, 3, 0);
    const b = w.bridges![3];
    b.pontoon = true;
    const pb = pontoonBounds(b);
    const mid = 300 + (pb.u0 + pb.u1) / 2;
    const q = placeAt(w, path, mid);
    const v = -(q.x - b.x) * b.uz + (q.z - b.z) * b.ux;
    expect(v).toBeCloseTo((pb.v0 + pb.v1) / 2, 1);
    expect(q.y).toBeCloseTo(pb.top, 5);
    // well back from the river, on the road
    const far = placeAt(w, path, 10);
    const road = -(far.x - b.x) * b.uz + (far.z - b.z) * b.ux;
    expect(Math.abs(road)).toBeLessThan(0.01);
    reset();
  });

  it('the enemy convoy waits at a bridge down, turns back, and brings nothing', () => {
    reset();
    const c = createCombat(w, 7);
    dropSpan(w, 3, 0);
    const ids = (['btr', 'truck', 'truck'] as const).map((kind) => {
      const u = { id: c.units.length, kind, x: 0, y: 0, z: 0, heading: 0, hp: UNIT_TYPES[kind].hp, alive: true, enemy: true, group: 0, convoy: true };
      c.units.push(u);
      c.los.push(false);
      return u.id;
    });
    c.convoy = { path, s: 80, ids, to: 0, own: 0, road: true, over: false };
    let back = 0;
    for (let t = 0; t < 600 && !c.convoy.over; t += 0.5) back += stepConvoy(c, w, 0.5);
    expect(c.convoy.over).toBe(true);
    expect(c.convoy.jam!.back).not.toBeNull();
    expect(back).toBe(0);
    // home where the road started
    expect(Math.hypot(c.units[ids[0]].x - path.pts[0][0], c.units[ids[0]].z - path.pts[0][1])).toBeLessThan(1);
    reset();
  });

  it('our column holds at the river and says so', () => {
    reset();
    const groups = placeUnits(w, 7).groups;
    const plan: GroundPlan = {
      task: 'escort', column: { kinds: ['m113', 'm35', 'm35'], route: path.pts, speed: 10, halts: false }, enemy: [],
      group: { id: groups.length, x: 0, z: 0, label: 'AMBUSH' }, position: null, callsign: 'IRON', dest: 'BRAVO', x: 0, z: 0,
    };
    const c = createCombat(w, 7, [], plan);
    c.troops.battery.next = 1e9;
    dropSpan(w, 3, 0);
    const v = c.troops.column!;
    const h = createFlyingHeli(path.pts[0][0], path.pts[0][1], 0, 300);
    for (let t = 0; t < 600; t += 0.5) {
      c.time += 0.5;
      stepTroops(c, w, h, 0.5);
    }
    const stop = crossings(w, path)[0].s0 - STOP_BACK;
    expect(v.state).toBe('move');
    expect(v.s).toBe(stop);
    expect(c.troops.radio).toContain('IRON: BRIDGE DOWN AHEAD. HOLDING AT THE RIVER');
    expect(v.jam!.back).toBeNull();
    reset();
  });
});

describe('traffic at a minefield (PLAN.md 39.5)', () => {
  it('the enemy drives MINE_IN into it and bunches behind; ours hold short; past it, the way is open', () => {
    reset();
    // a field 150 m along the road, clear of the bridge at 300
    const p = pointAt(path, 150);
    w.mines = [{ x: p.x, z: p.z, r: 50, grid: '00-00', laidAt: 0 }];
    const enemy = stopAhead(w, path, 0)!;
    expect(enemy.bridge).toBe(-1);
    expect(enemy.stop).toBeCloseTo(100 + MINE_IN, -1);
    expect(stopAhead(w, path, 0, false)!.stop).toBeCloseTo(100 - STOP_BACK, -1);
    expect(routeCut(w, path)).toBe(true);
    // already past it
    expect(stopAhead(w, path, 210)).toBeNull();
    // inside it when it came down: stops where it is
    expect(stopAhead(w, path, 140)!.stop).toBe(140);
    // a column of four: the lead in the field, the rest bunched behind
    const r = driveOn(w, path, 0, 4, 30, 500, 60, newJam(), true);
    expect(r.held).toBe(true);
    expect(r.pos[0]).toBeCloseTo(100 + MINE_IN, -1);
    expect(r.pos[1]).toBeCloseTo(100 + MINE_IN - BUNCH, -1);
    // with the bridge down too, the field still comes first
    dropSpan(w, 3, 0);
    expect(stopAhead(w, path, 0)!.bridge).toBe(-1);
    w.mines = [];
    reset();
  });
});
