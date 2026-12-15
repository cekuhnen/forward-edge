// The target picks on the theater map (warScreens.ts TheaterScreen): they pick a brigade's
// column for a closer look. As the keyboard's / , [ ]:
//   /  AHEAD   the brigade furthest forward
//   ,  L-R     west to east
//   [  ENEMY   where the enemy is strongest, a brigade leaving our flank open first
//   ]  OURS    us, then the brigades either side (one covering our flank first)
// Stepping as on the war map's offers (offerPicks.ts): a fresh press starts at the first, again soon after steps on.

import { FRONT_WIN } from '../sim/front';
import type { Flank, Flanks } from '../sim/theater';
import type { TheaterColumn } from '../ui/theatermap';
import type { OfferPickCode } from './offerPicks';

/** The column of our own brigade, and those either side of it. */
const OURS = 2;
const WEST = 1;
const EAST = 3;

/** How far into the theater a brigade's front stands, km: whole sectors won and km into its current one. */
const depth = (c: TheaterColumn) => c.sector * FRONT_WIN + c.km;

const tenth = (n: number) => Math.round(n * 10) / 10;

/** The columns a pick walks, west to east indices, in its order. */
export function theaterPickOrder(code: OfferPickCode, cols: TheaterColumn[], flanks: Flanks): number[] {
  const idx = cols.map((_, i) => i);
  const open = (i: number) => (i === WEST && flanks.west.state === 'open') || (i === EAST && flanks.east.state === 'open');
  const covers = (i: number) => (i === WEST && flanks.west.state === 'covered') || (i === EAST && flanks.east.state === 'covered');
  switch (code) {
    case 'Slash':
      return idx.sort((a, b) => depth(cols[b]) - depth(cols[a]) || a - b);
    case 'Comma':
      return idx;
    case 'BracketLeft':
      return idx.sort((a, b) => Number(open(b)) - Number(open(a)) || cols[b].strength - cols[a].strength || a - b);
    case 'BracketRight':
      return [OURS, ...[WEST, EAST].sort((a, b) => Number(covers(b)) - Number(covers(a)) || a - b)];
  }
}

const SIDE_WORD = (i: number) => (i < OURS ? 'LEFT' : 'RIGHT');

function flankLine(f: Flank, side: string): string {
  if (f.state === 'open') return `{red:LEAVES OUR ${side} FLANK OPEN}: THEY CAN COME ROUND IT`;
  if (f.state === 'covered') return `{blue:COVERS OUR ${side} FLANK}: OUR ZONES THERE RECOVER FASTER`;
  return `BESIDE US ON THE ${side}: OUR FLANK IS NEITHER OPEN NOR COVERED`;
}

const flankWord = (f: Flank) => (f.state === 'open' ? '{red:OPEN}' : f.state === 'covered' ? '{blue:COVERED}' : 'EVEN');

/**
 * A closer look at a brigade, two lines of rich text: where it stands against us and its enemy,
 * and what it means for our flanks. `chance` is a neighbour's chance of gaining ground next turn, 0 to 1.
 */
export function theaterLines(i: number, cols: TheaterColumn[], flanks: Flanks, chance: number): string[] {
  const c = cols[i];
  const enemy = c.strength >= 80 ? `{red:ENEMY ${Math.round(c.strength)}}` : `ENEMY ${Math.round(c.strength)}`;
  if (c.ours) {
    const km = c.km > 0 ? `+${c.km}` : String(c.km);
    return [`{blue:YOU}: ${km} KM INTO SECTOR ${c.sector + 1}, ${enemy}`, `LEFT FLANK ${flankWord(flanks.west)}, RIGHT FLANK ${flankWord(flanks.east)}`];
  }
  const gap = tenth(depth(c) - depth(cols[OURS]));
  const where = gap > 0 ? `${gap} KM AHEAD OF US` : gap < 0 ? `${-gap} KM BEHIND US` : 'LEVEL WITH US';
  const first = `${c.name}: ${where}, ${enemy}, ${Math.round(chance * 100)}% TO GAIN GROUND NEXT TURN`;
  const side = SIDE_WORD(i);
  if (i === WEST) return [first, flankLine(flanks.west, side)];
  if (i === EAST) return [first, flankLine(flanks.east, side)];
  return [first, `TWO OVER ON THE ${side}: TOO FAR OFF TO TOUCH OUR FLANKS`];
}
