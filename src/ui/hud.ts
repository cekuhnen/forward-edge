// Head-up display symbols, Gunship 2000 style, in green over the 3D view.
//
// Two uses:
// - drawHud: the full-screen view (H key). The panel is hidden, so the HUD also carries power,
//   fuel, warnings, grid, clock and radio messages.
// - drawCockpitHud: the same flight symbols projected into the cockpit window above the panel:
//   heading tape, pitch ladder, gunsight, airspeed, altitude and climb rate.

import { PAL } from '../render/palette';
import { airspeedKt, torque, vsiFpm } from '../sim/flight';
import { FT, KT, wrapPi } from '../sim/math';
import { gridRef } from '../sim/terrain';
import type { HellfireKind, Stores, Warhead, Weapon } from '../sim/combat';
import type { MastView } from '../sim/radar';
import type { CockpitState, TargetMark } from './cockpit';
import { wrapText, type FontName } from './font';
import { Gfx, W, H } from './gfx';

const HUD = '#50ff70';
const WARN = PAL.amber;
const MESSAGE_SECONDS = 8;
const NOTE_SECONDS = 2.5;
const LOCK = '#50ff70';
const PROMPT = '#ffd060';
const MARK = 'rgba(255,208,96,0.75)';
/** Our own troops' boxes, easy flight. */
const FRIEND_MARK = 'rgba(112,176,255,0.85)';
/** The ground team's laser spot. */
const TEAM_LASER = '#ff6060';
const CLASSIC_WHITE = '#ffffff';
/**
 * The lock symbol brightens as the selected weapon's chance improves (out of reach, poor,
 * fair, good), as the original's TADS box did.
 */
export const LOCK_SHADES = ['#2c6a3a', '#3a9c52', '#48d064', '#90ffa0'];
const CLASSIC_SHADES = ['#505050', '#8c8c8c', '#c8c8c8', '#ffffff'];
const CLASSIC_RED = '#e0482a';

/** Behind a crest: the dome does not see the INS cross's ground, only the dome does, or the body too. */
export const MAST_WORDS: Record<MastView, string> = { blocked: 'BLKD', peek: 'PEEK', open: 'OPEN' };

/** What is left of a weapon; rockets by the warhead up (high explosive, or flechette). */
export function weaponCount(st: Stores, w: Weapon, warhead: Warhead = 'he', hf: HellfireKind = 'laser'): number {
  if (w === 'hellfire') return hf === 'longbow' ? st.longbow : st.hellfire - st.longbow;
  if (w !== 'rockets') return st[w];
  return warhead === 'flechette' ? st.flechette : st.rockets - st.flechette;
}

const SHORT: Record<Weapon, string> = { sidewinder: 'AIM-9', rockets: 'FFR', hellfire: 'HELL', cannon: 'GUN', starstreak: 'STRK' };

export interface HudState extends CockpitState {
  /** Seconds since the last radio message arrived. */
  messageAge: number;
}

/** Where the symbols go on screen. */
interface HudFrame {
  /** Line of sight (gunsight). */
  cx: number;
  cy: number;
  /** Area the pitch ladder is clipped to. */
  ladder: { x: number; y: number; w: number; h: number };
  /** Heading tape baseline and half-width. */
  tapeY: number;
  tapeHalf: number;
  /** Right edge of the airspeed box and left edge of the altitude box. */
  speedRight: number;
  altLeft: number;
  /** Climb-rate caret half-height. */
  caret: number;
}

const FULL_FRAME: HudFrame = {
  cx: W / 2,
  cy: H / 2,
  ladder: { x: 60, y: 30, w: 200, h: 128 },
  tapeY: 12,
  tapeHalf: 60,
  speedRight: 44,
  altLeft: 270,
  caret: 30,
};

/** Inside the cockpit window: between the pillars, under the top bar, above the panel. */
function cockpitFrame(cy: number): HudFrame {
  return {
    cx: W / 2,
    cy,
    ladder: { x: 74, y: 30, w: 172, h: 82 },
    tapeY: 25,
    tapeHalf: 50,
    speedRight: 98,
    altLeft: 222,
    caret: 20,
  };
}

/** Text with a dark drop shadow so it reads against bright sky and ground. */
function hudText(g: Gfx, s: string, x: number, y: number, color = HUD, font: FontName = 'big', align: 'left' | 'center' | 'right' = 'left') {
  g.text(s, x + 1, y + 1, PAL.black, font, align);
  g.text(s, x, y, color, font, align);
}

function hudLine(g: Gfx, x1: number, y1: number, x2: number, y2: number, color = HUD) {
  g.line(x1 + 0.6, y1 + 0.6, x2 + 0.6, y2 + 0.6, 'rgba(0,0,0,0.6)', 1);
  g.line(x1, y1, x2, y2, color, 1);
}

/** Flight symbols in the cockpit window (front view only). `cy` is the line of sight. */
export function drawCockpitHud(g: Gfx, s: CockpitState, cy: number) {
  if (s.look !== 0) return;
  drawFlightSymbols(g, s, cockpitFrame(cy));
}

export function drawHud(g: Gfx, s: HudState) {
  const h = s.heli;
  const f = FULL_FRAME;
  drawTargeting(g, s, f.cy);
  if (s.targeting.locked) hudText(g, `${s.targeting.lockName}${s.targeting.lockFriendly ? ' FRIENDLY' : ''}${s.targeting.lockState ? ` ${s.targeting.lockState}` : ''}  ${(s.targeting.lockRange / 1000).toFixed(2)} KM`, f.cx, 160, HUD, 'small', 'center');
  if (s.look === 0) drawFlightSymbols(g, s, f);
  else {
    hudText(g, s.look < 0 ? 'LEFT VIEW' : 'RIGHT VIEW', f.cx, 22, HUD, 'small', 'center');
    drawHeadingTape(g, s, f);
  }

  // power and fuel, bottom left
  const [tp, ts] = torque(h);
  const trq = Math.round(((tp + ts) / 2) * 100);
  const fuel = Math.round(((h.fuel[0] + h.fuel[1]) / (156 + 218)) * 100);
  hudText(g, `TRQ ${trq}%`, 8, 166, trq > 95 ? WARN : HUD, 'small');
  hudText(g, `FUEL ${fuel}%`, 8, 173, fuel < 20 ? WARN : HUD, 'small');
  const warnings: string[] = [];
  if (!h.engOn[0]) warnings.push('ENG 1 OFF');
  else if (h.engCap[0] < 1) warnings.push('ENG 1 LOW POWER');
  if (!h.engOn[1]) warnings.push('ENG 2 OFF');
  else if (h.engCap[1] < 1) warnings.push('ENG 2 LOW POWER');
  if (!h.rotorEngaged) warnings.push('ROTOR OFF');
  warnings.forEach((w, i) => hudText(g, w, 8, 145 + i * 7, WARN, 'small'));

  // position and clock, bottom right
  const t = Math.floor(s.clock);
  hudText(g, `GRID ${gridRef(h.x, h.z)}`, 312, 166, HUD, 'small', 'right');
  hudText(g, `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, 312, 173, HUD, 'small', 'right');

  // radio message, bottom centre
  if (s.messageAge < MESSAGE_SECONDS && s.message) {
    const lines = wrapText(s.message, 36).slice(0, 2);
    lines.forEach((l, i) => hudText(g, l, f.cx, 182 + i * 9, HUD, 'big', 'center'));
  }

  hudText(g, 'H PANEL', 312, 192, 'rgba(80,255,112,0.6)', 'small', 'right');

  if (s.flash > 0) {
    g.ctx.globalAlpha = Math.min(0.6, s.flash);
    g.rect(0, 0, W, H, PAL.red);
    g.ctx.globalAlpha = 1;
  }
}

function drawFlightSymbols(g: Gfx, s: CockpitState, f: HudFrame) {
  const h = s.heli;
  drawLadder(g, s, f);
  drawGunsight(g, f, s.classicSight);
  drawHeadingTape(g, s, f);

  // airspeed, left of the ladder
  const kt = airspeedKt(h, s.env);
  g.frame(f.speedRight - 30, f.cy - 6, 30, 13, HUD);
  hudText(g, String(Math.round(Math.abs(kt))).padStart(3, ' '), f.speedRight - 4, f.cy - 3, HUD, 'big', 'right');
  hudText(g, kt < -2 ? 'BACK' : 'KT', f.speedRight - 15, f.cy + 9, kt < -2 ? WARN : HUD, 'small', 'center');
  drawWind(g, s, f.speedRight - 22, f.cy - 17, f.speedRight - 4);

  // selected weapon and range to the lock, under the airspeed
  const hf = s.hellfireKind ?? 'laser';
  const count = weaponCount(s.stores, s.selected, s.warhead, hf);
  const short = s.stingers && s.selected === 'sidewinder' ? 'STGR' : s.selected === 'hellfire' && hf === 'longbow' ? 'LBOW' : s.selected === 'rockets' && s.warhead === 'flechette' ? 'FLE' : SHORT[s.selected];
  hudText(g, `${short} ${count}`, f.speedRight - 30, f.cy + 18, count > 0 ? HUD : WARN, 'small');
  if (s.targeting.locked) hudText(g, `R ${(s.targeting.lockRange / 1000).toFixed(1)}`, f.speedRight - 30, f.cy + 25, HUD, 'small');
  // a Longbow in Realistic flight needs the lock found by the radar first
  if (s.targeting.locked && s.sweepFirst) hudText(g, 'SWEEP', f.speedRight - 6, f.cy + 25, WARN, 'small');
  // decoys left, now the modern panel has no stores strip under the centre screen
  // (under MASKED, which shares the line above with the radar altitude)
  hudText(g, `C${s.stores.chaff}`, f.speedRight - 30, f.cy + 40, s.stores.chaff > 0 ? HUD : WARN, 'small');
  hudText(g, `F${s.stores.flares}`, f.speedRight - 15, f.cy + 40, s.stores.flares > 0 ? HUD : WARN, 'small');

  // altitude and climb rate, right of the ladder
  const ft = Math.max(0, h.y / FT);
  const ax = f.altLeft;
  g.frame(ax, f.cy - 6, 38, 13, HUD);
  hudText(g, String(Math.round(ft)), ax + 35, f.cy - 3, HUD, 'big', 'right');
  hudText(g, 'FT', ax + 19, f.cy + 9, HUD, 'small', 'center');
  const fpm = vsiFpm(h);
  const sign = fpm > 50 ? '+' : fpm < -50 ? '-' : ' ';
  hudText(g, `${sign}${Math.abs(Math.round(fpm / 10) * 10)}`, ax + 35, f.cy + 17, Math.abs(fpm) > 1500 ? WARN : HUD, 'small', 'right');
  hudText(g, 'FPM', ax + 35, f.cy + 24, HUD, 'small', 'right');
  // radar altitude: height above the ground or treetops below
  hudText(g, `R ${Math.round(h.agl / FT)}`, ax + 35, f.cy + 33, h.agl < 6 && !h.onGround ? WARN : HUD, 'small', 'right');
  // hovering behind cover: PEEK, only the radar dome sees over the crest to the INS cross: sweep now
  if (s.mastView) hudText(g, `RDR ${MAST_WORDS[s.mastView]}`, ax + 35, f.cy + 39, s.mastView === 'peek' ? LOCK : WARN, 'small', 'right');
  // hidden from every enemy nearby
  // a Hokum's laser on you (PLAN.md section 33), flashing in MASKED's place: lased, you are not masked
  if (s.warnings.laser) {
    if (Math.floor(s.clock * 6) % 3 !== 0) hudText(g, 'LASER', f.speedRight - 30, f.cy + 33, PAL.red, 'small');
  } else if (s.masked) hudText(g, 'MASKED', f.speedRight - 30, f.cy + 33, HUD, 'small');
  // climb-rate caret beside the altitude box: +/-2000 fpm over the caret's height
  const c = f.caret;
  const vy = f.cy - Math.max(-c, Math.min(c, (fpm / 2000) * c));
  hudLine(g, ax - 4, f.cy - c, ax - 4, f.cy + c);
  hudLine(g, ax - 7, f.cy, ax - 4, f.cy);
  g.poly([[ax - 8, vy], [ax - 12, vy - 3], [ax - 12, vy + 3]], HUD);
}

/**
 * Wind relative to the nose: its speed in knots and the angle it blows toward, 0 = straight
 * ahead (a tailwind), PI = straight at the nose (a headwind), positive to the right.
 */
export function relativeWind(h: { heading: number }, env: { windX: number; windZ: number }): { kt: number; toward: number } {
  const kt = Math.hypot(env.windX, env.windZ) / KT;
  // forward is (sin heading, -cos heading), so a bearing is atan2(x, -z)
  return { kt, toward: wrapPi(Math.atan2(env.windX, -env.windZ) - h.heading) };
}

/**
 * Wind indicator above the airspeed box: a ring with an arrow pointing where the air is going,
 * nose up (an arrow pointing down is a headwind), and the wind speed beside it. Flying slowly
 * over the ground into a headwind still means real airspeed, and a turn downwind adds the wind
 * to the ground speed, so this is what tells a slow bank or turn apart from a calm one.
 */
function drawWind(g: Gfx, s: CockpitState, x: number, y: number, textRight: number) {
  const { kt, toward } = relativeWind(s.heli, s.env);
  const r = 5;
  g.circle(x, y, r + 0.6, undefined, 'rgba(0,0,0,0.6)');
  g.circle(x, y, r, undefined, HUD);
  if (kt < 1) {
    hudText(g, 'CALM', textRight, y - 2, HUD, 'small', 'right');
    return;
  }
  const dx = Math.sin(toward), dy = -Math.cos(toward);
  const tx = x + dx * (r - 1), ty = y + dy * (r - 1); // tip
  const bx = x - dx * (r - 1), by = y - dy * (r - 1); // tail
  hudLine(g, bx, by, tx, ty);
  // head: two barbs back from the tip
  const px = -dy, py = dx;
  g.poly([[tx, ty], [tx - dx * 3 + px * 2, ty - dy * 3 + py * 2], [tx - dx * 3 - px * 2, ty - dy * 3 - py * 2]], HUD);
  hudText(g, String(Math.round(kt)), textRight, y - 2, HUD, 'small', 'right');
}

/** The 1989 sight: a thin white cross with an open centre. */
export function drawClassicCross(g: Gfx, cx: number, cy: number) {
  g.rect(cx - 9, cy, 6, 0.8, CLASSIC_WHITE);
  g.rect(cx + 3.8, cy, 6, 0.8, CLASSIC_WHITE);
  g.rect(cx, cy - 7, 0.8, 4.5, CLASSIC_WHITE);
  g.rect(cx, cy + 3.3, 0.8, 4.5, CLASSIC_WHITE);
}

/** A box round a target, wider than tall as in the original, never smaller than the cross. */
function classicBox(g: Gfx, m: TargetMark, color: string) {
  const w = Math.max(11, Math.min(40, m.r * 1.6));
  const hgt = w * 0.6;
  g.frame(m.x - w, m.y - hgt, w * 2, hgt * 2, color, 0.8);
}

/** Stored target numbers beside where each was last seen, and the Hellfire readout. */
function drawHellfireMarks(g: Gfx, s: CockpitState, cy: number, color: string) {
  const t = s.targeting;
  // a stale one (it moved while you were on the ground) has a question mark: last seen there
  for (const m of t.stored) hudText(g, m.stale ? `${m.n}?` : String(m.n), m.x + Math.max(4, m.r) + 2, m.y - Math.max(4, m.r) - 6, color, 'small');
  // the ground team's laser spot: a small cross with an L
  if (t.teamMark) {
    const m = t.teamMark, k = Math.max(3, m.r * 0.7);
    hudLine(g, m.x - k, m.y - k, m.x + k, m.y + k, TEAM_LASER);
    hudLine(g, m.x - k, m.y + k, m.x + k, m.y - k, TEAM_LASER);
    hudText(g, 'L', m.x - Math.max(4, m.r) - 6, m.y - Math.max(4, m.r) - 6, TEAM_LASER, 'small');
  }
  if (t.team && (!t.teamAlarm || Math.floor(s.clock * 4) % 2 === 0)) hudText(g, t.team, W / 2 + 14, cy + 12, t.teamAlarm ? PAL.red : color, 'small');
  if (t.hellfire && (!t.hellfireLase || Math.floor(s.clock * 4) % 2 === 0)) {
    // right of the crosshair, clear of the heading scale and the notes
    hudText(g, t.hellfire, W / 2 + 14, cy + 4, t.hellfireLase ? PROMPT : color, 'small');
  }
}

function drawClassicTargeting(g: Gfx, s: CockpitState, cy: number) {
  const t = s.targeting;
  if (s.look === 0) drawClassicCross(g, W / 2, cy);
  drawHellfireMarks(g, s, cy, CLASSIC_WHITE);
  drawMarks(g, s, true);
  if (t.locked && !t.lock) hudText(g, `LOCK ${t.lockBearing}`, W / 2, cy + 22, CLASSIC_WHITE, 'small', 'center');
  if (t.lock) classicBox(g, t.lock, CLASSIC_SHADES[t.accuracy]);
  else if (t.prompt) {
    classicBox(g, t.prompt, CLASSIC_RED);
    // full-screen view has no prompt line, so the word goes over the box
    if (s.hudView && Math.floor(s.clock * 4) % 2 === 0) hudText(g, 'TARGET', t.prompt.x, t.prompt.y - Math.max(11, t.prompt.r * 1.6) * 0.6 - 8, CLASSIC_RED, 'small', 'center');
  }
  if (t.noteAge < NOTE_SECONDS && t.note) hudText(g, t.note, W / 2, cy + 30, PROMPT, 'small', 'center');
  if (s.warnings.missile && Math.floor(s.clock * 4) % 2 === 0) hudText(g, 'MISSILE', W / 2, cy + 38, PAL.red, 'big', 'center');
}

function drawGunsight(g: Gfx, f: HudFrame, classic = false) {
  const { cx, cy } = f;
  if (classic) return; // drawn with the targeting symbols
  hudLine(g, cx - 10, cy, cx - 4, cy);
  hudLine(g, cx + 4, cy, cx + 10, cy);
  hudLine(g, cx, cy - 7, cx, cy - 3);
  hudLine(g, cx, cy + 3, cx, cy + 7);
}

function drawHeadingTape(g: Gfx, s: CockpitState, f: HudFrame) {
  const h = s.heli;
  const look = (s.look * 90) | 0;
  const hdg = ((((h.heading * 180) / Math.PI + look) % 360) + 360) % 360;
  const { cx, tapeY: y, tapeHalf: half } = f;
  const ppd = (half * 2) / 80; // 80 degrees across the tape
  g.clip(cx - half - 6, y - 13, half * 2 + 12, 20, () => {
    hudLine(g, cx - half, y, cx + half, y);
    const first = Math.ceil((hdg - 40) / 5) * 5;
    for (let d = first; d <= hdg + 40; d += 5) {
      const x = cx + (d - hdg) * ppd;
      const deg = ((d % 360) + 360) % 360;
      const big = deg % 10 === 0;
      hudLine(g, x, y, x, y - (big ? 4 : 2));
      if (deg % 30 === 0) {
        const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10).padStart(2, '0');
        hudText(g, label, x, y - 11, HUD, 'small', 'center');
      }
    }
  });
  // waypoint marker, held at the tape's end when off the scale
  const brg = Math.atan2(s.insX - h.x, -(s.insZ - h.z));
  const rel = (wrapPi(brg - h.heading - (look * Math.PI) / 180) * 180) / Math.PI;
  const ix = cx + Math.max(-40, Math.min(40, rel)) * ppd;
  g.poly([[ix, y + 1], [ix - 3, y + 5], [ix + 3, y + 5]], PAL.red);
  g.poly([[cx, y + 1], [cx - 3, y + 5], [cx + 3, y + 5]], HUD);
  hudText(g, String(Math.round(hdg) % 360).padStart(3, '0'), cx, y + 7, HUD, 'small', 'center');
}

function drawLadder(g: Gfx, s: CockpitState, f: HudFrame) {
  const h = s.heli;
  // same perspective as the 3D camera, so the horizon line sits on the real horizon
  const scale = s.pxPerTan;
  const pitchDeg = (h.pitch * 180) / Math.PI;
  const L = f.ladder;
  const horizon = Math.min(90, L.w / 2 - 4);
  g.clip(L.x, L.y, L.w, L.h, () => {
    const c = g.ctx;
    c.save();
    c.translate(f.cx, f.cy);
    c.rotate(-h.roll);
    for (let p = -30; p <= 30; p += 10) {
      // a rung at pitch angle p sits where the world is p degrees above the nose
      const y = Math.tan(((pitchDeg - p) * Math.PI) / 180) * scale;
      if (p === 0) {
        hudLine(g, -horizon, y, -14, y);
        hudLine(g, 14, y, horizon, y);
        continue;
      }
      const half = 26;
      if (p > 0) {
        hudLine(g, -half, y, -12, y);
        hudLine(g, 12, y, half, y);
        hudLine(g, -half, y, -half, y + 3);
        hudLine(g, half, y, half, y + 3);
      } else {
        // dashed below the horizon
        for (let x = 12; x < half; x += 4) {
          hudLine(g, -x - 2, y, -x, y);
          hudLine(g, x, y, x + 2, y);
        }
        hudLine(g, -half, y, -half, y - 3);
        hudLine(g, half, y, half, y - 3);
      }
      hudText(g, String(Math.abs(p)), -half - 3, y - 2, HUD, 'small', 'right');
      hudText(g, String(Math.abs(p)), half + 3, y - 2, HUD, 'small', 'left');
    }
    c.restore();
  });
}

/** The small box round a unit in sight, half width and height: also what a click or tap must land in. */
export function markBox(m: TargetMark, classic = false): { w: number; h: number } {
  if (classic) {
    // the 1989 sight's shape: wide and flat as its lock box, smaller than it
    const w = Math.max(5, Math.min(16, m.r * 1.6));
    return { w, h: w * 0.6 };
  }
  const w = Math.max(3, Math.min(12, m.r));
  return { w, h: Math.max(2.5, w / 1.2) };
}

/** The classic sight's boxes: white-grey on the enemy, pale blue on ours, below its white lock box. */
const CLASSIC_MARK = 'rgba(220,220,220,0.6)';
const CLASSIC_FRIEND = 'rgba(160,200,255,0.8)';

/** A box round every unit in sight that is not the lock or the prompt. */
function drawMarks(g: Gfx, s: CockpitState, classic = false) {
  for (const m of s.targeting.marks) {
    const { w, h } = markBox(m, classic);
    const color = classic ? (m.friendly ? CLASSIC_FRIEND : CLASSIC_MARK) : m.friendly ? FRIEND_MARK : MARK;
    if (m.faded) {
      // last seen: only the corners, dim
      lastSeenCorners(g, m.x, m.y, w, h, classic ? LAST_SEEN_CLASSIC : LAST_SEEN);
      continue;
    }
    g.frame(m.x - w, m.y - h, w * 2, h * 2, color, 0.6);
  }
}

/** A spotted unit out of sight: four dim corner ticks where it was last seen. */
const LAST_SEEN = 'rgba(255,208,96,0.35)';
const LAST_SEEN_CLASSIC = 'rgba(220,220,220,0.3)';
function lastSeenCorners(g: Gfx, x: number, y: number, w: number, h: number, color: string) {
  const k = Math.max(1.5, w * 0.4);
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const cx = x + sx * w, cy = y + sy * h;
    g.line(cx, cy, cx - sx * k, cy, color);
    g.line(cx, cy, cx, cy - sy * k, color);
  }
}

/** Corner brackets around a target. */
function brackets(g: Gfx, m: TargetMark, color: string) {
  const r = Math.max(4, Math.min(30, m.r));
  const ry = r / 1.2;
  const k = Math.max(2, r * 0.45);
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = m.x + sx * r, y = m.y + sy * ry;
    hudLine(g, x, y, x - sx * k, y, color);
    hudLine(g, x, y, x, y - sy * k / 1.2, color);
  }
}

/**
 * The AH-64's rocket steering cue, an I-beam: turn the nose until it sits on the crosshair.
 * Amber while off, green when a shot would hit. Easy flight adds the pods' window, two short
 * marks either side of the crosshair: once the I-beam is between them, the rockets go to it.
 */
function drawRocketCue(g: Gfx, s: CockpitState, cy: number) {
  const cue = s.targeting.rocketCue;
  if (!cue || s.look !== 0) return;
  const x = W / 2 + cue.x;
  const color = cue.onTarget ? (s.classicSight ? CLASSIC_WHITE : LOCK) : PROMPT;
  if (cue.window) {
    for (const side of [-1, 1]) {
      const wx = W / 2 + side * cue.window;
      hudLine(g, wx, cy - 6, wx, cy + 6, color);
      hudLine(g, wx, cy - 6, wx - side * 3, cy - 6, color);
      hudLine(g, wx, cy + 6, wx - side * 3, cy + 6, color);
    }
  }
  hudLine(g, x, cy - 12, x, cy + 12, color);
  hudLine(g, x - 4, cy - 12, x + 4, cy - 12, color);
  hudLine(g, x - 4, cy + 12, x + 4, cy + 12, color);
  if (cue.pitch !== 0) hudText(g, cue.pitch > 0 ? 'NOSE UP' : 'NOSE DOWN', W / 2, cy + 15, PROMPT, 'small', 'center');
}

/**
 * TADS symbols over the outside view, in every view and with or without the HUD:
 * brackets on the locked target, a flashing TARGET prompt on the one under the crosshair,
 * and short notes ("LOCK LOST", "NO HELLFIRES") under the line of sight.
 */
export function drawTargeting(g: Gfx, s: CockpitState, cy: number) {
  const t = s.targeting;
  if (s.hoverHold && s.look === 0) {
    const on = s.hoverHold === 'hold' || Math.floor(s.clock * 2) % 2 === 0;
    if (on) hudText(g, s.hoverHold === 'hold' ? 'HOVER HOLD' : 'HOVER HOLD - SLOWING', W / 2, cy - 22, LOCK, 'small', 'center');
  }
  if (s.heightHold != null && s.look === 0) hudText(g, `HEIGHT HOLD ${Math.round(s.heightHold / FT)} FT`, W / 2, cy - 22, LOCK, 'small', 'center');
  // fast time, in every view: left of the heading tape, clear of the ladder and the side view's name
  if (s.fastTime && s.fastTime > 1) hudText(g, `TIME X${s.fastTime}`, W / 2 - 75, 22, PROMPT, 'small', 'center');
  // where MISSILE goes; just under it when a missile is coming too
  if (s.pullUp && Math.floor(s.clock * 4) % 2 === 0) hudText(g, 'PULL UP', W / 2, cy + (s.warnings.missile ? 47 : 38), PAL.red, 'big', 'center');
  if (s.classicSight) {
    drawClassicTargeting(g, s, cy);
    drawRocketCue(g, s, cy);
    return;
  }
  drawMarks(g, s);
  drawHellfireMarks(g, s, cy, LOCK);
  // a lock the window doesn't show: say where to look
  if (t.locked && !t.lock) hudText(g, `LOCK ${t.lockBearing}`, W / 2, cy + 22, LOCK, 'small', 'center');
  if (t.lock) {
    brackets(g, t.lock, LOCK_SHADES[t.accuracy]);
    g.circle(t.lock.x, t.lock.y, 0.8, LOCK_SHADES[t.accuracy]);
  } else if (t.prompt) {
    const on = Math.floor(s.clock * 4) % 2 === 0;
    brackets(g, t.prompt, PROMPT);
    if (on) hudText(g, 'TARGET', t.prompt.x, t.prompt.y - Math.max(4, t.prompt.r) / 1.2 - 8, PROMPT, 'small', 'center');
  }
  drawRocketCue(g, s, cy);
  if (t.noteAge < NOTE_SECONDS && t.note) hudText(g, t.note, W / 2, cy + 30, PROMPT, 'small', 'center');
  if (s.warnings.missile && Math.floor(s.clock * 4) % 2 === 0) hudText(g, 'MISSILE', W / 2, cy + 38, PAL.red, 'big', 'center');
}

