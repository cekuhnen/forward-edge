// Bitmap fonts drawn as filled squares, so text stays crisp at any scale
// and turns into real pixels in retro mode. Glyphs are rows, top to bottom,
// with the leftmost pixel in the highest bit.

// 5 x 7
const BIG: Record<string, number[]> = {
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [31, 2, 4, 2, 1, 17, 14], '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8], '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 17, 31, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 17, 10, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  ' ': [0, 0, 0, 0, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12], ',': [0, 0, 0, 0, 12, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0], '/': [0, 1, 2, 4, 8, 16, 0],
  '+': [0, 4, 4, 31, 4, 4, 0], '%': [24, 25, 2, 4, 8, 19, 3], "'": [12, 4, 8, 0, 0, 0, 0],
  '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8], '!': [4, 4, 4, 4, 4, 0, 4],
  '?': [14, 17, 1, 2, 4, 0, 4], '=': [0, 0, 31, 0, 31, 0, 0], '<': [2, 4, 8, 16, 8, 4, 2],
  '>': [8, 4, 2, 1, 2, 4, 8], '*': [0, 4, 21, 14, 21, 4, 0], '#': [10, 10, 31, 10, 31, 10, 10],
  '"': [10, 10, 0, 0, 0, 0, 0], '&': [12, 18, 20, 8, 21, 18, 13], ';': [0, 12, 12, 0, 12, 4, 8],
  '[': [14, 8, 8, 8, 8, 8, 14], ']': [14, 2, 2, 2, 2, 2, 14],
};

// 3 x 5
const SMALL: Record<string, number[]> = {
  '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7], '3': [7, 1, 3, 1, 7], '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7], '6': [7, 4, 7, 5, 7], '7': [7, 1, 1, 2, 2], '8': [7, 5, 7, 5, 7], '9': [7, 5, 7, 1, 7],
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [7, 4, 4, 4, 7], D: [6, 5, 5, 5, 6], E: [7, 4, 6, 4, 7],
  F: [7, 4, 6, 4, 4], G: [7, 4, 5, 5, 7], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 7],
  K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7], M: [5, 7, 7, 5, 5], N: [6, 5, 5, 5, 5], O: [7, 5, 5, 5, 7],
  P: [7, 5, 7, 4, 4], Q: [7, 5, 5, 7, 1], R: [6, 5, 6, 5, 5], S: [7, 4, 7, 1, 7], T: [7, 2, 2, 2, 2],
  U: [5, 5, 5, 5, 7], V: [5, 5, 5, 5, 2], W: [5, 5, 7, 7, 5], X: [5, 5, 2, 5, 5], Y: [5, 5, 2, 2, 2],
  Z: [7, 1, 2, 4, 7], ' ': [0, 0, 0, 0, 0], '-': [0, 0, 7, 0, 0], '.': [0, 0, 0, 0, 2], ',': [0, 0, 0, 2, 4], '+': [0, 2, 7, 2, 0], '=': [0, 7, 0, 7, 0],
  ':': [0, 2, 0, 2, 0], '/': [1, 1, 2, 4, 4], '%': [5, 1, 2, 4, 5], "'": [2, 2, 0, 0, 0], '"': [5, 5, 0, 0, 0],
  '?': [7, 1, 2, 0, 2], ';': [0, 2, 0, 2, 4], '!': [2, 2, 2, 0, 2], '(': [1, 2, 2, 2, 1], ')': [4, 2, 2, 2, 4],
  '[': [3, 2, 2, 2, 3], ']': [6, 2, 2, 2, 6], '<': [1, 2, 4, 2, 1], '>': [4, 2, 1, 2, 4], '*': [0, 5, 2, 5, 0],
  '#': [5, 7, 5, 7, 5], '&': [2, 5, 2, 5, 3],
};

// lower case, 5 wide, 9 rows: rows 2-6 are the x-height, 7-8 the descenders
const LOWER: Record<string, number[]> = {
  a: [0, 0, 14, 1, 15, 17, 15, 0, 0], b: [16, 16, 22, 25, 17, 17, 30, 0, 0], c: [0, 0, 14, 16, 16, 17, 14, 0, 0],
  d: [1, 1, 13, 19, 17, 17, 15, 0, 0], e: [0, 0, 14, 17, 31, 16, 14, 0, 0], f: [6, 9, 8, 28, 8, 8, 8, 0, 0],
  g: [0, 0, 15, 17, 17, 15, 1, 17, 14], h: [16, 16, 22, 25, 17, 17, 17, 0, 0], i: [4, 0, 12, 4, 4, 4, 14, 0, 0],
  j: [2, 0, 6, 2, 2, 2, 2, 18, 12], k: [16, 16, 18, 20, 24, 20, 18, 0, 0], l: [12, 4, 4, 4, 4, 4, 14, 0, 0],
  n: [0, 0, 22, 25, 17, 17, 17, 0, 0], o: [0, 0, 14, 17, 17, 17, 14, 0, 0], p: [0, 0, 30, 17, 17, 30, 16, 16, 16],
  q: [0, 0, 15, 17, 17, 15, 1, 1, 1], r: [0, 0, 22, 25, 16, 16, 16, 0, 0], s: [0, 0, 15, 16, 14, 1, 30, 0, 0],
  t: [8, 8, 28, 8, 8, 9, 6, 0, 0], u: [0, 0, 17, 17, 17, 19, 13, 0, 0], v: [0, 0, 17, 17, 17, 10, 4, 0, 0],
  x: [0, 0, 17, 10, 4, 10, 17, 0, 0], y: [0, 0, 17, 17, 17, 15, 1, 17, 14], z: [0, 0, 31, 2, 4, 8, 31, 0, 0],
};

// Heavy glyphs that would fill in when thickened, drawn 7 wide by hand.
const HEAVY: Record<string, number[]> = {
  M: [99, 119, 127, 107, 99, 99, 99, 0, 0], W: [99, 99, 99, 107, 127, 119, 99, 0, 0],
  m: [0, 0, 126, 107, 107, 107, 107, 0, 0], w: [0, 0, 99, 99, 107, 127, 54, 0, 0],
  '#': [20, 20, 62, 20, 62, 20, 20, 0, 0], '%': [49, 51, 6, 12, 24, 51, 35, 0, 0],
};

export type FontName = 'big' | 'small' | 'bold' | 'body';

interface Glyph {
  w: number;
  rows: number[];
}

interface Font {
  glyphs: Record<string, Glyph>;
  h: number;
  /** Space after each glyph. */
  gap: number;
  /** Upper case only: lower-case input is drawn in capitals. */
  caps: boolean;
}

function plain(src: Record<string, number[]>, w: number): Record<string, Glyph> {
  const out: Record<string, Glyph> = {};
  for (const [k, rows] of Object.entries(src)) out[k] = { w, rows };
  return out;
}

/** Thicken every vertical stroke to two pixels: each row ORed with itself shifted right. */
function thicken(src: Record<string, number[]>, w: number, rows: number): Record<string, Glyph> {
  const out: Record<string, Glyph> = {};
  for (const [k, g] of Object.entries(src)) {
    const r = Array.from({ length: rows }, (_, i) => g[i] ?? 0);
    out[k] = { w: w + 1, rows: r.map((b) => (b << 1) | b) };
  }
  return out;
}

const heavy = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, { w: 7, rows: HEAVY[k] }]));

export const FONTS: Record<FontName, Font> = {
  big: { glyphs: plain(BIG, 5), h: 7, gap: 1, caps: true },
  small: { glyphs: plain(SMALL, 3), h: 5, gap: 1, caps: true },
  // headings and buttons: 6 x 7 capitals with two-pixel strokes
  bold: { glyphs: { ...thicken(BIG, 5, 7), ...heavy(['M', 'W', '#', '%']) }, h: 7, gap: 1, caps: true },
  // orders and debrief text: mixed case, two-pixel strokes, descenders below the line
  body: { glyphs: { ...thicken(BIG, 5, 9), ...thicken(LOWER, 5, 9), ...heavy(Object.keys(HEAVY)) }, h: 9, gap: 1, caps: false },
};

function glyphOf(f: Font, ch: string): Glyph {
  // a no-break space keeps a number with its unit when wrapping, and draws as a space
  if (ch === '\u00a0') return f.glyphs[' '];
  return f.glyphs[ch] ?? f.glyphs[ch.toUpperCase()] ?? f.glyphs['?'] ?? f.glyphs[' '];
}

export function textWidth(s: string, font: FontName = 'big'): number {
  const f = FONTS[font];
  const str = f.caps ? s.toUpperCase() : s;
  let w = 0;
  for (const ch of str) w += glyphOf(f, ch).w + f.gap;
  return Math.max(0, w - f.gap);
}

/** Line height that leaves a pixel or two between lines. */
export function lineHeight(font: FontName): number {
  return font === 'body' ? 10 : font === 'small' ? 7 : 9;
}

export function drawText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, color: string, font: FontName = 'big') {
  const f = FONTS[font];
  ctx.fillStyle = color;
  let cx = Math.round(x);
  const cy = Math.round(y);
  for (const ch of f.caps ? s.toUpperCase() : s) {
    const g = glyphOf(f, ch);
    for (let row = 0; row < g.rows.length; row++) {
      const bits = g.rows[row];
      if (!bits) continue;
      // merge horizontal runs into one rectangle
      let col = 0;
      while (col < g.w) {
        if (bits & (1 << (g.w - 1 - col))) {
          let run = 1;
          while (col + run < g.w && bits & (1 << (g.w - 1 - col - run))) run++;
          ctx.fillRect(cx + col, cy + row, run, 1);
          col += run;
        } else col++;
      }
    }
    cx += g.w + f.gap;
  }
}

export interface Span {
  text: string;
  color: string;
}

/** Parse "Carry {red:SA-7 missiles} for protection" into coloured spans.
 * The name before the colon is looked up in `colors`, or used as a CSS colour. */
export function parseRich(s: string, base: string, colors: Record<string, string>): Span[] {
  const out: Span[] = [];
  const re = /\{([^:{}]+):([^{}]*)\}/g;
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > at) out.push({ text: s.slice(at, m.index), color: base });
    out.push({ text: m[2], color: colors[m[1]] ?? m[1] });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ text: s.slice(at), color: base });
  return out;
}

/** Word-wrap coloured spans to `width` logical pixels. Each line is a list of spans.
 * Words are split at spaces only, so "{blue:06-07}." keeps its full stop attached. */
export function wrapRich(spans: Span[], width: number, font: FontName): Span[][] {
  // words as lists of spans, and line breaks
  const words: (Span[] | 'br')[] = [];
  let word: Span[] = [];
  const endWord = () => {
    if (word.length) words.push(word);
    word = [];
  };
  for (const sp of spans) {
    for (const part of sp.text.split(/(\n| )/)) {
      if (part === '\n') {
        endWord();
        words.push('br');
      } else if (part === ' ') endWord();
      else if (part) {
        const last = word[word.length - 1];
        if (last && last.color === sp.color) last.text += part;
        else word.push({ text: part, color: sp.color });
      }
    }
  }
  endWord();

  const space = textWidth(' ', font) + FONTS[font].gap;
  const wordWidth = (w: Span[]) => textWidth(w.map((s) => s.text).join(''), font);
  const lines: Span[][] = [[]];
  let lineW = 0;
  for (const w of words) {
    if (w === 'br') {
      lines.push([]);
      lineW = 0;
      continue;
    }
    const ww = wordWidth(w);
    let line = lines[lines.length - 1];
    if (lineW > 0 && lineW + space + ww > width) {
      line = [];
      lines.push(line);
      lineW = 0;
    }
    w.forEach((sp, i) => {
      const text = i === 0 && lineW > 0 ? ' ' + sp.text : sp.text;
      const last = line[line.length - 1];
      if (last && last.color === sp.color) last.text += text;
      else line.push({ text, color: sp.color });
    });
    lineW += (lineW > 0 ? space : 0) + ww;
  }
  return lines;
}

/** Break text into lines that fit `width` characters. */
export function wrapText(s: string, width: number): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ' ' + word;
      else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}
