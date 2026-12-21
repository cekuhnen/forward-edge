// Where everything in the cockpit sits, in logical 320 x 200 coordinates.
//
// The cockpit is two layers:
//   1. Art: everything that never moves (canopy, panel, housings, dial faces with their
//      markings). Painted by code in cockpitArt.ts, or replaced by a painted image (ART_IMAGE).
//   2. Live: needles, the attitude ball, bar fills, lamps, digits and the centre screen,
//      drawn every frame into the slots below (cockpit.ts).
//
// For an artist: paint a 320 x 200 image (or any 16:10 multiple, e.g. 1280 x 800) with the
// window and the centre screen (MFD_SCREEN, where the target camera shows) left transparent, and keep the slots below free of anything the live layer has to
// draw over. Open the game with ?template to see the slots outlined over the current art.
// A logical pixel is 1.2x taller than wide on screen, so a round dial of radius r spans
// 2r wide and 2r/1.2 tall here.

/**
 * Set any of these to a path under public/, e.g. 'cockpit/front.png', to use painted art
 * instead of code art for that view. Side views have no live slots apart from KEYPAD_DISPLAY.
 */
export const ART_IMAGES: Record<'front' | 'left' | 'right', string | null> = { front: null, left: null, right: null };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Dial {
  x: number;
  y: number;
  /** Face radius, horizontal (on-screen) logical pixels. */
  r: number;
}

/** Where the line of sight (gunsight) sits on screen: the middle of the window above the panel. */
export const VIEW_CENTRE_Y = 62;

// ---- canopy
export const TOP_BAR = { x1: 50, x2: 270, y: 6, h: 5 };
/** Pillar centre lines: from the coaming up to the top bar, then on to the roof. */
export const PILLARS: [number, number, number, number][] = [
  [30, 134, 54, 8],
  [54, 8, 44, 0],
  [290, 134, 266, 8],
  [266, 8, 276, 0],
];
export const COAMING = { y: 116, sideY: 150, inner: 50, lip: 9 };
/**
 * The window HUD's area, from under the top bar down to the coaming, wide enough for the
 * airspeed and altitude boxes with a margin. By night with night vision on, the infrared picture shows here
 * only, and the rest of the window stays dark.
 */
export const WINDOW_HUD_AREA: Rect = { x: 56, y: TOP_BAR.y + TOP_BAR.h, w: 208, h: COAMING.y - TOP_BAR.y - TOP_BAR.h };

// ---- columns (x ranges), left to right
//   wing 4-38 | bars & compass 42-80 | dials 82-120 | centre screen 121-199 | dials 200-238 | threat & nav 240-278 | wing 282-316

export const DAMAGE_STRIP: Rect = { x: 95, y: 116, w: 130, h: 9 };

export const BARS: Rect = { x: 42, y: 128, w: 39, h: 33 };
export const BAR_SLOTS = { top: 137, h: 21, xs: [44, 49, 55, 60, 66, 71, 76], w: 4 };
export const COMPASS_BOX: Rect = { x: 42, y: 164, w: 39, h: 33 };
export const COMPASS: Dial = { x: 61.5, y: 180.5, r: 13 };

export const DIAL_R = 15;
export const AIRSPEED: Dial = { x: 101, y: 144, r: DIAL_R };
export const ATTITUDE: Dial = { x: 101, y: 180, r: DIAL_R };
export const ALTIMETER: Dial = { x: 219, y: 144, r: DIAL_R };
export const VSI: Dial = { x: 219, y: 180, r: DIAL_R };

export const MFD: Rect = { x: 121, y: 127, w: 78, h: 70 };
export const MFD_TITLE: Rect = { x: 126, y: 129, w: 68, h: 8 };
/**
 * The centre screen. The modern panel (and the Kiowa's) has no stores strip under it, so the
 * screen runs on down; the weapons page shows the stores instead. Classic: 40 tall, the strip under it.
 */
export const MFD_SCREEN: Rect = { x: 126, y: 139, w: 68, h: 55 };
/** The stores strip under the screen: the Classic panel only. */
export const STORES: Rect = { x: 124, y: 182, w: 72, h: 13 };

export const THREAT_BOX: Rect = { x: 240, y: 128, w: 39, h: 33 };
export const THREAT: Dial = { x: 259.5, y: 144.5, r: 14 };
export const NAV_BOX: Rect = { x: 240, y: 164, w: 39, h: 33 };

export const LAMP_BOX: Rect = { x: 5, y: 152, w: 33, h: 40 };
export const LAMP_R = { x: 9, y: 157 };
export const LAMP_I = { x: 9, y: 172 };

export const CLOCK_BOX: Rect = { x: 282, y: 152, w: 33, h: 40 };

/** Dials sit on square plates with a screw in each corner; half-size of the plate beyond the face. */
export const PLATE_MARGIN = 4;

// ---- cockpit style: the modern panel above, or the Classic one (cockpitClassicArt.ts), a
// flat 16-colour panel in the spirit of the late-80s sims. Classic keeps the dials and the
// centre screen where they are and moves the boxes around them; the slot objects are
// changed in place, so everything that imports them follows.

export type CockpitStyle = 'modern' | 'classic';

const MOVED = { THREAT_BOX, THREAT, COMPASS_BOX, COMPASS, BARS, BAR_SLOTS, NAV_BOX, LAMP_BOX, LAMP_R, LAMP_I, CLOCK_BOX, MFD_SCREEN };
type Moved = typeof MOVED;

const MODERN_SLOTS: Moved = JSON.parse(JSON.stringify(MOVED));
/** Classic: warnings on the left (lamps, threat scope, compass), engines and the clock on the right. */
const CLASSIC_SLOTS: Moved = {
  THREAT_BOX: { x: 42, y: 128, w: 39, h: 33 },
  THREAT: { x: 61.5, y: 144.5, r: 14 },
  COMPASS_BOX: { x: 42, y: 164, w: 39, h: 33 },
  COMPASS: { x: 61.5, y: 180.5, r: 13 },
  BARS: { x: 240, y: 128, w: 39, h: 33 },
  BAR_SLOTS: { top: 137, h: 21, xs: [242, 247, 253, 258, 264, 269, 274], w: 4 },
  NAV_BOX: { x: 240, y: 164, w: 39, h: 33 },
  LAMP_BOX: { x: 5, y: 127, w: 33, h: 30 },
  LAMP_R: { x: 9, y: 130 },
  LAMP_I: { x: 9, y: 143 },
  CLOCK_BOX: { x: 282, y: 161, w: 33, h: 35 },
  MFD_SCREEN: { x: 126, y: 139, w: 68, h: 40 },
};

let style: CockpitStyle = 'modern';

/**
 * Classic panel: four push-buttons on the right wing above the clock, in place of an air vent:
 * the target picks, as the keyboard's / , [ ] (nearest the crosshair, left to right, the enemy
 * only, our own only). A click or tap on one is its key.
 */
export const CLASSIC_PICKS: { code: string; label: string; box: Rect }[] = [
  ['Slash', 'AHEAD'], ['Comma', 'L-R'], ['BracketLeft', 'ENEMY'], ['BracketRight', 'OURS'],
].map(([code, label], i) => ({ code, label, box: { x: 286, y: 128.5 + i * 7, w: 25, h: 6 } }));

export type PickButton = (typeof CLASSIC_PICKS)[number];

/**
 * Modern Apache and Kiowa panels (the same coaming): the same four buttons along the front of
 * the glare shield, two each side of the damage lamps, each as wide as its name.
 */
export const SHIELD_PICKS: PickButton[] = ([
  ['Slash', 'AHEAD', 53, 23], ['Comma', 'L-R', 78, 14], ['BracketLeft', 'ENEMY', 227, 23], ['BracketRight', 'OURS', 252, 18],
] as const).map(([code, label, x, w]) => ({ code, label, box: { x, y: 117.5, w, h: 6 } }));

/** The four buttons stacked as on the Classic panel, the stack's top-left corner at x, y. */
const pickStack = (x: number, y: number): PickButton[] => CLASSIC_PICKS.map((p, i) => ({ ...p, box: { x, y: y + i * 7, w: 25, h: 6 } }));

/**
 * Side views: the same four buttons, stacked on a free bit of console in each cabin and side.
 * Apache (both panels): the outboard end of the left console, and past the switch panel on the
 * right one. Kiowa: under the instruments on the door pillar (left), and at the door's rear (right).
 */
export const SIDE_PICKS: Record<'modern' | 'classic' | 'kiowa', Record<'left' | 'right', PickButton[]>> = {
  modern: { left: pickStack(12, 130), right: pickStack(288, 146) },
  classic: { left: pickStack(12, 132), right: pickStack(288, 146) },
  kiowa: { left: pickStack(287, 165), right: pickStack(287, 156) },
};

/**
 * Where the window ends and the panel starts, at a given x: the modern coaming is level; the
 * Classic panel's top is lower in the middle and steps up to its shoulders at the sides.
 */
export function windowBottom(x: number, s: CockpitStyle = style): number {
  if (s !== 'classic') return COAMING.y;
  const d = Math.min(x, 320 - x);
  return d <= 42 ? 106 : d >= 49 ? 113 : 106 + (d - 42);
}

export function cockpitStyle(): CockpitStyle {
  return style;
}

/** Move the slots to a style's places. Cheap when nothing changes: call it every frame. */
export function setCockpitStyle(s: CockpitStyle) {
  if (s === style) return;
  style = s;
  const from = s === 'classic' ? CLASSIC_SLOTS : MODERN_SLOTS;
  for (const k of Object.keys(MOVED) as (keyof Moved)[]) Object.assign(MOVED[k], from[k]);
}

// ---- side views (Q and E): looking straight out of the side canopy.
// Drawn for the left view with the nose to the right; the right view is the mirror image,
// with its own console. The sill is low at the front and rises towards the rear.
export const SIDE = {
  sillRear: 108,
  sillFront: 150,
  rail: 8,
  roofRear: 3,
  roofFront: 12,
  roof: 8,
  /** Rear canopy frame, from the sill up to the roof. */
  rearPillar: [30, 0] as [number, number],
};
/** Sill height at x, left-view coordinates (nose to the right). */
export function sillY(x: number): number {
  return SIDE.sillRear + ((SIDE.sillFront - SIDE.sillRear) * x) / 320;
}
/** Right console: keyboard unit display strip (live text). */
export const KEYPAD_DISPLAY: Rect = { x: 36, y: 164, w: 64, h: 6 };
