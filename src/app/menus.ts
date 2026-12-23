// The screens around a flight: pilot roster, briefing (orders, intel, map), sick call,
// pre-flight checklist, arming and transit. Career screens are in careerScreens.ts.

import { intelHints } from '../sim/learn';
import { PAL } from '../render/palette';
import { NAME_LENGTH, newPilot, RANKS, SLOTS } from '../save/roster';
import { medalLine } from '../sim/career';
import { createCombat } from '../sim/combat';
import { clamp } from '../sim/math';
import {
  copyLoadout, fitMix, isHellfirePod, loadoutWeight, MAX_CARTRIDGES, MAX_FUEL, MAX_ROUNDS, maxWeight, mirrorOf, mixesFor, mixName, PODS, PODS_1989, storesFor, TIPS, TIPS_1989,
  type Loadout, type Pod, type Tip,
} from '../sim/loadout';
import { chooseSupport, type SupportChoice } from '../sim/mission';
import type { TeamPlan } from '../sim/team';
import { riskFactor, riskName } from '../sim/scoring';
import { gridRef, type World } from '../sim/terrain';
import { threatOf, unitName, type UnitKind } from '../sim/units';
import { drawAirframeUnder, drawWeaponIcon, type Station, type WeaponIcon } from '../ui/art/apache';
import { drawIcon } from '../ui/art/icons';
import { drawInsignia } from '../ui/art/medals';
import { lineHeight, parseRich, textWidth, wrapRich } from '../ui/font';
import { Gfx, H, W } from '../ui/gfx';
import { drawRoute, troopsFrom, type MapTroop } from '../ui/mapdraw';
import { drawSectorPage, objectiveLines } from '../ui/sectormap';
import { grooves, inset, METAL, PAPER, PAPER_COLORS, paperBar, paperPage, plate, rule } from '../ui/theme';
import { area, button, radioStack } from '../ui/widgets';
import type { App } from './app';
import { ready } from '../sim/company';
import { depotLine, noWingman, shortOf, trimToDepot } from './companyScreens';
import { cycle, LINE_NAMES, Menu, num, pilotLine } from './menu';
import { REGION } from '../sim/region';
import { frontStrength, frontTag, START_STRENGTH } from '../sim/front';
import { bridgeName, newWar, warCount, warTag } from '../sim/war';
import { WING_CALLSIGN } from '../sim/wingman';
import { HELP_COST } from '../sim/scoring';
import { saveSettings } from './settings';
import { LetterPicker, NAME_CHARS, wantPicker, type PickResult } from './letterPicker';
import { WING_PAD_NAMES, type PadMode } from './gamepad';
import { withKeys } from './keybinds';
import { drawOrders, sentence, weatherText } from './orders';


// ------------------------------------------------------------------------------ roster

export class RosterScreen extends Menu {
  private sel: number;
  private mode: 'list' | 'name' | 'confirm' = 'list';
  private name = '';
  /** Typing the name without a keyboard: a pad or taps. */
  private picker = new LetterPicker(NAME_CHARS);

  constructor(app: App) {
    super(app);
    this.sel = app.roster.last;
  }

  protected get typing() {
    return this.mode === 'name';
  }

  padMode(): PadMode {
    return this.mode === 'name' ? 'typing' : 'menu';
  }

  private startName(name: string) {
    this.mode = 'name';
    this.name = name;
    this.picker.reset();
  }

  private endName() {
    if (!this.name.trim()) return;
    const p = this.slots[this.sel];
    if (p) p.name = this.name.trim();
    else this.slots[this.sel] = newPilot(this.name.trim());
    this.app.saveRoster();
    this.mode = 'list';
  }

  private picked(r: PickResult) {
    if (!r) return;
    if ('char' in r) this.typed([r.char]);
    else if ('del' in r) this.name = this.name.slice(0, -1);
    else this.endName();
  }

  private get slots() {
    return this.app.roster.slots;
  }

  protected typed(chars: string[]) {
    if (this.mode !== 'name') return;
    for (const ch of chars) {
      const c = ch.toUpperCase();
      if (/^[A-Z0-9 .'-]$/.test(c) && this.name.length < NAME_LENGTH && !(c === ' ' && this.name === '')) this.name += c;
    }
  }

  protected key(code: string) {
    if (this.mode === 'name') {
      const pad = this.app.ctx.input.padActive;
      // the pad's B on an empty name goes back, as Esc does
      if ((code === 'Backspace' || code === 'Delete') && pad && this.name === '') this.mode = 'list';
      else if (code === 'Backspace' || code === 'Delete') this.name = this.name.slice(0, -1);
      else if (code === 'Escape') this.mode = 'list';
      else if (code === 'Enter') this.endName();
      else this.picked(this.picker.key(code));
      return;
    }
    if (this.mode === 'confirm') {
      if (code === 'KeyY') {
        this.slots[this.sel] = null;
        this.app.saveRoster();
      }
      if (code === 'KeyY' || code === 'KeyN' || code === 'Escape') this.mode = 'list';
      return;
    }
    const p = this.slots[this.sel];
    if (code === 'ArrowUp') this.sel = (this.sel + SLOTS - 1) % SLOTS;
    else if (code === 'ArrowDown') this.sel = (this.sel + 1) % SLOTS;
    else if (code === 'Escape') this.app.title();
    else if (code === 'Enter' || code === 'Space') this.fly();
    else if (code === 'KeyR' && p) this.startName(p.name);
    else if ((code === 'Backspace' || code === 'Delete') && p) this.mode = 'confirm';
  }

  private fly() {
    const p = this.slots[this.sel];
    if (!p) this.startName('');
    else if (p.status === 'active') {
      this.app.roster.last = this.sel;
      this.app.saveRoster();
      this.app.summary();
    }
  }

  protected draw(g: Gfx) {
    const P = PAPER;
    paperPage(g);
    g.text('PILOT ROSTER', 10, 6, P.ink, 'bold');
    g.text('SELECT A PILOT OR SIGN UP A NEW ONE', W - 10, 7, P.text, 'small', 'right');
    rule(g, 0, 16, W);
    const cols = { name: 46, missions: 250, score: 308 };
    g.text('MISSIONS', cols.missions, 20, P.text, 'small', 'right');
    g.text('SCORE', cols.score, 20, P.text, 'small', 'right');
    this.slots.forEach((p, i) => {
      const y = 27 + i * 19;
      const sel = i === this.sel;
      const row = { x: 4, y: y - 1, w: W - 8, h: 18 };
      if (sel) g.frame(row.x, row.y, row.w, row.h, P.ink);
      else if (this.hits.over(row) && this.mode === 'list') g.frame(row.x, row.y, row.w, row.h, '#b0b0b8');
      if (this.mode === 'list') area(this.hits, row, () => (this.sel === i ? this.fly() : (this.sel = i)));
      g.text(String(i + 1), 12, y + 4, sel ? P.ink : P.text, 'bold');
      if (sel && this.mode === 'name') {
        g.text(this.name, cols.name, y + 4, P.red, 'bold');
        if (this.blink) g.rect(cols.name + textWidth(this.name, 'bold') + 1, y + 11, 6, 1, P.red);
        const help = !wantPicker(this.app.ctx.input.padActive) ? 'TYPE A NAME, THEN ENTER'
          : this.app.ctx.input.padActive ? 'A PICKS  B DELETES  START ENDS' : 'TAP THE LETTERS, THEN OK';
        g.text(help, W - 10, y + 5, P.blue, 'small', 'right');
        return;
      }
      if (!p) {
        g.text('- EMPTY -', cols.name, y + 4, '#c0c0c4', 'bold');
        return;
      }
      const active = p.status === 'active';
      if (active) drawInsignia(g, { x: 22, y: y + 2, w: 18, h: 12 }, p.rank);
      g.text(p.name, cols.name, y + 1, active ? (sel ? P.blue : P.ink) : P.red, 'bold');
      const rank = active ? RANKS[p.rank] : p.status === 'kia' ? 'KILLED IN ACTION' : 'MISSING IN ACTION';
      const ribbons = medalLine(p.medals);
      g.text(ribbons ? `${rank}  ${ribbons}` : rank, cols.name, y + 10, active ? P.text : P.red, 'small');
      g.text(String(p.missions), cols.missions, y + 4, P.ink, 'bold', 'right');
      g.text(num(p.score), cols.score, y + 4, P.blue, 'bold', 'right');
    });
    const p = this.slots[this.sel];
    if (this.mode === 'list') {
      button(g, this.hits, { x: 4, y: 185, w: 96, h: 12 }, p ? 'FLY' : 'NEW PILOT', () => this.fly(), { style: 'green', disabled: !!p && p.status !== 'active' });
      button(g, this.hits, { x: 106, y: 185, w: 70, h: 12 }, 'RENAME', () => this.startName(p?.name ?? ''), { disabled: !p });
      button(g, this.hits, { x: 182, y: 185, w: 70, h: 12 }, 'REMOVE', () => (this.mode = 'confirm'), { style: 'red', disabled: !p });
      button(g, this.hits, { x: 258, y: 185, w: 58, h: 12 }, 'TITLE', () => this.app.title(), { style: 'grey' });
    }
    if (this.mode === 'name' && wantPicker(this.app.ctx.input.padActive)) {
      // a card with the letters, clear of the row being named
      const { w, h } = this.picker.size();
      const cw = w + 12, ch = h + 12;
      const cx = (W - cw) / 2, cy = this.sel < SLOTS / 2 ? 196 - ch : 22;
      g.rect(cx + 2, cy + 2, cw, ch, '#707078');
      g.rect(cx, cy, cw, ch, P.bg);
      g.frame(cx, cy, cw, ch, P.ink);
      this.picker.draw(g, this.hits, cx + 6, cy + 6, { cell: '#e4e4e8', hover: '#c8c8d0', text: P.ink, word: P.blue, cursor: P.blue, cursorText: P.bg }, this.app.ctx.input.padActive, (r) => this.picked(r));
    }
    if (this.mode === 'confirm') {
      g.rect(62, 72, 200, 56, '#707078');
      g.rect(60, 70, 200, 56, P.bg);
      g.frame(60, 70, 200, 56, P.ink);
      g.text(`REMOVE ${p?.name ?? ''}?`, W / 2, 80, P.red, 'bold', 'center');
      g.text('THEIR RECORD IS LOST FOR GOOD', W / 2, 91, P.text, 'small', 'center');
      button(g, this.hits, { x: 72, y: 104, w: 80, h: 14 }, 'YES', () => { this.slots[this.sel] = null; this.app.saveRoster(); this.mode = 'list'; }, { style: 'red' });
      button(g, this.hits, { x: 168, y: 104, w: 80, h: 14 }, 'NO', () => (this.mode = 'list'));
    }
  }
}

// ------------------------------------------------------------------------------ briefing

type BriefPage = 'orders' | 'intel' | 'map';

const ROLE: Record<UnitKind, string> = {
  tank: 'MAIN BATTLE TANK', bmp: 'APC WITH SAM TEAM', btr: 'WHEELED APC', zsu: 'AIR DEFENSE GUN', s60: 'HEAVY AA GUN', sa9: 'MISSILE LAUNCHER',
  truck: 'SUPPLY TRUCK', infantry: 'INFANTRY, SAM TEAMS', bunker: 'MG BUNKER', hind: 'ATTACK HELICOPTER', hokum: 'HELICOPTER HUNTER', hip: 'TRANSPORT HELICOPTER', vulcan: 'OUR AIR DEFENSE',
  m1: 'OUR TANK', m2: 'OUR INFANTRY CARRIER', m113: 'OUR APC', m35: 'OUR TRUCK', gi: 'OUR INFANTRY', m109: 'OUR ARTILLERY', hmmwv: 'OUR SCOUT CAR', m551: 'OUR LIGHT TANK',
};

/** Orders, intelligence and the sector map, on paper with a button bar like a field order. */
export class BriefingScreen extends Menu {
  private page: BriefPage = 'orders';
  private troops: MapTroop[] | null = null;

  private sick() {
    this.app.go(new SickCallScreen(this.app, () => this.app.briefing()));
  }

  protected key(code: string) {
    if (code === 'KeyM') this.page = this.page === 'map' ? 'orders' : 'map';
    else if (code === 'KeyI') this.page = this.page === 'intel' ? 'orders' : 'intel';
    else if (code === 'Escape') this.page !== 'orders' ? (this.page = 'orders') : this.app.summary();
    else if (code === 'Enter' || code === 'Space') this.app.checklist();
    else if (code === 'KeyS') this.sick();
  }

  protected draw(g: Gfx) {
    const m = this.app.mission;
    if (!m) return;
    if (this.page === 'map') return this.drawMap(g);
    paperPage(g);
    paperBar(g, 16);
    const tab = (x: number, w: number, label: string, p: BriefPage) =>
      button(g, this.hits, { x, y: 2, w, h: 12 }, label, () => (this.page = p), { style: this.page === p ? 'grey' : 'cyan' });
    // back to the summary, as Esc does from the orders; grey and first, as on the war map
    button(g, this.hits, { x: 3, y: 2, w: 38, h: 12 }, 'BACK', () => this.app.summary(), { style: 'grey' });
    tab(44, 48, 'ORDERS', 'orders');
    tab(95, 42, 'INTEL', 'intel');
    tab(140, 32, 'MAP', 'map');
    button(g, this.hits, { x: 178, y: 2, w: 68, h: 12 }, 'SICK CALL', () => this.sick());
    button(g, this.hits, { x: 252, y: 2, w: 65, h: 12 }, 'CONTINUE', () => this.app.checklist(), { style: 'green' });
    if (this.page === 'intel') this.drawIntel(g);
    else this.drawOrders(g);
  }

  private drawOrders(g: Gfx) {
    const f = this.app.front;
    const war = this.app.war;
    // the zones we hold, red when fewer than at the start of the offensive; the straight line without zones
    const tag = war ? { text: warTag(war), red: warCount(war).ours < warCount(newWar(this.app.ctx.world, 0)).ours }
      : f ? { text: frontTag(f), red: f.km < 0 } : undefined;
    // the sector with the front (none in training): the map the war is on, as on the war map
    drawOrders(g, this.app.mission!, this.app.ctx.world, { tag, sector: f ? this.app.ctx.world.sector ?? 0 : undefined });
  }

  private drawIntel(g: Gfx) {
    const m = this.app.mission!;
    const x = 10;
    const P = PAPER;
    g.text('G-2 INTELLIGENCE BRIEFING:', x, 22, P.ink, 'bold');
    const s = this.app.ctx.settings;
    const risk = riskFactor({ style: this.app.roster.style, realisticFlight: s.realisticFlight, realisticLanding: s.realisticLanding, line: m.line, night: m.night });
    // a Hokum is on the list only once the war knows of it (hokum.ts, PLAN.md section 33)
    const hokum = this.app.war?.hokum;
    const units = createCombat(this.app.ctx.world, m.seed, m.umbrella, m.ground ?? null, [m.primary.x, m.primary.z]).units.filter((u) => u.enemy && !u.ambush && (u.kind !== 'hokum' || hokum?.known));
    const counts = new Map<UnitKind, number>();
    for (const u of units) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1);
    // the dangerous ones first
    const order: UnitKind[] = ['hokum', 'hind', 'sa9', 's60', 'zsu', 'infantry', 'bmp', 'bunker', 'tank', 'btr', 'truck'];
    const rough = (n: number) => (n === 1 ? 'One' : n <= 3 ? 'A few' : n <= 6 ? 'Several' : 'Many');
    let y = 31;
    // the enemy's strength on this front (front.ts): red when stronger than at the start of the offensive
    const f = this.app.front;
    const strength = f ? Math.round(frontStrength(f)) : null;
    const at = strength === null ? '' : `, at {${strength > START_STRENGTH ? 'red' : 'blue'}:${strength}%} strength`;
    y += g.rich(`Expect {blue:${LINE_NAMES[m.line].toLowerCase()}} enemy units in the sector${at}:`, x, y, W - 20, P.text, PAPER_COLORS) + 1;
    // what the enemy has learnt of how you fight (learn.ts), below the list
    const learnt = this.app.ctx.world.war?.lessons;
    const hokumNews = counts.get('hokum') ? ['{red:HOKUM ACTIVE:} the Ka-50 seen in this sector hunts helicopters with laser beam-riding Vikhrs out to 6 km. Flares do nothing against them: get behind cover or lay smoke when the LASER warning lights.']
      : hokum?.downTurn !== undefined && hokum.downTurn === this.app.war?.turn ? ["{blue:HOKUM DOWN:} the sector's Ka-50 was shot down. None has come to replace it."] : [];
    const hints = [...hokumNews, ...(learnt ? intelHints(learnt) : []), ...bridgesDown(this.app.ctx.world)];
    const tall = (t: string) => wrapRich(parseRich(t, P.text, PAPER_COLORS), W - 20, 'body').length * lineHeight('body');
    const below = tall('Overall, G-2 rates this mission moderate.') + 3 + hints.reduce((a, h) => a + tall(h), 0);
    const kinds = order.filter((k) => counts.get(k));
    // short of room: what cannot hurt you goes on one line
    const harmless = kinds.filter((k) => k !== 'hind' && k !== 'hokum' && !threatOf(k, m.line));
    const fold = y + kinds.length * 14 + below > H - 2 && harmless.length > 1;
    for (const k of kinds) {
      const n = counts.get(k)!;
      if (fold && harmless.includes(k)) continue;
      const t = threatOf(k, m.line);
      const threat = k === 'hokum' ? 'LASER MISSILE 6.0 KM, GUN, HUNTS HELICOPTERS' : k === 'hind' ? 'GUNS, HUNTS HELICOPTERS'
        : t ? `${t.weapon === 'gun' ? 'GUN' : t.weapon === 'flak' ? 'AIRBURST' : 'IR MISSILE'} ${(t.range / 1000).toFixed(1)} KM, ${t.track === 'radar' ? 'RADAR' : 'OPTICAL'}`
        : 'NO THREAT TO AIRCRAFT';
      const danger = k === 'hind' || k === 'hokum' || t?.track === 'radar' || t?.weapon === 'sam';
      g.text(unitName(k), x + 8, y, danger ? P.red : P.ink, 'bold');
      g.text(rough(n), W - x, y, P.blue, 'body', 'right');
      g.text(`${REGION.kit[k]?.role ?? ROLE[k]} - ${threat}`, x + 8, y + 8, P.text, 'small');
      y += 14;
    }
    if (fold) {
      g.text(harmless.map((k) => unitName(k)).join(', '), x + 8, y, P.ink, 'small');
      g.text('NO THREAT TO AIRCRAFT', x + 8, y + 6, P.text, 'small');
      y += 14;
    }
    y += g.rich(`Overall, G-2 rates this mission {blue:${sentence(riskName(risk))}}.`, x, y + 1, W - 20, P.text, PAPER_COLORS) + 2;
    for (const hint of hints) y += g.rich(hint, x, y, W - 20, P.text, PAPER_COLORS);
  }

  private drawMap(g: Gfx) {
    const m = this.app.mission!;
    const world = this.app.ctx.world;
    // intelligence knows where the enemy is at the start
    this.troops ??= troopsFrom(createCombat(world, m.seed, m.umbrella, m.ground ?? null, [m.primary.x, m.primary.z]).units);
    drawSectorPage(g, {
      world, clock: this.clock, troops: this.troops, markHome: true,
      objectives: [
        { ...m.primary, name: 'PRI', done: false },
        { ...m.secondary, name: 'SEC', done: false },
      ],
      note: 'BRIEFING',
      team: m.team && m.team.kind !== 'scout' ? { x: m.team.x, z: m.team.z, callsign: m.team.callsign, over: m.primary } : undefined,
      overlay: m.ground?.column ? (gg, v) => drawRoute(gg, v, m.ground!.column!.route) : undefined,
      lines: [
        ...objectiveLines(m.primary, m.secondary),
        ...(m.team ? [{ label: m.team.kind === 'scout' ? 'SCOUT' : 'TEAM', value: m.team.kind === 'scout' ? 'HOME' : m.team.grid, color: '#70b0ff' }] : []),
        { label: 'HOME', value: gridRef(world.home.x, world.home.z), color: PAL.yellow },
      ],
      keys: m.team?.kind === 'scout' ? [['M', 'ORDERS'], ['J', 'SCOUT GOES'], ['G', 'SCOUT LASES']]
        : m.team ? [['M', 'ORDERS'], ['G', 'TEAM LASES']] : [['M', 'ORDERS']],
    });
    // inside the side panel, at the size of the other buttons
    button(g, this.hits, { x: 249, y: 171, w: 66, h: 23 }, 'BACK TO', () => (this.page = 'orders'), { style: 'grey', sub: 'ORDERS' });
  }
}

// ------------------------------------------------------------------------------ sick call

/** Back out of the mission. It goes on the pilot's record as a reprimand. */
export class SickCallScreen extends Menu {
  constructor(app: App, private back: () => void) {
    super(app);
  }

  private report() {
    const p = this.app.pilot;
    if (p) {
      p.reprimands++;
      this.app.saveRoster();
    }
    this.app.mission = null;
    this.app.summary();
  }

  protected key(code: string) {
    if (code === 'KeyY') this.report();
    else if (code === 'KeyN' || code === 'Escape') this.back();
  }

  protected draw(g: Gfx) {
    const P = PAPER;
    paperPage(g);
    const p = this.app.pilot;
    g.text('SICK CALL', 10, 14, P.red, 'bold');
    if (p) g.text(pilotLine(p), 10, 24, P.blue, 'bold');
    let y = 44;
    g.text('REPORT SICK?', 10, y, P.ink, 'bold');
    y += 12;
    y += g.rich('The flight surgeon will ground you for this mission, but your record gets a {red:reprimand}. ' +
      'Reprimands slow promotion.', 18, y, W - 28, P.text, PAPER_COLORS);
    if (p && p.reprimands > 0) g.rich(`Reprimands so far: {red:${p.reprimands}}`, 18, y + 8, W - 28, P.text, PAPER_COLORS);
    button(g, this.hits, { x: 10, y: 168, w: 120, h: 22 }, 'YES,', () => this.report(), { style: 'cyan', sub: 'REPORT SICK' });
    button(g, this.hits, { x: 190, y: 168, w: 120, h: 22 }, 'NO, BACK', () => this.back(), { style: 'cyan', sub: 'TO THE MISSION' });
    g.text('Y / N', W / 2, 176, P.text, 'big', 'center');
  }
}

// ------------------------------------------------------------------------------ arming

type ArmRow = Station | 'rounds' | 'fuel' | 'chaff' | 'flares';
const ARM_ROWS: ArmRow[] = [0, 1, 2, 3, 'tips', 'rounds', 'fuel', 'chaff', 'flares'];

/** What the station under the airframe is called: a pair while loading in pairs, else one side. */
function stationName(st: Station, pairs: boolean): string {
  if (st === 'tips') return 'WINGTIPS';
  const outer = st === 0 || st === 3;
  if (pairs) return outer ? 'OUTBOARD PAIR' : 'INBOARD PAIR';
  return `${st < 2 ? 'LEFT' : 'RIGHT'} ${outer ? 'OUTBOARD' : 'INBOARD'}`;
}

interface Tile {
  icon: WeaponIcon;
  /** A small line over the big name. */
  lines: [string, string];
  /** What goes on a wing station; null for the missiles that only fit the wingtips. */
  pod: Pod | null;
  /** What it puts on the wingtips, if it fits there. */
  tip?: Tip;
  /** Modern cockpit only (1997). */
  modern?: boolean;
}

const TILES: Tile[] = [
  { icon: 'hellfire', lines: ['AGM-114K OR 114L', 'HELLFIRE'], pod: 'hellfire' },
  { icon: 'rockets7', lines: ['2.75" FFAR', 'POD X 7'], pod: 'rockets7' },
  { icon: 'rockets19', lines: ['2.75" FFAR', 'POD X 19'], pod: 'rockets19' },
  { icon: 'sidewinder', lines: ['AIM-9L', 'SIDEWINDER'], pod: null, tip: 'aim9' },
  // the Starstreak goes on a pylon (six) or the wingtips (two each)
  { icon: 'starstreak', lines: ['HVM', 'STARSTREAK'], pod: 'starstreak', tip: 'starstreak', modern: true },
  { icon: 'stinger', lines: ['FIM-92 X2 A TIP', 'STINGER'], pod: null, tip: 'stinger', modern: true },
];

/** Load in pairs: the arming screen's switch, kept while the game runs. */
let armPairs = true;

/** The readout's air-to-air row: one kind, or both as "STG/STK 4/12". */
function airRow(name: string, short: string, aam: number, streak: number, pad: (v: number, n: number) => string): [string, string] {
  if (streak === 0) return [name, pad(aam, 2)];
  if (aam === 0) return ['STRSTRK', pad(streak, 2)];
  return [`${short}/STK`, `${aam}/${pad(streak, 2)}`];
}

/**
 * Stores go on each wing station, or a pair at once (M switches: PLAN.md section 29); cannon,
 * fuel and decoys by +/- bars.
 */
export class ArmingScreen extends Menu {
  private row = 0;
  private station: Station = 0;
  private warnAt = -9;
  /** When a weapon the depot doesn't hold was asked for (company.ts). */
  private shortAt = -9;

  constructor(app: App) {
    super(app);
    // the company's depot holds only so much: what it can't fill comes off
    const c = app.company;
    if (c) trimToDepot(c, app.loadout);
    // no Starstreak or Stinger in the 1989 cockpit: the tips go back to Sidewinders, the pylons empty
    if (!this.modern) {
      const l = app.loadout;
      if (!TIPS_1989.includes(l.tips)) l.tips = 'aim9';
      // and the 1989 Hellfire is the laser one
      l.pylons = l.pylons.map((p) => (p === 'starstreak' ? 'empty' : p === 'longbow' ? 'hellfire' : p)) as Loadout['pylons'];
    }
  }

  /** The modern cockpit: the Starstreak and the Stinger can be loaded (PLAN.md sections 26, 29). */
  private get modern() {
    return this.app.ctx.settings.cockpit !== 'classic';
  }

  /** Load in pairs (both sides at once) or one station at a time; kept for the session. */
  private get pairs() {
    return armPairs;
  }

  /** The stations a change on the chosen one touches. */
  private touched(st: Station): Station[] {
    if (st === 'tips' || !this.pairs) return [st];
    return [st, mirrorOf(st) as Station];
  }

  /** Undo a change the depot can't fill, and say so. */
  private depotCheck(before: Loadout) {
    const c = this.app.company;
    if (!c || shortOf(c, this.app.loadout) === null) return;
    Object.assign(this.app.loadout, copyLoadout(before));
    this.shortAt = this.clock;
  }

  private get limit() {
    return maxWeight(this.app.mission?.tempF ?? 59);
  }

  private setRow(i: number) {
    this.row = (i + ARM_ROWS.length) % ARM_ROWS.length;
    const r = ARM_ROWS[this.row];
    if (typeof r === 'number' || r === 'tips') this.station = r;
  }

  /** A wing station's load; in pairs, the other side's too, warheads and all. */
  private setPod(i: number, p: Pod) {
    const l = this.app.loadout;
    for (const k of this.touched(i as Station) as number[]) {
      l.pylons[k] = p;
      l.mixes[k] = l.mixes[i];
    }
    this.fitMixes();
  }

  /** W or the warhead button: the chosen rocket pod's next warhead mix (loadout.ts RocketMix), or a Hellfire quad's kind. */
  private cycleMix(dir: number) {
    const st = this.station;
    if (st === 'tips') return;
    const l = this.app.loadout;
    // laser or Longbow, modern cockpit only; the pair's other quad follows when it is a Hellfire one
    if (isHellfirePod(l.pylons[st])) {
      if (!this.modern) return;
      const before = copyLoadout(l);
      const next: Pod = l.pylons[st] === 'hellfire' ? 'longbow' : 'hellfire';
      for (const k of this.touched(st) as number[]) if (isHellfirePod(l.pylons[k])) l.pylons[k] = next;
      this.depotCheck(before);
      return;
    }
    const mixes = mixesFor(l.pylons[st]);
    if (mixes.length < 2) return;
    const next = cycle(mixes, fitMix(l.pylons[st], l.mixes[st]), dir);
    // the pair's other pod follows when it is the same pod
    for (const k of this.touched(st) as number[]) if (l.pylons[k] === l.pylons[st]) l.mixes[k] = next;
  }

  /** A pod changed: its warheads still fit it (a 12/7 split on a 7-tube pod goes to its main warhead). */
  private fitMixes() {
    const l = this.app.loadout;
    l.mixes = l.mixes.map((m, i) => fitMix(l.pylons[i], m)) as Loadout['mixes'];
  }

  private change(r: ArmRow, dir: number) {
    const l = this.app.loadout;
    const before = copyLoadout(l);
    if (typeof r === 'number') this.setPod(r, cycle(this.modern ? PODS : PODS_1989, l.pylons[r], dir));
    if (r === 'tips') l.tips = cycle(this.modern ? TIPS : TIPS_1989, l.tips, dir);
    if (r === 'rounds') l.rounds = clamp(l.rounds + dir * 100, 0, MAX_ROUNDS);
    if (r === 'fuel') l.fuel = clamp(l.fuel + dir * 20, 100, MAX_FUEL);
    if (r === 'chaff' || r === 'flares') l[r] = clamp(l[r] + dir * 5, 0, MAX_CARTRIDGES);
    this.depotCheck(before);
  }

  /** A tile can be used: modern weapons in the modern cockpit only. */
  private fits(t: Tile) {
    return !t.modern || this.modern;
  }

  /** Put a weapon on the chosen station (or pair); picking what is already there takes it off. */
  private load(t: Tile) {
    if (!this.fits(t)) return;
    const l = this.app.loadout;
    const before = copyLoadout(l);
    // a wingtip missile, or the Starstreak with the wingtips chosen: on or off the tips
    if (t.pod === null || (t.tip && this.station === 'tips')) {
      this.setRow(ARM_ROWS.indexOf('tips'));
      l.tips = l.tips === t.tip ? 'empty' : t.tip!;
      this.depotCheck(before);
      return;
    }
    const st = this.station === 'tips' ? 0 : this.station;
    this.setRow(ARM_ROWS.indexOf(st));
    // the Hellfire tile takes off a Longbow quad too (W switches between them)
    const same = t.pod === 'hellfire' ? isHellfirePod(l.pylons[st]) : l.pylons[st] === t.pod;
    this.setPod(st, same ? 'empty' : t.pod);
    this.depotCheck(before);
  }

  private togglePairs() {
    armPairs = !armPairs;
  }

  private clear() {
    Object.assign(this.app.loadout, { pylons: ['empty', 'empty', 'empty', 'empty'], mixes: ['he', 'he', 'he', 'he'], tips: 'empty', rounds: 0, fuel: 100, chaff: 0, flares: 0 });
  }

  private accept() {
    if (loadoutWeight(this.app.loadout) > this.limit) this.warnAt = this.clock;
    else this.app.transit();
  }

  private sick() {
    this.app.go(new SickCallScreen(this.app, () => this.app.arming()));
  }

  protected key(code: string) {
    const dir = code === 'ArrowLeft' || code === 'Minus' ? -1 : code === 'ArrowRight' || code === 'Equal' ? 1 : 0;
    if (code === 'ArrowUp') this.setRow(this.row - 1);
    else if (code === 'ArrowDown' || code === 'Tab') this.setRow(this.row + 1);
    else if (code === 'Escape') this.app.briefing();
    else if (code === 'KeyS') this.sick();
    else if (code === 'KeyC') this.clear();
    else if (code === 'KeyW') this.cycleMix(1);
    else if (code === 'KeyM') this.togglePairs();
    else if (code === 'Enter' || code === 'Space') this.accept();
    else if (dir) this.change(ARM_ROWS[this.row], dir);
  }

  protected draw(g: Gfx) {
    const l = this.app.loadout;
    const focus = ARM_ROWS[this.row];
    g.rect(0, 0, W, H, METAL.lo);
    plate(g, 0, 0, W, 182, false);
    grooves(g, 0, 182, W, 18);

    // --- the airframe, stations clickable
    inset(g, 5, 5, 104, 174);
    g.clip(5, 5, 104, 174, () => {
      const boxes = drawAirframeUnder(g, { cx: 57, top: 9, s: 0.86 }, l, l, this.touched(this.station), this.clock, { x: 5, y: 5, w: 104, h: 174 });
      boxes.pylons.forEach((b, i) => area(this.hits, b, () => this.setRow(ARM_ROWS.indexOf(i as Station))));
      for (const b of boxes.tips) area(this.hits, b, () => this.setRow(ARM_ROWS.indexOf('tips')));
    });
    // in pairs or one station at a time
    button(g, this.hits, { x: 9, y: 150, w: 96, h: 9 }, this.pairs ? 'M: LOAD IN PAIRS' : 'M: ONE SIDE AT A TIME', () => this.togglePairs(), { style: 'grey', font: 'small' });
    g.text(stationName(this.station, this.pairs), 57, 162, METAL.title, 'bold', 'center');
    // with the company: what the depot holds, red for a moment when it is short
    const company = this.app.company;
    const short = this.clock - this.shortAt < 2;
    // a rocket pod: its warheads, a click (or W) for the next mix
    const pod = this.station === 'tips' ? 'empty' : l.pylons[this.station];
    const mixes = mixesFor(pod);
    if (!short && mixes.length > 1) {
      const mix = this.station === 'tips' ? 'he' : l.mixes[this.station];
      button(g, this.hits, { x: 9, y: 169, w: 96, h: 9 }, `W: ${mixName(pod, mix)}`, () => this.cycleMix(1), { style: 'grey', font: 'small' });
    } else if (!short && this.modern && isHellfirePod(pod)) {
      button(g, this.hits, { x: 9, y: 169, w: 96, h: 9 }, pod === 'longbow' ? 'W: LONGBOW, RADAR' : 'W: LASER', () => this.cycleMix(1), { style: 'grey', font: 'small' });
    } else if (company) g.text(short ? 'NOT IN THE DEPOT' : depotLine(company, this.modern), 57, 172, short ? '#ff4030' : METAL.hi, 'small', 'center');
    else g.text('CLICK STATION THEN WEAPON', 57, 172, METAL.hi, 'small', 'center');

    // --- +/- bars on blue
    const bx = 114, bw = 202;
    g.rect(bx, 4, bw, 50, METAL.lo);
    g.rect(bx + 1, 5, bw - 2, 48, METAL.sky);
    g.text('ARMING YOUR AH-64A', bx + bw / 2, 7, METAL.title, 'bold', 'center');
    const bars: [ArmRow, string, number, number][] = [
      ['rounds', '30MM ROUNDS', l.rounds, MAX_ROUNDS], ['fuel', 'FUEL', l.fuel, MAX_FUEL],
      ['chaff', 'CHAFF', l.chaff, MAX_CARTRIDGES], ['flares', 'FLARES', l.flares, MAX_CARTRIDGES],
    ];
    bars.forEach(([r, label, v, max], i) => {
      // two pixels between rows, so a label never sits on the next rail
      const y = 17 + i * 9;
      const sel = focus === r;
      button(g, this.hits, { x: bx + 5, y, w: 24, h: 7 }, '-', () => { this.setRow(ARM_ROWS.indexOf(r)); this.change(r, -1); }, { style: 'green', font: 'big' });
      button(g, this.hits, { x: bx + bw - 29, y, w: 24, h: 7 }, '+', () => { this.setRow(ARM_ROWS.indexOf(r)); this.change(r, 1); }, { style: 'green', font: 'big' });
      // rail with a fill showing how full
      const rx = bx + 31, rw = bw - 62;
      g.rect(rx, y + 3, rw, 1, METAL.skyHi);
      g.rect(rx, y + 5, Math.round(rw * (v / max)), 1, sel ? METAL.title : METAL.readout);
      const tw = textWidth(label) + 6;
      g.rect(bx + bw / 2 - tw / 2, y, tw, 7, METAL.sky);
      g.text(label, bx + bw / 2, y, sel ? METAL.title : '#ffffff', 'big', 'center');
      area(this.hits, { x: rx, y, w: rw, h: 7 }, () => this.setRow(ARM_ROWS.indexOf(r)));
    });

    // --- weapon tiles: three rows of two, a small line over the big name
    TILES.forEach((t, i) => {
      const x = bx + 4 + (i % 2) * 100, y = 59 + Math.floor(i / 2) * 16;
      const fits = this.fits(t);
      // frame what hangs on the chosen station
      const on = this.station === 'tips' ? null : l.pylons[this.station];
      const loaded = on === null ? t.tip !== undefined && l.tips === t.tip : t.pod === 'hellfire' ? isHellfirePod(on) : t.pod !== null && on === t.pod;
      // the name box wide enough for ten bold letters with a margin
      const icon = { x, y, w: 19, h: 15 }, name = { x: x + 21, y, w: 75, h: 15 };
      const hover = fits && this.hits.over({ x, y, w: 96, h: 15 });
      inset(g, icon.x, icon.y, icon.w, icon.h, hover ? '#3048e0' : METAL.sky);
      drawWeaponIcon(g, icon, t.icon, !fits);
      inset(g, name.x, name.y, name.w, name.h);
      const ink = fits ? '#ffffff' : '#606870';
      // not offered in the 1989 cockpit: say why in place of the small line
      const small = t.pod === 'hellfire' && !this.modern ? 'AGM-114A' : t.lines[0];
      g.text(fits ? small : 'MODERN COCKPIT', name.x + name.w / 2, name.y + 1, fits ? METAL.hi : '#606870', 'small', 'center');
      g.text(t.lines[1], name.x + name.w / 2, name.y + 7, ink, 'big', 'center');
      if (loaded) g.frame(x - 1, y - 1, 98, 17, METAL.title);
      if (fits) area(this.hits, { x, y, w: 96, h: 15 }, () => this.load(t));
    });

    // --- readout
    const rx = 116, ry = 110;
    inset(g, rx, ry, 198, 69);
    const st = storesFor(l);
    const pad = (v: number, n: number) => String(v).padStart(n, '0');
    const left: [string, string][] = [['30MM RDS', pad(l.rounds, 4)], ['FUEL', pad(l.fuel, 4)], ['CHAFF', pad(l.chaff, 4)], ['FLARES', pad(l.flares, 4)]];
    // the rockets by warhead: high explosive and flechette
    // the Hellfires: laser, Longbow, or both as "HF/LBOW 4/04"
    const laserHf = st.hellfire - st.longbow;
    const hfRow: [string, string] = st.longbow === 0 ? ['HELLFIRE', pad(st.hellfire, 2)] : laserHf === 0 ? ['LONGBOW', pad(st.longbow, 2)] : ['HF/LBOW', `${laserHf}/${pad(st.longbow, 2)}`];
    const right: [string, string][] = [hfRow, ['FFAR HE', pad(st.rockets - st.flechette, 2)], ['FFAR FLE', pad(st.flechette, 2)],
      // the air-to-air row: Sidewinders or Stingers, Starstreaks, or both
      airRow(l.tips === 'stinger' ? 'STINGER' : 'AIM-9L', l.tips === 'stinger' ? 'STG' : 'AIM9', st.sidewinder, st.starstreak, pad)];
    const col = (rows: [string, string][], lx: number) => rows.forEach(([k, v], i) => {
      const y = ry + 4 + i * 9;
      g.text(k, lx, y, '#ffffff', 'big', 'right');
      g.text(':', lx + 3, y, METAL.green, 'big');
      g.text(v, lx + 9, y, METAL.readout, 'bold');
    });
    col(left, rx + 56);
    col(right, rx + 156);
    for (let x = rx + 4; x < rx + 194; x += 4) g.rect(x, ry + 41, 1, 1, METAL.face);
    const gross = loadoutWeight(l);
    const over = gross > this.limit;
    const flash = over && (this.clock - this.warnAt < 2 ? this.blink : true);
    g.text('CURRENT WEIGHT', rx + 104, ry + 46, '#ffffff', 'bold', 'right');
    g.text(':', rx + 107, ry + 46, METAL.green, 'big');
    g.text(String(gross), rx + 114, ry + 46, over ? '#ff4030' : METAL.readout, 'bold');
    g.text('MAXIMUM WEIGHT', rx + 104, ry + 57, '#ffffff', 'bold', 'right');
    g.text(':', rx + 107, ry + 57, METAL.green, 'big');
    g.text(String(this.limit), rx + 114, ry + 57, METAL.readout, 'bold');
    if (flash) g.text('OVER', rx + 190, ry + 46, '#ff4030', 'bold', 'right');

    // --- buttons
    button(g, this.hits, { x: 8, y: 185, w: 98, h: 12 }, 'SICK CALL', () => this.sick(), { style: 'grey' });
    button(g, this.hits, { x: 116, y: 185, w: 90, h: 12 }, 'CLEAR', () => this.clear(), { style: 'red' });
    button(g, this.hits, { x: 214, y: 185, w: 100, h: 12 }, 'CONTINUE', () => this.accept(), { style: 'red' });
  }
}

// ------------------------------------------------------------------------------ transit

export class TransitScreen extends Menu {
  constructor(app: App) {
    super(app);
    // the company has no second Apache or crew for a wingman (company.ts)
    if (noWingman(app.company) && app.ctx.settings.wingman) this.setWing(false);
    // a standoff strike brings its own; otherwise the support asked for last time
    if (app.mission) chooseSupport(app.mission, this.supportChoices()[this.supportIndex()]);
  }

  protected key(code: string) {
    const training = this.app.ctx.settings.training;
    if (code === 'Escape') this.app.arming();
    else if (code === 'Enter' || code === 'Space') this.app.fly();
    else if ((code === 'KeyW' || code === 'PadWing') && !training) this.setWing(!this.app.ctx.settings.wingman);
    else if ((code === 'ArrowUp' || code === 'ArrowDown') && !training) this.setWing(code === 'ArrowDown');
    else if ((code === 'KeyS' || code === 'PadX') && !this.app.mission?.standoff) {
      const list = this.supportChoices();
      this.setSupport(list[(this.supportIndex() + 1) % list.length]);
    }
  }

  private setWing(on: boolean) {
    if (on && noWingman(this.app.company)) return;
    this.app.ctx.settings.wingman = on;
    saveSettings(this.app.ctx.settings);
  }

  /** What can be asked for here: no ground team when no hill overlooks the primary. */
  private supportChoices(): SupportChoice[] {
    return this.app.mission?.offers.ground ? ['none', 'ground', 'scout'] : ['none', 'scout'];
  }

  /** The saved choice in this mission's list (a ground team asked for where there is none: none). */
  private supportIndex(): number {
    return Math.max(0, this.supportChoices().indexOf(this.app.ctx.settings.support));
  }

  private setSupport(choice: SupportChoice) {
    this.app.ctx.settings.support = choice;
    saveSettings(this.app.ctx.settings);
    if (this.app.mission) chooseSupport(this.app.mission, choice);
  }

  protected draw(g: Gfx) {
    const m = this.app.mission;
    if (!m) return;
    const P = PAPER;
    paperPage(g);
    g.text('PROCEEDING TO HELIBASE', W / 2, 12, P.ink, 'bold', 'center');
    // no AI wingman in training, nor in co-op, where a real one flies
    const wing = !this.app.ctx.settings.training && !this.app.coop?.open;
    // as the flight's hints: the touch buttons first, then the pad, else the keys
    const touch = this.app.ctx.input.touchActive;
    const pad = !touch && this.app.ctx.input.padActive;
    /** A key as the player has it bound, or the pad or touch button that does the same in flight. */
    // in a sentence a lone "." or "/" reads as punctuation: those keys are spelled out
    const spoken = (name: string) => ({ '.': 'PERIOD', ',': 'COMMA', '/': 'SLASH', '-': 'MINUS', '=': 'EQUALS' })[name] ?? name;
    const k = (code: string, button: string, tap = button) => `{blue:${touch ? tap : pad ? button : spoken(withKeys(this.app.ctx.settings.keys, `{${code}}`))}}`;
    // the choices need the room: a picture of the helibase in training only
    if (!wing) drawIcon(g, { x: W / 2 - 36, y: 21, w: 72, h: 34 }, 'takeoff');
    let y = wing ? 24 : 60;
    // the Kiowa has one engine
    const kiowa = this.app.inKiowa;
    const engines = kiowa ? 'the engine' : 'both engines';
    const start = touch ? `Tap {blue:START} for {blue:${engines}}, then {blue:ROTOR}, and take off.`
      : pad ? `Press {blue:Y} for {blue:${engines}}, {blue:Y} again for the {blue:rotor}, and take off.`
      : kiowa ? `Start {blue:the engine} (${k('Digit1', '')}), engage the {blue:rotor} (${k('Digit3', '')}) and take off.`
      : `Start {blue:both engines} (${k('Digit1', '')} and ${k('Digit2', '')}), engage the {blue:rotor} (${k('Digit3', '')}) and take off.`;
    const company = this.app.company;
    const fleet = company ? ` ({blue:${ready(company)} of ${company.aircraft.length}} ready, {blue:${company.depot.hellfire}} Hellfires left in the depot)` : '';
    y += g.rich(`Your ${kiowa ? 'OH-58D' : 'AH-64A'}${fleet} is armed and fueled at home base. ${start}`, 14, y, W - 28, P.text, PAPER_COLORS) + 4;
    y += g.rich(`Primary: {blue:${m.primary.label}} at {blue:${m.primary.grid}}. Secondary: {blue:${m.secondary.label}} at {blue:${m.secondary.grid}}.`, 14, y, W - 28, P.text, PAPER_COLORS) + 4;
    y += g.rich(`The INS is set on the primary. ${touch ? '{blue:PAUSE}' : pad ? '{blue:START}' : '{blue:P}'} pauses and lists the controls.`, 14, y, W - 28, P.text, PAPER_COLORS) + 4;
    if (m.standoff && m.team) {
      g.text('STANDOFF STRIKE:', 14, y, P.red, 'bold');
      y += 9;
      y += g.rich(`An air defence umbrella covers the primary. {blue:${supportName(m.team)}} is assigned, {blue:free}: ${supportKeys(m.team, k)} Stay out of the umbrella's sight and fire from behind the ridge for the {blue:UNSEEN} bonus.`, 14, y, W - 28, P.text, PAPER_COLORS, 'small') + 5;
    } else {
      g.text(touch ? 'SUPPORT:' : pad ? 'SUPPORT (X):' : 'SUPPORT (S):', 14, y, P.ink, 'bold');
      const labels: Record<SupportChoice, string> = {
        none: 'None',
        ground: supportName(m.offers.ground),
        scout: supportName(m.offers.scout),
      };
      const list = this.supportChoices();
      y += radioStack(g, this.hits, 104, y, 200, list.map((c) => labels[c]), this.supportIndex(), (i) => this.setSupport(list[i])) + 2;
      const cost = m.team?.kind === 'scout' ? `${k('KeyJ', 'R3', 'SCOUT')} sends it: {red:-${HELP_COST.scoutLaunch}}, then {red:-${HELP_COST.scoutMove}} a move. ${k('KeyG', 'L3', 'LASE')} lases: {red:-${HELP_COST.lase}} a call.`
        : `On the hill at {blue:${m.team?.grid}}. ${k('KeyG', 'L3', 'LASE')} lases: {red:-${HELP_COST.lase}} a call.`;
      if (m.team) y += g.rich(cost, 14, y, W - 28, P.text, PAPER_COLORS, 'small') + 3;
      else y += 2;
    }
    if (wing) {
      g.text(touch ? 'WINGMAN:' : pad ? 'WINGMAN (Y):' : 'WINGMAN (W):', 14, y, P.ink, 'bold');
      const why = noWingman(company);
      radioStack(g, this.hits, 104, y, 200, ['Fly alone', why ? `${WING_CALLSIGN}: ${why}` : `${WING_CALLSIGN}, AI Apache: -${HELP_COST.wingman}`], this.app.ctx.settings.wingman ? 1 : 0, (i) => this.setWing(i === 1));
      y += 20;
      const orders = touch ? 'tap {blue:WING}, then an order' : pad ? `hold {blue:BACK}, then {blue:${WING_PAD_NAMES.join(' ')}}` : `${k('Period', '')} then {blue:1}-{blue:5}`;
      if (this.app.ctx.settings.wingman) g.rich(`In flight ${orders}: follow, hold, engage your target, hunt, go home. Its kills give half points.`, 14, y, W - 28, P.text, PAPER_COLORS, 'small');
    }
    button(g, this.hits, { x: 4, y: 182, w: 96, h: 14 }, 'BACK', () => this.app.arming(), { style: 'grey' });
    button(g, this.hits, { x: 180, y: 182, w: 136, h: 14 }, 'MAN THE AIRCRAFT', () => this.app.fly(), { style: 'green' });
  }
}

/** "Ground team SABRE 2" or "Scout KIOWA 1". */
function supportName(t: TeamPlan | null): string {
  if (!t) return 'None';
  return `${t.kind === 'scout' ? 'Scout' : 'Ground team'} ${t.callsign}`;
}

/** How to use it in flight, with the key, pad or touch button from k. */
function supportKeys(t: TeamPlan, k: (code: string, button: string, tap?: string) => string): string {
  return t.kind === 'scout' ? `In flight ${k('KeyJ', 'R3', 'SCOUT')} sends the scout forward, ${k('KeyG', 'L3', 'LASE')} lases.` : `On the hill at {blue:${t.grid}}. ${k('KeyG', 'L3', 'LASE')} lases.`;
}

// ------------------------------------------------------------------------------ checklist

/** A last look at what matters before arming: the countersign, the targets, time and weather. */
export class ChecklistScreen extends Menu {
  protected key(code: string) {
    if (code === 'Enter' || code === 'Space' || code === 'KeyY') this.app.arming();
    else if (code === 'Escape' || code === 'KeyN') this.app.briefing();
  }

  protected draw(g: Gfx) {
    const m = this.app.mission;
    if (!m) return;
    const P = PAPER;
    paperPage(g);
    g.text('ATK HEL BN,', 10, 10, P.ink, 'bold');
    g.text(m.unit, 94, 10, P.blue, 'bold');
    g.text('PRE-FLIGHT CHECKLIST:', 10, 19, P.red, 'bold');
    let y = 34;
    const item = (q: string, body: string) => {
      g.text(q, 10, y, P.ink, 'bold');
      y += 10;
      y += g.rich(body, 22, y, W - 32, P.text, PAPER_COLORS) + 6;
    };
    item('DO YOU KNOW YOUR COUNTERSIGN?', `A base asks {blue:${m.password}}; you answer {blue:${m.countersign}}. Get it wrong and {red:our own guns and Stingers open fire}.`);
    item('DO YOU KNOW YOUR TARGETS?', `Primary {blue:${m.primary.label}} at grid {blue:${m.primary.grid}}, secondary {blue:${m.secondary.label}} at {blue:${m.secondary.grid}}.`);
    item('REMEMBER THE TIME AND WEATHER', `${weatherText(m, true)} You can lift {blue:${num(maxWeight(m.tempF))}\u00a0lb}.`);
    button(g, this.hits, { x: 6, y: 172, w: 110, h: 22 }, 'YES,', () => this.app.arming(), { sub: 'CONTINUE' });
    button(g, this.hits, { x: 204, y: 172, w: 110, h: 22 }, 'NO, RETURN', () => this.app.briefing(), { sub: 'TO BRIEFING' });
  }
}

/** The intel's line on bridges down in the sector (PLAN.md 24.1): none, or one naming up to three. */
function bridgesDown(world: World): string[] {
  const war = world.war;
  if (!war?.bridges || !world.bridges) return [];
  const down = world.bridges.map((b, i) => ({ b, i })).filter(({ i }) => war.bridges![i]?.state === 'down');
  if (!down.length) return [];
  // in the sentence's own case, the zone's name kept as the map has it
  const name = (i: number) => bridgeName(world, war.layout, i).replace(/^THE BRIDGE NEAR /, 'the bridge near ').replace(/^THE (.*) BRIDGE$/, 'the $1 bridge');
  const names = down.slice(0, 3).map(({ b, i }) => `${name(i)} ({blue:${gridRef(b.x, b.z)}})`);
  const more = down.length > 3 ? ` and ${down.length - 3} more` : '';
  return [`{red:${down.length > 1 ? 'Bridges' : 'Bridge'} down:} ${names.join(', ')}${more}. Nothing drives across there.`];
}
