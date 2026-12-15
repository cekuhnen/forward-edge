// The theater map (PLAN.md 21.3): our sector and the four brigades either side (theater.ts), five
// columns of sectors going north. Each column's current sector is a square: ours drawn in small
// with its zones (no pieces: too busy at this size), a neighbour's as land with its front across it. Sectors already won
// are blue, those still ahead grey. One front line runs across all five, kinking at the edges
// where the brigades stand at different depths.
//
// The layout (which rows show, where each front runs) is pure; the drawing needs a canvas.

import { PAL } from '../render/palette';
import { frontZ, type Front } from '../sim/front';
import { HALF, SECTOR, type World } from '../sim/terrain';
import type { Flanks, Neighbour } from '../sim/theater';
import { zoneAt, type WarMap } from '../sim/war';
import { PIXEL_ASPECT, type Gfx } from './gfx';
import { drawTerrainMap, drawTroopSymbol, type MapView } from './mapdraw';
import { FLANK_BAND, hatchFlank } from './warmap';
import { drawZones } from './zonemap';

export interface TheaterColumn {
  name: string;
  /** Which of its maps it is on. */
  sector: number;
  /** Its front, km from its start line. */
  km: number;
  /** Its enemy's strength, 0 to 100. */
  strength: number;
  ours: boolean;
}

/** Rows of sectors shown. */
export const ROWS = 3;

/** The five columns, west to east, ours in the middle. */
export function theaterColumns(front: Front, theater: Neighbour[], ourKm: number, ourStrength: number): TheaterColumn[] {
  const n = (t: Neighbour): TheaterColumn => ({ name: t.name, sector: t.sector, km: t.km, strength: t.strength, ours: false });
  return [n(theater[0]), n(theater[1]), { name: 'YOU', sector: front.sector ?? 0, km: ourKm, strength: ourStrength, ours: true }, n(theater[2]), n(theater[3])];
}

/** The lowest sector shown: ours one row up from the bottom, or on it at the first sector. */
export function bottomRow(cols: TheaterColumn[]): number {
  const ours = cols.find((c) => c.ours)!;
  return Math.max(0, ours.sector - 1);
}

/** How far north a world z is in its sector, 0 at the south edge to 1 at the north. */
export const northOf = (z: number) => (HALF - z) / SECTOR;

/** Our front where it meets the sector's west and east edges, as world z: the northern edge of the zones we hold there. */
export function ourEdges(world: World, war: WarMap | undefined, km: number): [number, number] {
  if (!war) {
    const z = frontZ(world, km);
    return [z, z];
  }
  const at = (x: number) => {
    for (let z = -HALF + 50; z < HALF; z += 100) if (war.zones[zoneAt(war.layout, x, z)].owner === 'us') return z;
    return HALF;
  };
  return [at(-HALF + 50), at(HALF - 50)];
}

export interface TheaterView {
  x: number;
  y: number;
  /** A square's width; its height is this over the pixel aspect. */
  size: number;
}

const TINT_US = 'rgba(48,96,255,0.26)';
const TINT_ENEMY = 'rgba(255,40,40,0.26)';
const WON = '#9cb8f0';
const AHEAD = '#c8c8c8';
const FRONT = '#ff4040';

/** Draw the theater: the squares, the line, and arrows for brigades off the rows shown. */
/** A covered flank's edge. */
const COVERED = '#3060ff';

export function drawTheater(g: Gfx, world: World, war: WarMap | undefined, cols: TheaterColumn[], v: TheaterView, labelColor: string, flanks?: Flanks) {
  const sh = Math.round(v.size / PIXEL_ASPECT);
  const bottom = bottomRow(cols);
  const top = v.y;
  const mapH = sh * ROWS;
  /** The screen y of a point `north` of the way up sector `sector`. */
  const yOf = (sector: number, north: number) => top + mapH - (sector - bottom + north) * sh;
  const ctx = g.ctx;

  // the squares
  cols.forEach((c, i) => {
    const x = v.x + i * v.size;
    for (let r = 0; r < ROWS; r++) {
      const sector = bottom + r;
      const y = top + mapH - (r + 1) * sh;
      if (sector < c.sector) g.rect(x, y, v.size, sh, WON);
      else if (sector > c.sector) g.rect(x, y, v.size, sh, AHEAD);
      else if (c.ours) {
        const mv: MapView = { x, y, w: v.size, h: sh, cx: 0, cz: 0, scale: SECTOR / v.size };
        drawTerrainMap(g, world, mv, PAL.grass, true);
        if (war) drawZones(g, mv, war);
      } else {
        // a neighbour's sector: their ground north of its front, ours south, and its enemy in divisions
        const fy = Math.round(yOf(c.sector, northOf(frontZ(world, c.km))));
        g.rect(x, y, v.size, sh, PAL.grass);
        g.rect(x, y, v.size, Math.max(0, fy - y), TINT_ENEMY);
        g.rect(x, fy, v.size, Math.max(0, y + sh - fy), TINT_US);
        const divisions = Math.max(1, Math.round(c.strength / 20));
        const room = Math.max(4, fy - y - 4);
        for (let k = 0; k < divisions; k++) {
          const sx = x + ((k + 0.5) * v.size) / divisions;
          const sy = y + 3 + ((k % 2) * room) / 3 + room / 3;
          drawTroopSymbol(g, 'armor', sx + 0.6, sy + 0.6, 'rgba(0,0,0,0.75)');
          drawTroopSymbol(g, 'armor', sx, sy, '#ff6a5a');
        }
      }
      g.frame(x, y, v.size, sh, 'rgba(0,0,0,0.55)');
    }
    // a brigade beyond the rows shown: an arrow at the top or bottom, with how far
    const cx = x + v.size / 2;
    if (c.sector > bottom + ROWS - 1) g.text(`^ ${c.sector - (bottom + ROWS - 1)}`, cx, top + 2, labelColor, 'small', 'center');
    if (c.sector < bottom) g.text(`v ${bottom - c.sector}`, cx, top + mapH - 8, labelColor, 'small', 'center');
  });

  // the front across the theater: flat through a neighbour's square, from edge to edge of ours
  // (its own course inside ours is drawn with the zones), joined up and down at the edges
  const [west, east] = ourEdges(world, war, cols.find((c) => c.ours)!.km);
  const pts: [number, number][] = [];
  cols.forEach((c, i) => {
    const x = v.x + i * v.size;
    const yl = yOf(c.sector, northOf(c.ours ? west : frontZ(world, c.km)));
    const yr = yOf(c.sector, northOf(c.ours ? east : frontZ(world, c.km)));
    pts.push([x, yl], [x + v.size, yr]);
  });
  g.clip(v.x, top, v.size * cols.length, mapH, () => {
    ctx.save();
    ctx.setLineDash([4, 3]);
    for (const [colour, off] of [['rgba(0,0,0,0.6)', 0.6], [FRONT, 0]] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.beginPath();
      // ours: only the joins at its edges
      for (let i = 0; i < pts.length - 1; i++) {
        const ours = cols[Math.floor(i / 2)].ours && i % 2 === 0;
        if (ours) continue;
        ctx.moveTo(pts[i][0] + off, pts[i][1] + off);
        ctx.lineTo(pts[i + 1][0] + off, pts[i + 1][1] + off);
      }
      ctx.stroke();
    }
    ctx.restore();
  });
  // our flanks (21.4), on our square's edges: open hatched red, covered a blue edge
  const oursAt = cols.findIndex((c) => c.ours);
  const ours = cols[oursAt];
  const row = ours.sector - bottom;
  if (flanks && row >= 0 && row < ROWS) {
    const y = top + mapH - (row + 1) * sh;
    for (const side of ['west', 'east'] as const) {
      const x = v.x + oursAt * v.size;
      if (flanks[side].state === 'open') hatchFlank(g, side === 'west' ? x : x + v.size - FLANK_BAND, y, FLANK_BAND, sh);
      else if (flanks[side].state === 'covered') g.rect(side === 'west' ? x : x + v.size - 2, y, 2, sh, COVERED);
    }
  }
  g.frame(v.x - 1, top - 1, v.size * cols.length + 2, mapH + 2, PAL.black);

  // the rows' sector numbers on the left, the brigades over their columns
  for (let r = 0; r < ROWS; r++) g.text(`S${bottom + r + 1}`, v.x - 3, top + mapH - (r + 0.5) * sh - 3, labelColor, 'small', 'right');
  cols.forEach((c, i) => g.text(c.name, v.x + (i + 0.5) * v.size, top - 9, c.ours ? '#1830a8' : labelColor, 'small', 'center'));
}
