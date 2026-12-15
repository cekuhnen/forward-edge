// The static cockpit art: canopy pillars, coaming, metal panel, recessed housings with
// screws, and dial faces with their markings. Painted by code once per screen size and
// cached; or, when ART_IMAGE is set, a painted image is used instead.

import { ART_IMAGES, AIRSPEED, ALTIMETER, ATTITUDE, BARS, BAR_SLOTS, CLOCK_BOX, COAMING, COMPASS, COMPASS_BOX, DAMAGE_STRIP, LAMP_BOX, LAMP_I, LAMP_R, MFD, MFD_SCREEN, MFD_TITLE, NAV_BOX, PILLARS, PLATE_MARGIN, SHIELD_PICKS, STORES, type PickButton, THREAT, THREAT_BOX, TOP_BAR, VSI, type Dial, type Rect } from './cockpitLayout';
import { Gfx, W, H, PIXEL_ASPECT } from './gfx';
import { artUrl } from './art/images';

export const ART = {
  pillarDark: '#0b0d0c',
  pillarMid: '#20252a',
  pillarHi: '#56606a',
  coamingTop: '#2b3036',
  coamingBottom: '#181b1f',
  coamingEdge: '#66707a',
  panelTop: '#525a63',
  panelBottom: '#383e45',
  plate: '#5a626b',
  housing: '#121417',
  shadow: '#050607',
  light: '#7a848e',
  screwHi: '#b6bec6',
  screwLo: '#3a4047',
  bezelHi: '#a9b1b9',
  bezelLo: '#262b30',
  face: '#08090a',
  faceMid: '#1b1f23',
  marking: '#e8ecef',
  label: '#aeb8c1',
  scope: '#0b2a14',
  scopeLine: '#2fbf55',
};

// ---------------------------------------------------------------- helpers

export function linear(g: Gfx, x1: number, y1: number, x2: number, y2: number, stops: [number, string][]) {
  const grad = g.ctx.createLinearGradient(x1, y1, x2, y2);
  for (const [o, c] of stops) grad.addColorStop(o, c);
  return grad;
}

export function fillPath(g: Gfx, path: () => void, style: string | CanvasGradient) {
  const c = g.ctx;
  c.beginPath();
  path();
  c.fillStyle = style;
  c.fill();
}

export function ellipse(g: Gfx, x: number, y: number, r: number) {
  g.ctx.ellipse(x, y, r, r / PIXEL_ASPECT, 0, 0, Math.PI * 2);
}

export function screw(g: Gfx, x: number, y: number) {
  fillPath(g, () => ellipse(g, x, y, 1.7), ART.shadow);
  fillPath(g, () => ellipse(g, x, y, 1.3), linear(g, x - 1.3, y - 1.1, x + 1.3, y + 1.1, [[0, ART.screwHi], [1, ART.screwLo]]));
  g.line(x - 0.9, y + 0.7, x + 0.9, y - 0.7, ART.shadow, 0.5);
}

/** A recessed box: shadowed top-left, lit bottom-right edge, near-black inside. */
export function housing(g: Gfx, r: Rect, screws = true) {
  g.rect(r.x - 1, r.y - 1, r.w + 2, r.h + 2, ART.light);
  g.rect(r.x - 1, r.y - 1, r.w + 1, r.h + 1, ART.shadow);
  g.ctx.fillStyle = linear(g, 0, r.y, 0, r.y + r.h, [[0, '#0d0f11'], [1, ART.housing]]);
  g.ctx.fillRect(r.x, r.y, r.w, r.h);
  if (screws && r.w > 24 && r.h > 16) {
    for (const [sx, sy] of [[r.x + 2.5, r.y + 2.5], [r.x + r.w - 2.5, r.y + 2.5], [r.x + 2.5, r.y + r.h - 2.5], [r.x + r.w - 2.5, r.y + r.h - 2.5]]) screw(g, sx, sy);
  }
}

/** A raised square plate behind a dial, with a screw in each corner. */
export function plate(g: Gfx, d: Dial) {
  const hw = d.r + PLATE_MARGIN;
  const hh = hw / PIXEL_ASPECT;
  const x = d.x - hw, y = d.y - hh, w = hw * 2, h = hh * 2;
  g.rect(x, y, w + 1, h + 1, ART.shadow);
  g.ctx.fillStyle = linear(g, x, y, x + w, y + h, [[0, '#6a737c'], [1, '#454c54']]);
  g.ctx.fillRect(x, y, w, h);
  g.rect(x, y, w, 0.6, ART.light);
  g.rect(x, y, 0.6, h, ART.light);
  for (const [sx, sy] of [[x + 2.2, y + 2], [x + w - 2.2, y + 2], [x + 2.2, y + h - 2], [x + w - 2.2, y + h - 2]]) screw(g, sx, sy);
}

/** Metal bezel ring and dark face. */
export function bezel(g: Gfx, d: Dial) {
  const { x, y, r } = d;
  fillPath(g, () => ellipse(g, x + 0.6, y + 0.6, r + 3), 'rgba(0,0,0,0.5)');
  fillPath(g, () => ellipse(g, x, y, r + 2.6), linear(g, x - r, y - r, x + r, y + r, [[0, ART.bezelHi], [0.5, '#6b737b'], [1, ART.bezelLo]]));
  fillPath(g, () => ellipse(g, x, y, r + 1), ART.shadow);
  const face = g.ctx.createRadialGradient(x, y - r * 0.2, 1, x, y, r);
  face.addColorStop(0, ART.faceMid);
  face.addColorStop(1, ART.face);
  fillPath(g, () => ellipse(g, x, y, r), face);
}

export function ticks(g: Gfx, d: Dial, from: number, to: number, n: number, len: number, color = ART.marking, width = 0.7) {
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    const [x1, y1] = g.polar(d.x, d.y, d.r - 0.8 - len, a);
    const [x2, y2] = g.polar(d.x, d.y, d.r - 0.8, a);
    g.line(x1, y1, x2, y2, color, width);
  }
}

export function label(g: Gfx, d: Dial, r: number, deg: number, s: string, color = ART.marking) {
  const [lx, ly] = g.polar(d.x, d.y, r, deg);
  g.text(s, lx, ly - 2, color, 'small', 'center');
}

// ---------------------------------------------------------------- canopy and panel

export function strut(g: Gfx, x1: number, y1: number, x2: number, y2: number, width: number) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const nx = (-dy / len) * (width / 2), ny = (dx / len) * (width / 2);
  g.ctx.fillStyle = linear(g, x1 + nx, y1 + ny, x1 - nx, y1 - ny, [[0, ART.pillarDark], [0.35, ART.pillarMid], [0.55, ART.pillarHi], [0.75, ART.pillarMid], [1, ART.pillarDark]]);
  g.ctx.beginPath();
  g.ctx.moveTo(x1 + nx, y1 + ny);
  g.ctx.lineTo(x2 + nx, y2 + ny);
  g.ctx.lineTo(x2 - nx, y2 - ny);
  g.ctx.lineTo(x1 - nx, y1 - ny);
  g.ctx.closePath();
  g.ctx.fill();
}

function paintCanopy(g: Gfx) {
  const b = TOP_BAR;
  g.ctx.fillStyle = linear(g, 0, b.y, 0, b.y + b.h, [[0, ART.pillarDark], [0.4, ART.pillarHi], [0.6, ART.pillarMid], [1, ART.pillarDark]]);
  g.ctx.beginPath();
  g.ctx.moveTo(b.x1, b.y);
  g.ctx.lineTo(b.x2, b.y);
  g.ctx.lineTo(b.x2 - 3, b.y + b.h);
  g.ctx.lineTo(b.x1 + 3, b.y + b.h);
  g.ctx.closePath();
  g.ctx.fill();
  for (const [x1, y1, x2, y2] of PILLARS) strut(g, x1, y1, x2, y2, y1 > 100 || y2 > 100 ? 6.5 : 5);
  // pillar heads where they meet the bar
  for (const [x, y] of [[54, 8.5], [266, 8.5]]) fillPath(g, () => ellipse(g, x, y, 4), linear(g, x - 4, y - 3, x + 4, y + 3, [[0, ART.pillarHi], [1, ART.pillarDark]]));
  g.rect(0, 0, W, 1, ART.pillarDark);
}

export function coamingPath(g: Gfx, dy = 0) {
  const c = g.ctx;
  const { y, sideY, inner } = COAMING;
  c.moveTo(0, H);
  c.lineTo(0, sideY + dy);
  c.quadraticCurveTo(inner * 0.45, y + dy + 2, inner, y + dy);
  c.lineTo(W - inner, y + dy);
  c.quadraticCurveTo(W - inner * 0.45, y + dy + 2, W, sideY + dy);
  c.lineTo(W, H);
  c.closePath();
}

/** Target pick buttons, unlit, in the given colours: along the hood (modern Apache, Kiowa) unless others are given. */
export function paintShieldPicks(g: Gfx, fill: string, hi: string, lo: string, text: string, picks: PickButton[] = SHIELD_PICKS) {
  for (const { label, box: { x, y, w, h } } of picks) {
    g.rect(x - 0.5, y - 0.5, w + 1, h + 1, '#000000');
    g.bevel(x, y, w, h, fill, hi, lo);
    g.text(label, x + w / 2, y + 0.5, text, 'small', 'center');
  }
}

function paintPanel(g: Gfx) {
  const c = g.ctx;
  // coaming hood
  fillPath(g, () => coamingPath(g), linear(g, 0, COAMING.y, 0, COAMING.y + COAMING.lip, [[0, ART.coamingTop], [1, ART.coamingBottom]]));
  // panel face below the lip
  fillPath(g, () => coamingPath(g, COAMING.lip), linear(g, 0, COAMING.y + COAMING.lip, 0, H, [[0, ART.panelTop], [1, ART.panelBottom]]));
  // shadow cast by the hood onto the panel
  c.save();
  c.beginPath();
  coamingPath(g, COAMING.lip);
  c.clip();
  for (let i = 0; i < 4; i++) {
    c.beginPath();
    coamingPath(g, COAMING.lip + i);
    c.strokeStyle = `rgba(0,0,0,${0.5 - i * 0.12})`;
    c.lineWidth = 1;
    c.stroke();
  }
  c.restore();
  // lit rim of the hood
  c.beginPath();
  const { y, sideY, inner } = COAMING;
  c.moveTo(0, sideY);
  c.quadraticCurveTo(inner * 0.45, y + 2, inner, y);
  c.lineTo(W - inner, y);
  c.quadraticCurveTo(W - inner * 0.45, y + 2, W, sideY);
  c.strokeStyle = ART.coamingEdge;
  c.lineWidth = 0.8;
  c.stroke();
  // the target pick buttons along the hood, either side of the damage lamps
  paintShieldPicks(g, '#262b31', ART.coamingEdge, ART.shadow, ART.label);
  // seams between the wings and the main panel
  for (const x of [40.5, 279.5]) {
    g.line(x, 140, x, H, ART.shadow, 0.8);
    g.line(x + 0.8, 140, x + 0.8, H, ART.light, 0.4);
  }
}

// ---------------------------------------------------------------- instruments

function paintAirspeed(g: Gfx) {
  const d = AIRSPEED;
  plate(g, d);
  bezel(g, d);
  ticks(g, d, -150, 150, 8, 1.8);
  ticks(g, d, -150, 150, 4, 3, ART.marking, 0.9);
  for (const [kt, s] of [[0, '0'], [50, '50'], [100, '100'], [150, '150']] as const) label(g, d, 8.5, -150 + (kt / 200) * 300, s);
  g.text('KT', d.x, d.y + 6.5, ART.label, 'small', 'center');
}

function paintAttitude(g: Gfx) {
  plate(g, ATTITUDE);
  bezel(g, ATTITUDE);
}

function paintAltimeter(g: Gfx) {
  const d = ALTIMETER;
  plate(g, d);
  bezel(g, d);
  ticks(g, d, 0, 360, 10, 2.2, ART.marking, 0.9);
  ticks(g, d, 0, 360, 50, 1, ART.marking, 0.5);
  // 4 and 6 would sit under the hundreds window at the bottom
  for (const i of [0, 2, 8]) label(g, d, 9.8, i * 36, String(i));
}

function paintVsi(g: Gfx) {
  const d = VSI;
  plate(g, d);
  bezel(g, d);
  for (let k = -3; k <= 3; k++) {
    const a = -90 + k * 45;
    const [x1, y1] = g.polar(d.x, d.y, d.r - 3, a);
    const [x2, y2] = g.polar(d.x, d.y, d.r - 0.8, a);
    g.line(x1, y1, x2, y2, k > 0 ? '#3fdc6a' : k < 0 ? '#ff5a4a' : ART.marking, 1);
    if (Math.abs(k) < 3) label(g, d, 9.5, a, String(Math.abs(k)));
  }
  ticks(g, d, -225, 45, 12, 1.2, ART.label, 0.5);
}

function paintCompass(g: Gfx) {
  housing(g, COMPASS_BOX);
  const d = COMPASS;
  bezel(g, d);
  ticks(g, d, 0, 360, 12, 1.6, ART.label, 0.6);
  for (const [deg, s] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']] as const) label(g, d, d.r - 4.5, deg, s, deg === 0 ? '#ffd23a' : ART.marking);
}

function paintThreat(g: Gfx) {
  housing(g, THREAT_BOX);
  const d = THREAT;
  bezel(g, d);
  fillPath(g, () => ellipse(g, d.x, d.y, d.r), ART.scope);
  g.circle(d.x, d.y, d.r - 0.5, undefined, ART.scopeLine, 0.7);
  g.circle(d.x, d.y, d.r / 2, undefined, ART.scopeLine, 0.5);
  g.line(d.x - d.r, d.y, d.x + d.r, d.y, ART.scopeLine, 0.4);
  g.line(d.x, d.y - d.r / PIXEL_ASPECT, d.x, d.y + d.r / PIXEL_ASPECT, ART.scopeLine, 0.4);
}

function paintBars(g: Gfx) {
  housing(g, BARS, false);
  const s = BAR_SLOTS;
  g.text('F', (s.xs[0] + s.xs[1] + 4) / 2, BARS.y + 2, ART.label, 'small', 'center');
  g.text('T', (s.xs[2] + s.xs[3] + 4) / 2, BARS.y + 2, ART.label, 'small', 'center');
  ['E', 'R', 'E'].forEach((l, i) => g.text(l, s.xs[4 + i] + 2.5, BARS.y + 2, ART.label, 'small', 'center'));
  for (const x of s.xs) {
    g.rect(x - 0.5, s.top - 0.5, s.w + 1, s.h + 1, '#2a3036');
    g.rect(x, s.top, s.w, s.h, ART.face);
  }
  for (const f of [0.5, 0.8]) {
    const y = s.top + s.h - Math.round(s.h * f);
    for (const x of [s.xs[2] - 1.5, s.xs[4] - 1.5]) g.rect(x, y, 1, 1, ART.marking);
  }
}

function paintMfd(g: Gfx) {
  housing(g, MFD);
  g.rect(MFD_TITLE.x - 1, MFD_TITLE.y - 1, MFD_TITLE.w + 2, MFD_TITLE.h + 2, '#2a3036');
  g.rect(MFD_TITLE.x, MFD_TITLE.y, MFD_TITLE.w, MFD_TITLE.h, '#000');
  // screen glass in a thin bright frame
  g.rect(MFD_SCREEN.x - 1.5, MFD_SCREEN.y - 1.5, MFD_SCREEN.w + 3, MFD_SCREEN.h + 3, '#3a4249');
  g.rect(MFD_SCREEN.x - 0.5, MFD_SCREEN.y - 0.5, MFD_SCREEN.w + 1, MFD_SCREEN.h + 1, ART.shadow);
  // the screen itself is left clear: the target camera shows through, other pages paint it
  g.ctx.clearRect(MFD_SCREEN.x, MFD_SCREEN.y, MFD_SCREEN.w, MFD_SCREEN.h);
  // soft keys down both sides
  for (let i = 0; i < 4; i++) {
    const y = MFD_SCREEN.y + 3 + i * 9.5;
    for (const x of [MFD.x + 1.2, MFD.x + MFD.w - 3.6]) {
      g.rect(x, y, 2.6, 5, ART.shadow);
      g.ctx.fillStyle = linear(g, 0, y, 0, y + 4.5, [[0, '#8d97a1'], [1, '#4b535b']]);
      g.ctx.fillRect(x, y, 2.2, 4.5);
    }
  }
  // stores panel
  g.rect(STORES.x, STORES.y, STORES.w, STORES.h, '#050607');
  g.line(STORES.x, STORES.y + 6.5, STORES.x + STORES.w, STORES.y + 6.5, '#2a3036', 0.6);
  for (const k of [1, 2]) g.line(STORES.x + (STORES.w * k) / 3, STORES.y, STORES.x + (STORES.w * k) / 3, STORES.y + STORES.h, '#2a3036', 0.6);
}

function paintSmallBoxes(g: Gfx) {
  housing(g, DAMAGE_STRIP, false);
  housing(g, NAV_BOX);
  for (const [i, s] of ['HDG', 'INS', 'TRK'].entries()) g.text(s, NAV_BOX.x + 6, NAV_BOX.y + 5 + i * 9, ART.label, 'small');
  housing(g, LAMP_BOX);
  for (const p of [LAMP_R, LAMP_I]) {
    g.rect(p.x - 1, p.y - 1, 13, 12, ART.shadow);
    g.rect(p.x + 13, p.y + 1, 8, 8, ART.shadow);
  }
  housing(g, CLOCK_BOX);
  g.text('TIME', CLOCK_BOX.x + CLOCK_BOX.w / 2, CLOCK_BOX.y + 5, ART.label, 'small', 'center');
  g.text('GRID', CLOCK_BOX.x + CLOCK_BOX.w / 2, CLOCK_BOX.y + 23, ART.label, 'small', 'center');
}

/** Paint the whole static cockpit in logical coordinates. */
export function paintCockpitArt(g: Gfx) {
  paintCanopy(g);
  paintPanel(g);
  paintInstruments(g);
}

/** The housings and dials in their slots: the same in both helicopters, so the live layer fits either. */
export function paintInstruments(g: Gfx) {
  paintSmallBoxes(g);
  paintBars(g);
  paintCompass(g);
  paintThreat(g);
  paintMfd(g);
  paintAirspeed(g);
  paintAttitude(g);
  paintAltimeter(g);
  paintVsi(g);
}

// ---------------------------------------------------------------- cache, image override, template

const SLOTS: [string, Rect | Dial][] = [
  ['DAMAGE', DAMAGE_STRIP], ['BARS', BARS], ['COMPASS', COMPASS], ['AIRSPEED', AIRSPEED], ['ATTITUDE', ATTITUDE],
  ['TITLE', MFD_TITLE], ['SCREEN', MFD_SCREEN], ['STORES', STORES], ['ALTIMETER', ALTIMETER], ['VSI', VSI],
  ['THREAT', THREAT], ['NAV', NAV_BOX], ['LAMPS', LAMP_BOX], ['CLOCK', CLOCK_BOX],
];

export type ArtView = 'front' | 'left' | 'right';

/**
 * Night lighting over painted art: only where the art is (the window stays clear). The dial
 * faces keep their own soft instrument lighting so the markings can still be read.
 */
function darken(ctx: CanvasRenderingContext2D) {
  const day = document.createElement('canvas');
  day.width = ctx.canvas.width;
  day.height = ctx.canvas.height;
  day.getContext('2d')?.drawImage(ctx.canvas, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(3, 6, 12, 0.74)';
  ctx.fillRect(0, 0, W, H);
  // a faint green flood over the instrument panel
  const flood = ctx.createRadialGradient(W / 2, 160, 10, W / 2, 160, 170);
  flood.addColorStop(0, 'rgba(70, 150, 90, 0.16)');
  flood.addColorStop(1, 'rgba(70, 150, 90, 0)');
  ctx.fillStyle = flood;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  // instrument lighting: each dial face from the day art, dimmed and warmed a little
  for (const [, d] of SLOTS) {
    if (!('r' in d)) continue;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(d.x, d.y, d.r - 1, (d.r - 1) / PIXEL_ASPECT, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(day, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(d.x, d.y, d.r - 1, (d.r - 1) / PIXEL_ASPECT, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 18, 8, 0.38)';
    ctx.fill();
    ctx.restore();
  }
}

/** Caches each view's code-painted art at the current buffer size, or loads its painted image. */
export class CockpitArt {
  private cache = new Map<string, { key: string; canvas: HTMLCanvasElement }>();
  private images = new Map<ArtView, HTMLImageElement>();
  private readonly template = new URLSearchParams(location.search).has('template');

  constructor(private readonly painters: Record<ArtView, (g: Gfx) => void>) {
    for (const view of ['front', 'left', 'right'] as const) {
      const src = ART_IMAGES[view];
      if (!src) continue;
      const img = new Image();
      img.onload = () => this.images.set(view, img);
      img.src = artUrl(src);
    }
  }

  /**
   * Draw a view's art under the live layer. `g` is set up in logical coordinates. By night
   * the panel and frame are dark, lit only by a faint green flood over the instruments; the
   * live layer drawn on top (needles, screens, lamps) stays bright.
   */
  draw(g: Gfx, view: ArtView, night = false) {
    const image = this.images.get(view);
    if (image && !night) {
      g.ctx.drawImage(image, 0, 0, W, H);
      return;
    }
    const target = g.ctx.canvas;
    const key = `${target.width}x${target.height}${image ? ':img' : ''}`;
    const slot = `${view}${night ? ':night' : ''}`;
    let entry = this.cache.get(slot);
    if (!entry || entry.key !== key) {
      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(target.width / W, 0, 0, target.height / H, 0, 0);
      if (image) ctx.drawImage(image, 0, 0, W, H);
      else this.painters[view](new Gfx(ctx));
      if (night) darken(ctx);
      entry = { key, canvas };
      this.cache.set(slot, entry);
    }
    g.ctx.drawImage(entry.canvas, 0, 0, W, H);
  }

  /** With ?template in the URL, outline every live slot over the front art (for painting new art). */
  drawTemplate(g: Gfx) {
    if (!this.template) return;
    for (const [name, s] of SLOTS) {
      if ('r' in s) {
        g.circle(s.x, s.y, s.r, undefined, '#ff00ff', 0.6);
        g.text(name, s.x, s.y - 2, '#ff00ff', 'small', 'center');
      } else {
        g.frame(s.x, s.y, s.w, s.h, '#ff00ff', 0.6);
        g.text(name, s.x + 1, s.y + 1, '#ff00ff', 'small');
      }
    }
  }
}
