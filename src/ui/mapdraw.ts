// Map drawing shared by the small cockpit screen and the full sector map.
import { PAL } from '../render/palette';
import { woodsOf, type World, type XZ } from '../sim/terrain';
import type { Unit, UnitKind } from '../sim/units';
import type { Gfx } from './gfx';
import { textWidth } from './font';

export interface MapView {
  /** Screen rectangle. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** World point at the rectangle centre. */
  cx: number;
  cz: number;
  /** Metres per logical pixel, horizontally. Vertical pixels are 1.2x taller on screen. */
  scale: number;
}

const PIXEL_ASPECT = 1.2;

export function toScreen(v: MapView, wx: number, wz: number): [number, number] {
  return [v.x + v.w / 2 + (wx - v.cx) / v.scale, v.y + v.h / 2 + (wz - v.cz) / (v.scale * PIXEL_ASPECT)];
}

export function toWorld(v: MapView, sx: number, sy: number): [number, number] {
  return [v.cx + (sx - v.x - v.w / 2) * v.scale, v.cz + (sy - v.y - v.h / 2) * v.scale * PIXEL_ASPECT];
}

// RUGGED relief on the map: height bands in the hill colour, darker with height, then the
// region's peak colour (snow in Europe)
const RELIEF_COLS = ['#d8b878', '#d4a060', '#c08850', '#a87040', '#8c5c38', 'peak'];
const RELIEF_STEP = 100;

interface ReliefRun {
  x: number;
  z: number;
  w: number;
  l: number;
  band: number;
}

const reliefCache = new WeakMap<World, ReliefRun[]>();
const forestCache = new WeakMap<World, ReliefRun[]>();

/** Wooded cells as runs along each row, worked out once per world. */
function forestRuns(world: World): ReliefRun[] {
  const cached = forestCache.get(world);
  if (cached) return cached;
  const f = woodsOf(world);
  const runs: ReliefRun[] = [];
  if (f?.forest) {
    for (let j = 0; j < f.n; j++) {
      let start = -1;
      for (let i = 0; i <= f.n; i++) {
        const on = i < f.n && f.forest[j * f.n + i] === 1;
        if (on && start < 0) start = i;
        if (!on && start >= 0) {
          runs.push({ x: f.x0 + start * f.cell, z: f.z0 + j * f.cell, w: (i - start) * f.cell, l: f.cell, band: 0 });
          start = -1;
        }
      }
    }
  }
  forestCache.set(world, runs);
  return runs;
}

/** The height grid as runs of same-band cells along each row, worked out once per world. */
function reliefRuns(world: World): ReliefRun[] {
  const cached = reliefCache.get(world);
  if (cached) return cached;
  const f = world.heights!;
  const runs: ReliefRun[] = [];
  const row = f.n + 1;
  // the map in cells of about 100 m, whatever the grid's own: enough for a map, and few runs to draw
  const s = Math.max(1, Math.round(100 / f.cell)), n = Math.floor(f.n / s), cell = f.cell * s;
  for (let j = 0; j < n; j++) {
    let start = -1, band = -1;
    for (let i = 0; i <= n; i++) {
      let b = -1;
      if (i < n) {
        const k = j * s * row + i * s, d = s * row;
        // height above the lowland, so the gentle swells of open country stay green
        const mean = (f.rise[k] + f.rise[k + s] + f.rise[k + d] + f.rise[k + d + s]) / 4;
        b = mean < 15 ? -1 : Math.min(RELIEF_COLS.length - 1, Math.floor(mean / RELIEF_STEP));
      }
      if (b !== band) {
        if (band >= 0) runs.push({ x: f.x0 + start * cell, z: f.z0 + j * cell, w: (i - start) * cell, l: cell, band });
        start = i;
        band = b;
      }
    }
  }
  reliefCache.set(world, runs);
  return runs;
}

function drawRuns(g: Gfx, v: MapView, runs: ReliefRun[], colour: (r: ReliefRun) => string) {
  const [vx1, vz1] = toWorld(v, v.x, v.y);
  const [vx2, vz2] = toWorld(v, v.x + v.w, v.y + v.h);
  for (const r of runs) {
    if (r.x > vx2 || r.x + r.w < vx1 || r.z > vz2 || r.z + r.l < vz1) continue;
    const [x1, y1] = toScreen(v, r.x, r.z);
    const [x2, y2] = toScreen(v, r.x + r.w, r.z + r.l);
    // a hair of overlap so neighbouring rows leave no seams
    g.rect(x1, y1, x2 - x1 + 0.3, y2 - y1 + 0.3, colour(r));
  }
}

function drawRelief(g: Gfx, world: World, v: MapView, quiet: boolean) {
  // quiet: paler relief, so the symbols on top stand out
  if (quiet) g.ctx.globalAlpha = 0.55;
  drawRuns(g, v, reliefRuns(world), (r) => (r.band === RELIEF_COLS.length - 1 ? PAL.mapPeak : RELIEF_COLS[r.band]));
  if (quiet) g.ctx.globalAlpha = 0.7;
  drawRuns(g, v, forestRuns(world), () => PAL.forestMap);
  g.ctx.globalAlpha = 1;
}

/** `quiet` tones the relief down and draws bases large and outlined, for the full map. */
export function drawTerrainMap(g: Gfx, world: World, v: MapView, bg: string, quiet = false) {
  g.clip(v.x, v.y, v.w, v.h, () => {
    g.rect(v.x, v.y, v.w, v.h, bg);
    const fieldCol = [PAL.fieldA, PAL.fieldB, PAL.fieldC];
    for (const f of world.fields) {
      const c = Math.cos(f.rot), s = Math.sin(f.rot);
      const corners: [number, number][] = [
        [-f.w / 2, -f.l / 2], [f.w / 2, -f.l / 2], [f.w / 2, f.l / 2], [-f.w / 2, f.l / 2],
      ].map(([a, b]) => toScreen(v, f.cx + a * c - b * s, f.cz + a * s + b * c));
      g.poly(corners, fieldCol[f.shade]);
    }
    const lw = Math.max(0.6, Math.min(2, 30 / v.scale));
    for (const r of world.rivers) g.polyline(r.pts.map(([x, z]) => toScreen(v, x, z)), r.dry ? PAL.wadiMap : PAL.river, lw * 1.3);
    for (const r of world.roads) g.polyline(r.pts.map(([x, z]) => toScreen(v, x, z)), PAL.road, lw);
    // trails to the camps, faint: what intelligence has pieced together
    g.ctx.globalAlpha = 0.6;
    for (const t of world.trails ?? []) g.polyline(t.pts.map(([x, z]) => toScreen(v, x, z)), PAL.road, lw * 0.5);
    g.ctx.globalAlpha = 1;
    if (world.heights) drawRelief(g, world, v, quiet);
    else if (world.woods) {
      // CLASSIC jungle and highland forest
      if (quiet) g.ctx.globalAlpha = 0.7;
      drawRuns(g, v, forestRuns(world), () => PAL.forestMap);
      g.ctx.globalAlpha = 1;
    }
    for (const hill of world.hills) {
      const pts = hill.verts.map(([x, z]) => toScreen(v, x, z));
      g.poly(pts, PAL.hill);
      const [px, py] = toScreen(v, hill.cx, hill.cz);
      // a darker ridge line from each corner to the peak gives the pyramid shape
      for (const p of pts) g.line(p[0], p[1], px, py, '#a87840', 0.5);
    }
    drawBridges(g, world, v, lw);
    for (const b of world.buildings) {
      const [bx, by] = toScreen(v, b.x, b.z);
      g.rect(bx - 0.75, by - 0.75, 1.5, 1.5, PAL.black);
    }
    for (const b of world.bases) {
      let [x1, y1] = toScreen(v, b.x - b.w / 2, b.z - b.l / 2);
      let [x2, y2] = toScreen(v, b.x + b.w / 2, b.z + b.l / 2);
      if (quiet) {
        const [cx, cy] = toScreen(v, b.x, b.z);
        const hw = b.forward ? 2 : 3, hh = b.forward ? 1.5 : 2;
        [x1, y1, x2, y2] = [cx - hw, cy - hh, cx + hw, cy + hh];
        g.rect(x1 - 1, y1 - 1, x2 - x1 + 2, y2 - y1 + 2, PAL.black);
      }
      g.rect(x1, y1, Math.max(2, x2 - x1), Math.max(2, y2 - y1), b.friendly ? PAL.white : PAL.red);
      g.rect(x2 - Math.max(1, (x2 - x1) / 3), y1, Math.max(1, (x2 - x1) / 3), Math.max(1, (y2 - y1) / 3), PAL.black);
    }
  });
}

/**
 * The bridges (PLAN.md 24.1), as a map draws them: the road between two brackets that flare at
 * their ends. Down: a red cross over it. A pontoon: dashed brackets. The war's states, or all
 * standing without a war.
 */
function drawBridges(g: Gfx, world: World, v: MapView, lw: number) {
  const ctx = g.ctx;
  (world.bridges ?? []).forEach((b, i) => {
    // dropped in this flight, or as the war has it
    const state = b.pontoon ? 'pontoon' : b.fallen?.length ? 'down' : (world.war?.bridges?.[i]?.state ?? 'up');
    const [cx, cy] = toScreen(v, b.x, b.z);
    if (cx < v.x - 10 || cy < v.y - 10 || cx > v.x + v.w + 10 || cy > v.y + v.h + 10) return;
    // along the road and across it, on the screen
    const [ex, ey] = toScreen(v, b.x + b.ux * 100, b.z + b.uz * 100);
    const l = Math.hypot(ex - cx, ey - cy) || 1;
    const ux = (ex - cx) / l, uy = (ey - cy) / l, vx = -uy, vy = ux;
    const half = Math.max(2.5, b.half / v.scale), off = Math.max(1.6, b.side / v.scale + lw / 2), flare = 1.3;
    const w = Math.max(0.7, lw * 0.8);
    ctx.save();
    if (state === 'pontoon') ctx.setLineDash([1, 1]);
    for (const side of [-1, 1]) {
      const px = cx + vx * off * side, py = cy + vy * off * side;
      g.line(px - ux * half, py - uy * half, px + ux * half, py + uy * half, PAL.black, w);
      for (const end of [-1, 1]) {
        const qx = px + ux * half * end, qy = py + uy * half * end;
        g.line(qx, qy, qx + (ux * end + vx * side) * flare, qy + (uy * end + vy * side) * flare, PAL.black, w);
      }
    }
    ctx.restore();
    if (state === 'down') {
      const r = off + 1.2;
      for (const [o, colour] of [[0.5, PAL.black], [0, '#ff3030']] as const) {
        g.line(cx - r + o, cy - r + o, cx + r + o, cy + r + o, colour, 1.2);
        g.line(cx - r + o, cy + r + o, cx + r + o, cy - r + o, colour, 1.2);
      }
    }
  });
}

/** Forward bases named by their last word (ALPHA, BRAVO) under the pad, or beside it when that spot is taken. */
export function drawBaseLabels(g: Gfx, world: World, v: MapView, labels?: MapLabels) {
  for (const b of world.bases) {
    if (!b.forward) continue;
    const [x, y] = toScreen(v, b.x, b.z);
    pointLabel(g, labels, b.name.split(' ').pop() ?? '', x, y, 4, PAL.white, LABEL_BASE);
  }
}

// ---------------------------------------------------------------- labels

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A label waiting to be placed: its text, colour and the spots it may take, best first (top-left corners). */
interface LabelAsk {
  text: string;
  color: string;
  w: number;
  spots: [number, number][];
  rank: number;
  order: number;
}

/** How hard a label holds its first spot: objectives first, then the team, the enemy's helicopters, bases, the front. */
export const LABEL_OBJECTIVE = 0;
export const LABEL_TEAM = 1;
export const LABEL_AIR = 2;
export const LABEL_BASE = 3;
export const LABEL_FRONT = 4;

/** A label's height with its dark backing. */
const LABEL_H = 7;
/** What overlapping costs: another label most, a marker less, a troop symbol least. */
const COST_LABEL = 4;
const COST_MARK = 2;
export const COST_TROOP = 0.6;

/**
 * The labels of one map page, kept off each other and off the markers. Markers are noted
 * as they are drawn and labels asked for; `draw` then places the labels in rank order,
 * each in whichever of its spots overlaps least (the earlier spot on a tie), and draws
 * them all over the markers.
 */
export class MapLabels {
  private marks: (LabelBox & { cost: number })[] = [];
  private asks: LabelAsk[] = [];

  constructor(private v: MapView) {}

  /** Keep labels off a marker centred on (x, y). */
  mark(x: number, y: number, w: number, h: number, cost = COST_MARK) {
    this.marks.push({ x: x - w / 2, y: y - h / 2, w, h, cost });
  }

  ask(text: string, color: string, spots: [number, number][], rank: number) {
    this.asks.push({ text, color, w: textWidth(text, 'small') + 2, spots, rank, order: this.asks.length });
  }

  /** Where each label goes, in the order asked: the top-left of its backing. */
  place(): [number, number][] {
    const v = this.v;
    const taken = [...this.marks];
    const out: [number, number][] = [];
    for (const a of [...this.asks].sort((p, q) => p.rank - q.rank || p.order - q.order)) {
      let best = a.spots[0], least = Infinity;
      a.spots.forEach(([x, y], i) => {
        // a little for each step down the list, so a free first spot always wins
        let cost = i * 0.25;
        cost += 50 * (Math.max(0, v.x - x) + Math.max(0, x + a.w - v.x - v.w) + Math.max(0, v.y - y) + Math.max(0, y + LABEL_H - v.y - v.h));
        for (const t of taken) {
          const ox = Math.min(x + a.w, t.x + t.w) - Math.max(x, t.x);
          const oy = Math.min(y + LABEL_H, t.y + t.h) - Math.max(y, t.y);
          if (ox > 0 && oy > 0) cost += ox * oy * t.cost;
        }
        if (cost < least) [least, best] = [cost, [x, y]];
      });
      taken.push({ x: best[0], y: best[1], w: a.w, h: LABEL_H, cost: COST_LABEL });
      out[a.order] = best;
    }
    return out;
  }

  /** Place and draw every label asked for, then start afresh. */
  draw(g: Gfx) {
    this.place().forEach(([x, y], i) => drawLabel(g, this.asks[i].text, x, y, this.asks[i].w, this.asks[i].color));
    this.asks = [];
  }
}

function drawLabel(g: Gfx, text: string, x: number, y: number, w: number, color: string) {
  g.rect(x, y, w, LABEL_H, 'rgba(0,0,0,0.6)');
  g.text(text, x + w / 2, y + 1, color, 'small', 'center');
}

/** The spots round a marker `r` pixels out from its centre: under it, over it, right, left, then the corners. */
export function spotsAround(text: string, x: number, y: number, r: number): [number, number][] {
  const w = textWidth(text, 'small') + 2;
  const cx = Math.round(x - w / 2), mx = Math.round(y - LABEL_H / 2);
  const below = Math.round(y + r), above = Math.round(y - r - LABEL_H);
  const right = Math.round(x + r + 1), left = Math.round(x - r - 1 - w);
  return [[cx, below], [cx, above], [right, mx], [left, mx], [right, below], [right, above], [left, below], [left, above]];
}

/** A label for a marker at (x, y): placed with the others when `labels` is given, otherwise straight under it. */
export function pointLabel(g: Gfx, labels: MapLabels | undefined, text: string, x: number, y: number, r: number, color: string, rank: number) {
  const spots = spotsAround(text, x, y, r);
  if (labels) {
    labels.ask(text, color, spots, rank);
    labels.mark(x, y, r * 2, r * 2);
  } else drawLabel(g, text, spots[0][0], spots[0][1], textWidth(text, 'small') + 2, color);
}

/**
 * A top-down helicopter for the maps: fuselage, stub wings, tail boom and a four-blade
 * rotor that turns with the clock. `len` is nose-to-tail-rotor in logical pixels, so the
 * caller can grow it as the map zooms in.
 */
export function drawHeliSprite(g: Gfx, x: number, y: number, heading: number, color: string, len: number, clock: number) {
  const hd = (heading * 180) / Math.PI;
  const p = (deg: number, r: number) => g.polar(x, y, r * len, hd + deg);
  const w = Math.max(0.5, len / 14);
  // body sits ahead of the rotor mast, boom runs back to the tail rotor
  g.poly([p(0, 0.32), p(35, 0.12), p(150, 0.14), p(210, 0.14), p(325, 0.12)], color);
  g.line(...p(0, 0), ...p(180, 0.62), color, w * 1.5);
  g.line(...p(80, 0.13), ...p(280, 0.13), color, w * 1.5);
  const [tx, ty] = p(180, 0.62);
  const tail = (deg: number) => g.polar(tx, ty, len * 0.1, hd + deg);
  g.line(...tail(90), ...tail(270), color, w);
  // the rotor steps round a few times a second, like a sprite
  const spin = Math.floor(clock * 16) * 22.5;
  for (const a of [0, 90]) g.line(...p(spin + a, 0.42), ...p(spin + a + 180, 0.42), color, w);
}

/** A missile in flight on a map: where it is now and how fast it goes (m/s), seen from above. */
export interface MapShot {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/**
 * Missiles on a map: a bright head with a short trail behind it, the way it came, so the
 * direction shows at any zoom. They blink, like everything that moves fast on the maps.
 */
export function drawMapShots(g: Gfx, v: MapView, shots: MapShot[], color: string, clock: number) {
  const on = Math.floor(clock * 6) % 2 === 0;
  for (const s of shots) {
    const [x, y] = toScreen(v, s.x, s.z);
    // the trail: a second and a half of its path, never shorter than three pixels
    const speed = Math.hypot(s.vx, s.vz) || 1;
    const back = Math.max(3, (speed * 1.5) / v.scale);
    const tx = x - (s.vx / speed) * back, ty = y - (s.vz / speed) * (back / PIXEL_ASPECT);
    g.line(tx + 0.5, ty + 0.5, x + 0.5, y + 0.5, PAL.black, 1);
    g.line(tx, ty, x, y, color, 0.8);
    g.rect(x - 1, y - 1, 2, 2, on ? PAL.white : color);
  }
}

export function drawCross(g: Gfx, x: number, y: number, r: number, color: string) {
  g.line(x - r, y, x + r, y, color, 1);
  g.line(x, y - r, x, y + r, color, 1);
}

// ---------------------------------------------------------------- troop symbols

/** Map troop symbols as in the original manual. */
export type TroopSymbol = 'infantry' | 'armor' | 'bunker' | 'aa' | 'sam' | 'supply' | 'guns';
export interface MapTroop {
  x: number;
  z: number;
  symbols: TroopSymbol[];
  friendly: boolean;
}
/** Known enemy positions glow gold; our own troops are blue. */
export const TROOP_GOLD = '#f6c83c';
export const TROOP_BLUE = '#6cb8ff';

export const SYMBOL_OF: Partial<Record<UnitKind, TroopSymbol>> = {
  infantry: 'infantry', tank: 'armor', bmp: 'armor', btr: 'armor', bunker: 'bunker',
  zsu: 'aa', s60: 'aa', vulcan: 'aa', sa9: 'sam', truck: 'supply',
  m1: 'armor', m551: 'armor', m2: 'armor', m113: 'armor', hmmwv: 'armor', gi: 'infantry', m35: 'supply', m109: 'guns',
};
export const SYMBOL_ORDER: TroopSymbol[] = ['armor', 'infantry', 'aa', 'sam', 'guns', 'bunker', 'supply'];

/**
 * One map mark per enemy group, at the middle of its surviving ground units, showing each
 * kind of troop it still has; one per friendly unit. Helicopters are not marked.
 */
export function troopsFrom(units: Unit[]): MapTroop[] {
  const out: MapTroop[] = [];
  const groups = new Map<number, Unit[]>();
  for (const u of units) {
    // observation posts and hunted raiders (search.ts) are hidden: intelligence does not know where they are
    if (!u.alive || u.air || u.post || u.hunted || u.ambush || !SYMBOL_OF[u.kind]) continue;
    // a base's own gun on its own; our troops (troops.ts) by position, as the enemy's groups
    if (!u.enemy && !u.troop) {
      out.push({ x: u.x, z: u.z, symbols: [SYMBOL_OF[u.kind]!], friendly: true });
      continue;
    }
    const list = groups.get(u.group);
    if (list) list.push(u);
    else groups.set(u.group, [u]);
  }
  for (const list of groups.values()) {
    const have = new Set(list.map((u) => SYMBOL_OF[u.kind]!));
    out.push({
      x: list.reduce((a, u) => a + u.x, 0) / list.length,
      z: list.reduce((a, u) => a + u.z, 0) / list.length,
      symbols: SYMBOL_ORDER.filter((k) => have.has(k)),
      friendly: !list[0].enemy,
    });
  }
  return out;
}

/** A ground mission's route (troops.ts): a dashed blue line over a dark one, so it shows on any ground. */
export function drawRoute(g: Gfx, v: MapView, route: XZ[]) {
  const ctx = g.ctx;
  const pts = route.map(([x, z]) => toScreen(v, x, z));
  ctx.save();
  ctx.lineJoin = 'round';
  for (const [color, width, dash] of [['rgba(0,0,0,0.7)', 2.2, []], [TROOP_BLUE, 1, [3, 2]]] as const) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash([...dash]);
    ctx.stroke();
  }
  ctx.restore();
}

/** An enemy helicopter HQ reports while its flash traffic is on: a raider, a Hip, an escort. */
export interface MapAir {
  x: number;
  z: number;
  heading: number;
  kind: 'hind' | 'hip';
  /** A report, not where it is now (the raid, raid.ts): how many it stands for, seconds old, and older ones fade. */
  n?: number;
  age?: number;
  fade?: number;
}

/** The helicopters among `ids` still flying or on the ground, for the map. Ordinary Hinds are never passed in: HQ doesn't know where they are. */
export function airFrom(units: Unit[], ids: number[]): MapAir[] {
  return ids
    .map((id) => units[id])
    .filter((u): u is Unit => !!u && u.alive && !!u.air)
    .map((u) => ({ x: u.x, z: u.z, heading: u.heading, kind: u.kind === 'hip' ? 'hip' : 'hind' }));
}

/** Helicopters of one kind closer than this on the map, pixels, are drawn as one with a count. */
const AIR_MERGE = 10;

/** HQ's enemy helicopters: the sprite in the enemy's gold over a dark shadow, its type under it; a pair flying together as one, "2 HIPS". */
export function drawEnemyAir(g: Gfx, v: MapView, air: MapAir[], clock: number, labels?: MapLabels) {
  const marks: { x: number; y: number; heading: number; kind: MapAir['kind']; n: number; age?: number; fade: number }[] = [];
  for (const a of air) {
    const [x, y] = toScreen(v, a.x, a.z);
    // reports stand alone: each is where they were at its time
    const near = a.age === undefined ? marks.find((m) => m.age === undefined && m.kind === a.kind && Math.hypot(m.x - x, m.y - y) < AIR_MERGE) : undefined;
    if (near) {
      near.x = (near.x * near.n + x) / (near.n + 1);
      near.y = (near.y * near.n + y) / (near.n + 1);
      near.n++;
    } else marks.push({ x, y, heading: a.heading, kind: a.kind, n: a.n ?? 1, age: a.age, fade: a.fade ?? 1 });
  }
  for (const m of marks) {
    const len = m.kind === 'hip' ? 10 : 9;
    g.ctx.globalAlpha = m.fade;
    drawHeliSprite(g, m.x + 0.6, m.y + 0.6, m.heading, PAL.black, len, clock);
    drawHeliSprite(g, m.x, m.y, m.heading, TROOP_GOLD, len, clock);
    g.ctx.globalAlpha = 1;
    // older reports keep their sprite only: one label, on the latest
    if (m.fade < 1) continue;
    const name = m.kind === 'hip' ? 'HIP' : 'HIND';
    const text = `${m.n > 1 ? `${m.n} ${name}S` : name}${m.age !== undefined ? ` ${Math.floor(m.age)}S` : ''}`;
    pointLabel(g, labels, text, m.x, m.y, 5, TROOP_GOLD, LABEL_AIR);
  }
}

/** HQ's latest circle round the raiders (search.ts): where they were, metres across, and seconds old. */
export interface MapSearch {
  x: number;
  z: number;
  r: number;
  age: number;
}

const SEARCH_AMBER = '#ffb020';

/** Search and destroy: the circle, amber and dashed over a dark one, lightly filled, with RAIDERS and its age. */
export function drawSearch(g: Gfx, v: MapView, s: MapSearch, labels?: MapLabels) {
  drawArea(g, v, s.x, s.z, s.r, `RAIDERS ${Math.floor(s.age)}S`, SEARCH_AMBER, 'rgba(255,176,32,0.12)', labels);
}

/** Our fix on an observation post that transmitted (postfix.ts): centre and radius, metres. */
export interface MapFix {
  x: number;
  z: number;
  r: number;
}

/** Our battery's fire on your call (redleg.ts): where it is aimed and how wide it falls, metres, and its state. */
export interface MapArty {
  x: number;
  z: number;
  r: number;
  label: string;
  /** A minefield of ours (mines.ts): amber, not blue. */
  mine?: boolean;
  /** A dud field our ICM left (duds.ts): dotted, grey-green. */
  dud?: boolean;
}

/** Our fire on its way or falling: a blue dashed circle, REDLEG and what it is doing; a minefield amber, MINES. */
export function drawArty(g: Gfx, v: MapView, a: MapArty, labels?: MapLabels) {
  if (a.dud) drawArea(g, v, a.x, a.z, Math.max(a.r, 3 * v.scale), a.label, DUD_GREY, 'rgba(190,200,150,0.10)', labels, [1, 2]);
  else if (a.mine) drawArea(g, v, a.x, a.z, Math.max(a.r, 3 * v.scale), a.label, MINE_AMBER, 'rgba(255,176,32,0.14)', labels);
  else drawArea(g, v, a.x, a.z, Math.max(a.r, 3 * v.scale), a.label, '#70b0ff', 'rgba(112,176,255,0.15)', labels);
}
const MINE_AMBER = '#ffb020';
const DUD_GREY = '#c8d0a0';

/** A post's fix: a small dashed gold circle, OP?, at least a few pixels across so it is seen. */
export function drawFix(g: Gfx, v: MapView, f: MapFix, labels?: MapLabels) {
  drawArea(g, v, f.x, f.z, Math.max(f.r, 3 * v.scale), 'OP?', TROOP_GOLD, 'rgba(255,200,60,0.18)', labels);
}

/** A circle on the ground, dashed over a dark one, lightly filled, with its label over it (or under). */
export function drawArea(g: Gfx, v: MapView, wx: number, wz: number, wr: number, text: string, color: string, fill: string, labels?: MapLabels, dash = [3, 2]) {
  const [x, y] = toScreen(v, wx, wz);
  const r = wr / v.scale;
  const ctx = g.ctx;
  ctx.save();
  g.circle(x, y, r, fill, 'rgba(0,0,0,0.6)', 2.2);
  ctx.setLineDash(dash);
  g.circle(x, y, r, undefined, color, 1);
  ctx.restore();
  // over the circle, or under it when something is there
  const w = textWidth(text, 'small') + 2;
  const above: [number, number] = [Math.round(x - w / 2), Math.round(y - r / PIXEL_ASPECT - 7)];
  if (labels) labels.ask(text, color, [above, [above[0], Math.round(y + r / PIXEL_ASPECT + 1)]], LABEL_AIR);
  else drawLabel(g, text, above[0], above[1], w, color);
}

/** One symbol about 5 pixels across, centred on (x, y). */
export function drawTroopSymbol(g: Gfx, sym: TroopSymbol, x: number, y: number, color: string) {
  const w = 0.8;
  switch (sym) {
    case 'infantry':
      g.line(x - 2.5, y - 1.6, x + 2.5, y + 1.6, color, w);
      g.line(x - 2.5, y + 1.6, x + 2.5, y - 1.6, color, w);
      break;
    case 'armor':
      g.line(x - 2.5, y, x + 2.5, y, color, w);
      g.line(x, y - 2, x, y + 2, color, w);
      break;
    case 'bunker':
      g.rect(x - 2, y - 1.2, 4, 2.4, color);
      break;
    case 'aa':
      g.line(x - 2.2, y - 2, x + 1, y + 1.4, color, w);
      g.line(x - 2.5, y + 1.4, x + 2.5, y + 1.4, color, w);
      g.line(x + 1, y + 1.4, x + 2, y + 2.4, color, w);
      break;
    case 'sam':
      g.line(x, y - 2.4, x, y + 1.6, color, w);
      g.line(x - 2.2, y + 1.6, x + 2.2, y + 1.6, color, w);
      break;
    case 'guns':
      g.circle(x, y, 1.4, color);
      break;
    case 'supply':
      g.circle(x, y, 2.2, undefined, color, w);
      g.ctx.save();
      g.ctx.beginPath();
      g.ctx.rect(x - 3, y, 6, 3);
      g.ctx.clip();
      g.circle(x, y, 2.2, color);
      g.ctx.restore();
      break;
  }
}

/**
 * Troop marks with a dark outline. Enemy marks glow gold, the glow slowly breathing with
 * `clock` (seconds).
 */
export function drawTroops(g: Gfx, v: MapView, troops: MapTroop[], clock = 0, size = 1) {
  const ctx = g.ctx;
  // shadow blur is in device pixels, so scale it with the canvas
  const px = ctx.getTransform().a;
  const pulse = 0.5 + 0.5 * Math.sin(clock * 3);
  g.clip(v.x, v.y, v.w, v.h, () => {
    for (const t of troops) {
      const [cx, cy] = toScreen(v, t.x, t.z);
      const step = 6 * size;
      const x0 = cx - ((t.symbols.length - 1) * step) / 2;
      t.symbols.forEach((sym, i) => {
        // drawn at the origin and scaled into place, so a bigger size thickens the strokes too
        ctx.save();
        ctx.translate(x0 + i * step, cy);
        ctx.scale(size, size);
        if (size > 1) {
          // a dark outline all round on the big map
          for (const [dx, dy] of [[-0.7, 0], [0.7, 0], [0, -0.7], [0, 0.7]]) drawTroopSymbol(g, sym, dx, dy, 'rgba(0,0,0,0.85)');
        } else drawTroopSymbol(g, sym, 0.6, 0.6, 'rgba(0,0,0,0.7)');
        if (t.friendly) {
          drawTroopSymbol(g, sym, 0, 0, TROOP_BLUE);
          ctx.restore();
          return;
        }
        ctx.save();
        ctx.shadowColor = `rgba(255, 196, 40, ${0.75 + 0.25 * pulse})`;
        ctx.shadowBlur = (2.5 + 2.5 * pulse) * px * Math.min(1, size);
        // two passes build the halo up
        drawTroopSymbol(g, sym, 0, 0, TROOP_GOLD);
        drawTroopSymbol(g, sym, 0, 0, TROOP_GOLD);
        ctx.restore();
        drawTroopSymbol(g, sym, 0, 0, '#ffe48a');
        ctx.restore();
      });
    }
  });
}
