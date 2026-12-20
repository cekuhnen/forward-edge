// The war map (PLAN.md 17.5): the sector's zones at a glance, for the war turn and the choice of
// missions. Who holds each zone (zonemap.ts), its strength as pieces (figures on the zones named), the bases, arrows for the
// attacks and numbered marks for the missions offered.

import { PAL } from '../render/palette';
import { shortName } from '../sim/offers';
import { SECTOR, type World } from '../sim/terrain';
import { cutLinks, type ZoneLayout, type ZoneState } from '../sim/war';
import type { Gfx } from './gfx';
import { drawTerrainMap, toScreen, type MapView } from './mapdraw';
import { drawZones } from './zonemap';

export const WAR_BLUE = '#70b0ff';
export const WAR_RED = '#ff5050';

/** A map `w` wide at the top left (x, y), its cells square on the 4:3 screen. */
export function warView(x: number, y: number, w: number): MapView {
  return { x, y, w, h: Math.round(w / 1.2), cx: 0, cz: 0, scale: SECTOR / w };
}

export interface WarArrow {
  from: number;
  to: number;
  side: 'us' | 'enemy';
  /** It got nowhere: drawn short, with a bar across its head. */
  held?: boolean;
  /** Next turn's plan: dashed. */
  planned?: boolean;
  /** How far drawn, 0 to 1 (the war turn draws them in). */
  grow?: number;
}

export interface WarMark {
  label: string;
  x: number;
  z: number;
  /** The one chosen: bright, and blinking. */
  on: boolean;
}

export interface WarMapOptions {
  clock: number;
  arrows?: WarArrow[];
  marks?: WarMark[];
  /** Zones to name under their figures. */
  names?: number[];
  /** A zone to ring (the one a mission is about). */
  ring?: number | null;
}


/** Strength as shown: whole numbers, at least 1 where there is any. */
const fig = (n: number) => (n > 0 ? String(Math.max(1, Math.round(n))) : '0');

export function drawWarMap(g: Gfx, world: World, v: MapView, layout: ZoneLayout, zones: ZoneState[], o: WarMapOptions) {
  drawTerrainMap(g, world, v, PAL.grass, true);
  drawZones(g, v, { layout, zones, orbat: world.war?.orbat }, { pieces: true });
  drawOpenFlanks(g, v, world);
  g.frame(v.x - 1, v.y - 1, v.w + 2, v.h + 2, PAL.black);
  const ctx = g.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(v.x, v.y, v.w, v.h);
  ctx.clip();
  if (o.ring !== undefined && o.ring !== null && Math.floor(o.clock * 3) % 2 === 0) {
    const zone = layout.zones[o.ring];
    ctx.beginPath();
    zone.poly.forEach(([x, z], k) => (k ? ctx.lineTo(...toScreen(v, x, z)) : ctx.moveTo(...toScreen(v, x, z))));
    ctx.closePath();
    ctx.strokeStyle = PAL.yellow;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  drawCutRivers(g, v, layout, world);
  for (const a of o.arrows ?? []) drawArrow(g, v, layout, a);
  // the strength is in the pieces (21.1); figures only on the zones named (the offers', the turn's) and their HQ:
  // ours blue, theirs red, both where it is contested
  for (const zone of layout.zones) {
    const s = zones[zone.id];
    const [x, y] = toScreen(v, zone.x, zone.z).map(Math.round);
    const base = zone.kind === 'base';
    if (base) {
      g.rect(x - 3, y - 2, 6, 5, PAL.black);
      g.rect(x - 2, y - 1, 4, 3, s.owner === 'us' ? PAL.white : WAR_RED);
    }
    if (!o.names?.includes(zone.id) && zone.id !== layout.hq) continue;
    const ty = base ? y + 4 : y - 2;
    const parts: [string, string][] = s.owner === 'contested' ? [[fig(s.us), WAR_BLUE], [':', PAL.white], [fig(s.enemy), WAR_RED]]
      : s.owner === 'us' ? [[fig(s.us), WAR_BLUE]] : [[zone.id === layout.hq ? `HQ ${fig(s.enemy)}` : fig(s.enemy), WAR_RED]];
    const w = parts.reduce((a, [t]) => a + t.length * 4, 0) + 1;
    const name = o.names?.includes(zone.id) ? shortName(zone.name) : null;
    // the figures and the name under them kept inside the map together, one over the other
    const half = Math.max(Math.ceil(w / 2) + 1, name ? name.length * 2 + 1 : 0);
    const fx = Math.max(v.x + half, Math.min(v.x + v.w - half, x));
    g.rect(fx - Math.ceil(w / 2) - 1, ty - 1, w + 1, 7, 'rgba(0,0,0,0.65)');
    let cx = fx - Math.ceil(w / 2) + 1;
    for (const [t, c] of parts) {
      g.text(t, cx, ty, c, 'small');
      cx += t.length * 4;
    }
    if (name) {
      const nh = name.length * 2 + 1;
      g.rect(fx - nh, ty + 6, nh * 2, 7, 'rgba(0,0,0,0.65)');
      g.text(name, fx, ty + 7, PAL.white, 'small', 'center');
    }
  }
  for (const m of o.marks ?? []) {
    const [px, py] = toScreen(v, m.x, m.z).map(Math.round);
    const [x, y] = markAt(v, layout, px, py);
    if (x !== px || y !== py) g.line(px, py, x, y, PAL.black, 1);
    const lit = !m.on || Math.floor(o.clock * 3) % 2 === 0;
    g.rect(x - 4, y - 4, 9, 9, PAL.black);
    g.rect(x - 3, y - 3, 7, 7, m.on ? (lit ? PAL.yellow : PAL.white) : '#a0a0a0');
    g.text(m.label, x + 1, y - 2, PAL.black, 'small', 'center');
  }
  // which of the region's maps this is, like a map sheet's number: one more for each region won
  const sheet = `SECTOR ${(world.sector ?? 0) + 1}`;
  g.rect(v.x + 2, v.y + v.h - 10, sheet.length * 4 + 3, 8, 'rgba(0,0,0,0.65)');
  g.text(sheet, v.x + 4, v.y + v.h - 9, PAL.white, 'small');
  ctx.restore();
}

/**
 * A river link cut by its bridges falling (PLAN.md 24.1): a red barrier across the line between
 * the two zones, where it meets the river, as a broken link.
 */
function drawCutRivers(g: Gfx, v: MapView, layout: ZoneLayout, world: World) {
  if (!world.war?.bridges) return;
  for (const l of cutLinks({ layout, bridges: world.war.bridges })) {
    const [x, y] = toScreen(v, l.at[0], l.at[1]);
    const a = layout.zones[l.a], b = layout.zones[l.b];
    const [ax, ay] = toScreen(v, a.x, a.z), [bx, by] = toScreen(v, b.x, b.z);
    const d = Math.hypot(bx - ax, by - ay) || 1;
    // along the link and across it
    const ux = (bx - ax) / d, uy = (by - ay) / d, nx = -uy, ny = ux;
    for (const [o, colour, w] of [[0.6, 'rgba(0,0,0,0.7)', 2.2], [0, WAR_RED, 1.4]] as const) {
      for (const k of [-1.5, 1.5]) {
        const px = x + ux * k + o, py = y + uy * k + o;
        g.line(px - nx * 4, py - ny * 4, px + nx * 4, py + ny * 4, colour, w);
      }
    }
  }
}

/** Pixels of red hatching along an open flank's edge (PLAN.md 21.4). */
export const FLANK_BAND = 5;

/** An open flank: its edge of the map hatched red, where the enemy can come round. */
export function drawOpenFlanks(g: Gfx, v: MapView, world: World) {
  const f = world.war?.flanks;
  if (!f) return;
  for (const side of ['west', 'east'] as const) {
    if (f[side].state !== 'open') continue;
    hatchFlank(g, side === 'west' ? v.x : v.x + v.w - FLANK_BAND, v.y, FLANK_BAND, v.h);
  }
}

/** A band hatched red: an open flank's edge (the war map, the theater map). */
export function hatchFlank(g: Gfx, x: number, y: number, w: number, h: number) {
  const ctx = g.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  g.rect(x, y, w, h, 'rgba(255,40,40,0.25)');
  ctx.strokeStyle = WAR_RED;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = -w; d < h; d += 4) {
    ctx.moveTo(x, y + d + w);
    ctx.lineTo(x + w, y + d);
  }
  ctx.stroke();
  ctx.restore();
}

/** Where a mark goes: on its point, or lifted clear when a zone's figures are there. */
export function markAt(v: MapView, layout: ZoneLayout, px: number, py: number): [number, number] {
  const near = layout.zones.some((z) => {
    const [zx, zy] = toScreen(v, z.x, z.z);
    return Math.abs(zx - px) < 12 && py - zy > -8 && py - zy < 16;
  });
  if (!near) return [px, py];
  // above, or below at the top edge
  return py - 16 > v.y + 5 ? [px, py - 16] : [px, py + 18];
}

/** An attack from one zone's place toward another's, or a burst inside a contested zone. */
function drawArrow(g: Gfx, v: MapView, layout: ZoneLayout, a: WarArrow) {
  const colour = a.side === 'us' ? WAR_BLUE : WAR_RED;
  const grow = Math.max(0, Math.min(1, a.grow ?? 1));
  if (grow <= 0) return;
  const ctx = g.ctx;
  const f = layout.zones[a.from], t = layout.zones[a.to];
  ctx.save();
  ctx.lineCap = 'round';
  if (a.from === a.to) {
    // inside the zone: crossed swords, as it were
    const [x, y] = toScreen(v, f.x, f.z);
    const r = 6 * grow;
    for (const [w, c] of [[2.6, 'rgba(0,0,0,0.7)'], [1.2, colour]] as const) {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.setLineDash(a.planned ? [2, 2] : []);
      ctx.beginPath();
      ctx.arc(x, y + 1, r + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const [x0, y0] = toScreen(v, f.x, f.z), [x1, y1] = toScreen(v, t.x, t.z);
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
  // from just off the start's figures to short of the target's (half way when it was held)
  const s0 = 7, s1 = (a.held ? len * 0.55 : len - 8) * grow + s0 * (1 - grow);
  const ax = x0 + ux * s0, ay = y0 + uy * s0, bx = x0 + ux * Math.max(s0, s1), by = y0 + uy * Math.max(s0, s1);
  const head = (w: number) => {
    ctx.beginPath();
    if (a.held) {
      ctx.moveTo(bx - uy * 4, by + ux * 4);
      ctx.lineTo(bx + uy * 4, by - ux * 4);
    } else {
      ctx.moveTo(bx - ux * 5 - uy * 3.5, by - uy * 5 + ux * 3.5);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx - ux * 5 + uy * 3.5, by - uy * 5 - ux * 3.5);
    }
    ctx.lineWidth = w;
    ctx.stroke();
  };
  for (const [w, c] of [[3.4, 'rgba(0,0,0,0.7)'], [1.6, colour]] as const) {
    ctx.strokeStyle = c;
    ctx.setLineDash(a.planned ? [3, 2] : []);
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.setLineDash([]);
    if (grow >= 1) head(w);
  }
  ctx.restore();
}
