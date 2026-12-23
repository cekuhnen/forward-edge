// The live cockpit layer: everything that moves, drawn each frame over the static art
// (cockpitArt.ts) into the slots defined in cockpitLayout.ts.

import { PAL } from '../render/palette';
import type { Blip, HellfireKind, Stores, Warhead, Weapon } from '../sim/combat';
import { LAMP_LETTERS, type SystemState } from '../sim/damage';
import { airspeedKt, groundTrack, torque, vsiFpm, type Env, type Heli } from '../sim/flight';
import { FT, wrapPi } from '../sim/math';
import { gridRef, type World } from '../sim/terrain';
import { CockpitArt, paintCockpitArt } from './cockpitArt';
import { paintClassicArt } from './cockpitClassicArt';
import { paintClassicSideArt } from './cockpitClassicSideArt';
import { paintKiowaArt } from './cockpitKiowaArt';
import { paintKiowaSideArt } from './cockpitKiowaSideArt';
import { frameOf } from '../sim/airframe';
import { paintSideArt, SIDE_CLOCK } from './cockpitSideArt';
import { MAST_WORDS, drawCockpitHud, drawTargeting, LOCK_SHADES, weaponCount } from './hud';
import { drawWeaponsPage, type WeaponsPageState } from './weaponsPage';
import { AIRSPEED, ALTIMETER, ATTITUDE, BAR_SLOTS, CLASSIC_PICKS, SHIELD_PICKS, SIDE_PICKS, cockpitStyle, setCockpitStyle, type CockpitStyle, CLOCK_BOX, COMPASS, DAMAGE_STRIP, LAMP_I, LAMP_R, MFD_SCREEN, MFD_TITLE, KEYPAD_DISPLAY, NAV_BOX, STORES, THREAT, VIEW_CENTRE_Y, VSI, type Dial, type PickButton } from './cockpitLayout';
import { wrapText } from './font';
import { Gfx, W, H, PIXEL_ASPECT } from './gfx';
import { drawCross, drawHeliSprite, drawMapShots, drawTerrainMap, drawTroops, toScreen, type MapShot, type MapTroop } from './mapdraw';
import type { MapWing } from './sectormap';
import { radarFrame, radarScreenPos } from './radarPick';
import { CONTACT_LIFE, HALF as RADAR_HALF, type ContactKind, type MastView } from '../sim/radar';

/** Easy flight: one of our own troops on the TADS. */
const FRIENDLY_BLUE = '#6cb8ff';

export { VIEW_CENTRE_Y };

const CX = W / 2;
const NEEDLE = '#ffd23a';
const DIGITS = '#7dff9a';
const TADS_GREEN = '#8dffa8';

export type { Stores };

/** A target's place on screen: centre and half-size, logical pixels. */
export interface TargetMark {
  x: number;
  y: number;
  r: number;
}

/** TADS state for the symbols and the centre screen. */
export interface Targeting {
  /** Locked target in the main view (null when locked but off this screen, or no lock). */
  lock: TargetMark | null;
  locked: boolean;
  /** Target under the crosshair that Space would lock. */
  prompt: TargetMark | null;
  promptName: string;
  /** Easy flight: the lock or prompt is one of our own troops (troops.ts); realistic shows only the vehicle. */
  promptFriendly: boolean;
  lockFriendly: boolean;
  /** Direction of the lock off the nose, e.g. "45L". */
  lockBearing: string;
  /** The selected weapon's chance on the lock (or prompt): 0 out of reach .. 3 good. */
  accuracy: 0 | 1 | 2 | 3;
  /** Every other unit in sight, a box to click or tap. Friendly: one of ours (easy flight says so). */
  /** faded: a spotted unit out of sight, where it was last seen (spotting.ts). */
  marks: (TargetMark & { friendly?: boolean; faded?: boolean })[];
  /** Stored targets on screen, where last seen, with their numbers 1 to 4. */
  /** Stale: it moved while you were on the ground, so this is only where it was last seen. */
  stored: (TargetMark & { n: number; stale?: boolean })[];
  /** The lock's stored number, or 0. */
  lockSlot: number;
  /** Hellfires in flight: "HF 6S +1", or "LASE 2 3S" when the next one needs the laser. */
  hellfire: string;
  /** The readout asks for the laser: it flashes. */
  hellfireLase: boolean;
  /** The ground team's state: "TEAM LASE 18S", or empty. */
  team: string;
  /** Pinned down: it flashes red. */
  teamAlarm: boolean;
  /** The ground team's laser spot on screen. */
  teamMark: TargetMark | null;
  /**
   * Rockets: where to put the nose. x is logical pixels from the crosshair. window (easy flight
   * only): how far either side of the crosshair the pods still pull the rockets onto the lock.
   */
  rocketCue: { x: number; pitch: -1 | 0 | 1; onTarget: boolean; window?: number } | null;
  lockName: string;
  /** What the gun has done to it: OUT OF ACTION, IMMOBILIZED or BLINDED (a tank), SUPPRESSED (a bunker), or empty. */
  lockState: string;
  /** Metres. */
  lockRange: number;
  note: string;
  noteAge: number;
  destroyedAge: number;
}

export interface CockpitState {
  heli: Heli;
  env: Env;
  world: World;
  crtMode: 'tads' | 'map' | 'down' | 'msg' | 'radar' | 'thermal' | 'wpn';
  /** Low and slow: what the radar dome sees of the ground at the INS cross (radar.ts mastView); null or left out: not shown. */
  mastView?: MastView | null;
  /** The weapons page's picture (modern and Kiowa panels). */
  weapons?: WeaponsPageState;
  /** What the radar page shows, while it is up. */
  radar?: RadarPicture;
  message: string;
  /** Seconds since the message came in. */
  messageAge: number;
  unread: boolean;
  insX: number;
  insZ: number;
  look: -1 | 0 | 1;
  stores: Stores;
  /** The air-to-air missiles are Stingers (the Kiowa's, or the Apache's tip pairs). */
  stingers?: boolean;
  /** The Hellfire up: laser or Longbow. */
  hellfireKind?: HellfireKind;
  /** Realistic, Longbow up: the lock is not a radar contact, so sweep first (PLAN.md section 31). */
  sweepFirst?: boolean;
  selected: Weapon;
  /** The rocket warhead up: high explosive or flechette. */
  warhead?: Warhead;
  targeting: Targeting;
  flash: number; // 0..1 red screen flash
  clock: number; // seconds
  /** Logical pixels per unit of tan(angle) from the line of sight, matching the 3D camera. */
  pxPerTan: number;
  /** Metres per pixel on the cockpit map. */
  mapScale: number;
  /** Draw HUD symbols in the window above the panel. */
  windowHud: boolean;
  /** The 1989 sight: plain cross, boxes round targets, TARGET on the prompt line. */
  classicSight: boolean;
  /** The Apache's panel: modern, or the flat 16-colour Classic one (the Kiowa always has its own). */
  cockpitStyle?: CockpitStyle;
  /** A target pick just used (its key's code): its Classic push-button lights for a moment. */
  pickLit?: string | null;
  /** Full-screen HUD view rather than the panel. */
  hudView?: boolean;
  /** A night flight: the panel is dark, only the instruments glow. */
  night?: boolean;
  /** Hover hold autopilot: slowing down, or holding the hover. */
  hoverHold?: 'braking' | 'hold' | null;
  /** Terrain-following height hold (L): the height held above the ground, metres; null when off. */
  heightHold?: number | null;
  /** No enemy can see you: hills, or ground clutter, hide you from all of them. */
  masked?: boolean;
  /** The clock's rate: 2 or 4 runs fast (=). */
  fastTime?: number;
  /** The flight path meets the ground within a few seconds. */
  pullUp?: boolean;
  /** Troop marks for the map page. */
  troops?: MapTroop[];
  /** Co-op: the other helicopter and its missiles, for the map page. */
  mate?: MapWing;
  mateShots?: MapShot[];
  /** Your own missiles in flight, for the map page. */
  ownShots?: MapShot[];
  /** Fourteen systems in lamp order: 0 OK, 1 damaged, 2 destroyed. */
  damage: SystemState[];
  threats: Blip[];
  warnings: Warnings;
}

/** The radar page (radar.ts): the sweep's beam and what it found, placed off the nose as it is now. */
export interface RadarPicture {
  /** The beam off the nose while a sweep is under way, radians (right positive); null between sweeps. */
  beam: number | null;
  contacts: RadarBlip[];
  /** How far this sensor reaches, metres (the thermal sight less than the radar). */
  range: number;
  /** Says how to sweep, while there is nothing on the page. */
  hint: string;
  /** Says how to store the contacts, while there are some and nothing is locked. */
  storeHint: string;
  /** Says how to pick one contact (a click, a tap, or the pad's LT and D-pad), while there are some. */
  pickHint?: string;
}

export interface RadarBlip {
  /** The unit, for a click on it (radarPick.ts). */
  id: number;
  /** Metres ahead of the eye and to its right. */
  ahead: number;
  right: number;
  kind: ContactKind;
  /** Seconds since the beam found it. */
  age: number;
  /** Its store slot, 1 to 4, or 0. */
  slot: number;
  locked: boolean;
  /** The pad's brackets are on it (hold LT, LEFT / RIGHT): let go of LT to pick it. */
  cursor?: boolean;
}

export interface Warnings {
  /** A missile is coming. */
  missile: boolean;
  /** Something tracks you by radar / an IR threat is tracking or in flight. */
  radar: boolean;
  ir: boolean;
  radarJam: boolean;
  irJam: boolean;
  /** A Hokum's laser is on you (laser warning receiver, PLAN.md section 33). Left out: no. */
  laser?: boolean;
}

const art = new CockpitArt({
  front: paintCockpitArt,
  left: (g) => paintSideArt(g, 'left'),
  right: (g) => paintSideArt(g, 'right'),
});
/** The Kiowa's own cabin: right seat, the pilot's door on the right, the console on the left. */
const kiowaArt = new CockpitArt({
  front: paintKiowaArt,
  left: (g) => paintKiowaSideArt(g, 'left'),
  right: (g) => paintKiowaSideArt(g, 'right'),
});
/** The Classic panel and its side views (the Kiowa keeps its own cabin). */
const classicArt = new CockpitArt({
  front: paintClassicArt,
  left: (g) => paintClassicSideArt(g, 'left'),
  right: (g) => paintClassicSideArt(g, 'right'),
});
const artFor = (h: Heli) => (h.frame === 'kiowa' ? kiowaArt : cockpitStyle() === 'classic' ? classicArt : art);

export function drawCockpit(g: Gfx, s: CockpitState) {
  // the slots move with the panel before anything is drawn into them
  setCockpitStyle(s.heli.frame === 'kiowa' ? 'modern' : (s.cockpitStyle ?? 'modern'));
  if (s.look !== 0) {
    drawSideView(g, s);
    return;
  }
  if (s.windowHud) drawCockpitHud(g, s, VIEW_CENTRE_Y);
  else if (!s.classicSight) drawGunsight(g);
  drawTargeting(g, s, VIEW_CENTRE_Y);
  drawRadioLine(g, s);
  artFor(s.heli).draw(g, 'front', s.night);
  drawDamageLamps(g, s.damage, s.clock);
  drawBars(g, s.heli);
  drawCompass(g, s);
  drawLamps(g, s.warnings, s.clock);
  // forward avionics: damaged gauges flicker, destroyed ones go dead
  const av = s.damage[2];
  if (av === 0 || (av === 1 && Math.floor(s.clock * 3) % 3 !== 0)) {
    drawAirspeed(g, s);
    drawAttitude(g, s.heli);
    drawAltimeter(g, s.heli);
    drawVsi(g, s.heli);
  }
  drawThreat(g, s.threats, s.clock);
  drawMfd(g, s);
  // the stores strip is the Classic panel's; the others show the stores on the weapons page
  if (cockpitStyle() === 'classic') drawStores(g, s);
  drawNav(g, s);
  drawClock(g, s);
  drawPickButtons(g, cockpitStyle() === 'classic' ? CLASSIC_PICKS : SHIELD_PICKS, s.pickLit ?? null);
  for (const d of [AIRSPEED, ATTITUDE, ALTIMETER, VSI, COMPASS, THREAT]) glass(g, d);
  art.drawTemplate(g);
  drawFlash(g, s);
}

function drawFlash(g: Gfx, s: CockpitState) {
  if (s.flash > 0) {
    g.ctx.globalAlpha = Math.min(0.6, s.flash);
    g.rect(0, 0, W, H, PAL.red);
    g.ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- helpers

/** A needle with a dark outline and a hub, so it reads against any face. */
function needle(g: Gfx, d: Dial, deg: number, len = d.r - 2, color = NEEDLE) {
  const [px, py] = g.polar(d.x, d.y, len, deg);
  const [tx, ty] = g.polar(d.x, d.y, 3, deg + 180);
  g.line(tx, ty, px, py, 'rgba(0,0,0,0.8)', 2.2);
  g.line(tx, ty, px, py, color, 1.2);
  g.circle(d.x, d.y, 1.8, '#30363c');
  g.circle(d.x, d.y, 1, '#9aa3ab');
}

/** A faint highlight on the dial glass. */
function glass(g: Gfx, d: Dial) {
  const c = g.ctx;
  c.beginPath();
  c.ellipse(d.x, d.y, d.r - 1.5, (d.r - 1.5) / PIXEL_ASPECT, 0, Math.PI * 1.08, Math.PI * 1.42);
  c.strokeStyle = 'rgba(255,255,255,0.18)';
  c.lineWidth = 1.2;
  c.stroke();
}

/** Plain white gunsight on the windscreen when the window HUD is off. */
function drawGunsight(g: Gfx) {
  const x = CX, y = VIEW_CENTRE_Y;
  for (const [rx, ry, rw, rh] of [[x - 9, y, 6, 1], [x + 4, y, 6, 1], [x, y - 6, 1, 4], [x, y + 3, 1, 4]]) {
    g.rect(rx + 0.5, ry + 0.5, rw, rh, 'rgba(0,0,0,0.5)');
    g.rect(rx, ry, rw, rh, PAL.white);
  }
}

/** Looking out of the side canopy: its own art, a view label, the keyboard display and clock. */
function drawSideView(g: Gfx, s: CockpitState) {
  const left = s.look < 0;
  drawTargeting(g, s, VIEW_CENTRE_Y);
  artFor(s.heli).draw(g, left ? 'left' : 'right', s.night);
  const label = left ? 'LEFT VIEW' : 'RIGHT VIEW';
  g.text(label, CX + 1, 17, 'rgba(0,0,0,0.6)', 'small', 'center');
  g.text(label, CX, 16, PAL.white, 'small', 'center');
  // the keyboard unit and clock: right console in the Apache, the centre console (left) in the Kiowa
  if (left === (s.heli.frame === 'kiowa')) {
    const h = s.heli;
    const d = KEYPAD_DISPLAY;
    const hdg = String(Math.round(((h.heading * 180) / Math.PI + 3600) % 360)).padStart(3, '0');
    g.text(`HDG ${hdg} ${gridRef(h.x, h.z)}`, d.x + 2, d.y + 0.5, DIGITS, 'small');
    // clock hands: minutes and seconds of mission time
    const t = s.clock;
    needle(g, SIDE_CLOCK, ((t / 60) % 60) * 6, SIDE_CLOCK.r - 4, '#e8ecef');
    needle(g, SIDE_CLOCK, (t % 60) * 6, SIDE_CLOCK.r - 2);
    glass(g, SIDE_CLOCK);
  }
  drawPickButtons(g, SIDE_PICKS[s.heli.frame === 'kiowa' ? 'kiowa' : cockpitStyle()][left ? 'left' : 'right'], s.pickLit ?? null);
  drawFlash(g, s);
}

// ---------------------------------------------------------------- lamps and bars


/** Damage lamps: green working, amber damaged (blinking), red destroyed. */
function drawDamageLamps(g: Gfx, damage: SystemState[], clock: number) {
  const n = LAMP_LETTERS.length;
  const x0 = DAMAGE_STRIP.x + (DAMAGE_STRIP.w - (n * 9 - 1)) / 2;
  const blink = Math.floor(clock * 3) % 2 === 0;
  for (let i = 0; i < n; i++) {
    const x = Math.round(x0 + i * 9);
    const y = DAMAGE_STRIP.y + 1;
    const st = damage[i] ?? 0;
    const [body, top] = st === 0 ? ['#1f8f3a', '#6cf08c'] : st === 1 ? (blink ? ['#e0a020', '#ffe080'] : ['#8a5a10', '#b08030']) : ['#c02018', '#ff7060'];
    g.rect(x, y, 8, 7, body);
    g.rect(x, y, 8, 1, top);
    g.text(LAMP_LETTERS[i], x + 3, y + 1, st === 2 ? '#fff' : '#04150a', 'small', 'left');
  }
}

function bar(g: Gfx, i: number, value: number, color: string) {
  const s = BAR_SLOTS;
  const v = Math.max(0, Math.min(1, value));
  const fh = Math.round(v * s.h);
  if (fh <= 0) return;
  g.rect(s.xs[i], s.top + s.h - fh, s.w, fh, color);
  g.rect(s.xs[i], s.top + s.h - fh, 1, fh, 'rgba(255,255,255,0.25)');
}

/** Fuel (F), torque (T) and engine-rotor-engine (E R E). */
function drawBars(g: Gfx, h: Heli) {
  const anyEngine = h.engOn[0] || h.engOn[1];
  const fuelCol = anyEngine ? PAL.yellow : PAL.blue;
  // full is the helicopter's own tanks
  const tanks = frameOf(h.frame).tanks;
  bar(g, 0, h.fuel[0] / tanks[0], fuelCol);
  bar(g, 1, h.fuel[1] / tanks[1], fuelCol);
  const [tp, ts] = torque(h);
  bar(g, 2, tp, PAL.yellow);
  bar(g, 3, ts, PAL.yellow);
  // a damaged engine shows how little it can give
  bar(g, 4, h.eng[0] * h.engCap[0] * 0.8, h.engOn[0] ? PAL.yellow : PAL.blue);
  bar(g, 5, Math.min(1, h.rotor * 0.85), h.rotorEngaged ? PAL.green : PAL.red);
  bar(g, 6, h.eng[1] * h.engCap[1] * 0.8, h.engOn[1] ? PAL.yellow : PAL.blue);
}

function lamp(g: Gfx, p: { x: number; y: number }, letter: string, on: boolean, jam: boolean) {
  g.rect(p.x, p.y, 11, 10, on ? '#ff3a2a' : '#5a1410');
  g.rect(p.x, p.y, 11, 1, on ? '#ffb0a0' : '#7a2a24');
  g.text(letter, p.x + 3, p.y + 2, on ? PAL.white : '#c08a84', 'big');
  g.rect(p.x + 14, p.y + 2, 6, 6, jam ? '#3fff6a' : '#0e2a16');
}

/** R and I: lit while radar / infrared threats are on you; the green square is the jammer. */
function drawLamps(g: Gfx, w: Warnings, clock: number) {
  const blink = Math.floor(clock * 4) % 2 === 0;
  lamp(g, LAMP_R, 'R', w.radar, w.radarJam);
  lamp(g, LAMP_I, 'I', w.ir && (!w.missile || blink), w.irJam);
}

// ---------------------------------------------------------------- dials

function drawAirspeed(g: Gfx, s: CockpitState) {
  const kt = airspeedKt(s.heli, s.env);
  needle(g, AIRSPEED, -150 + (Math.min(210, Math.abs(kt)) / 200) * 300);
  if (kt < -2) g.text('BACK', AIRSPEED.x, AIRSPEED.y + 5, PAL.amber, 'small', 'center');
}

function drawAttitude(g: Gfx, h: Heli) {
  const d = ATTITUDE;
  g.clipCircle(d.x, d.y, d.r, () => {
    const c = g.ctx;
    c.save();
    c.translate(d.x, d.y);
    c.scale(1, 1 / PIXEL_ASPECT); // square units, so the roll angle is true on screen
    c.rotate(-h.roll);
    const k = 0.6; // on-screen pixels per degree of pitch
    const off = ((h.pitch * 180) / Math.PI) * k;
    c.fillStyle = (() => {
      const gr = c.createLinearGradient(0, off - 40, 0, off);
      gr.addColorStop(0, '#1d4fb8');
      gr.addColorStop(1, '#5d9bff');
      return gr;
    })();
    c.fillRect(-40, off - 40, 80, 40);
    c.fillStyle = (() => {
      const gr = c.createLinearGradient(0, off, 0, off + 40);
      gr.addColorStop(0, '#8a5a2a');
      gr.addColorStop(1, '#3a2410');
      return gr;
    })();
    c.fillRect(-40, off, 80, 40);
    g.rect(-40, off - 0.5, 80, 1.2, PAL.white);
    for (const p of [-20, -10, 10, 20]) {
      const yy = off - p * k;
      g.rect(p % 20 === 0 ? -7 : -4, yy, p % 20 === 0 ? 14 : 8, 0.9, PAL.white);
    }
    c.restore();
  });
  // fixed aircraft symbol
  g.rect(d.x - 10, d.y, 7, 1.6, 'rgba(0,0,0,0.6)');
  g.rect(d.x + 4, d.y, 7, 1.6, 'rgba(0,0,0,0.6)');
  g.rect(d.x - 10, d.y - 0.5, 7, 1.5, NEEDLE);
  g.rect(d.x + 4, d.y - 0.5, 7, 1.5, NEEDLE);
  g.rect(d.x - 1, d.y - 1, 2, 2.5, NEEDLE);
}

function drawAltimeter(g: Gfx, h: Heli) {
  const d = ALTIMETER;
  const ft = Math.max(0, h.y / FT);
  const hundreds = Math.min(99, Math.floor(ft / 100));
  g.rect(d.x - 4.5, d.y + 2, 10, 7, '#000');
  g.frame(d.x - 4.5, d.y + 2, 10, 7, '#59626b', 0.5);
  g.text(String(hundreds).padStart(2, '0'), d.x - 3, d.y + 3, PAL.white, 'small');
  needle(g, d, ((ft % 100) / 100) * 360);
}

function drawVsi(g: Gfx, h: Heli) {
  const fpm = Math.max(-3200, Math.min(3200, vsiFpm(h)));
  needle(g, VSI, -90 + (fpm / 1000) * 45);
}

/** Compass with a fixed card: needle = heading, red = bearing to the INS waypoint, green = track. */
function drawCompass(g: Gfx, s: CockpitState) {
  const h = s.heli;
  const d = COMPASS;
  const mark = (rel: number, col: string) => {
    const [px, py] = g.polar(d.x, d.y, d.r - 1.5, (rel * 180) / Math.PI);
    g.rect(px - 1.3, py - 1.3, 2.6, 2.6, col);
  };
  const insBrg = Math.atan2(s.insX - h.x, -(s.insZ - h.z));
  if (Math.hypot(h.vx, h.vz) > 1) mark(groundTrack(h), '#3fff6a');
  mark(insBrg, '#ff4a3a');
  needle(g, d, (h.heading * 180) / Math.PI, d.r - 3, PAL.white);
}

/**
 * Threat scope, nose up. Long range: 6 km to the rim, the inner ring at 3 km. It drops to
 * short range (1.5 km) by itself when a missile or a Hind comes close, as the original did.
 * Trackers amber, shooters red, missiles white, Hinds flashing red and white. A Hokum's laser
 * on you: a red tick at the rim on its bearing (the laser warning gives direction, not range).
 */
function drawThreat(g: Gfx, blips: Blip[], clock: number) {
  const d = THREAT;
  const blink = Math.floor(clock * 5) % 2 === 0;
  const close = blips.some((b) => (b.kind === 'missile' && b.dist < 900) || (b.kind === 'hind' && b.dist < 1200));
  const rim = close ? 1500 : 6000;
  g.circle(d.x, d.y, (d.r - 2) / 2, undefined, close ? 'rgba(255,200,80,0.45)' : 'rgba(120,255,150,0.35)', 0.4);
  if (close) g.text('S', d.x + d.r - 3, d.y - d.r + 1, '#ffc040', 'small', 'right');
  for (const b of blips) {
    if (b.kind === 'laser') {
      const deg = (b.bearing * 180) / Math.PI;
      const [x1, y1] = g.polar(d.x, d.y, d.r - 6, deg), [x2, y2] = g.polar(d.x, d.y, d.r - 1, deg);
      g.line(x1, y1, x2, y2, '#ff3020', 1.4);
      continue;
    }
    if (b.kind === 'missile' && !blink) continue;
    if (b.dist > rim * 1.05) continue;
    const r = Math.min(1, b.dist / rim) * (d.r - 2);
    const [x, y] = g.polar(d.x, d.y, r, (b.bearing * 180) / Math.PI);
    const col = b.kind === 'tracking' ? '#ffc040' : b.kind === 'firing' ? '#ff4030' : b.kind === 'hind' ? (blink ? '#ffffff' : '#ff3020') : '#ffffff';
    if (b.kind === 'hind') g.rect(x - 1.2, y - 1.1, 2.4, 2.2, col);
    else if (b.kind === 'missile') g.rect(x - 0.8, y - 0.8, 1.6, 1.6, col);
    else g.rect(x - 0.9, y - 0.8, 1.8, 1.6, col);
  }
  g.rect(d.x - 0.6, d.y - 0.5, 1.2, 1, '#bfffcf');
}

// ---------------------------------------------------------------- centre screen

/** How long a new radio message stays along the foot of the window. */
const MESSAGE_SECONDS = 10;

/** The latest radio message, along the foot of the window, whatever the centre screen shows. */
/** The panel's target pick buttons (Classic, or on the modern and Kiowa hood): the one just used lights amber. */
function drawPickButtons(g: Gfx, picks: PickButton[], lit: string | null) {
  const b = picks.find((p) => p.code === lit);
  if (!b) return;
  const { x, y, w, h } = b.box;
  g.rect(x + 0.5, y + 0.5, w - 1, h - 1, '#e0a020');
  g.text(b.label, x + w / 2, y + 0.5, '#000000', 'small', 'center');
}

function drawRadioLine(g: Gfx, s: CockpitState) {
  if (!s.message || s.messageAge >= MESSAGE_SECONDS) return;
  const lines = wrapText(s.message, 40).slice(0, 3);
  const w = Math.max(...lines.map((l) => l.length)) * 4 + 4;
  const h = lines.length * 6 + 2;
  const top = 114 - h;
  // fades out over the last second
  g.ctx.globalAlpha = Math.min(1, MESSAGE_SECONDS - s.messageAge);
  g.rect(160 - w / 2, top, w, h, 'rgba(0,10,4,0.7)');
  lines.forEach((l, i) => g.text(l, 160, top + 1.5 + i * 6, '#ffd060', 'small', 'center'));
  g.ctx.globalAlpha = 1;
}

function drawMfd(g: Gfx, s: CockpitState) {
  const blink = Math.floor(s.clock * 2.5) % 2 === 0;
  const tx = MFD_TITLE.x + MFD_TITLE.w / 2;
  const title = s.crtMode === 'tads' ? 'TADS' : s.crtMode === 'map' ? `MAP ${s.mapScale}M` : s.crtMode === 'down' ? 'BELOW' : s.crtMode === 'radar' ? 'RADAR' : s.crtMode === 'thermal' ? 'THERMAL' : s.crtMode === 'wpn' ? 'WEAPONS' : 'MESSAGE';
  if (s.unread && s.crtMode !== 'msg') {
    // the prompt line lights up, as in the original
    const t = MFD_TITLE;
    if (blink) {
      g.rect(t.x, t.y, t.w, t.h, '#c8201a');
      g.text('RADIO MSG', tx, t.y + 1, '#fff2c0', 'big', 'center');
    } else g.text('RADIO MSG', tx, t.y + 1, '#ff4a3a', 'big', 'center');
  } else if (s.classicSight && s.targeting.prompt && !s.targeting.locked) {
    // the 1989 prompt line: TARGET when something new is under the cross
    if (blink) g.text('TARGET', tx, MFD_TITLE.y + 1, '#ff4a3a', 'big', 'center');
  } else {
    g.text(title, tx, MFD_TITLE.y + 1, '#c23a2a', 'big', 'center');
  }
  const r = MFD_SCREEN;
  if (s.crtMode === 'tads') drawTadsPage(g, s);
  else if (s.crtMode === 'down') drawBelowPage(g);
  else if (s.crtMode === 'radar' || s.crtMode === 'thermal') drawRadarPage(g, s);
  else if (s.crtMode === 'wpn' && s.weapons) drawWeaponsPage(g, s.weapons);
  else if (s.crtMode === 'map') {
    const h = s.heli;
    const v = { ...r, cx: h.x, cz: h.z, scale: s.mapScale };
    drawTerrainMap(g, s.world, v, PAL.grass);
    drawTroops(g, v, s.troops ?? [], s.clock);
    g.clip(r.x, r.y, r.w, r.h, () => {
      const [ix, iy] = toScreen(v, s.insX, s.insZ);
      drawCross(g, ix, iy, 3, PAL.red);
      // co-op: the other helicopter, and its missiles on their way
      if (s.mate) {
        const [ox, oy] = toScreen(v, s.mate.x, s.mate.z);
        if (s.mate.lost) drawCross(g, ox, oy, 2, '#70b0ff');
        else drawHeliSprite(g, ox, oy, s.mate.heading, '#70b0ff', Math.min(16, Math.max(5, 32 / Math.sqrt(s.mapScale))), s.clock);
      }
      if (s.mateShots?.length) drawMapShots(g, v, s.mateShots, '#70b0ff', s.clock);
      if (s.ownShots?.length) drawMapShots(g, v, s.ownShots, PAL.yellow, s.clock);
      // the helicopter grows as the map zooms in: about 22 px long at 4 m per pixel, 6 at 60
      const len = Math.min(22, Math.max(6, 44 / Math.sqrt(s.mapScale)));
      const mx = r.x + r.w / 2, my = r.y + r.h / 2;
      drawHeliSprite(g, mx + 0.7, my + 0.7, h.heading, PAL.black, len, s.clock);
      drawHeliSprite(g, mx, my, h.heading, PAL.white, len, s.clock);
    });
  } else {
    g.rect(r.x, r.y, r.w, r.h, '#031008');
    // short messages in the big digits; a long one drops to the small font so all of it fits
    const big = wrapText(s.message, 11);
    if (big.length <= Math.floor((r.h - 3) / 9)) big.forEach((l, i) => g.text(l, r.x + 2, r.y + 3 + i * 9, DIGITS));
    else wrapText(s.message, 16).slice(0, Math.floor((r.h - 2) / 6.3)).forEach((l, i) => g.text(l, r.x + 2, r.y + 2 + i * 6.3, DIGITS, 'small'));
  }
  // scanlines over the screen
  for (let y = r.y + 1; y < r.y + r.h; y += 2) g.rect(r.x, y, r.w, 0.35, 'rgba(0,0,0,0.25)');
}

const RADAR_GRID = '#1f5a30';
const RADAR_EDGE = '#3a9c52';
const RADAR_BEAM = '#a8ffb8';
const RADAR_BLIP = '#ffb040';
const RADAR_SLOT = '#ffd060';

/**
 * Radar and thermal pages: a 90 degree wedge ahead out to the sensor's range (at the radar's scale), apex at the foot of the screen, nose up.
 * Range arcs every 2 km; the beam while it sweeps; each contact a symbol by kind (tracked: a
 * filled square, wheeled: an open one, air defence: a triangle, helicopter: a bow tie), fading
 * as it ages, with its store number beside it and brackets on the lock.
 */
function drawRadarPage(g: Gfx, s: CockpitState) {
  const r = MFD_SCREEN;
  const p = s.radar;
  g.rect(r.x, r.y, r.w, r.h, '#031008');
  if (!p) return;
  // the same placing the click on a contact uses (radarPick.ts)
  const { ax, ay } = radarFrame();
  const at = radarScreenPos;
  const arc = (range: number): [number, number][] => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 18; i++) {
      const a = -RADAR_HALF + (2 * RADAR_HALF * i) / 18;
      pts.push(at(Math.cos(a) * range, Math.sin(a) * range));
    }
    return pts;
  };
  g.clip(r.x, r.y, r.w, r.h, () => {
    for (const km of [2, 4, 6]) if (km * 1000 < p.range) g.polyline(arc(km * 1000), RADAR_GRID, 0.5);
    const edge = arc(p.range);
    g.polyline([[ax, ay], edge[0], ...edge, [ax, ay]], RADAR_EDGE, 0.6);
    if (p.beam !== null) {
      const [bx, by] = at(Math.cos(p.beam) * p.range, Math.sin(p.beam) * p.range);
      const [tx, ty] = at(Math.cos(p.beam - 0.08) * p.range, Math.sin(p.beam - 0.08) * p.range);
      g.line(ax, ay, tx, ty, RADAR_EDGE, 0.6);
      g.line(ax, ay, bx, by, RADAR_BEAM, 0.8);
    }
    for (const b of p.contacts) {
      const [x, y] = at(b.ahead, b.right);
      const cx = Math.round(x), cy = Math.round(y);
      g.ctx.globalAlpha = Math.max(0.3, 1 - (0.7 * b.age) / CONTACT_LIFE);
      radarSymbol(g, cx, cy, b.kind, RADAR_BLIP);
      g.ctx.globalAlpha = 1;
      if (b.slot) g.text(String(b.slot), cx + 3, cy - 2, RADAR_SLOT, 'small');
      if (b.locked) {
        // brackets round it, as on the target camera
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const kx = cx + 0.5 + sx * 4, ky = cy + 0.5 + sy * 3.5;
          g.line(kx, ky, kx - sx * 2, ky, TADS_GREEN, 0.6);
          g.line(kx, ky, kx, ky - sy * 2, TADS_GREEN, 0.6);
        }
      }
      if (b.cursor) {
        // the pad's pick: a white box round it, blinking, wider than the lock's brackets
        if (Math.floor(s.clock * 4) % 2 === 0) {
          const x0 = cx - 5.5, y0 = cy - 4.5, x1 = cx + 6.5, y1 = cy + 5.5;
          g.polyline([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], '#ffffff', 0.6);
        }
      }
    }
  });
  g.text(`${p.range / 1000}KM`, r.x + 2, r.y + 2, RADAR_EDGE, 'small');
  // the dome over the crest or not, for flying without the window's HUD
  if (s.crtMode === 'radar' && s.mastView) g.text(MAST_WORDS[s.mastView], r.x + 2, r.y + 9, s.mastView === 'peek' ? RADAR_BEAM : RADAR_BLIP, 'small');
  if (p.beam !== null) g.text(s.crtMode === 'thermal' ? 'SCAN' : 'SWEEP', r.x + r.w - 2, r.y + 2, RADAR_BEAM, 'small', 'right');
  else if (p.contacts.length) g.text(`${p.contacts.length} TGT`, r.x + r.w - 2, r.y + 2, RADAR_BLIP, 'small', 'right');
  // the hints keep to the foot's corners, outside the wedge's narrow end
  const corner = (text: string, right: boolean) => {
    const lines = wrapText(text, 6).slice(0, 3);
    lines.forEach((l, i) => g.text(l, right ? r.x + r.w - 2 : r.x + 2, r.y + r.h - 7 - (lines.length - 1 - i) * 6, DIGITS, 'small', right ? 'right' : 'left'));
  };
  if (p.beam === null && !p.contacts.length && p.hint) corner(p.hint, false);
  else if (p.contacts.length && p.pickHint) corner(p.pickHint, false);
  if (p.contacts.length && p.storeHint) corner(p.storeHint, true);
}

/** A radar contact's symbol, centred on (x, y), about 3 pixels across. */
function radarSymbol(g: Gfx, x: number, y: number, kind: ContactKind, col: string) {
  switch (kind) {
    case 'men':
      g.rect(x, y - 1, 1, 3, col);
      break;
    case 'tracked':
      g.rect(x - 1, y - 1, 3, 3, col);
      break;
    case 'wheeled':
      g.rect(x - 1, y - 1, 3, 1, col);
      g.rect(x - 1, y + 1, 3, 1, col);
      g.rect(x - 1, y, 1, 1, col);
      g.rect(x + 1, y, 1, 1, col);
      break;
    case 'ad':
      g.poly([[x + 0.5, y - 1.5], [x + 2.5, y + 2], [x - 1.5, y + 2]], col);
      break;
    case 'air':
      g.poly([[x - 1.5, y - 1.5], [x + 0.5, y + 0.5], [x - 1.5, y + 2.5]], col);
      g.poly([[x + 2.5, y - 1.5], [x + 0.5, y + 0.5], [x + 2.5, y + 2.5]], col);
      break;
  }
}

/** Downward camera page: the picture is rendered underneath; this adds the nose mark and a ring. */
function drawBelowPage(g: Gfx) {
  const r = MFD_SCREEN;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  g.rect(r.x, r.y, r.w, r.h, 'rgba(10,60,25,0.18)');
  g.line(cx - 4, cy, cx + 4, cy, TADS_GREEN, 0.5);
  g.line(cx, cy - 4, cx, cy + 4, TADS_GREEN, 0.5);
  g.text('NOSE', cx, r.y + 2, TADS_GREEN, 'small', 'center');
}

/** Target camera page: the picture is rendered underneath; this adds tint, reticle and text. */
function drawTadsPage(g: Gfx, s: CockpitState) {
  const r = MFD_SCREEN;
  const t = s.targeting;
  const c = TADS_GREEN;
  g.rect(r.x, r.y, r.w, r.h, 'rgba(10,60,25,0.28)');
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  // reticle with a gap in the middle
  g.line(r.x + 4, cy, cx - 5, cy, c, 0.5);
  g.line(cx + 5, cy, r.x + r.w - 4, cy, c, 0.5);
  g.line(cx, r.y + 9, cx, cy - 4, c, 0.5);
  g.line(cx, cy + 4, cx, r.y + r.h - 8, c, 0.5);
  const shadowText = (txt: string, x: number, y: number, col: string, align: 'left' | 'center' | 'right' = 'left') => {
    g.text(txt, x + 0.5, y + 0.5, '#000', 'small', align);
    g.text(txt, x, y, col, 'small', align);
  };
  if (t.locked) {
    // the box brightens as the selected weapon's chance improves
    const box = LOCK_SHADES[t.accuracy];
    const k = 5;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      g.line(cx + sx * k, cy + sy * k * 0.8, cx + sx * (k - 2), cy + sy * k * 0.8, box, 0.8);
      g.line(cx + sx * k, cy + sy * k * 0.8, cx + sx * k, cy + sy * (k - 2) * 0.8, box, 0.8);
    }
    shadowText(t.lockName, r.x + 2, r.y + 2, c);
    if (t.lockFriendly) shadowText('FRIENDLY', r.x + 2, r.y + 9, FRIENDLY_BLUE);
    else if (t.lockState) shadowText(t.lockState, r.x + 2, r.y + 9, '#ffb040');
    shadowText(`${(t.lockRange / 1000).toFixed(2)} KM`, r.x + 2, r.y + r.h - 7, c);
    shadowText(t.accuracy === 0 ? 'NO SHOT' : 'LOCK', r.x + r.w - 2, r.y + r.h - 7, LOCK_SHADES[t.accuracy], 'right');
    shadowText(t.lockBearing, r.x + r.w - 2, r.y + 2, c, 'right');
    if (t.lockSlot) shadowText(`STORED ${t.lockSlot}`, r.x + 2, r.y + (t.lockFriendly || t.lockState ? 16 : 9), '#ffd060');
  } else if (t.destroyedAge < 2.5) {
    shadowText('DESTROYED', cx, r.y + 2, '#ffd060', 'center');
  } else {
    shadowText(t.prompt ? t.promptName : 'NO TARGET', r.x + 2, r.y + 2, t.prompt ? '#ffd060' : c);
    if (t.prompt && t.promptFriendly) shadowText('FRIENDLY', r.x + 2, r.y + 9, FRIENDLY_BLUE);
    shadowText(t.prompt ? 'SPACE LOCKS' : 'X9', t.prompt ? r.x + 2 : r.x + r.w - 2, r.y + r.h - 7, t.prompt ? '#ffd060' : c, t.prompt ? 'left' : 'right');
  }
}

/** Weapons and countermeasures: two rows of three cells, the selected one lit. */
function drawStores(g: Gfx, s: CockpitState) {
  const cells: [keyof Stores, string, string][] = [
    ['sidewinder', s.stingers ? 'STG' : 'AIM', '#8cc4ff'],
    ['rockets', 'FFR', '#ffb040'],
    ['hellfire', 'HEL', '#ff6a5a'],
    ['chaff', 'CHF', '#c8d0d8'],
    ['cannon', 'G', '#ffe060'], // one letter: up to four digits of rounds follow
    ['flares', 'FLR', '#ffffff'],
  ];
  const cw = STORES.w / 3;
  cells.forEach(([key, label, col], i) => {
    const x = STORES.x + (i % 3) * cw;
    const y = STORES.y + Math.floor(i / 3) * 6.5;
    // the air-to-air cell: the Starstreak when it is up, or when it is all there is
    const streak = key === 'sidewinder' && s.stores.starstreak > 0 && (s.selected === 'starstreak' || s.stores.sidewinder === 0);
    const lit = s.selected === (key as string) || (streak && s.selected === 'starstreak');
    if (lit) g.rect(x + 0.5, y + 0.5, cw - 1, 5.5, col);
    // the rockets cell: the warhead up and how many of it (FLE for flechettes)
    const fle = key === 'rockets' && s.warhead === 'flechette';
    g.text(fle ? 'FLE' : streak ? 'STK' : label, x + 1.5, y + 1, lit ? '#000' : col, 'small');
    const n = key === 'rockets' ? weaponCount(s.stores, 'rockets', s.warhead) : streak ? s.stores.starstreak : s.stores[key];
    g.text(String(n), x + cw - 1.5, y + 1, lit ? '#000' : PAL.white, 'small', 'right');
  });
}

// ---------------------------------------------------------------- readouts

function drawNav(g: Gfx, s: CockpitState) {
  const h = s.heli;
  const deg = (rad: number) => String(Math.round(((rad * 180) / Math.PI + 3600) % 360) % 360).padStart(3, '0');
  const insBrg = Math.atan2(s.insX - h.x, -(s.insZ - h.z));
  const moving = Math.hypot(h.vx, h.vz) > 1;
  const x = NAV_BOX.x + NAV_BOX.w - 5;
  g.text(deg(h.heading), x, NAV_BOX.y + 5, PAL.white, 'small', 'right');
  g.text(deg(insBrg), x, NAV_BOX.y + 14, '#ff6a5a', 'small', 'right');
  g.text(moving ? deg(h.heading + wrapPi(groundTrack(h) - h.heading)) : '---', x, NAV_BOX.y + 23, '#3fff6a', 'small', 'right');
}

function drawClock(g: Gfx, s: CockpitState) {
  const t = Math.floor(s.clock);
  const cx = CLOCK_BOX.x + CLOCK_BOX.w / 2;
  g.text(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, cx, CLOCK_BOX.y + 12, DIGITS, 'big', 'center');
  g.text(gridRef(s.heli.x, s.heli.z), cx, CLOCK_BOX.y + 30, PAL.white, 'small', 'center');
}

