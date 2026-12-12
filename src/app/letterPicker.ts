// A letter picker for typing without a keyboard: a grid of letters on screen. With a pad the
// D-pad moves the highlight, A types the letter (PadPick), B deletes, START ends (Enter); every
// cell can also be clicked or tapped (an iPad without a keyboard). It types the pilot's name on
// the roster and the countersign at a base.

import type { Gfx } from '../ui/gfx';
import type { Hits } from '../ui/widgets';

/** Cells that are not a letter. */
export const SPACE = 'SPC', DELETE = 'DEL', DONE = 'OK';

/** Letters only: the countersign. */
export const LETTERS = ['ABCDEFGHIJ', 'KLMNOPQRST', 'UVWXYZ'].map((r) => [...r]).concat([[DELETE, DONE]]);
/** A pilot's name: letters, digits and a few marks. */
export const NAME_CHARS = ['ABCDEFGHIJ', 'KLMNOPQRST', "UVWXYZ.'-", '0123456789'].map((r) => [...r]).concat([[SPACE, DELETE, DONE]]);

/** What a press on the picker comes to. */
export type PickResult = { char: string } | { del: true } | { done: true } | null;

export class LetterPicker {
  row = 0;
  col = 0;
  /** How far along a row the player last moved, 0 to 1 (null: not yet). */
  private at: number | null = null;

  /** Back to the first letter. */
  reset() {
    this.row = this.col = 0;
    this.at = null;
  }

  constructor(readonly grid: string[][]) {}

  get cell(): string {
    return this.grid[this.row][this.col];
  }

  /** A key on the picker: arrows move, PadPick takes the cell. Other keys are not its business. */
  key(code: string): PickResult {
    const g = this.grid;
    const along = () => (this.at = (this.col + 0.5) / g[this.row].length);
    if (code === 'ArrowLeft') {
      this.col = (this.col + g[this.row].length - 1) % g[this.row].length;
      along();
    } else if (code === 'ArrowRight') {
      this.col = (this.col + 1) % g[this.row].length;
      along();
    } else if (code === 'ArrowUp' || code === 'ArrowDown') {
      // keep the place across the rows the player chose last, as near as each row allows
      if (this.at === null) along();
      this.row = (this.row + (code === 'ArrowUp' ? g.length - 1 : 1)) % g.length;
      this.col = Math.min(g[this.row].length - 1, Math.floor(this.at! * g[this.row].length));
    } else if (code === 'PadPick') return this.take(this.cell);
    return null;
  }

  /** What picking a cell does. */
  take(cell: string): PickResult {
    if (cell === DELETE) return { del: true };
    if (cell === DONE) return { done: true };
    return { char: cell === SPACE ? ' ' : cell };
  }

  /** The grid's size on screen. */
  size(): { w: number; h: number } {
    return { w: CELL_W * Math.max(...this.grid.map((r) => r.length)), h: CELL_H * this.grid.length };
  }

  /**
   * Draw the grid with its top left at x, y; a click on a cell picks it (and moves the highlight
   * there). `showCursor` draws the highlight (the pad is in use).
   */
  draw(g: Gfx, hits: Hits, x: number, y: number, c: PickerColours, showCursor: boolean, pick: (r: PickResult) => void) {
    const cols = Math.max(...this.grid.map((r) => r.length));
    this.grid.forEach((row, ri) => {
      // short rows: the word cells share the full width
      const w = row.length < cols && row[0].length > 1 ? Math.floor((cols * CELL_W) / row.length) : CELL_W;
      row.forEach((cell, ci) => {
        const b = { x: x + ci * w, y: y + ri * CELL_H, w: w - 1, h: CELL_H - 1 };
        const sel = showCursor && ri === this.row && ci === this.col;
        const over = hits.over(b);
        g.rect(b.x, b.y, b.w, b.h, sel ? c.cursor : over ? c.hover : c.cell);
        const word = cell.length > 1;
        g.text(cell, b.x + b.w / 2, b.y + (word ? 3 : 2), sel ? c.cursorText : word ? c.word : c.text, word ? 'small' : 'big', 'center');
        hits.add(b, () => {
          this.row = ri;
          this.col = ci;
          this.at = (ci + 0.5) / row.length;
          pick(this.take(cell));
        });
      });
    });
  }
}

export const CELL_W = 13, CELL_H = 11;

export interface PickerColours {
  cell: string;
  hover: string;
  text: string;
  word: string;
  cursor: string;
  cursorText: string;
}

/** Should the picker be on screen: a pad is in use, or the device is touch only. */
export function wantPicker(padActive: boolean): boolean {
  return padActive || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches);
}
