// Map drawing shared by the small cockpit screen and the full sector map.
import { PAL } from '../render/palette';
import { woodsOf, type World, type XZ } from '../sim/terrain';
import type { Unit, UnitKind } from '../sim/units';
import type { Gfx } from './gfx';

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
  for (let j = 0; j < f.n; j++) {
    let start = -1, band = -1;
    for (let i = 0; i <= f.n; i++) {
      let b = -1;
      if (i < f.n) {
        const k = j * row + i;
        // height above the lowland, so the gentle swells of open country stay green
        const mean = (f.rise[k] + f.rise[k + 1] + f.rise[k + row] + f.rise[k + row + 1]) / 4;
        b = mean < 15 ? -1 : Math.min(RELIEF_COLS.length - 1, Math.floor(mean / RELIEF_STEP));
      }
      if (b !== band) {
        if (band >= 0) runs.push({ x: f.x0 + start * f.cell, z: f.z0 + j * f.cell, w: (i - start) * f.cell, l: f.cell, band });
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

/** Forward bases named by their last word (ALPHA, BRAVO) under the pad. */
export function drawBaseLabels(g: Gfx, world: World, v: MapView) {
  for (const b of world.bases) {
    if (!b.forward) continue;
    const [x, y] = toScreen(v, b.x, b.z);
    const name = b.name.split(' ').pop() ?? '';
    g.rect(Math.round(x) - name.length * 2 - 1, Math.round(y) + 4, name.length * 4 + 2, 7, 'rgba(0,0,0,0.6)');
    g.text(name, Math.round(x), Math.round(y) + 5, PAL.white, 'small', 'center');
  }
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

const SYMBOL_OF: Partial<Record<UnitKind, TroopSymbol>> = {
  infantry: 'infantry', tank: 'armor', bmp: 'armor', btr: 'armor', bunker: 'bunker',
  zsu: 'aa', s60: 'aa', vulcan: 'aa', sa9: 'sam', truck: 'supply',
  m1: 'armor', m551: 'armor', m2: 'armor', m113: 'armor', hmmwv: 'armor', gi: 'infantry', m35: 'supply', m109: 'guns',
};
const ORDER: TroopSymbol[] = ['armor', 'infantry', 'aa', 'sam', 'guns', 'bunker', 'supply'];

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
      symbols: ORDER.filter((k) => have.has(k)),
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
export function drawEnemyAir(g: Gfx, v: MapView, air: MapAir[], clock: number) {
  const marks: { x: number; y: number; heading: number; kind: MapAir['kind']; n: number }[] = [];
  for (const a of air) {
    const [x, y] = toScreen(v, a.x, a.z);
    const near = marks.find((m) => m.kind === a.kind && Math.hypot(m.x - x, m.y - y) < AIR_MERGE);
    if (near) {
      near.x = (near.x * near.n + x) / (near.n + 1);
      near.y = (near.y * near.n + y) / (near.n + 1);
      near.n++;
    } else marks.push({ x, y, heading: a.heading, kind: a.kind, n: 1 });
  }
  for (const m of marks) {
    const len = m.kind === 'hip' ? 10 : 9;
    drawHeliSprite(g, m.x + 0.6, m.y + 0.6, m.heading, PAL.black, len, clock);
    drawHeliSprite(g, m.x, m.y, m.heading, TROOP_GOLD, len, clock);
    const name = m.kind === 'hip' ? 'HIP' : 'HIND';
    g.text(m.n > 1 ? `${m.n} ${name}S` : name, Math.round(m.x), Math.round(m.y) + 5, TROOP_GOLD, 'small', 'center');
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
export function drawSearch(g: Gfx, v: MapView, s: MapSearch) {
  const [x, y] = toScreen(v, s.x, s.z);
  const r = s.r / v.scale;
  const ctx = g.ctx;
  ctx.save();
  g.circle(x, y, r, 'rgba(255,176,32,0.12)', 'rgba(0,0,0,0.6)', 2.2);
  ctx.setLineDash([3, 2]);
  g.circle(x, y, r, undefined, SEARCH_AMBER, 1);
  ctx.restore();
  g.text(`RAIDERS ${Math.floor(s.age)}S`, x, y - r / PIXEL_ASPECT - 6, SEARCH_AMBER, 'small', 'center');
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
