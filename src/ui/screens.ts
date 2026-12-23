// Full-screen displays drawn during flight: the sector map, the pause card
// with controls, and the flight result card.

import { PAL } from '../render/palette';
import type { Heli } from '../sim/flight';
import { gridRef, type World, type XZ } from '../sim/terrain';
import { SYSTEMS } from '../sim/damage';
import { Gfx, W, H } from './gfx';
import { drawAirframeUnder } from './art/apache';
import { drawIcon, type Icon } from './art/icons';
import { grooves, inset, METAL, PAPER, PAPER_COLORS, paperPage, plate } from './theme';
import { button, choiceRow, type Hits } from './widgets';
import { drawArty, drawEnemyAir, drawFix, drawRoute, drawSearch, TROOP_GOLD, type MapAir, type MapArty, type MapFix, type MapSearch, type MapShot, type MapTroop } from './mapdraw';
import { drawSectorPage, sectorView, type MapObjective, type MapTeam, type MapWing } from './sectormap';
import { keyFor, keyName, type Bindings } from '../app/keybinds';
import { textWidth, wrapText } from './font';

export { drawObjectives, type MapObjective, type MapTeam } from './sectormap';

/** The sector map in flight: you, the INS cross, the objectives and what intelligence knows. */
/** The latest radio message and how many seconds ago it came, for the map's radio line. */
export interface MapRadio {
  msg: string;
  age: number;
}

/** How long a radio message stays on the map, as in the cockpit. */
const MAP_RADIO_SECONDS = 10;

export function drawSectorMap(g: Gfx, world: World, h: Heli, insX: number, insZ: number, clock: number, timeRate: number, objectives: MapObjective[] = [], troops: MapTroop[] = [], team?: MapTeam, wing?: MapWing, radio?: MapRadio, shots?: MapShot[], ownShots?: MapShot[], route?: XZ[], search?: MapSearch | null, air: MapAir[] = [], fixes: MapFix[] = [], arty?: { calls: MapArty[]; missions: string; mortars: string | null; shell?: string | null } | null, orders?: { hits: Hits; open: () => void; key: string }) {
  drawSectorPage(g, {
    world, clock, objectives, troops, team, wing, shots, ownShots,
    // a ground mission's column route (troops.ts), the raiders' circle (search.ts), and the
    // enemy helicopters HQ reports (flash traffic), and our fixes on posts that transmitted (19.1)
    overlay: route || search || air.length || fixes.length || arty?.calls.length ? (gg, v, labels) => {
      if (route) drawRoute(gg, v, route);
      for (const f of fixes) drawFix(gg, v, f, labels);
      for (const a of arty?.calls ?? []) drawArty(gg, v, a, labels);
      if (search) drawSearch(gg, v, search, labels);
      drawEnemyAir(gg, v, air, clock, labels);
    } : undefined,
    heli: { x: h.x, z: h.z, heading: h.heading },
    ins: { x: insX, z: insZ },
    note: timeRate > 1 ? `TIME X${timeRate}` : 'STILL FLYING',
    lines: [
      { label: 'YOU', value: gridRef(h.x, h.z), color: PAL.yellow },
      { label: 'INS', value: gridRef(insX, insZ), color: '#ff6060' },
      ...objectives.map((o) => ({ label: o.name, value: gridRef(o.x, o.z), color: o.done ? PAL.white : PAL.violet })),
      ...(team ? [{ label: team.air ? 'SCOUT' : 'TEAM', value: team.hidden ? 'PAD' : gridRef(team.x, team.z), color: team.lost ? PAL.white : '#70b0ff' }] : []),
      ...(wing ? [{ label: 'WING', value: wing.lost ? 'LOST' : gridRef(wing.x, wing.z), color: wing.lost ? PAL.white : '#70b0ff' }] : []),
      // the newest fix only: the panel is short
      ...(fixes.length ? [{ label: 'OP?', value: gridRef(fixes[0].x, fixes[0].z), color: TROOP_GOLD }] : []),
      // our battery: missions left, or what it is doing (redleg.ts)
      ...(arty?.missions ? [{ label: 'ARTY', value: arty.missions, color: '#70b0ff' }] : []),
      // and the mortars with our positions (mortars.ts)
      ...(arty?.mortars ? [{ label: 'MORT', value: arty.mortars, color: '#70b0ff' }] : []),
    ],
    // a click on the map sets the INS cross without a line of its own: the panel is short
    keys: [['ARROWS', 'MOVE INS'], ...(arty ? [['K', 'FIRE ON INS'] as [string, string]] : []), ...(arty?.shell ? [['SEMI', arty.shell] as [string, string]] : []), ['=', 'FAST TIME'],
      // the briefing's orders again (game.ts), a click on the line too
      ...(orders ? [[orders.key, 'ORDERS', orders.open] as [string, string, () => void]] : []), ['M', 'BACK']],
    hits: orders?.hits,
  });
  if (radio) drawMapRadio(g, radio);
}

/** The latest radio message along the foot of the map, so replies are not missed while it is up; fades over the last second. */
function drawMapRadio(g: Gfx, r: MapRadio) {
  if (!r.msg || r.age >= MAP_RADIO_SECONDS) return;
  const v = sectorView();
  const lines = wrapText(r.msg, 40).slice(0, 3);
  const w = Math.max(...lines.map((l) => l.length)) * 4 + 4;
  const h = lines.length * 6 + 2;
  const cx = v.x + v.w / 2, top = v.y + v.h - h - 3;
  g.ctx.globalAlpha = Math.min(1, MAP_RADIO_SECONDS - r.age);
  g.rect(cx - w / 2, top, w, h, 'rgba(0,10,4,0.8)');
  lines.forEach((l, i) => g.text(l, cx, top + 1.5 + i * 6, '#ffd060', 'small', 'center'));
  g.ctx.globalAlpha = 1;
}

function cardBox(g: Gfx, x: number, y: number, w: number, h: number) {
  g.ctx.globalAlpha = 0.85;
  g.rect(0, 0, W, H, PAL.black);
  g.ctx.globalAlpha = 1;
  g.bevel(x, y, w, h, '#f0f0f0', PAL.white, PAL.grey);
}

/** The pause card's pages of keys; S steps through them and then the spotters page. */
/** A line of a keys page: the keys as printed, what they do, and the actions they are (to follow rebinding). */
type KeyLine = [string, string, string[]?];

const KEY_PAGES: { title: string; keys: KeyLine[] }[] = [
  { title: 'FLYING', keys: [
    ['ARROWS', 'CYCLIC: PITCH AND ROLL', ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']],
    ['W / S', 'COLLECTIVE UP / DOWN', ['KeyW', 'KeyS']],
    ['SHIFT', 'WITH COLLECTIVE: FAST'],
    ['A D X', 'TAIL ROTOR LEFT / RIGHT / STOP', ['KeyA', 'KeyD', 'KeyX']],
    ['Z   L', 'HOVER HOLD / HEIGHT HOLD', ['KeyZ', 'KeyL']],
    ['1  2', 'PORT / STARBOARD ENGINE', ['Digit1', 'Digit2']],
    ['3', 'ROTOR ENGAGE / DISENGAGE', ['Digit3']],
    ['Q R E', 'LOOK L/AHEAD/R. SHIFT+R RADAR', ['KeyQ', 'KeyR', 'KeyE']],
    ['QUOTE', 'THERMAL SCAN AHEAD, SILENT', ['Quote']],
    ['N  9  M', 'SCREEN PAGE / CAM-MAP / MAP', ['KeyN', 'Digit9', 'KeyM']],
    ['H   U', 'FULL HUD VIEW / WINDOW HUD', ['KeyH', 'KeyU']],
    ['V  O  Y', 'SOUND / RETRO / NIGHT VISION', ['KeyV', 'KeyO', 'KeyY']],
    ['P ESC  I', 'PAUSE / DAMAGE REPORT', ['KeyP', 'Escape', 'KeyI']],
  ] },
  { title: 'COMBAT', keys: [
    ['4 5 6 7', 'AIM9/FFR/HF/GUN. AGAIN: STK/FLE', ['Digit4', 'Digit5', 'Digit6', 'Digit7']],
    ['SPACE', 'LOCK/FIRE. CLICK BOX/BLIP: LOCK', ['Space']],
    ['TAB', 'NEXT BY THREAT, SHIFT+TAB BACK', ['Tab']],
    ['B   /', 'ENEMY AHEAD / ANY, AGAIN: NEXT', ['KeyB', 'Slash']],
    [',', 'TARGETS LEFT TO RIGHT', ['Comma']],
    ['L R BRKT', 'NEXT ENEMY / NEXT FRIENDLY', ['BracketLeft', 'BracketRight']],
    ['T', 'STORE TARGET, SHIFT+T CLEAR', ['KeyT']],
    ['F C  SHIFT', 'FLARE / CHAFF, SHIFT: JAMMER', ['KeyF', 'KeyC']],
    ['G   J', 'SPOTTER LASE / SCOUT FORWARD', ['KeyG', 'KeyJ']],
    ['K  SEMI', 'MORTAR/GUNS / CPHD, MAP: SHELL', ['KeyK', 'Semicolon']],
    ['SHIFT', 'WITH K: GUNS. TWICE: BARRAGE'],
    ['PERIOD', 'WINGMAN ORDERS, THEN 1-5', ['Period']],
    ['< >  HOVER', 'SIDESTEP (REALISTIC FLIGHT)'],
  ] },
  { title: 'CONTROLLER', keys: [
    ['R STICK', 'CYCLIC: PITCH AND ROLL'],
    ['L STICK', 'COLLECTIVE, TAIL ROTOR'],
    ['RT   LT', 'LOCK/FIRE  NEXT, HOLD: ENEMY'],
    ['RB   LB', 'WPN STORE, HOLD: SCAN CALL FIRE'],
    ['A    B', 'CHAFF / FLARE, HOLD: JAMMER'],
    ['X    Y', 'HOVER / HEIGHT HOLD, GND: START'],
    ['LT + D-PAD', 'UP AHEAD DN L-R < ENEMY > OURS'],
    ['LT + < >', 'RADAR PAGE: STEP, LET GO: PICK'],
    ['L3   R3', 'LASER SCOUT, HOLD: CPHD BARRAGE'],
    ['D-PAD', 'LOOK DN:PAGE HOLD DN:NVG UP:RDR'],
    ['BACK', 'MAP (UP: ORDERS). HOLD: WINGMAN'],
    ['START', 'PAUSE (RB PAGE). HOLD: TIME X2/X4'],
    ['MENUS', 'STICK POINTS, A PICKS, B BACK'],
  ] },
];
/** The controller page of the pause card, shown first when the pad is in use. */
export const PAD_PAGE = KEY_PAGES.length - 1;
/** Pages in all: the key pages, the spotters page and the radio page. */
export const PAUSE_PAGES = KEY_PAGES.length + 2;
/** The last page: the radio messages so far, and the spoken radio switch. */
export const RADIO_PAGE = KEY_PAGES.length + 1;
/** The card ends here, clear of the bottom of the screen. */
// tall enough that thirteen key lines end clear of the settings under them, and for five
// settings rows; the co-op line under it still ends above the foot of the screen
const CARD_H = 174;
const SETTINGS_Y = 135;
/** The settings' right column, clear of the card's right edge. */
const RIGHT_X = 182;

export interface PauseInfo {
  realisticFlight: boolean;
  realisticLanding: boolean;
  pedalMode: 'tap' | 'hold';
  classicSight: boolean;
  /** The Apache's panel (L). */
  cockpit?: 'modern' | 'classic';
  autoFire: boolean;
  retro: boolean;
  sound: boolean;
  /** Which page: the keys pages, then how the ground team and the scout work, then the radio. */
  page?: number;
  /** The last radio messages, oldest first. */
  radio?: { time: string; msg: string }[];
  voice?: boolean;
  /** The browser can read the radio aloud. */
  canSpeak?: boolean;
  /** Keys moved from their defaults: the pages name the keys in use. */
  keys?: Bindings;
  /** Co-op: a line under the card on who paused, or that the other pilot left. */
  coop?: string;
}

/** The keys of a line as they are now: the printed form until one of them is moved. */
function lineKeys(l: KeyLine, b: Bindings | undefined): string {
  const codes = l[2];
  if (!b || !codes || codes.every((c) => keyFor(b, c) === c)) return l[0];
  const short: Record<string, string> = { UP: 'UP', DOWN: 'DN', LEFT: 'LT', RIGHT: 'RT', SPACE: 'SPC' };
  return codes.map((c) => { const n = keyName(keyFor(b, c)); return short[n] ?? n; }).join(' ');
}

/** The radio page: the messages so far, newest at the bottom, and the spoken radio switch. */
function drawRadio(g: Gfx, p: PauseInfo) {
  g.text(`RADIO  ${PAUSE_PAGES}/${PAUSE_PAGES}`, 160, 13, PAL.blue, 'big', 'center');
  g.rect(28, 22, 264, 1, PAL.grey);
  const lines = p.radio ?? [];
  if (!lines.length) g.text('NOTHING ON THE RADIO YET', 160, 60, PAL.grey, 'small', 'center');
  // as many as fit, the latest last
  const rows = 18;
  lines.slice(-rows).forEach((r, i) => {
    const y = 26 + i * 7;
    g.text(r.time, 30, y, PAL.darkRed, 'small');
    const msg = r.msg.length > 58 ? r.msg.slice(0, 57) + '..' : r.msg;
    g.text(msg, 56, y, PAL.black, 'small');
  });
  g.rect(28, SETTINGS_Y - 2 + 24, 264, 1, PAL.grey);
  g.text(p.canSpeak === false ? 'NO SPOKEN RADIO IN THIS BROWSER' : `R  SPOKEN RADIO: ${p.voice ? 'ON' : 'OFF'}`, 30, SETTINGS_Y + 25, PAL.blue);
  g.text('P  CONTINUE', RIGHT_X, SETTINGS_Y + 25, PAL.blue);
}

const SPOTTERS: [string, string[]][] = [
  ['GROUND TEAM', [
    'On high ground near the primary: a blue box on the map, a green arc at the objective.',
    '{red:G} lases your lock, a stored target or the worst armour seen: 6-10 s to find, 25 s of laser, 40 s to move. {red:G} again: off.',
    'No lock: {red:SPACE} fires on their laser; hold it for one after another. Realistic: fire from inside the arc.',
    'Spotted, they are pinned: kill both shooters within 40 s or they are lost. A Hind near makes them go quiet.',
  ]],
  ['SCOUT HELICOPTER', [
    'Waits at home. {red:J} sends it to a station facing you near the primary, 2 minutes away. It stores 4 targets.',
    '{red:J} again: a new station facing you. {red:G} lases as the team does.',
    'Spotted, it is hit and moves. A Hind hunting it runs it to you: a minute to kill the Hind.',
  ]],
  ['WINGMAN (TAKEN BEFORE THE FLIGHT)', [
    '{red:PERIOD} then {red:1} follow, {red:2} hold in cover, {red:3} engage your lock or first stored target, {red:4} hunt, {red:5} home.',
  ]],
  ['HELP COSTS POINTS', [
    'A laser call {red:-50}, the scout {red:-100} (moving it {red:-50}), the wingman {red:-200} and half points for its kills.',
  ]],
];

/** Pause page two: the ground team and the scout helicopter. */
function drawSpotters(g: Gfx) {
  g.text(`SPOTTERS  ${PAUSE_PAGES - 1}/${PAUSE_PAGES}`, 160, 13, PAL.blue, 'big', 'center');
  g.rect(28, 22, 264, 1, PAL.grey);
  // small print six pixels a line, the full width of the card, so it all fits above the keys
  let y = 26;
  for (const [title, lines] of SPOTTERS) {
    g.text(title, 30, y, PAL.darkRed, 'small');
    y += 7;
    for (const l of lines) y += g.rich(l, 34, y, 248, PAL.black, { red: PAL.darkRed }, 'small', 6) + 1;
    y += 2;
  }
  // the keys up in the title row, so the text has the whole card
  g.text('S  NEXT PAGE', 30, 14, PAL.blue, 'small');
  g.text('P  CONTINUE', 292, 14, PAL.blue, 'small', 'right');
}

export function card(g: Gfx, x: number, y: number, w: number, h: number) {
  cardBox(g, x, y, w, h);
}

/**
 * The lines of the pause card that can be tapped or clicked, with the key each stands for
 * (what the page prints in front of it), for a player with no keyboard.
 */
export function pauseTaps(page: number, canSpeak = true): { x: number; y: number; w: number; h: number; code: string }[] {
  const y = SETTINGS_Y;
  const at = (col: 0 | 1, row: number, code: string) => ({ x: col ? RIGHT_X - 4 : 28, y: y + row * 8, w: col ? 292 - RIGHT_X + 4 : RIGHT_X - 4 - 28, h: 8, code });
  if (page === RADIO_PAGE) return [...(canSpeak ? [at(0, 3, 'KeyR')] : []), at(1, 3, 'KeyP')];
  // the spotters page: its two keys in the title row
  if (!KEY_PAGES[page]) return [{ x: 28, y: 10, w: 56, h: 10, code: 'KeyS' }, { x: 240, y: 10, w: 54, h: 10, code: 'KeyP' }];
  return [
    at(0, 0, 'KeyF'), at(0, 1, 'KeyG'), at(0, 2, 'KeyT'), at(0, 3, 'KeyK'),
    at(1, 0, 'KeyN'), at(1, 1, 'KeyP'), at(1, 2, 'KeyS'), at(1, 3, 'KeyB'),
    ...(page !== PAD_PAGE ? [{ x: 228, y: 12, w: 66, h: 9, code: 'KeyC' }] : []),
    at(0, 4, 'KeyL'), at(1, 4, 'KeyM'),
  ];
}

export function drawPause(g: Gfx, p: PauseInfo) {
  cardBox(g, 20, 8, 280, CARD_H);
  if (p.coop) {
    // under the card, on every page
    const w = textWidth(p.coop) + 12;
    g.rect(160 - w / 2, 8 + CARD_H + 5, w, 11, 'rgba(0,0,0,0.75)');
    g.text(p.coop, 160, 8 + CARD_H + 7, PAL.yellow, undefined, 'center');
  }
  if ((p.page ?? 0) === RADIO_PAGE) {
    drawRadio(g, p);
    return;
  }
  const page = KEY_PAGES[p.page ?? 0];
  if (!page) {
    drawSpotters(g);
    return;
  }
  g.text(`PAUSED: ${page.title}  ${(p.page ?? 0) + 1}/${PAUSE_PAGES}`, 160, 13, PAL.blue, 'big', 'center');
  g.rect(28, 22, 264, 1, PAL.grey);
  page.keys.forEach((l, i) => {
    const k = lineKeys(l, p.keys);
    // moved keys can make a long line: the small font keeps it clear of the description
    g.text(k, 30, 26 + i * 8, PAL.darkRed, textWidth(k) > 70 ? 'small' : undefined);
    g.text(l[1], 104, 26 + i * 8, PAL.black);
  });
  if ((p.page ?? 0) !== PAD_PAGE) g.text('C  CHANGE KEYS', 292, 14, PAL.blue, 'small', 'right');
  const y = SETTINGS_Y;
  g.rect(28, y - 2, 264, 1, PAL.grey);
  g.text(`F  FLIGHT: ${p.realisticFlight ? 'REALISTIC' : 'EASY'}`, 30, y + 1, PAL.blue);
  g.text(`G  LANDING: ${p.realisticLanding ? 'REALISTIC' : 'EASY'}`, 30, y + 9, PAL.blue);
  g.text(`T  TAIL ROTOR: ${p.pedalMode === 'hold' ? 'HOLD KEY' : 'TAP KEY'}`, 30, y + 17, PAL.blue);
  g.text(`K  SIGHT: ${p.classicSight ? 'CLASSIC 1989' : 'MODERN'}`, 30, y + 25, PAL.blue);
  g.text(`L  COCKPIT: ${p.cockpit === 'classic' ? 'CLASSIC' : 'MODERN'}`, 30, y + 33, PAL.blue);
  g.text('N  ABORT MISSION', RIGHT_X, y + 1, PAL.blue);
  g.text('P  CONTINUE', RIGHT_X, y + 9, PAL.blue);
  g.text('S  NEXT PAGE', RIGHT_X, y + 17, PAL.blue);
  g.text(`B  GUN: ${p.autoFire ? 'AUTO' : 'BURST'}`, RIGHT_X, y + 25, PAL.blue);
  g.text('M  MISSION ORDERS', RIGHT_X, y + 33, PAL.blue);
}

export interface ResultInfo {
  elapsed: number;
  crashed: boolean;
  /** Rich text lines: "You landed {ink:perfectly}." */
  lines: string[];
}

/** Full paper page after the flight ends. */
export function drawResult(g: Gfx, r: ResultInfo, hits: Hits, done: () => void) {
  paperPage(g);
  const t = Math.floor(r.elapsed);
  g.text('MISSION RESULT SUMMARY:', W / 2, 30, PAPER.ink, 'bold', 'center');
  g.text(`------ ELAPSED TIME ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} ------`, W / 2, 40, '#801818', 'bold', 'center');
  let y = 58;
  for (const l of r.lines) {
    g.text('*', 26, y, PAPER.ink, 'bold');
    y += g.rich(l, 38, y, W - 56, PAPER.text, { ...PAPER_COLORS, ink: PAPER.ink }) + 2;
  }
  button(g, hits, { x: 70, y: 176, w: 180, h: 14 }, 'PRESS SPACE TO CONTINUE', done, { style: 'grey' });
}

export interface ChallengeInfo {
  base: string;
  password: string;
  reply: string;
  clock: number;
  /** The letter picker sits below (letterPicker.ts): for a pad or for taps. */
  picker?: 'pad' | 'touch';
}

/** A base on the radio asks for the countersign; the flight waits for the answer. */
export function drawChallenge(g: Gfx, c: ChallengeInfo) {
  const x = 50, y = 46, w = 220, h = c.picker ? 126 : 76;
  g.ctx.globalAlpha = 0.9;
  g.rect(x, y, w, h, '#031008');
  g.ctx.globalAlpha = 1;
  g.frame(x, y, w, h, PAL.crtLine);
  g.text(`${c.base} CALLING`, 160, y + 6, PAL.crtLine, 'small', 'center');
  g.text(`HALT! PASSWORD: ${c.password}`, 160, y + 18, PAL.yellow, 'big', 'center');
  g.text('COUNTERSIGN:', x + 14, y + 36, PAL.crtLine);
  g.text(c.reply, x + 92, y + 36, PAL.white);
  if (Math.floor(c.clock * 2.5) % 2 === 0) g.rect(x + 92 + c.reply.length * 6, y + 43, 5, 1, PAL.white);
  const how = c.picker === 'pad' ? 'A PICKS, B DELETES, START ANSWERS' : c.picker === 'touch' ? 'TAP THE LETTERS, THEN OK' : 'TYPE IT AND PRESS ENTER';
  g.text(`${how}. A WRONG ANSWER`, 160, y + 54, PAL.grey, 'small', 'center');
  g.text(c.picker ? 'AND THE BASE GUNS FIRE ON YOU' : 'OR ESC AND THE BASE GUNS FIRE ON YOU', 160, y + 61, PAL.grey, 'small', 'center');
}

export interface LandedInfo {
  place: string;
  /** Friendly and willing: rearm, refuel and repair offered. */
  serviceable: boolean;
  /** A base of ours that refuses service after a wrong countersign. */
  refused: boolean;
  damaged: boolean;
  inspect: boolean;
  systems: number[];
  note: string;
  /** What HQ heard the enemy doing while you were on the ground (onpad.ts), or ''. */
  intel?: string;
  fuel: number;
  stores: { sidewinder: number; rockets: number; hellfire: number; cannon: number; chaff: number; flares: number };
  elapsed: number;
}

/** After shutting down: inspect, take off, hot rearm, rearm and refuel, repair, or leave the aircraft.
 * `act` takes the key the choice stands for: the row's number (Digit1 to Digit6). */
export function drawLanded(g: Gfx, l: LandedInfo, hits: Hits, act: (code: string) => void) {
  if (l.inspect) return drawDamage(g, l, hits, () => act('Digit1'));
  paperPage(g);
  g.text(`ON THE GROUND - ${l.place}`, 12, 6, PAPER.ink, 'bold');
  const t = Math.floor(l.elapsed);
  g.text(`MISSION TIME ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}   FUEL ${l.fuel} GAL`, W - 12, 19, PAPER.text, 'small', 'right');
  g.text('WHAT NEXT, PILOT?', 12, 18, PAPER.ink, 'bold');
  // every minute on the ground the enemy uses (onpad.ts)
  const rows: [Icon, string, string, boolean][] = [
    // one line each: the rows are close together
    ['inspect', '1  Inspect the aircraft', 'Look round your machine for damage.', true],
    ['takeoff', '2  Take off again', 'Back into the air, as you are.', true],
    ['rearm', '3  Hot rearm: 3 minutes', 'Half the missiles and rockets.', l.serviceable],
    ['refuel', '4  Rearm and refuel: 6 minutes', 'Full load. {red:The enemy moves meanwhile.}', l.serviceable],
    ['repair', '5  Rearm and repair: 20 minutes', '{red:The enemy has time to reinforce.}', l.serviceable && l.damaged],
    ['walk', '6  Leave the aircraft', l.serviceable ? 'End the mission here.' : 'End the mission. {red:You risk capture.}', true],
  ];
  rows.forEach(([icon, title, text, on], i) => {
    choiceRow(g, hits, { x: 4, y: 28 + i * 25, w: W - 8, h: 24 }, (b) => drawIcon(g, b, icon, !on), title, text, () => act(`Digit${i + 1}`), { disabled: !on, picW: 30 });
  });
  const msg = l.note || (l.refused ? 'THE GROUND CREW WILL NOT SERVE YOU' : !l.serviceable ? 'NO GROUND CREW OUT HERE' : '');
  // one or two lines under the rows, apart from them and from each other
  const notes = [...(msg ? [[msg, l.refused ? PAPER.red : PAPER.blue]] : []), ...(l.intel ? [[l.intel, PAPER.red]] : [])];
  notes.forEach(([t, col], i) => g.text(t, W / 2, H - 9 - (notes.length - 1 - i) * 10, col, 'bold', 'center'));
}

/** Where each system sits on the underside drawing, in its square units (port is on our right). */
const SYSTEM_SPOT: [number, number][] = [
  [0, 76], [0, 5], [11, 52], [0, 30], [0, 67], [30, 90], [-30, 90],
  [17, 105], [-17, 105], [0, 111], [0, 140], [-8, 131], [8, 131], [4, 197],
];

/** Lamp rows grouped as on the airframe: rotor; nose; wings and engines; aft; tail rotor. */
const DAMAGE_GROUPS = [[0], [1, 2, 3, 4], [6, 5, 8, 7], [9, 10, 11, 12], [13]];

const LAMP = [[PAL.green, '#a0ffa0'], [PAL.amber, '#ffd080'], [PAL.red, '#ff8080']] as const;

/** Systems damage on the metal console: the airframe with hit areas lit, three lamps a system. */
export function drawDamage(g: Gfx, l: LandedInfo, hits: Hits, done: () => void) {
  g.rect(0, 0, W, H, METAL.lo);
  plate(g, 0, 0, W, 182, false);
  grooves(g, 0, 182, W, 18);
  inset(g, 5, 5, 104, 150);
  const v = { cx: 57, top: 8, s: 0.72 };
  g.clip(5, 5, 104, 150, () => {
    const s = l.stores;
    drawAirframeUnder(g, v, { rounds: s.cannon, fuel: l.fuel, chaff: s.chaff, flares: s.flares }, null, [], 0, { x: 5, y: 5, w: 104, h: 150 });
    const blink = Math.floor(performance.now() / 300) % 2 === 0;
    l.systems.forEach((st, i) => {
      if (!st || (st === 1 && !blink)) return;
      const [x, y] = SYSTEM_SPOT[i];
      g.circle(v.cx + x * v.s, v.top + (y * v.s) / 1.2, 5, st === 2 ? 'rgba(255,40,40,0.75)' : 'rgba(255,170,40,0.7)');
    });
  });
  inset(g, 5, 160, 104, 20);
  const s = l.stores;
  g.text(`FUEL ${l.fuel}  GUN ${s.cannon}`, 57, 163, METAL.readout, 'small', 'center');
  g.text(`HEL ${s.hellfire} FFR ${s.rockets} AIM ${s.sidewinder}`, 57, 172, METAL.readout, 'small', 'center');

  inset(g, 116, 5, 198, 13);
  g.text('SYSTEMS DAMAGE', 215, 8, PAL.green, 'bold', 'center');
  let y = 24;
  for (const group of DAMAGE_GROUPS) {
    inset(g, 168, y - 1, 146, group.length * 9 + 1);
    for (const i of group) {
      for (let k = 0; k < 3; k++) {
        const x = 120 + k * 15;
        g.rect(x, y, 12, 7, PAL.white);
        g.rect(x + 1, y + 1, 10, 5, l.systems[i] === k ? LAMP[k][0] : PAL.black);
      }
      g.text(SYSTEMS[i], 172, y, PAL.green, 'bold');
      y += 9;
    }
    y += 3;
  }
  g.text('OK  HIT  GONE', 142, 172, METAL.hi, 'small', 'center');
  button(g, hits, { x: 214, y: 185, w: 100, h: 12 }, 'CONTINUE', done, { style: 'blue' });
}
