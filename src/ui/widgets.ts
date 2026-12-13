// Clickable parts of the menu screens. A screen registers each widget's box while it draws;
// clicks are tested against the boxes of the last frame drawn. Keys keep working beside the mouse.

import { lineHeight, textWidth, type FontName } from './font';
import type { Gfx } from './gfx';
import { METAL, PAPER } from './theme';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Hit extends Box {
  act: () => void;
}

const inside = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

export class Hits {
  private drawn: Hit[] = [];
  private drawing: Hit[] = [];
  /** Margins round small buttons: they take a click only when nothing is hit exactly. */
  private nearDrawn: Hit[] = [];
  private nearDrawing: Hit[] = [];
  /** Mouse position in logical pixels, or null when outside the screen. */
  mouse: [number, number] | null = null;

  begin() {
    this.drawing = [];
    this.nearDrawing = [];
  }

  end() {
    this.drawn = this.drawing;
    this.nearDrawn = this.nearDrawing;
  }

  add(b: Box, act: () => void) {
    this.drawing.push({ ...b, act });
  }

  /** A click area round `b`, `pad` wider on each side, used when no exact area is hit. */
  addNear(b: Box, pad: number, act: () => void) {
    this.nearDrawing.push({ x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2, act });
  }

  over(b: Box): boolean {
    return !!this.mouse && inside(b, this.mouse[0], this.mouse[1]);
  }

  /** Run the topmost widget under (x, y). True if one was hit. */
  click(x: number, y: number): boolean {
    for (const list of [this.drawn, this.nearDrawn]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const h = list[i];
        if (inside(h, x, y)) {
          h.act();
          return true;
        }
      }
    }
    return false;
  }

  /** True when the pointer is over something clickable, for the cursor. */
  get pointing(): boolean {
    const m = this.mouse;
    return !!m && [...this.drawing, ...this.nearDrawing].some((h) => inside(h, m[0], m[1]));
  }
}

export type ButtonStyle = 'cyan' | 'green' | 'red' | 'grey' | 'blue' | 'yellow' | 'orange';

const STYLES: Record<ButtonStyle, { fill: string; hi: string; lo: string; text: string; hover: string }> = {
  cyan: { fill: '#20d8c0', hi: '#90fff0', lo: '#108878', text: PAPER.ink, hover: '#60f0e0' },
  green: { fill: METAL.green, hi: METAL.greenHi, lo: '#0c5814', text: PAPER.bg, hover: '#30d040' },
  red: { fill: METAL.red, hi: METAL.redHi, lo: '#580808', text: '#300000', hover: '#e02828' },
  grey: { fill: '#9898a0', hi: '#d8d8e0', lo: '#505058', text: PAPER.ink, hover: '#b8b8c0' },
  blue: { fill: METAL.sky, hi: METAL.skyHi, lo: '#101870', text: '#ffffff', hover: '#3048e0' },
  yellow: { fill: '#f0d040', hi: '#fff0a0', lo: '#9a8010', text: PAPER.ink, hover: '#f8e070' },
  orange: { fill: '#e09060', hi: '#ffc8a0', lo: '#905030', text: '#ffffff', hover: '#f0a878' },
};

export interface ButtonOpts {
  style?: ButtonStyle;
  font?: FontName;
  /** Keyboard focus is on it. */
  focus?: boolean;
  /** Greyed out and not clickable. */
  disabled?: boolean;
  /** Second line under the label. */
  sub?: string;
}

/** Bevelled button with a centred label. */
export function button(g: Gfx, hits: Hits, b: Box, label: string, act: () => void, o: ButtonOpts = {}) {
  const st = STYLES[o.style ?? 'cyan'];
  const hover = !o.disabled && hits.over(b);
  g.rect(b.x, b.y, b.w, b.h, o.disabled ? '#c0c0c4' : hover ? st.hover : st.fill);
  g.rect(b.x, b.y, b.w, 1, st.hi);
  g.rect(b.x, b.y, 1, b.h, st.hi);
  g.rect(b.x, b.y + b.h - 1, b.w, 1, st.lo);
  g.rect(b.x + b.w - 1, b.y, 1, b.h, st.lo);
  const font = o.font ?? 'bold';
  const lh = lineHeight(font);
  const lines = o.sub ? [label, o.sub] : [label];
  const top = Math.round(b.y + (b.h - (lines.length * lh - 2)) / 2);
  lines.forEach((l, i) => g.text(l, b.x + b.w / 2, top + i * lh, o.disabled ? '#888890' : st.text, font, 'center'));
  if (o.focus) g.frame(b.x - 2, b.y - 2, b.w + 4, b.h + 4, '#f8e030');
  if (!o.disabled) {
    hits.add(b, act);
    // and a little past the drawn edge, easier to hit with a finger
    hits.addNear(b, 3, act);
  }
}

/** Width a button needs for its label. */
export function buttonWidth(label: string, font: FontName = 'bold', pad = 8): number {
  return textWidth(label, font) + pad * 2;
}

/** An invisible click area (a station on a drawing, a row of a list). */
export function area(hits: Hits, b: Box, act: () => void) {
  hits.add(b, act);
}

export interface RowOpts {
  selected?: boolean;
  disabled?: boolean;
  /** Width of the picture tile. */
  picW?: number;
}

const TEAL = '#10a8a0', FADED = '#c4c4c8';

/** A choice on paper: picture on the left, a coloured title and a few lines of text.
 * The chosen one is boxed in black with a blue title, the others teal and grey. */
export function choiceRow(g: Gfx, hits: Hits, b: Box, pic: (b: Box) => void, title: string, text: string, act: () => void, o: RowOpts = {}) {
  const pw = o.picW ?? 30;
  const hover = !o.disabled && hits.over(b);
  if (o.selected) g.frame(b.x, b.y, b.w, b.h, PAPER.ink);
  else if (hover) g.frame(b.x, b.y, b.w, b.h, '#b0b0b8');
  pic({ x: b.x + 6, y: b.y + 3, w: pw, h: b.h - 6 });
  const tx = b.x + pw + 16;
  const tc = o.disabled ? FADED : o.selected ? PAPER.blue : TEAL;
  const bc = o.disabled ? FADED : o.selected ? PAPER.ink : PAPER.text;
  g.text(title, tx, b.y + 3, tc, 'body');
  g.rich(text, tx, b.y + 13, b.w - pw - 22, bc, o.disabled ? FADED_COLORS : PAPER_COLORS_LOCAL);
  if (!o.disabled) hits.add(b, act);
}

const PAPER_COLORS_LOCAL: Record<string, string> = { blue: PAPER.blue, red: PAPER.red, green: PAPER.green, ink: PAPER.ink };
/** A choice you cannot take is all grey, its warnings too (an unknown name would be read as a CSS colour). */
const FADED_COLORS: Record<string, string> = { blue: FADED, red: FADED, green: FADED, ink: FADED, grey: FADED };

/** Stacked radio buttons: a red lamp for the chosen line, dark grey for the rest. */
export function radioStack(g: Gfx, hits: Hits, x: number, y: number, w: number, options: string[], sel: number, pick: (i: number) => void, rowH = 9): number {
  options.forEach((label, i) => {
    const yy = y + i * rowH;
    const on = i === sel;
    g.rect(x, yy, 14, rowH - 1, '#202024');
    g.rect(x + 1, yy + 1, 12, rowH - 3, on ? '#e02020' : '#55555c');
    g.rect(x + 1, yy + 1, 12, 1, on ? '#ff8070' : '#7a7a82');
    const [head, ...rest] = label.split(':');
    const c = on ? PAPER.ink : PAPER.text;
    if (rest.length) {
      g.text(head + ':', x + 20, yy, c, 'body');
      g.text(rest.join(':'), x + 20 + textWidth(head + ':', 'body') + 1, yy, c, 'body');
    } else g.text(label, x + 20, yy, c, 'body');
    hits.add({ x, y: yy, w, h: rowH }, () => pick(i));
  });
  return options.length * rowH;
}

/** The pad's pointer in menus: a small white arrow with a black edge, tip at (x, y). */
export function drawPadPointer(g: Gfx, x: number, y: number) {
  const pts: [number, number][] = [[x, y], [x, y + 9], [x + 2.5, y + 6.5], [x + 4.5, y + 10], [x + 6, y + 9.2], [x + 4, y + 5.8], [x + 7, y + 5.8]];
  const out: [number, number][] = pts.map(([px, py]) => [px, py]);
  g.poly(out, '#000000');
  g.polyline([...out, out[0]], '#000000', 1.6);
  g.poly(pts.map(([px, py]) => [px + (px - x) * -0.12 + 0.6, py + (py - y) * -0.12 + 0.9]), '#ffffff');
}
