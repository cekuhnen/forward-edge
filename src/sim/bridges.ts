// Dropping a bridge in flight (PLAN.md 24.2). Each bridge has spans over its water, pier to pier
// or pier to abutment (terrain.ts spanBounds). A warhead that bursts on a span, or under it on its
// pier, wears it: two Hellfires drop one, a dozen rockets do, the 30 mm does nothing to concrete.
// A span down takes the deck away there (terrain.ts deckAt), so the ground is the river again,
// and the bridge is down. The war keeps which spans fell (war.ts BridgeRecord); each flight
// starts from that.

import { pontoonBounds, spanBounds, spanCount, type Bridge, type World } from './terrain';
import type { BridgeRecord } from './war';
import type { Vec3 } from './vec';

/** A span's wear from one warhead bursting on it: 1 drops it. */
export const SPAN_HARM = { hellfire: 0.5, rocket: 1 / 12 } as const;
/** A pontoon's (PLAN.md 24.4): one Hellfire or four rockets sink a section, and it is cut. */
export const PONTOON_HARM = { hellfire: 1, rocket: 1 / 4 } as const;
/** The span number that means a bridge's pontoon, in hits and drops. */
export const PONTOON = -1;

/**
 * DROP THE BRIDGE's primary (PLAN.md 24.5): no group of units but the bridge itself, done when
 * one of its spans falls (combat.ts `bridgeGoal`). Beside troops.ts's own: COLUMN_GROUP and the battery.
 */
export const BRIDGE_GROUP = 1850;
/** How far off a span a burst still wears it, metres (less the further off). */
const SPAN_REACH = { hellfire: 5, rocket: 3 } as const;
/** Within this of it, in full: a burst on the parapet, or on a truck on the deck, metres. */
const SPAN_CORE = 1.5;
/** A burst this high over the deck is on the deck (a vehicle on it, the parapets), metres. */
const OVER = 2.5;
/** Under the deck the spans' piers take a burst down to the water and a little below. */
const UNDER = 1.1;

export type SpanWeapon = keyof typeof SPAN_HARM;

/** One warhead's wear on a span. */
export interface SpanHit {
  bridge: number;
  span: number;
  f: number;
}

/** A span that just fell (`span` PONTOON: its pontoon sank). */
export interface SpanDrop {
  bridge: number;
  span: number;
}

/** Where (x, z) lies in a bridge's own frame: along the road from the middle, and across it. */
function local(b: Bridge, x: number, z: number): { u: number; v: number } {
  const dx = x - b.x, dz = z - b.z;
  return { u: dx * b.ux + dz * b.uz, v: -dx * b.uz + dz * b.ux };
}

/** The deck's top at `u` along the road. */
function deckTop(b: Bridge, u: number): number {
  return b.ya + ((b.yb - b.ya) * (u / b.half + 1)) / 2;
}

/** Is span `k` down? */
export function spanDown(b: Bridge, k: number): boolean {
  return !!b.fallen?.includes(k);
}

/** A bridge with any span down: nothing drives across (but a pontoon beside it). */
export function bridgeDown(b: Bridge): boolean {
  return !!b.fallen?.length;
}

/** A bridge down and no pontoon to cross by: the river is cut there. */
export function bridgeClosed(b: Bridge): boolean {
  return bridgeDown(b) && !b.pontoon;
}

/** The spans a warhead bursting at `at` wears, and how much. */
export function spanHits(world: World, at: Vec3, kind: SpanWeapon): SpanHit[] {
  const out: SpanHit[] = [];
  const reach = SPAN_REACH[kind];
  (world.bridges ?? []).forEach((b, i) => {
    // a quick test first: nowhere near this bridge
    if (Math.abs(at[0] - b.x) > b.half + reach + b.side || Math.abs(at[2] - b.z) > b.half + reach + b.side) return;
    const { u, v } = local(b, at[0], at[2]);
    const top = deckTop(b, Math.max(-b.half, Math.min(b.half, u)));
    // above the deck or below the water: how far off it, up or down
    const dy = at[1] > top + OVER ? at[1] - top - OVER : at[1] < b.water - UNDER ? b.water - UNDER - at[1] : 0;
    const dv = Math.max(0, Math.abs(v) - b.side);
    for (let k = 0; k < spanCount(b); k++) {
      if (spanDown(b, k)) continue;
      const [u0, u1] = spanBounds(b, k);
      const du = u < u0 ? u0 - u : u > u1 ? u - u1 : 0;
      const d = Math.hypot(du, dv, dy);
      if (d > reach) continue;
      out.push({ bridge: i, span: k, f: SPAN_HARM[kind] * (d <= SPAN_CORE ? 1 : 1 - (0.5 * (d - SPAN_CORE)) / (reach - SPAN_CORE)) });
    }
    // its pontoon, on the water beside it
    if (b.pontoon) {
      const p = pontoonBounds(b);
      const du = u < p.u0 ? p.u0 - u : u > p.u1 ? u - p.u1 : 0;
      const dw = v < p.v0 ? p.v0 - v : v > p.v1 ? v - p.v1 : 0;
      const dh = at[1] > p.top + OVER ? at[1] - p.top - OVER : at[1] < b.water - UNDER ? b.water - UNDER - at[1] : 0;
      const d = Math.hypot(du, dw, dh);
      if (d <= reach) out.push({ bridge: i, span: PONTOON, f: PONTOON_HARM[kind] * (d <= SPAN_CORE ? 1 : 1 - (0.5 * (d - SPAN_CORE)) / (reach - SPAN_CORE)) });
    }
  });
  return out;
}

/** Wear the spans; those worn through fall. */
export function wearSpans(world: World, hits: SpanHit[]): SpanDrop[] {
  const drops: SpanDrop[] = [];
  for (const h of hits) {
    const b = world.bridges?.[h.bridge];
    if (!b) continue;
    if (h.span === PONTOON) {
      if (!b.pontoon) continue;
      b.pontoonWear = (b.pontoonWear ?? 0) + h.f;
      if (b.pontoonWear < 1 - 1e-9) continue;
      dropSpan(world, h.bridge, PONTOON);
      drops.push({ bridge: h.bridge, span: PONTOON });
      continue;
    }
    if (spanDown(b, h.span)) continue;
    const wear = (b.wear ??= Array.from({ length: spanCount(b) }, () => 0));
    wear[h.span] += h.f;
    if (wear[h.span] < 1 - 1e-9) continue;
    dropSpan(world, h.bridge, h.span);
    drops.push({ bridge: h.bridge, span: h.span });
  }
  return drops;
}

/** Span `k` of bridge `i` falls, or its pontoon sinks (also as the co-op host tells it). False if it was down already. */
export function dropSpan(world: World, i: number, k: number): boolean {
  const b = world.bridges?.[i];
  if (k === PONTOON && b?.pontoon) {
    b.pontoon = false;
    return true;
  }
  if (!b || k < 0 || k >= spanCount(b) || spanDown(b, k)) return false;
  b.fallen = [...(b.fallen ?? []), k].sort((a, c) => a - c);
  return true;
}

/** The span a bridge down in the war has lost when it doesn't say: the middle one. */
function middle(b: Bridge): number {
  return Math.floor(spanCount(b) / 2);
}

/** Each bridge as the war has it, before a flight: down ones without their spans, all wear gone. */
export function setBridges(world: World, states: BridgeRecord[] | undefined) {
  (world.bridges ?? []).forEach((b, i) => {
    const s = states?.[i];
    b.fallen = s?.state === 'down' || s?.state === 'pontoon' ? [...(s.spans?.length ? s.spans : [middle(b)])] : undefined;
    b.wear = undefined;
    b.pontoon = s?.state === 'pontoon' || undefined;
    b.pontoonWear = undefined;
  });
}

/** The war's bridges after a flight: those that fell in it, or whose pontoon sank, are down, with the spans that fell. */
export function bridgesAfter(world: World, before: BridgeRecord[]): BridgeRecord[] {
  return (world.bridges ?? []).map((b, i) => {
    const was = before[i] ?? { state: 'up' };
    if (!bridgeClosed(b) || was.state === 'down') return was;
    return { state: 'down', turns: 0, spans: [...b.fallen!], ...(was.rebuild ? { rebuild: was.rebuild } : {}) };
  });
}

/** Bridges dropped in this flight (or their pontoon sunk): closed now and not down in the war before it. */
export function droppedIn(world: World, before: BridgeRecord[]): number[] {
  return (world.bridges ?? []).map((b, i) => (bridgeClosed(b) && before[i]?.state !== 'down' ? i : -1)).filter((i) => i >= 0);
}

/** Is (x, z) on span `d`'s deck (or where it was)? */
export function onSpan(world: World, d: SpanDrop, x: number, z: number): boolean {
  const b = world.bridges?.[d.bridge];
  if (!b) return false;
  const { u, v } = local(b, x, z);
  if (d.span === PONTOON) {
    const p = pontoonBounds(b);
    return u >= p.u0 - 0.5 && u <= p.u1 + 0.5 && v >= p.v0 - 0.5 && v <= p.v1 + 0.5;
  }
  const [u0, u1] = spanBounds(b, d.span);
  return Math.abs(v) <= b.side + 0.5 && u >= u0 - 0.5 && u <= u1 + 0.5;
}

/** A span's middle on the deck's top (or the pontoon's). */
export function spanMiddle(b: Bridge, k: number): Vec3 {
  if (k === PONTOON) {
    const p = pontoonBounds(b), v = (p.v0 + p.v1) / 2;
    return [b.x - b.uz * v, p.top + 0.3, b.z + b.ux * v];
  }
  const [u0, u1] = spanBounds(b, k);
  const u = (u0 + u1) / 2;
  return [b.x + b.ux * u, deckTop(b, u) + 0.3, b.z + b.uz * u];
}

/**
 * The standing span nearest the line `fwd` from `eye` within `angle` (or within the span itself,
 * close in), out to `range` and in sight: what a Hellfire fired with no lock goes for.
 */
export function spanInSight(world: World, eye: Vec3, fwd: Vec3, range: number, angle: number, seen: (p: Vec3) => boolean): (SpanDrop & { p: Vec3 }) | null {
  let best: (SpanDrop & { p: Vec3 }) | null = null;
  let bestOff = Infinity;
  (world.bridges ?? []).forEach((b, i) => {
    for (let k = b.pontoon ? PONTOON : 0; k < spanCount(b); k++) {
      if (k >= 0 && spanDown(b, k)) continue;
      const p = spanMiddle(b, k);
      const d: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
      const r = Math.hypot(d[0], d[1], d[2]);
      if (r > range || r < 1) continue;
      const cos = (d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2]) / r;
      const off = Math.acos(Math.max(-1, Math.min(1, cos)));
      const [u0, u1] = k === PONTOON ? [pontoonBounds(b).u0, pontoonBounds(b).u1] : spanBounds(b, k);
      if (off > Math.max(angle, Math.atan((u1 - u0) / 2 / r)) || off >= bestOff) continue;
      if (!seen(p)) continue;
      best = { bridge: i, span: k, p };
      bestOff = off;
    }
  });
  return best;
}
