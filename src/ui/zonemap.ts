// The war's zones on the sector map (war.ts): a tint for who holds the ground, blue ours, red the
// enemy's, grey and hatched where it is contested, softened across each border so it reads as
// control rather than a ruler line. The front, the border of the zones we hold, is a red dashed
// line as the straight one was.

import type { Owner, WarMap } from '../sim/war';
import type { XZ } from '../sim/terrain';
import type { Gfx } from './gfx';
import { drawTroopSymbol, toScreen, toWorld, type MapView } from './mapdraw';
import { zonePieces, type ZonePiece } from './zonepieces';

const TINT: Record<Owner, [number, number, number]> = { us: [48, 96, 255], enemy: [255, 40, 40], contested: [140, 140, 140] };
const ALPHA = 0.26;
/** Over this distance either side of a border the tints blend, metres. */
const SOFT = 900;
/** Logical pixels per tint sample: the picture is drawn scaled up and smoothed. */
const STEP = 2;

let cached: { key: string; canvas: HTMLCanvasElement } | null = null;

/** Who holds each sample point, blended near borders. */
function tintCanvas(v: MapView, map: WarMap): HTMLCanvasElement {
  const { layout, zones } = map;
  const key = `${layout.key}:${zones.map((z) => z.owner[0]).join('')}:${v.x},${v.y},${v.w},${v.h},${v.cx},${v.cz},${v.scale}`;
  if (cached?.key === key) return cached.canvas;
  const cols = Math.ceil(v.w / STEP), rows = Math.ceil(v.h / STEP);
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(cols, rows);
  const seeds = layout.zones;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [x, z] = toWorld(v, v.x + (c + 0.5) * STEP, v.y + (r + 0.5) * STEP);
      // the nearest place and the next nearest: the border between them is where the blend is
      let i = 0, j = 0, di = Infinity, dj = Infinity;
      seeds.forEach((s, k) => {
        const d = (s.x - x) ** 2 + (s.z - z) ** 2;
        if (d < di) {
          j = i;
          dj = di;
          i = k;
          di = d;
        } else if (d < dj) {
          j = k;
          dj = d;
        }
      });
      const a = TINT[zones[i].owner], b = TINT[zones[j].owner];
      const s = seeds[i], t = seeds[j];
      const toBorder = (dj - di) / (2 * Math.hypot(t.x - s.x, t.z - s.z));
      const mix = zones[i].owner === zones[j].owner ? 0 : Math.max(0, 0.5 - toBorder / (2 * SOFT));
      const o = (r * cols + c) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = Math.round(a[k] * (1 - mix) + b[k] * mix);
      img.data[o + 3] = Math.round(255 * ALPHA);
    }
  }
  ctx.putImageData(img, 0, 0);
  cached = { key, canvas };
  return canvas;
}

/** The edges of our zones that face a zone not ours: the front. */
function frontEdges(map: WarMap): [XZ, XZ][] {
  const { layout, zones } = map;
  const out: [XZ, XZ][] = [];
  for (const zone of layout.zones) {
    if (zones[zone.id].owner !== 'us') continue;
    const p = zone.poly;
    for (let k = 0; k < p.length; k++) {
      const a = p[k], b = p[(k + 1) % p.length];
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const own = Math.hypot(mx - zone.x, mz - zone.z);
      const across = zone.neighbours.find((n) => Math.abs(Math.hypot(mx - layout.zones[n].x, mz - layout.zones[n].z) - own) < 1);
      if (across !== undefined && zones[across].owner !== 'us') out.push([a, b]);
    }
  }
  return out;
}

/** Piece colours: ours, theirs, and theirs not seen. */
const PIECE: Record<'us' | 'enemy' | 'faded', string> = { us: '#8cc4ff', enemy: '#ff6a5a', faded: '#b8b0a8' };
/** Pixels between pieces. */
const PIECE_GAP = 7;

/** Strength as troop symbols scattered in each zone (zonepieces.ts), dark-edged so they show on any ground. */
function drawPieces(g: Gfx, v: MapView, pieces: ZonePiece[]) {
  for (const p of pieces) {
    const [x, y] = toScreen(v, p.x, p.z);
    const colour = p.faded ? PIECE.faded : PIECE[p.side];
    drawTroopSymbol(g, p.sym, x + 0.6, y + 0.6, 'rgba(0,0,0,0.75)');
    drawTroopSymbol(g, p.sym, x, y, colour);
  }
}

export interface ZoneDrawOptions {
  /** Draw the strength as pieces; on a map this narrow or less, one piece per 2. */
  pieces?: boolean;
}

export function drawZones(g: Gfx, v: MapView, map: WarMap, o: ZoneDrawOptions = {}) {
  const ctx = g.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(v.x, v.y, v.w, v.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tintCanvas(v, map), v.x, v.y, Math.ceil(v.w / STEP) * STEP, Math.ceil(v.h / STEP) * STEP);
  // contested zones hatched
  for (const zone of map.layout.zones) {
    if (map.zones[zone.id].owner !== 'contested') continue;
    ctx.save();
    ctx.beginPath();
    zone.poly.forEach(([x, z], k) => {
      const [sx, sy] = toScreen(v, x, z);
      if (k) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
    });
    ctx.closePath();
    ctx.clip();
    ctx.strokeStyle = 'rgba(40,40,40,0.35)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let d = -v.h; d < v.w; d += 5) {
      ctx.moveTo(v.x + d, v.y + v.h);
      ctx.lineTo(v.x + d + v.h, v.y);
    }
    ctx.stroke();
    ctx.restore();
  }
  // the front: dark under red, dashed
  const edges = frontEdges(map).map(([a, b]) => [toScreen(v, a[0], a[1]), toScreen(v, b[0], b[1])]);
  ctx.setLineDash([4, 3]);
  for (const [colour, off] of [['rgba(0,0,0,0.6)', 0.6], ['#ff4040', 0]] as const) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [[ax, ay], [bx, by]] of edges) {
      ctx.moveTo(ax + off, ay + off);
      ctx.lineTo(bx + off, by + off);
    }
    ctx.stroke();
  }
  if (o.pieces) drawPieces(g, v, zonePieces(map, { gap: PIECE_GAP * v.scale, per: v.w < 120 ? 2 : 1 }));
  ctx.restore();
}
