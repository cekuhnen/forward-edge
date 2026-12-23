// Touch controls for flying with no keyboard and no controller (an iPad). Two thumb pads over
// the cockpit's lower corners and buttons along the canopy sides, drawn see-through.
//
// The pads work like a controller's sticks and feed the same axes (input.ts): the left pad's
// up and down is the collective (a rate: let go and the lever stays), its left and right the
// tail rotor; the right pad is the cyclic and springs back to the middle. A pad's centre is
// where the thumb lands, so nothing jumps. The buttons send the same codes as the pad's
// buttons (direct presses: the key bindings do not touch them); FIRE stays held while pressed.
// A touch that lands on no control is left alone, so a tap still turns the centre screen's page
// or picks a spot on the map.
//
// Plain logic over logical screen coordinates (320 x 200); input.ts feeds it pointer events.

import type { Gfx } from '../ui/gfx';
import { NO_AXES, shapeAxis, type PadAxes } from './gamepad';

/** Where the touch controls are up: in flight, on the map, or not at all. */
export type TouchMode = 'flight' | 'map' | null;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TouchButton {
  id: string;
  label: string;
  /** The code it sends, as a pad button would. */
  code: string;
  box: Box;
  /** Stays held while the finger is down (FIRE). */
  hold?: boolean;
  /** Held LONG_TOUCH seconds it sends this code instead (TARGET: the nearest); a tap sends its code when the finger lifts. */
  long?: string;
  /** A switch that is on: drawn lit (X2 while time runs fast, a jammer while it jams). */
  lit?: boolean;
}

export type PadSide = 'left' | 'right';

/** The area a thumb can start a pad in, and how far it moves for full deflection. */
export const PAD_ZONES: Record<PadSide, Box> = {
  left: { x: 0, y: 124, w: 84, h: 76 },
  right: { x: 236, y: 124, w: 84, h: 76 },
};
/** Thumb travel for a full deflection, in logical pixels across (screen pixels are 1.2 taller). */
export const PAD_RADIUS = 20;
const PIXEL_ASPECT = 1.2;

/** What the game tells the layer each frame: labels and which helpers are there. */
export interface TouchExtras {
  /** The start-up button: START, ROTOR, STOP on the ground; HEIGHT (hold) in the air. */
  yLabel: string;
  /** The ground team or scout can lase. */
  lase: boolean;
  /** The scout can be sent forward. */
  scout: boolean;
  /** A wingman is flying and takes orders. */
  wing?: boolean;
  /** Its order menu is open: the five orders are up as buttons. */
  wingMenu?: boolean;
  /** The clock's rate: 1 (X2 unlit), 2 or 4 (lit, X2 or X4); null or left out for no button (co-op: one clock for both). */
  fast?: number | null;
  /** A night flight: NVG is up, lit while night vision is on. Left out by day. */
  nightVision?: boolean | null;
  /** The jammers that are on (their buttons lit). */
  irJam?: boolean;
  radarJam?: boolean;
  /** The mast radar can sweep (Realistic flight, modern Apache): a RADAR button. */
  radar?: boolean;
  /** The gunner's thermal scan is under way (its button lit: a tap stops it). */
  scanning?: boolean;
  /**
   * The cockpit's own push-buttons in view (the target picks on the panel or a side console). A
   * finger on one presses it, though it lies inside a thumb pad's area.
   */
  panel?: { label: string; code: string; box: Box }[];
}

/** The wingman's orders as buttons, in the order of the number keys (wingman.ts WING_ORDERS). */
const WING_TAPS = ['FOLLOW', 'HOLD', 'ENGAGE', 'HUNT', 'RTB'];

/** WING along the top, then the orders beside it while its menu is open (flight and map). */
function wingButtons(x: TouchExtras): TouchButton[] {
  if (!x.wing) return [];
  const out: TouchButton[] = [{ id: 'wing', label: 'WING', code: 'Period', box: { x: 62, y: 2, w: 24, h: 12 } }];
  if (x.wingMenu) {
    WING_TAPS.forEach((label, i) => out.push({ id: `order${i + 1}`, label, code: `Digit${i + 1}`, box: { x: 89 + i * 28, y: 2, w: 26, h: 12 } }));
  }
  return out;
}

const COL = 34, BH = 14, GAP = 3;
const left = (row: number, h = BH): Box => ({ x: 2, y: 20 + row * (BH + GAP), w: COL, h });
const right = (row: number, h = BH): Box => ({ x: 320 - 2 - COL, y: 20 + row * (BH + GAP), w: COL, h });
/** A narrower second column beside the left one, between the canopy pillar and the HUD's airspeed box. */
const leftInner = (row: number): Box => ({ x: 2 + COL + 2, y: 20 + row * (BH + GAP), w: 28, h: BH });
/**
 * The target picks, two by two left of WEAPON and TARGET: up in the window's top corner, clear of
 * the HUD's climb scale and altitude box below them.
 */
const pick = (col: 0 | 1, row: number): Box => ({ x: 320 - 2 - COL - 2 - (2 - col) * 30, y: 20 + row * (BH + GAP), w: 28, h: BH });

/**
 * X2, fast time, on the top row left of the look buttons (flight and map). The wingman's orders
 * take that stretch of the row while they are up, so it steps aside for those few seconds.
 */
function fastButton(x: TouchExtras): TouchButton[] {
  if (x.fast == null || x.wingMenu) return [];
  // each tap steps 1x, 2x, 4x and back; lit it shows the rate it runs at
  return [{ id: 'fast', label: x.fast > 2 ? 'X4' : 'X2', code: 'Equal', box: { x: 204, y: 2, w: 24, h: 12 }, lit: x.fast > 1 }];
}

/**
 * NVG, night vision on or off, on the top row left of X2: in flight by night only. It steps aside
 * for the wingman's orders as X2 does.
 */
function nightButton(x: TouchExtras): TouchButton[] {
  if (x.nightVision == null || x.wingMenu) return [];
  return [{ id: 'nvg', label: 'NVG', code: 'KeyY', box: { x: 176, y: 2, w: 24, h: 12 }, lit: x.nightVision }];
}

/** The mission orders on the map's top row, left of X2; it steps aside for the wingman's orders as X2 does. */
function ordersButton(x: TouchExtras): TouchButton[] {
  if (x.wingMenu) return [];
  return [{ id: 'missionOrders', label: 'ORDERS', code: 'Enter', box: { x: 168, y: 2, w: 33, h: 12 } }];
}

/** The buttons for a mode, with the game's labels. */
export function touchButtons(mode: TouchMode, x: TouchExtras): TouchButton[] {
  if (!mode) return [];
  const top: TouchButton[] = [
    { id: 'pause', label: 'PAUSE', code: 'Escape', box: { x: 2, y: 2, w: 30, h: 12 } },
    { id: 'map', label: 'MAP', code: 'KeyM', box: { x: 35, y: 2, w: 24, h: 12 } },
  ];
  // on the map the picks jump the INS cross (mapPicks.ts)
  if (mode === 'map') return [...top, ...wingButtons(x), ...ordersButton(x), ...fastButton(x), ...pickButtons(), ...helperButtons(x)];
  const out: TouchButton[] = [
    ...top,
    ...wingButtons(x),
    ...fastButton(x),
    ...nightButton(x),
    { id: 'lookL', label: 'LOOK L', code: 'KeyQ', box: { x: 230, y: 2, w: 30, h: 12 } },
    { id: 'ahead', label: 'FWD', code: 'KeyR', box: { x: 262, y: 2, w: 22, h: 12 } },
    { id: 'lookR', label: 'LOOK R', code: 'KeyE', box: { x: 286, y: 2, w: 32, h: 12 } },
    { id: 'start', label: x.yLabel, code: 'PadY', box: left(0) },
    { id: 'hover', label: 'HOVER', code: 'KeyZ', box: left(1) },
    { id: 'flare', label: 'FLARE', code: 'KeyF', box: left(2) },
    { id: 'chaff', label: 'CHAFF', code: 'KeyC', box: left(3) },
    // the jammers against the same seekers as flares and chaff, under them; lit while on
    { id: 'irJam', label: 'IR JAM', code: 'Digit0', box: left(4), lit: !!x.irJam },
    { id: 'radarJam', label: 'RDR JAM', code: 'Digit8', box: left(5), lit: !!x.radarJam },
    // the radar sweep beside chaff, clear of LASE and SCOUT below it
    ...(x.radar ? [{ id: 'radar', label: 'RADAR', code: 'PadRadar', box: leftInner(3) }] : []),
    // the thermal scan above it, beside flare
    { id: 'scan', label: 'SCAN', code: 'Quote', box: leftInner(2), lit: !!x.scanning },
    { id: 'weapon', label: 'WEAPON', code: 'PadWeapon', box: right(0) },
    { id: 'target', label: 'TARGET', code: 'Tab', box: right(1), long: 'KeyB' },
    ...pickButtons(),
    { id: 'store', label: 'STORE', code: 'KeyT', box: right(2) },
    { id: 'fire', label: 'FIRE', code: 'Space', box: right(3, 2 * BH + GAP + 6), hold: true },
    ...helperButtons(x),
  ];
  return out;
}

/** The target picks, as the keyboard's / , [ ]: nearest the crosshair, left to right, the enemy only, our own only. */
function pickButtons(): TouchButton[] {
  return [
    { id: 'pickAhead', label: 'AHEAD', code: 'Slash', box: pick(0, 0) },
    { id: 'pickFront', label: 'L-R', code: 'Comma', box: pick(1, 0) },
    { id: 'pickEnemy', label: 'ENEMY', code: 'BracketLeft', box: pick(0, 1) },
    { id: 'pickFriend', label: 'OURS', code: 'BracketRight', box: pick(1, 1) },
  ];
}

/** The ground team's and the scout's calls, beside the jammers, in the same place in flight and on the map. */
function helperButtons(x: TouchExtras): TouchButton[] {
  const out: TouchButton[] = [];
  if (x.lase) out.push({ id: 'lase', label: 'LASE', code: 'KeyG', box: leftInner(4) });
  if (x.scout) out.push({ id: 'scout', label: 'SCOUT', code: 'KeyJ', box: leftInner(x.lase ? 5 : 4) });
  return out;
}

const inside = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** Seconds a finger stays on a button for its long code (as the pad's LT). */
export const LONG_TOUCH = 0.3;

/** A button grab's `t`: seconds the finger has been down, or -1 once the long code went out. */
type Grab = { kind: 'pad'; side: PadSide; ox: number; oy: number; x: number; y: number } | { kind: 'button'; button: TouchButton; t: number };

export class TouchControls {
  private modeNow: TouchMode = null;
  extras: TouchExtras = { yLabel: 'START', lase: false, scout: false };
  private grabs = new Map<number, Grab>();
  /** Codes held down by a finger (FIRE). */
  readonly held = new Set<string>();

  get mode(): TouchMode {
    return this.modeNow;
  }

  /** The game says where it is; leaving a mode lets go of everything held. */
  set mode(m: TouchMode) {
    if (m === this.modeNow) return;
    this.modeNow = m;
    this.grabs.clear();
    this.held.clear();
  }

  buttons(): TouchButton[] {
    return touchButtons(this.modeNow, this.extras);
  }

  /** The pads in use for this mode (on the map only the right one: it moves the INS cross). */
  pads(): PadSide[] {
    return this.modeNow === 'flight' ? ['left', 'right'] : this.modeNow === 'map' ? ['right'] : [];
  }

  /**
   * A finger down. Returns the code to press (a button), '' for a pad, or null when it landed
   * on no control (then it is an ordinary tap).
   */
  down(id: number, x: number, y: number): string | null {
    if (!this.modeNow) return null;
    const b = this.buttons().find((b) => inside(b.box, x, y));
    if (b) {
      this.grabs.set(id, { kind: 'button', button: b, t: 0 });
      if (b.hold) this.held.add(b.code);
      // a button with a long code waits to see whether this is a tap or a hold
      return b.long ? '' : b.code;
    }
    const p = this.modeNow === 'flight' ? this.extras.panel?.find((p) => inside(p.box, x, y)) : undefined;
    if (p) {
      this.grabs.set(id, { kind: 'button', button: { id: `panel-${p.code}`, ...p }, t: 0 });
      return p.code;
    }
    const side = this.pads().find((s) => inside(PAD_ZONES[s], x, y) && ![...this.grabs.values()].some((g) => g.kind === 'pad' && g.side === s));
    if (side) {
      this.grabs.set(id, { kind: 'pad', side, ox: x, oy: y, x, y });
      return '';
    }
    return null;
  }

  move(id: number, x: number, y: number) {
    const g = this.grabs.get(id);
    if (g?.kind === 'pad') {
      g.x = x;
      g.y = y;
    }
  }

  /** A finger lifted: returns the code a tap on a button with a long code sends now, else null. */
  up(id: number): string | null {
    const g = this.grabs.get(id);
    this.grabs.delete(id);
    if (g?.kind === 'button' && g.button.hold && ![...this.grabs.values()].some((o) => o.kind === 'button' && o.button.code === g.button.code)) this.held.delete(g.button.code);
    return g?.kind === 'button' && g.button.long && g.t >= 0 ? g.button.code : null;
  }

  /** Once a frame: the long codes of buttons held long enough. */
  tick(dt: number): string[] {
    const out: string[] = [];
    for (const g of this.grabs.values()) {
      if (g.kind !== 'button' || !g.button.long || g.t < 0) continue;
      g.t += dt;
      if (g.t >= LONG_TOUCH) {
        g.t = -1;
        out.push(g.button.long);
      }
    }
    return out;
  }

  /** Is a finger on this button (for drawing it pressed)? */
  pressed(id: string): boolean {
    return [...this.grabs.values()].some((g) => g.kind === 'button' && g.button.id === id);
  }

  /** Where a pad's thumb is: its centre and the thumb, or null when nobody holds it. */
  pad(side: PadSide): { ox: number; oy: number; x: number; y: number } | null {
    for (const g of this.grabs.values()) if (g.kind === 'pad' && g.side === side) return g;
    return null;
  }

  /** A pad's deflection, -1 to 1 each way, round (y up is +), before shaping. */
  deflection(side: PadSide): [number, number] {
    const p = this.pad(side);
    if (!p) return [0, 0];
    let dx = (p.x - p.ox) / PAD_RADIUS;
    let dy = (-(p.y - p.oy) * PIXEL_ASPECT) / PAD_RADIUS;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    return [dx, dy];
  }

  /** The pads as a controller's sticks would give them. */
  axes(): PadAxes {
    if (!this.modeNow) return NO_AXES;
    const [lx, ly] = this.deflection('left');
    const [rx, ry] = this.deflection('right');
    return { cyclicX: shapeAxis(rx), cyclicY: shapeAxis(ry), collective: shapeAxis(ly), pedal: shapeAxis(lx) };
  }
}

// ------------------------------------------------------------------------------ drawing

/** A ring as it looks on screen: round, though logical pixels are 1.2 taller than wide. */
function ring(cx: number, cy: number, r: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + (Math.sin(a) * r) / PIXEL_ASPECT]);
  }
  return pts;
}

/** A lit switch: the amber of the HUD's prompts and its TIME X2. */
const LIT = '#ffd060';

/** The controls over the cockpit, see-through so the instruments show. */
export function drawTouch(g: Gfx, t: TouchControls) {
  const ctx = g.ctx;
  for (const b of t.buttons()) {
    const on = t.pressed(b.id);
    ctx.globalAlpha = on || b.lit ? 0.75 : 0.4;
    g.rect(b.box.x, b.box.y, b.box.w, b.box.h, b.id === 'fire' ? '#801010' : b.lit ? '#604800' : '#101820');
    ctx.globalAlpha = on || b.lit ? 1 : 0.7;
    g.frame(b.box.x, b.box.y, b.box.w, b.box.h, on ? '#ffffff' : b.lit ? LIT : '#a0b0c0');
    ctx.globalAlpha = 1;
    g.text(b.label, b.box.x + b.box.w / 2, b.box.y + (b.box.h - 5) / 2, b.lit ? LIT : '#ffffff', 'small', 'center');
  }
  for (const side of t.pads()) {
    const p = t.pad(side);
    const z = PAD_ZONES[side];
    // where the thumb landed, or the middle of the corner while nobody holds it
    const ox = p ? p.ox : z.x + z.w / 2, oy = p ? p.oy : z.y + z.h / 2;
    ctx.globalAlpha = p ? 0.8 : 0.35;
    g.polyline(ring(ox, oy, PAD_RADIUS), '#ffffff');
    const [dx, dy] = t.deflection(side);
    ctx.globalAlpha = p ? 0.7 : 0.3;
    g.poly(ring(ox + dx * PAD_RADIUS, oy - (dy * PAD_RADIUS) / PIXEL_ASPECT, 7), '#ffffff');
    ctx.globalAlpha = 1;
    // the name on a dark strip at the screen's bottom edge, where the instruments leave room
    const label = side === 'right' ? (t.mode === 'map' ? 'MOVE CROSS' : 'CYCLIC') : 'COLLECTIVE';
    const lw = label.length * 4 + 3, lx = z.x + z.w / 2;
    ctx.globalAlpha = 0.65;
    g.rect(lx - lw / 2, 193, lw, 7, '#000000');
    ctx.globalAlpha = 1;
    g.text(label, lx, 194, '#ffffff', 'small', 'center');
  }
}
