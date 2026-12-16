// The target picks as menu buttons and keys (/ , [ ]), and how a run of them steps: used by the
// theater map (warScreens.ts TheaterScreen, theaterPicks.ts) to pick a brigade for a closer look.
// A press starts from the first in its order (the second when that one is chosen already);
// pressed again soon after it steps on.

export type OfferPickCode = 'Slash' | 'Comma' | 'BracketLeft' | 'BracketRight';
export const OFFER_PICKS: { code: OfferPickCode; label: string }[] = [
  { code: 'Slash', label: 'AHEAD' },
  { code: 'Comma', label: 'L-R' },
  { code: 'BracketLeft', label: 'ENEMY' },
  { code: 'BracketRight', label: 'OURS' },
];

/** The entry a pick lands on: a new run starts at the first (the second when that is chosen); again, the next after the chosen one. */
export function offerPick(order: number[], chosen: number, again: boolean): number | null {
  if (order.length === 0) return null;
  const at = order.indexOf(chosen);
  if (again) return order[(at + 1) % order.length];
  return order.length > 1 && at === 0 ? order[1] : order[0];
}
