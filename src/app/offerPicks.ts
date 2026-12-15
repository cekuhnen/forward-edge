// The target picks on the war map's CHOOSE THE MISSION page (warScreens.ts): they pick among
// HQ's offers rather than lock anything. As the keyboard's / , [ ]:
//   /  AHEAD   the offer nearest the front line (contested zones and zones on a border with the enemy)
//   ,  L-R     the offers west to east
//   [  ENEMY   the offers that meet the enemy's plan: spoiling their attack, or where they mass or go
//   ]  OURS    the offers that help HQ's plan: our attack, our flank, or where we mean to go
// A press starts from the first in its order (the second when that one is chosen already);
// pressed again soon after it steps on.

import type { Offer } from '../sim/offers';
import type { WarPlan, ZoneLayout, ZoneState } from '../sim/war';

export type OfferPickCode = 'Slash' | 'Comma' | 'BracketLeft' | 'BracketRight';
export const OFFER_PICKS: { code: OfferPickCode; label: string }[] = [
  { code: 'Slash', label: 'AHEAD' },
  { code: 'Comma', label: 'L-R' },
  { code: 'BracketLeft', label: 'ENEMY' },
  { code: 'BracketRight', label: 'OURS' },
];

/** What a pick says when no offer fits it. */
export const OFFER_PICK_NONE: Partial<Record<OfferPickCode, string>> = {
  BracketLeft: 'NO OFFER MEETS THEIR PLAN',
  BracketRight: 'NO OFFER HELPS OUR PLAN',
};

/** Zone steps from each zone to the front: 0 for a contested zone or one bordering the other side. */
export function frontDepth(layout: ZoneLayout, zones: ZoneState[]): number[] {
  const ours = (i: number) => zones[i]?.owner === 'us';
  const depth = layout.zones.map(() => Infinity);
  const queue: number[] = [];
  layout.zones.forEach((z, i) => {
    if (zones[i]?.owner === 'contested' || z.neighbours.some((n) => ours(n) !== ours(i))) {
      depth[i] = 0;
      queue.push(i);
    }
  });
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    for (const n of layout.zones[i].neighbours) {
      if (depth[n] > depth[i] + 1) {
        depth[n] = depth[i] + 1;
        queue.push(n);
      }
    }
  }
  return depth;
}

/** The offers a pick walks, as indices into `offers`, in its order. */
export function offerPickOrder(code: OfferPickCode, offers: Offer[], layout: ZoneLayout, zones: ZoneState[], plan: WarPlan | undefined): number[] {
  const depth = frontDepth(layout, zones);
  const idx = offers.map((_, i) => i);
  const west = (a: number, b: number) => offers[a].x - offers[b].x || offers[a].z - offers[b].z;
  const near = (a: number, b: number) => depth[offers[a].zone] - depth[offers[b].zone] || west(a, b);
  const touches = (o: Offer, ...ts: (WarPlan['enemy'] | undefined)[]) => ts.some((t) => t && (o.zone === t.to || o.zone === t.from));
  // first the offers made for it, then the rest that touch the plan, nearest the front first
  const ranked = (keep: (o: Offer) => boolean, first: (o: Offer) => number) =>
    idx.filter((i) => keep(offers[i])).sort((a, b) => first(offers[a]) - first(offers[b]) || near(a, b));
  switch (code) {
    case 'Slash':
      return idx.sort(near);
    case 'Comma':
      return idx.sort(west);
    case 'BracketLeft':
      return ranked((o) => o.kind === 'spoil' || touches(o, plan?.enemy, plan?.second), (o) => (o.kind === 'spoil' ? 0 : 1));
    case 'BracketRight':
      return ranked((o) => o.kind === 'attack' || o.kind === 'flank' || touches(o, plan?.ours), (o) => (o.kind === 'attack' ? 0 : o.kind === 'flank' ? 1 : 2));
  }
}

/** The offer a pick lands on: a new run starts at the first (the second when that is chosen); again, the next after the chosen one. */
export function offerPick(order: number[], chosen: number, again: boolean): number | null {
  if (order.length === 0) return null;
  const at = order.indexOf(chosen);
  if (again) return order[(at + 1) % order.length];
  return order.length > 1 && at === 0 ? order[1] : order[0];
}
