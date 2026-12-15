// The war's strength as pieces on the map (PLAN.md 21.1): each zone draws one troop symbol per
// strength point, like the armies on a RISK board, so a sector reads as full of troops rather than
// as a handful of figures. The pieces stand at places fixed by the zone (a strength lost takes
// the last one away; nothing jumps), clear of the zone's tag at its place, of its border and of
// each other.
//
// What they are: an enemy zone takes its mix from the groups the stored order of battle has in it
// (orbat.ts), else the region's usual mix; ours are armour and infantry. Enemy zones with none of
// ours next door are not seen: their pieces are grey, rounded to the nearest 2, and the usual mix.
//
// Pure: no DOM. Drawing is in zonemap.ts.

import { rng } from '../sim/math';
import { REGION } from '../sim/region';
import type { XZ } from '../sim/terrain';
import type { UnitKind } from '../sim/units';
import { zoneAt, type WarMap, type Zone, type ZoneLayout } from '../sim/war';
import { SYMBOL_OF, SYMBOL_ORDER, type TroopSymbol } from './mapdraw';

export interface ZonePiece {
  x: number;
  z: number;
  sym: TroopSymbol;
  side: 'us' | 'enemy';
  /** Not seen: grey, and its count only a guess. */
  faded: boolean;
}

/** Slots made per zone: the most a contested zone can show is both sides' full strength. */
const SLOTS = 20;
/** Kept this many pieces' spacing clear of the zone's place, where its tag is. */
const TAG_CLEAR = 1.6;
/** Ours, in turn. */
const OUR_MIX: TroopSymbol[] = ['armor', 'infantry', 'armor', 'armor', 'infantry'];

function inside(poly: XZ[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

function edgeDistance(poly: XZ[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return best;
}

const slotCache = new Map<string, XZ[]>();

/**
 * A zone's piece places, in the order they fill: the same for the same layout and spacing.
 * `gap` is the spacing between pieces, metres; it shrinks where the zone is too small for all.
 */
export function zoneSlots(layout: ZoneLayout, zone: Zone, gap: number): XZ[] {
  const key = `${layout.key}:${zone.id}:${Math.round(gap)}`;
  const hit = slotCache.get(key);
  if (hit) return hit;
  const rand = rng(zone.id * 7919 + 131);
  const out: XZ[] = [];
  const xs = zone.poly.map((p) => p[0]), zs = zone.poly.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  for (let g = gap; out.length < SLOTS && g > gap * 0.2; g *= 0.8) {
    for (let tries = 0; tries < 400 && out.length < SLOTS; tries++) {
      const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
      if (!inside(zone.poly, x, z)) continue;
      if (edgeDistance(zone.poly, x, z) < g * 0.6) continue;
      if (Math.hypot(x - zone.x, z - zone.z) < g * TAG_CLEAR) continue;
      if (out.some(([px, pz]) => Math.hypot(px - x, pz - z) < g)) continue;
      out.push([x, z]);
    }
  }
  // a sliver of a zone: the rest stack round its place
  for (let k = out.length; k < SLOTS; k++) {
    const a = k * 2.4;
    out.push([zone.x + Math.cos(a) * gap * TAG_CLEAR, zone.z + Math.sin(a) * gap * TAG_CLEAR]);
  }
  // fill from the middle out, so a weak zone's few pieces sit near its tag rather than in a corner
  out.sort((a, b) => Math.hypot(a[0] - zone.x, a[1] - zone.z) - Math.hypot(b[0] - zone.x, b[1] - zone.z));
  slotCache.set(key, out);
  return out;
}

/** `n` symbols in the proportions of `kinds`, each kind present while there is room, in the legend's order. */
export function mixOf(kinds: UnitKind[], n: number): TroopSymbol[] {
  const count = new Map<TroopSymbol, number>();
  for (const k of kinds) {
    const s = SYMBOL_OF[k];
    if (s) count.set(s, (count.get(s) ?? 0) + 1);
  }
  const total = [...count.values()].reduce((a, b) => a + b, 0);
  if (!total || n <= 0) return Array<TroopSymbol>(Math.max(0, n)).fill('armor');
  const kinds_ = SYMBOL_ORDER.filter((s) => count.has(s));
  // one each while there is room, the most common first; then the rest by largest remainder
  const byCount = [...kinds_].sort((a, b) => count.get(b)! - count.get(a)!);
  const got = new Map<TroopSymbol, number>(byCount.slice(0, n).map((s) => [s, 1]));
  let left = n - got.size;
  if (left > 0) {
    const want = byCount.map((s) => ({ s, w: (count.get(s)! / total) * n - (got.get(s) ?? 0) }));
    while (left-- > 0) {
      want.sort((a, b) => b.w - a.w);
      got.set(want[0].s, (got.get(want[0].s) ?? 0) + 1);
      want[0].w -= 1;
    }
  }
  return kinds_.flatMap((s) => Array<TroopSymbol>(got.get(s) ?? 0).fill(s));
}

/** Pieces shown for a strength: one each, or one per `per`; at least one where there is any. */
const piecesFor = (strength: number, per: number) => (strength > 0 ? Math.max(1, Math.round(strength / per)) : 0);

export interface PieceOptions {
  /** Spacing between pieces, metres. */
  gap: number;
  /** Strength each piece stands for: 1, or 2 on a small map. */
  per?: number;
}

/** Every zone's pieces. */
export function zonePieces(map: WarMap, o: PieceOptions): ZonePiece[] {
  const { layout, zones } = map;
  const per = o.per ?? 1;
  const usual = REGION.themes.flatMap((t) => t.kinds);
  // the stored groups' kinds, by the zone they stand in
  const seen = new Map<number, UnitKind[]>();
  for (const g of map.orbat?.groups ?? []) {
    const i = zoneAt(layout, g.x, g.z);
    seen.set(i, [...(seen.get(i) ?? []), ...g.units.map((u) => u.kind)]);
  }
  const out: ZonePiece[] = [];
  for (const zone of layout.zones) {
    const s = zones[zone.id];
    const slots = zoneSlots(layout, zone, o.gap);
    const known = s.owner !== 'enemy' || zone.neighbours.some((n) => zones[n].owner !== 'enemy');
    // a contested zone: the enemy on the even slots, ours on the odd
    const step = s.owner === 'contested' ? 2 : 1;
    if (s.owner !== 'enemy' && s.us > 0) {
      const n = Math.min(SLOTS / step, piecesFor(s.us, per));
      for (let k = 0; k < n; k++) {
        const [x, z] = slots[k * step + (step - 1)];
        out.push({ x, z, sym: OUR_MIX[k % OUR_MIX.length], side: 'us', faded: false });
      }
    }
    if (s.owner !== 'us' && s.enemy > 0) {
      // not seen: a guess to the nearest 2
      const guess = Math.max(2, Math.round(s.enemy / per / 2) * 2);
      const n = Math.min(SLOTS / step, known ? piecesFor(s.enemy, per) : guess);
      const mix = mixOf(known && seen.has(zone.id) ? seen.get(zone.id)! : usual, n);
      for (let k = 0; k < n; k++) {
        const [x, z] = slots[k * step];
        out.push({ x, z, sym: mix[k], side: 'enemy', faded: !known });
      }
    }
  }
  return out;
}
