// The career screens on paper: assignment summary with its four "change" pages (pilot,
// duty, style, reality), and after a mission the debrief, medal ceremony, service record
// and the choice of what to do next.

import { recordMission, recordTop, RANKS } from '../save/roster';
import { applyCareer, MEDALS, MEDAL_ORDER, medalLine, TOUR, type CareerChange, type Medal } from '../sim/career';
import type { EnemyLine, TimeOfDay } from '../sim/mission';
import { REGIONS, type RegionId } from '../sim/region';
import { riskFactor, riskName, scoreMission, type Score, type Style } from '../sim/scoring';
import { unitName, type UnitKind } from '../sim/units';
import { drawDutyPatch, type Duty } from '../ui/art/badges';
import { drawIcon, drawStyleTile } from '../ui/art/icons';
import { drawInsignia, drawMedal, drawRibbon } from '../ui/art/medals';
import { artImage, CEREMONY_HEIGHT, CEREMONY_IMAGE, CEREMONY_MEDAL, CEREMONY_RIBBON, SHOW_TEMPLATE } from '../ui/art/images';
import { drawPortrait } from '../ui/art/portraits';
import { Gfx, H, W } from '../ui/gfx';
import { lineHeight, parseRich, textWidth, wrapRich } from '../ui/font';
import { PAPER, PAPER_COLORS, paperBar, paperPage, rule } from '../ui/theme';
import { button, choiceRow, radioStack } from '../ui/widgets';
import { regionFor, type App } from './app';
import type { FlightReport } from './game';
import { clockTime, LINE_NAMES, Menu, num, STYLES } from './menu';
import { ReplayScreen } from './replay';
import { KeysScreen } from './keysScreen';
import { WING_CALLSIGN } from '../sim/wingman';
import { frontStrength, MAX_STRENGTH, moveFront, moveNews, START_STRENGTH, strengthNews, wearDown, type FrontMove } from '../sim/front';
import { applyWar, bridgeStates, droppedNews, settleWar, WAVE_FRONT, warKm, warNews, type Settlement } from '../sim/war';
import { dudsForWar } from '../sim/duds';
import { bridgesAfter, droppedIn } from '../sim/bridges';
import { markFlanks, theaterTurn, type NeighbourChange } from '../sim/theater';
import { evolveOrbat } from '../sim/orbat';
import { learn } from '../sim/learn';
import { rng } from '../sim/math';
import { saveSettings } from './settings';
import { WarScreen } from './warScreens';
import { chargeCompany } from './companyScreens';

const P = PAPER;

/** Full rank names for promotions. */
const RANK_TITLES = ['Sergeant', 'Warrant Officer', 'Second Lieutenant', 'First Lieutenant', 'Captain', 'Major', 'Lieutenant Colonel', 'Colonel'];

export const DUTIES: { id: Duty; title: string; text: string; place: string; built: boolean }[] = [
  { id: 'training', title: 'Flight Training in the USA:', text: 'Learn to fly and fight against targets that shoot blanks.', place: 'the U.S.A.', built: true },
  { id: 'seasia', title: '1st Cavalry in Southeast Asia:', text: 'Jungle ridges and mist. The enemy is lightly armed but hard to find.', place: 'Southeast Asia', built: true },
  { id: 'camerica', title: '82nd Airborne in Central America:', text: 'Rough volcanic highlands. Guerrillas with better weapons.', place: 'Central America', built: true },
  { id: 'mideast', title: '101st Airborne in the Middle East:', text: 'Desert armor, modern flak and missiles, heat that cuts your lift.', place: 'the Middle East', built: true },
  { id: 'europe', title: '3rd Armored in Western Europe:', text: 'Hold the line against massed armor from the east.', place: 'Western Europe', built: true },
];

const STYLE_TEXT: Record<Style, { title: string; text: string }> = {
  regular: { title: 'Regular Missions', text: 'Do what you are told and come home in one piece. Your best chance of a long career.' },
  volunteer: { title: 'Volunteer Missions', text: 'Step forward for harder targets, more risk and a chance at glory.' },
  hazardous: { title: 'Volunteer Hazardous Duty', text: 'For pilots who think survival is somebody else\'s problem.' },
};

/** Which region each campaign medal is for. */
const CAMPAIGN_REGION: Partial<Record<Medal, RegionId>> = { ecm: 'europe', mecm: 'mideast', seacm: 'seasia', cacm: 'camerica' };

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

function currentDuty(app: App): Duty {
  const s = app.ctx.settings;
  return s.training ? 'training' : s.region;
}

function currentRisk(app: App): number {
  const s = app.ctx.settings;
  return riskFactor({ style: app.roster.style, realisticFlight: s.realisticFlight, realisticLanding: s.realisticLanding, line: app.roster.line, night: s.timeOfDay === 'night' });
}

/** "Overall risk: Medium" on the right of a paper bar. */
function riskTag(g: Gfx, app: App, x: number, y: number) {
  g.rich(`Overall risk: {blue:${sentence(riskName(currentRisk(app)))}}`, x, y, W, P.ink, PAPER_COLORS);
}

// ------------------------------------------------------------------------------ summary

export class SummaryScreen extends Menu {
  protected key(code: string) {
    if (code === 'Escape') this.app.rosterScreen();
    else if (code === 'Enter' || code === 'Space') this.app.newMission();
    else if (code === 'KeyD') this.app.go(new DutyScreen(this.app));
    else if (code === 'KeyS') this.app.go(new StyleScreen(this.app));
    else if (code === 'KeyR') this.app.go(new RealityScreen(this.app));
    else if (code === 'KeyK') this.app.go(new KeysScreen(this.app, this));
    else if (code === 'KeyC') this.app.coopRoom();
    else if (code === 'KeyW' && !this.app.ctx.settings.training) this.toggleWar();
  }

  /** The war on the zones, or the straight line (PLAN.md 17): each is kept, so the war waits while off. */
  private toggleWar() {
    const s = this.app.ctx.settings;
    s.war = !s.war;
    saveSettings(s);
  }

  protected draw(g: Gfx) {
    const app = this.app;
    const p = app.pilot;
    const s = app.ctx.settings;
    paperPage(g);
    paperBar(g, 16);
    const tab = (x: number, w: number, label: string, act: () => void) => button(g, this.hits, { x, y: 2, w, h: 12 }, label, act, { style: 'grey' });
    tab(3, 44, 'PILOT', () => app.rosterScreen());
    tab(50, 38, 'DUTY', () => app.go(new DutyScreen(app)));
    tab(91, 44, 'STYLE', () => app.go(new StyleScreen(app)));
    tab(138, 58, 'REALITY', () => app.go(new RealityScreen(app)));
    tab(199, 44, 'KEYS', () => app.go(new KeysScreen(app, this)));
    button(g, this.hits, { x: 248, y: 2, w: 69, h: 12 }, 'CONTINUE', () => app.newMission(), { style: 'green' });

    const x = 10;
    g.text('CURRENT PILOT', x, 21, P.ink, 'bold');
    if (p) {
      g.text(RANKS[p.rank], x + 8, 31, P.blue, 'bold');
      g.text(p.name, x + 16 + (RANKS[p.rank].length * 7), 31, P.red, 'bold');
      g.text(`${num(p.score)} PTS.`, W - x, 31, P.blue, 'bold', 'right');
      const ribbons = medalLine(p.medals);
      if (ribbons) g.text(ribbons, x + 16, 40, P.text, 'bold');
    }

    const duty = DUTIES.find((d) => d.id === currentDuty(app))!;
    g.text('CURRENT DUTY ASSIGNMENT', x, 51, P.ink, 'bold');
    // the region's map the pilot's war is on (one more for each region won), as on the war map; none in training
    if (!s.training && p) g.text(`SECTOR ${app.sector + 1}`, W - x, 51, P.blue, 'bold', 'right');
    drawDutyPatch(g, { x: x + 6, y: 58, w: 30, h: 32 }, duty.id);
    // unit and place on lines of their own, clear of the WAR button on the right
    const [unit, place] = duty.title.replace(':', '').split(' in ');
    const enemy = duty.id === 'training' ? 'Not scored' : `vs ${LINE_NAMES[app.roster.line].replace('LINE', 'Line').toLowerCase().replace('line', 'Line')} Enemy`;
    [unit, place ? `in ${place}` : '', enemy].filter(Boolean).forEach((t, i) => g.text(t, x + 50, 60 + i * 10, P.blue, 'body'));
    // the war on the zones, or the straight line of old; training has neither
    if (!s.training) button(g, this.hits, { x: 222, y: 60, w: 92, h: 22 }, 'WAR (W)', () => this.toggleWar(), { style: s.war ? 'cyan' : 'grey', sub: s.war ? 'ZONES' : 'STRAIGHT LINE' });

    // co-op: fly with a friend; while in a room, who with
    const co = app.coop?.open ? app.coop : null;
    button(g, this.hits, { x: 222, y: 98, w: 92, h: 22 }, 'CO-OP (C)', () => app.coopRoom(), { style: 'cyan', sub: co?.state === 'ready' ? co.mateName.slice(0, 11) : co ? 'ROOM OPEN' : 'TWO PILOTS' });
    g.text('CURRENT STYLE OF FLYING', x, 94, P.ink, 'bold');
    drawPortrait(g, { x: x + 9, y: 101, w: 28, h: 32 }, app.roster.style);
    g.text(STYLE_TEXT[app.roster.style].title, x + 50, 114, P.blue, 'body');

    g.text('CURRENT REALITY LEVELS', x, 137, P.ink, 'bold');
    const bullets = [
      s.realisticFlight ? 'Real flight' : 'Simple flight',
      s.realisticLanding ? 'Crash landings' : 'Easy landings',
      s.terrain === 'rugged' ? 'Rugged terrain' : 'Classic terrain',
      { day: 'Day only', orders: 'Day or night', night: 'Night only' }[s.timeOfDay],
      s.weather === 'real' ? 'Real weather' : 'Clear skies',
      s.enemyReactions ? 'Smoke & scatter' : 'No enemy reactions',
    ];
    bullets.forEach((b, i) => {
      const bx = x + 8 + (i % 2) * 150, by = 147 + Math.floor(i / 2) * 9;
      g.poly([[bx, by + 3], [bx + 3, by + 1], [bx + 6, by + 3], [bx + 3, by + 5]], P.blue);
      g.text(b, bx + 9, by, P.blue, 'body');
    });
    const risk = currentRisk(app);
    if (s.training) g.text('Training flights are not scored', W / 2, 178, P.blue, 'body', 'center');
    else {
      // from the left edge of the bullets, so "Medium" never runs into the score
      g.rich(`Current level of risk is: {blue:${sentence(riskName(risk))}}`, x + 8, 177, 240, P.ink, PAPER_COLORS);
      g.text(`SCORE X${risk.toFixed(2)}`, W - 10, 179, P.text, 'small', 'right');
    }
    g.text(`D DUTY  S STYLE  R REALITY  K KEYS  C CO-OP${s.training ? '' : '  W WAR'}  ENTER ORDERS  ESC PILOTS`, W / 2, 192, P.text, 'small', 'center');
  }
}

// ------------------------------------------------------------------------------ duty

export class DutyScreen extends Menu {
  private sel: number;

  constructor(app: App) {
    super(app);
    this.sel = DUTIES.findIndex((d) => d.id === currentDuty(app));
  }

  private move(dir: number) {
    let i = this.sel;
    do i = (i + dir + DUTIES.length) % DUTIES.length;
    while (!DUTIES[i].built);
    this.sel = i;
  }

  private accept() {
    const s = this.app.ctx.settings;
    const before = regionFor(s);
    const id = DUTIES[this.sel].id;
    s.training = id === 'training';
    if (id !== 'training') s.region = id;
    saveSettings(s);
    // a new country means a new sector
    if (regionFor(s) !== before) this.app.rebuildWorld();
    this.app.summary();
  }

  protected key(code: string) {
    if (code === 'ArrowUp') this.move(-1);
    else if (code === 'ArrowDown') this.move(1);
    else if (code === 'Enter' || code === 'Space') this.accept();
    else if (code === 'Escape') this.app.summary();
  }

  protected draw(g: Gfx) {
    paperPage(g);
    riskTag(g, this.app, 10, 4);
    button(g, this.hits, { x: 248, y: 2, w: 69, h: 12 }, 'CONTINUE', () => this.accept(), { style: 'green' });
    rule(g, 0, 16, W);
    g.text('CHOOSE YOUR DUTY ASSIGNMENT:', 10, 21, P.ink, 'bold');
    DUTIES.forEach((d, i) => {
      const text = d.built ? d.text : `${d.text} (Not yet open.)`;
      // a title and two lines with room under them inside the frame
      choiceRow(g, this.hits, { x: 2, y: 30 + i * 34, w: W - 4, h: 33 }, (b) => drawDutyPatch(g, b, d.id), d.title, text,
        () => (this.sel === i ? this.accept() : (this.sel = i)), { selected: i === this.sel, disabled: !d.built, picW: 26 });
    });
  }
}

// ------------------------------------------------------------------------------ style

export class StyleScreen extends Menu {
  private sel: number;

  constructor(app: App) {
    super(app);
    this.sel = STYLES.indexOf(app.roster.style);
  }

  private pick(i: number) {
    this.sel = i;
    this.app.roster.style = STYLES[i];
    this.app.saveRoster();
  }

  protected key(code: string) {
    if (code === 'ArrowUp') this.pick((this.sel + 2) % 3);
    else if (code === 'ArrowDown') this.pick((this.sel + 1) % 3);
    else if (code === 'Enter' || code === 'Space' || code === 'Escape') this.app.summary();
  }

  protected draw(g: Gfx) {
    paperPage(g);
    button(g, this.hits, { x: 248, y: 2, w: 69, h: 12 }, 'CONTINUE', () => this.app.summary(), { style: 'green' });
    rule(g, 0, 16, W);
    g.text('WHAT STYLE OF MISSIONS WILL YOU FLY?', 10, 21, P.ink, 'bold');
    STYLES.forEach((st, i) => {
      const t = STYLE_TEXT[st];
      // tall enough for a title and three lines of text
      choiceRow(g, this.hits, { x: 2, y: 30 + i * 48, w: W - 4, h: 46 }, (b) => drawStyleTile(g, b, st), t.title, t.text,
        () => (this.sel === i ? this.app.summary() : this.pick(i)), { selected: i === this.sel, picW: 34 });
    });
    g.rich(`Your overall level of risk is {blue:${sentence(riskName(currentRisk(this.app)))}}.`, 40, 181, W - 50, P.ink, PAPER_COLORS);
  }
}

// ------------------------------------------------------------------------------ reality

export class RealityScreen extends Menu {
  private row = 0;
  private terrainAtStart: string;

  constructor(app: App) {
    super(app);
    this.terrainAtStart = app.ctx.settings.terrain;
  }

  /** Left column first, then the right; arrows go through them in this order. */
  private get groups(): { title: string; options: string[]; notes: string[]; sel: number; set: (i: number) => void }[] {
    const s = this.app.ctx.settings;
    const r = this.app.roster;
    const lines: EnemyLine[] = [1, 2, 3];
    const times: TimeOfDay[] = ['day', 'orders', 'night'];
    return [
      {
        title: 'FLYING', options: ['Realistic', 'Easy'], sel: s.realisticFlight ? 0 : 1, set: (i) => (s.realisticFlight = i === 0),
        notes: ['Real flight performance: weight, torque and settling with power. {blue:Score x1.2}.', 'Simplified flight: the helicopter goes where you point it.'],
      },
      {
        title: 'LANDING', options: ['Realistic', 'Easy'], sel: s.realisticLanding ? 0 : 1, set: (i) => (s.realisticLanding = i === 0),
        notes: ['Come down too hard or too fast and {red:you crash}. {blue:Score x1.1}.', 'Firm landings are forgiven.'],
      },
      {
        title: 'TERRAIN', options: ['Rugged', 'Classic'], sel: s.terrain === 'rugged' ? 0 : 1, set: (i) => { s.terrain = i === 0 ? 'rugged' : 'classic'; s.terrainChosen = true; },
        notes: ['Ridges and valleys to hide in, fading into haze.', 'Open country with pyramid hills, as in 1989.'],
      },
      {
        title: 'WEATHER', options: ['Always clear', 'Real'], sel: s.weather === 'clear' ? 0 : 1, set: (i) => (s.weather = i === 0 ? 'clear' : 'real'),
        notes: ['Clear skies and light winds on every mission.', 'Haze, mist or gusty winds, changing by the day. Mist hides you, and hides them.'],
      },
      {
        title: 'ENEMY QUALITY', options: ['1st Line', '2nd Line', '3rd Line'], sel: lines.indexOf(r.line), set: (i) => (r.line = lines[i]),
        notes: ['Elite crews: sharp eyes, quick to fire. {blue:Score x1.3}.', 'Regular crews. {blue:Score x1.15}.', 'Reservists: slow to spot you, poor shots.'],
      },
      {
        title: 'TIME OF DAY', options: ['Day only', 'As ordered', 'Night only'], sel: times.indexOf(s.timeOfDay), set: (i) => (s.timeOfDay = times[i]),
        notes: [
          'Every mission flies by day.',
          'The orders decide: about one mission in three flies at night.',
          'Every mission flies at night. The sight sees in infrared and {blue:their eyes reach less far}. {blue:Score x1.2}.',
        ],
      },
      {
        title: 'ENEMY REACTIONS', options: ['Smoke & scatter', 'None'], sel: s.enemyReactions ? 0 : 1, set: (i) => (s.enemyReactions = i === 0),
        notes: [
          'Hit, armour {red:may pop smoke} to blind you, the rest {red:scatter}, guns {red:search your way}. Spotted: {red:shells, then a Hind}.',
          'Targets stay where they are and never hide in smoke.',
        ],
      },
    ];
  }

  private set(group: number, i: number) {
    this.row = group;
    this.groups[group].set(i);
    saveSettings(this.app.ctx.settings);
    this.app.saveRoster();
  }

  private done() {
    if (this.app.ctx.settings.terrain !== this.terrainAtStart) this.app.rebuildWorld();
    this.app.summary();
  }

  protected key(code: string) {
    const gs = this.groups;
    const dir = code === 'ArrowLeft' ? -1 : code === 'ArrowRight' ? 1 : 0;
    if (code === 'ArrowUp') this.row = (this.row + gs.length - 1) % gs.length;
    else if (code === 'ArrowDown') this.row = (this.row + 1) % gs.length;
    else if (dir) {
      const gr = gs[this.row];
      this.set(this.row, (gr.sel + dir + gr.options.length) % gr.options.length);
    } else if (code === 'Enter' || code === 'Space' || code === 'Escape') this.done();
  }

  protected draw(g: Gfx) {
    paperPage(g);
    button(g, this.hits, { x: 248, y: 2, w: 69, h: 12 }, 'CONTINUE', () => this.done(), { style: 'green' });
    rule(g, 0, 16, W);
    g.text('SELECT REALITY LEVELS:', 10, 21, P.ink, 'bold');
    const gs = this.groups;
    const col = [{ x: 10, y: 33 }, { x: 166, y: 33 }];
    gs.forEach((gr, gi) => {
      const c = col[gi < 4 ? 0 : 1];
      g.text(gr.title, c.x, c.y, gi === this.row ? P.blue : P.text, 'bold');
      if (gi === this.row) g.text('<>', c.x + 144, c.y, P.blue, 'bold', 'right');
      c.y += 9;
      c.y += radioStack(g, this.hits, c.x + 4, c.y, 140, gr.options, gr.sel, (i) => this.set(gi, i)) + 4;
    });
    // what the highlighted choice means, across the foot of the page
    const gr = gs[this.row];
    const box = { x: 8, y: Math.max(col[0].y, col[1].y) - 1, w: W - 16, h: 0 };
    box.h = 189 - box.y;
    g.rect(box.x, box.y, box.w, box.h, P.ink);
    g.rect(box.x + 1, box.y + 1, box.w - 2, box.h - 2, '#f4f0e4');
    g.rich(`{blue:${gr.options[gr.sel].toUpperCase()}:} ${gr.notes[gr.sel]}`, box.x + 4, box.y + 3, box.w - 12, P.text, PAPER_COLORS);
    g.rich(`Overall risk - {blue:${sentence(riskName(currentRisk(this.app)))}}`, 90, 191, W, P.ink, PAPER_COLORS);
  }
}

// ------------------------------------------------------------------------------ debrief

export class DebriefScreen extends Menu {
  private score: Score;
  private change: CareerChange = { promoted: false, medals: [], reprimand: false, tour: 0 };
  /** How the front moved (not in training or an aborted flight): the straight line, or the zones. */
  private moved: FrontMove | null = null;
  /** The company after this flight, for the narrative (companyScreens.ts). */
  private companyNews = '';
  private settled: { zones: Settlement; strength: number; change: number; theater: NeighbourChange[] } | null = null;
  /** Bridges dropped in the flight, and HQ's word on them (PLAN.md 24.2). */
  private bridgeNews: string[] = [];

  constructor(app: App, private r: FlightReport) {
    super(app);
    this.score = scoreMission({ ...r, risk: app.risk });
    const p = app.pilot;
    if (!p) return;
    const scored = !r.training && r.ending !== 'abort';
    if (scored) {
      recordMission(p, this.score.total, r.kills.length);
      if (this.score.total > 0) recordTop(app.roster, { rank: p.rank, name: p.name, points: this.score.total, medals: '' });
    }
    const lost = scored && r.status !== 'active';
    this.change = applyCareer(p, {
      points: this.score.total, primary: r.primary, secondary: r.secondary, training: r.training, aborted: r.ending === 'abort',
      wounded: scored && r.wounded, lost, region: scored ? regionFor(app.ctx.settings) : undefined,
    });
    if (lost) p.status = r.status;
    const front = app.front;
    const war = app.war;
    // breaking the enemy line in a region: an Air Medal, and the war moves on to a new sector there
    // (the map is built when the war turn has played: App.ensureWorld); not over a co-op lead's sector
    const ownSector = app.onOwnSector;
    const airMedal = () => {
      p.medals.am = (p.medals.am ?? 0) + 1;
      this.change.medals.splice(this.change.medals.indexOf('ph') >= 0 ? this.change.medals.indexOf('ph') : this.change.medals.length, 0, 'am');
      if (front && ownSector) front.sector = (front.sector ?? 0) + 1;
    };
    if (scored && front && war) {
      // the zones (war.ts): kills and losses where they happened, then the borders settle
      const world = app.ctx.world;
      const m = app.mission;
      const s0 = wearDown(front, { destroyed: r.destroyed, losses: r.losses });
      // the enemy's groups as the flight left them (orbat.ts); a co-op wingman flew the lead's
      const own = app.coop?.role !== 'guest';
      if (own && r.orbat) war.orbat = structuredClone(r.orbat);
      // bridges dropped in the flight (PLAN.md 24.2): down in the war from now on
      const before = bridgeStates(world, war);
      // the enemy's sappers' work is not yours (PLAN.md 24.5): the debrief says it on its own
      const dropped = droppedIn(world, before).filter((i) => !r.sapped?.includes(i));
      war.bridges = bridgesAfter(world, before);
      // the flight's dud fields (39.3): in the war from now on, the turn they fell in; a co-op wingman's are the lead's
      if (own && r.duds?.length) war.duds = [...(war.duds ?? []), ...dudsForWar(r.duds, war.turn ?? 0)];
      this.bridgeNews = droppedNews(world, dropped, war.plan, war.bridges);
      const zones = settleWar(world, war, {
        kills: r.killsAt, losses: r.lossesAt, strength: frontStrength(front), dugIn: r.dugIn, mines: r.mines, troops: r.troops, line: app.roster.line, easy: !app.ctx.settings.realisticFlight, unflown: app.unflown, flanks: world.war?.flanks,
        // a bridge dropped is its own blow (24.3): no strength off the zone it stands in
        objectives: m ? [{ x: m.primary.x, z: m.primary.z, done: r.primary, primary: true, ...(m.bridge != null ? { bridge: true } : {}) }, { x: m.secondary.x, z: m.secondary.z, done: r.secondary, primary: false }] : [],
      });
      // fresh formations add to the enemy's overall strength too
      if (zones.wave.strength) front.strength = Math.min(MAX_STRENGTH, frontStrength(front) + zones.wave.strength * WAVE_FRONT);
      // the brigades either side fight their own war turn (theater.ts); not over a co-op lead's sector.
      // A flank mission (21.4) flown and hit helps the brigade on that side; one not flown costs it
      let theater: NeighbourChange[] = [];
      if (own && ownSector) {
        theater = theaterTurn(world, front, {
          ...zones, flown: app.flankFlown ? { side: app.flankFlown, hit: r.primary } : null,
          unflown: app.unflown.filter((u) => u.kind === 'flank').map((u) => u.zone),
        }, app.roster.line, rng((m?.seed ?? 1) * 53 + 11));
      }
      app.unflown = [];
      app.flankFlown = null;
      if (zones.won) {
        front.won++;
        front.strength = START_STRENGTH;
        airMedal();
      }
      // the sector given up: the war moves on to new ground, with no medal, and the tour under way is lost
      if (zones.regionLost) {
        front.strength = START_STRENGTH;
        if (ownSector) front.sector = (front.sector ?? 0) + 1;
        p.sectorsLost = (p.sectorsLost ?? 0) + 1;
        const region = regionFor(app.ctx.settings);
        const done = p.tours?.[region];
        if (p.tours && done) p.tours[region] = done - (done % TOUR);
      }
      front.km = warKm(world, war);
      // the enemy learns how you fight (learn.ts), and its groups follow the war till the next mission
      if (own && r.style) war.habits = learn(war.habits, r.style);
      // the sector's Hokum: known once met, and none come after it is shot down (hokum.ts)
      if (r.hokum) war.hokum = { known: true, downTurn: r.hokum === 'down' ? war.turn ?? 0 : war.hokum?.downTurn };
      applyWar(world, war);
      markFlanks(world, front);
      evolveOrbat(world, war, frontStrength(front), rng((m?.seed ?? 1) * 31 + 7));
      // what the flight cost the company: aircraft, crews, the depot (company.ts)
      this.companyNews = chargeCompany(app, r);
      this.settled = { zones, strength: frontStrength(front), change: zones.won ? 0 : frontStrength(front) - s0, theater };
    } else if (scored && front) {
      this.moved = moveFront(front, app.ctx.world, r.primary, r.secondary, { destroyed: r.destroyed, losses: r.losses });
      if (this.moved.broke) airMedal();
    }
    // the board shows the decorations the pilot holds after this mission
    const top = app.roster.top.find((t) => t.name === p.name && t.points === this.score.total && t.medals === '');
    if (top) Object.assign(top, { rank: p.rank, medals: medalLine(p.medals) });
    app.saveRoster();
  }

  private next() {
    const medals = this.change.medals;
    const after = () => this.app.go(medals.length ? new CeremonyScreen(this.app, medals, this.r.training) : new RecordScreen(this.app));
    // the war turn plays out on the war map first
    if (this.settled) this.app.go(new WarScreen(this.app, this.settled.zones, after, this.settled.theater));
    else after();
  }

  protected key(code: string) {
    if (code === 'Enter' || code === 'Space' || code === 'Escape') this.next();
    else if (code === 'KeyM') this.replay();
  }

  /** The replay map; ESC there comes back here. */
  private replay() {
    if (this.r.log.track.length) this.app.go(new ReplayScreen(this.app, this.r, this));
  }

  private narrative(): string {
    const r = this.r;
    const verdict = r.ending === 'abort' ? '{red:aborted}'
      : r.primary && r.secondary ? '{green:an outstanding success}'
      : r.primary || r.secondary ? '{blue:a partial success}' : '{red:a failure}';
    const obj = (done: boolean) => (done ? '{green:destroyed}' : '{red:not achieved}');
    const n = r.kills.length;
    const losses = n === 0 ? '{red:no} casualties' : n < 4 ? '{blue:light} casualties' : n < 9 ? '{blue:moderate} casualties' : '{green:heavy} casualties';
    const end = r.ending === 'crash' ? ' {red:You did not bring the aircraft back.}'
      : r.ending === 'field' ? ' You set down {blue:away from a friendly base}.' : '';
    const own = r.friendlyKills > 0 ? ` {red:${r.friendlyKills} of our own units were destroyed.}` : '';
    const fate = r.training || r.ending === 'abort' ? ''
      : r.status === 'kia' ? ' {red:You were killed in action.}'
      : r.status === 'mia' ? ' {red:You were taken prisoner and are listed missing in action.}'
      : r.wounded ? ' {red:You were wounded.}' : '';
    const t = this.change.tour;
    const tour = t ? ` This completes your {green:${ORDINAL[t - 1] ?? `${t}th`} tour} in ${REGIONS[regionFor(this.app.ctx.settings)].place}.` : '';
    const st = this.settled;
    const front = this.moved ? ' ' + moveNews(this.moved).join(' ')
      : st ? ' ' + [...this.bridgeNews, ...(r.troopNews ? [r.troopNews] : []), ...warNews(st.zones), ...(st.zones.won ? [] : [strengthNews(st.strength, st.change)])].join(' ') : '';
    const company = this.companyNews ? ` ${this.companyNews}` : '';
    return `Your mission was ${verdict}: the primary objective was ${obj(r.primary)}, the secondary objective was ${obj(r.secondary)}, other enemies took ${losses}.${end}${own}${fate}${tour}${front}${company}`;
  }

  protected draw(g: Gfx) {
    const p = this.app.pilot;
    const s = this.score;
    const r = this.r;
    paperPage(g);
    g.text('DEBRIEFING OF', 10, 6, P.ink, 'bold');
    if (p) g.text(`${RANKS[p.rank]} ${p.name}`, 108, 6, P.blue, 'bold');
    g.text('MISSION:', 10, 15, P.ink, 'bold');
    g.text(`${this.app.mission?.orderNo ?? ''}  ${clockTime(r.elapsed)}`, 72, 15, P.text, 'bold');
    // the sector flown (still the world built: after a region won the new map comes later); none in training
    if (!r.training) g.text(`SECTOR ${(this.app.ctx.world.sector ?? 0) + 1}`, W - 10, 15, P.blue, 'bold', 'right');
    // a busy war turn makes a long story: in the small type it leaves room for the score
    const story = this.narrative();
    const tall = wrapRich(parseRich(story, P.text, PAPER_COLORS), W - 20, 'body').length * lineHeight('body') > 125;
    let y = 27 + g.rich(story, 10, 27, W - 20, P.text, PAPER_COLORS, tall ? 'small' : 'body');
    y += 4;
    if (r.training) {
      g.text('Training flight: not scored', 10, y, P.blue, 'body');
    } else {
      g.rich(`Mission Score: {blue:${num(s.total)}}   Total Score: {blue:${num(p?.score ?? 0)}}`, 10, y, W, P.ink, PAPER_COLORS, 'bold');
      y += 9;
      const tally = (list: UnitKind[]) => {
        const kinds = new Map<UnitKind, number>();
        for (const k of list) kinds.set(k, (kinds.get(k) ?? 0) + 1);
        return [...kinds].map(([k, c]) => `${c} ${unitName(k)}`).join(', ');
      };
      const wing = r.wingKills.length ? `${WING_CALLSIGN} AT HALF: ${tally(r.wingKills)}` : '';
      const guns = r.artyKills?.length ? `REDLEG AT HALF: ${tally(r.artyKills)}` : '';
      const stopped = r.disabled?.length ? `DISABLED AT HALF: ${tally(r.disabled)}` : '';
      const killed = [tally(r.kills), wing, guns, stopped].filter(Boolean).join('; ');
      const help = s.help ? ` INCL HELP -${num(s.help)}` : '';
      g.text(`OBJ ${num(s.objectives)} + TGT ${num(s.targets)}${help}  X RISK ${this.app.risk.toFixed(2)}  X TIME ${s.timeFactor.toFixed(2)}  X ${s.survival.toFixed(1)}`, 10, y, P.text, 'small');
      if (killed) g.text(killed.length > 76 ? killed.slice(0, 74) + '..' : killed, 10, y + 7, P.text, 'small');
    }
    y += 18;
    const c = this.change;
    if (p && c.promoted) {
      drawInsignia(g, { x: 34, y: y + 1, w: 32, h: 20 }, p.rank);
      g.rich(`Congratulations, you have been promoted to {red:${RANK_TITLES[p.rank]}}.`, 84, y, W - 94, P.ink, PAPER_COLORS);
      y += 30;
    } else if (c.reprimand) {
      g.rich('{red:A reprimand goes on your record.} Reprimands slow promotion.', 10, y, W - 20, P.text, PAPER_COLORS);
      y += 22;
    }
    if (c.medals.length && 184 - (y + 9) < 36) {
      // no room for the case above the buttons: the ribbons in a row beside the heading
      // (the ceremony that follows shows each medal in full)
      const ly = Math.min(y, 175);
      const title = c.medals.length > 1 ? 'MEDALS AWARDED:' : 'MEDAL AWARDED:';
      g.text(title, 10, ly, P.blue, 'bold');
      const rx = 10 + textWidth(title, 'bold') + 8;
      c.medals.forEach((m, i) => {
        g.rect(rx + i * 22 + 1, ly + 1, 18, 7, '#606068');
        drawRibbon(g, { x: rx + i * 22, y: ly, w: 18, h: 7 }, m);
      });
    } else if (c.medals.length) {
      g.text(c.medals.length > 1 ? 'MEDALS AWARDED:' : 'MEDAL AWARDED:', W / 2, y, P.blue, 'bold', 'center');
      const by = y + 9, bh = 184 - by;
      g.rect(14, by + 2, W - 26, bh, '#606068');
      g.rect(12, by, W - 26, bh, P.ink);
      // side by side, centred
      const gap = 48, x0 = W / 2 - 14 - ((c.medals.length - 1) * gap) / 2;
      c.medals.forEach((m, i) => drawMedal(g, { x: x0 + i * gap, y: by + 3, w: 28, h: bh - 6 }, m));
    }
    if (r.log.track.length) button(g, this.hits, { x: 152, y: 186, w: 80, h: 12 }, 'MAP (M)', () => this.replay(), { style: 'grey' });
    button(g, this.hits, { x: 236, y: 186, w: 80, h: 12 }, 'CONTINUE', () => this.next(), { style: 'cyan' });
  }
}

// ------------------------------------------------------------------------------ ceremony

/** Our own scene: the decoration in its open case on the table, the flag behind it. */
function drawCeremonyScene(g: Gfx, medal: Medal) {
  const h = CEREMONY_HEIGHT;
  const painting = artImage(CEREMONY_IMAGE);
  if (painting) g.ctx.drawImage(painting, 0, 0, W, h);
  else drawCeremonyBackdrop(g, h);
  drawMedal(g, CEREMONY_MEDAL, medal);
  drawRibbon(g, CEREMONY_RIBBON, medal); // the ribbon bar in the tray
  if (SHOW_TEMPLATE) {
    g.frame(CEREMONY_MEDAL.x, CEREMONY_MEDAL.y, CEREMONY_MEDAL.w, CEREMONY_MEDAL.h, '#ff00ff', 0.6);
    g.frame(CEREMONY_RIBBON.x, CEREMONY_RIBBON.y, CEREMONY_RIBBON.w, CEREMONY_RIBBON.h, '#ff00ff', 0.6);
    g.frame(0, 0, W, h, '#ff00ff', 0.6);
  }
}

/** The code-drawn room: wall, flag, table, the open case and the citation folder. */
function drawCeremonyBackdrop(g: Gfx, h: number) {
  // wall and flag
  g.rect(0, 0, W, h, '#2a3450');
  for (let i = 0; i < 13; i++) g.rect(40, 6 + i * 6, 140, 6, i % 2 ? '#f0f0f0' : '#c82028');
  g.rect(40, 6, 60, 42, '#1c2c7c');
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) g.rect(45 + c * 9 + (r % 2) * 4, 10 + r * 8, 2, 2, '#ffffff');
  g.rect(36, 2, 3, 100, '#c8a040'); // pole
  g.circle(37.5, 2, 3, '#e8c060');
  // shadow over the flag's right edge
  g.ctx.globalAlpha = 0.25;
  g.rect(150, 6, 30, 78, '#000000');
  g.ctx.globalAlpha = 1;
  // table
  g.poly([[0, 96], [W, 84], [W, h], [0, h]], '#5a3418');
  g.poly([[0, 96], [W, 84], [W, 88], [0, 100]], '#7a4a24');
  // open case: lid up, velvet bed
  g.poly([[178, 20], [282, 14], [286, 60], [176, 66]], '#1a1a20');
  g.poly([[182, 24], [278, 19], [281, 56], [180, 61]], '#20306a');
  g.poly([[170, 70], [292, 62], [300, 96], [166, 104]], '#1a1a20');
  g.poly([[176, 72], [288, 65], [294, 92], [172, 99]], '#2a3a80');
  // citation folder
  g.poly([[70, 98], [140, 94], [146, 112], [72, 116]], '#e8e0c8');
  g.rect(84, 101, 44, 1, '#a09070');
  g.rect(86, 105, 36, 1, '#a09070');
}

export class CeremonyScreen extends Menu {
  /** The first medal is presented here; the rest follow, one scene each. */
  constructor(app: App, private medals: Medal[], private training: boolean) {
    super(app);
  }

  private get medal(): Medal {
    return this.medals[0];
  }

  private next() {
    const rest = this.medals.slice(1);
    this.app.go(rest.length ? new CeremonyScreen(this.app, rest, this.training) : new RecordScreen(this.app));
  }

  protected key(code: string) {
    if (code === 'Enter' || code === 'Space' || code === 'Escape') this.next();
  }

  protected draw(g: Gfx) {
    g.rect(0, 0, W, H, '#000000');
    drawCeremonyScene(g, this.medal);
    const p = this.app.pilot;
    const name = p ? p.name : 'PILOT';
    const status = p?.status ?? 'active';
    const head = status === 'kia' ? `In memory of ${name}.` : status === 'mia' ? `For ${name}, missing in action.` : `Congratulations, ${name}.`;
    g.text(head, 10, 126, '#ffffff', 'body');
    const why = this.training ? 'Your performance in training was superior.'
      : CAMPAIGN_REGION[this.medal] ? `For a tour of duty in ${REGIONS[CAMPAIGN_REGION[this.medal]!].place},`
      : this.medal === 'am' ? 'For meritorious achievement while in aerial flight,'
      : this.medal === 'ph' ? (status === 'kia' ? 'For wounds received in action that proved fatal,' : 'For wounds received in action against an armed enemy,')
      : this.medal === 'acm' ? 'For meritorious service in action against the enemy,'
      : 'For gallantry in action against an armed enemy,';
    const end = this.training ? ` You receive the ${MEDALS[this.medal].name.toLowerCase().replace(/(^|\s)\S/g, (t) => t.toUpperCase())}.`
      : status === 'kia' ? ` the ${MEDALS[this.medal].name.toLowerCase().replace(/(^|\s)\S/g, (t) => t.toUpperCase())} is awarded posthumously.`
      : ` you are awarded the ${MEDALS[this.medal].name.toLowerCase().replace(/(^|\s)\S/g, (t) => t.toUpperCase())}.`;
    g.rich(why + end, 10, 142, W - 20, '#ffffff');
    button(g, this.hits, { x: 236, y: 186, w: 80, h: 12 }, 'CONTINUE', () => this.next(), { style: 'orange' });
  }
}

// ------------------------------------------------------------------------------ service record

export class RecordScreen extends Menu {
  private confirmClear = false;

  /** A pilot who did not come back has no next mission: back to the roster to pick another. */
  private next() {
    const p = this.app.pilot;
    if (p && p.status !== 'active') this.app.rosterScreen();
    else this.app.go(new NextScreen(this.app));
  }

  protected key(code: string) {
    if (code === 'Enter' || code === 'Space') this.next();
    else if (code === 'Escape') this.app.title();
  }

  protected draw(g: Gfx) {
    const app = this.app;
    paperPage(g);
    // board of the two best missions, in a double rounded frame
    g.frame(14, 3, W - 28, 15, P.text);
    g.frame(16, 5, W - 32, 11, P.text);
    g.text('BEST MISSIONS FLOWN', W / 2, 7, '#8020a0', 'bold', 'center');
    app.roster.top.forEach((t, i) => {
      const y = 24 + i * 19;
      g.text(`${RANKS[t.rank] === 'LT COLONEL' ? 'LTC' : RANKS[t.rank]} ${t.name}`, 14, y, P.blue, 'bold');
      g.text(`${num(t.points)} PTS.`, W - 14, y, P.blue, 'bold', 'right');
      if (t.medals) g.text(t.medals, 30, y + 9, P.text, 'bold');
    });
    rule(g, 0, 63, W);
    g.text('YOUR CURRENT SERVICE RECORD', W / 2, 68, P.ink, 'bold', 'center');
    const p = app.pilot;
    if (p) {
      g.text(`${RANKS[p.rank]} ${p.name}`, 14, 80, P.blue, 'bold');
      if (p.status !== 'active') g.text(p.status === 'kia' ? 'KILLED IN ACTION' : 'MISSING IN ACTION', W - 14, 89, P.red, 'small', 'right');
      g.text(`${num(p.score)} PTS.`, W - 14, 80, P.blue, 'bold', 'right');
      const tours = Object.values(p.tours ?? {}).reduce((a, n) => a + Math.floor((n ?? 0) / TOUR), 0);
      g.text(`MISSIONS ${p.missions}   KILLS ${p.kills}   TOURS ${tours}   REPRIMANDS ${p.reprimands}${p.sectorsLost ? `   SECTORS LOST ${p.sectorsLost}` : ''}`, 14, 89, P.text, 'small');
      // the medal case
      g.rect(14, 99, W - 24, 82, '#707078');
      g.rect(12, 97, W - 24, 82, P.ink);
      g.rect(20, 104, 28, 20, '#c8c8d0');
      drawInsignia(g, { x: 23, y: 107, w: 22, h: 14 }, p.rank);
      let x = 60;
      for (const m of MEDAL_ORDER) {
        const n = p.medals[m] ?? 0;
        if (!n || x > W - 40) continue;
        drawMedal(g, { x, y: 101, w: 24, h: 66 }, m);
        if (n > 1) g.text(`X${n}`, x + 12, 170, '#ffffff', 'small', 'center');
        x += 32;
      }
      // ribbon rack under the insignia
      MEDAL_ORDER.filter((m) => p.medals[m]).slice(0, 6).forEach((m, i) => drawRibbon(g, { x: 20 + (i % 3) * 10, y: 130 + Math.floor(i / 3) * 5, w: 9, h: 4 }, m));
      if (!MEDAL_ORDER.some((m) => p.medals[m])) g.text('NO DECORATIONS YET', 170, 134, '#808088', 'bold', 'center');
    }
    if (this.confirmClear) {
      button(g, this.hits, { x: 4, y: 186, w: 130, h: 12 }, 'YES, CLEAR THEM', () => {
        app.roster.top = [];
        app.saveRoster();
        this.confirmClear = false;
      }, { style: 'red' });
    } else button(g, this.hits, { x: 4, y: 186, w: 130, h: 12 }, 'CLEAR TOP SCORES', () => (this.confirmClear = true), { style: 'green' });
    button(g, this.hits, { x: 140, y: 186, w: 76, h: 12 }, 'END GAME', () => app.title(), { style: 'yellow' });
    button(g, this.hits, { x: 224, y: 186, w: 92, h: 12 }, 'CONTINUE', () => this.next(), { style: 'cyan' });
  }
}

// ------------------------------------------------------------------------------ next

export class NextScreen extends Menu {
  private sel = 0;

  private choose(i: number) {
    const app = this.app;
    if (i === 0) app.newMission();
    else if (i === 1) app.go(new StyleScreen(app));
    else if (i === 2) app.go(new DutyScreen(app));
    else app.rosterScreen();
  }

  protected key(code: string) {
    if (code === 'ArrowUp') this.sel = (this.sel + 3) % 4;
    else if (code === 'ArrowDown') this.sel = (this.sel + 1) % 4;
    else if (code === 'Enter' || code === 'Space') this.choose(this.sel);
    else if (/^Digit[1-4]$/.test(code)) this.choose(Number(code.slice(5)) - 1);
    else if (code === 'Escape') this.app.rosterScreen();
  }

  protected draw(g: Gfx) {
    const app = this.app;
    const p = app.pilot;
    paperPage(g);
    if (p) g.text(`${RANKS[p.rank]} ${p.name}`, 12, 8, P.ink, 'bold');
    g.text('WHAT NEXT?', 12, 22, P.ink, 'bold');
    const duty = DUTIES.find((d) => d.id === currentDuty(app))!;
    const style = STYLE_TEXT[app.roster.style].title.replace(' Missions', '').replace(' Duty', '');
    const rows: [Parameters<typeof drawIcon>[2], string, string][] = [
      ['fly', 'Fly again', `Another {blue:${style}} mission in {blue:${duty.place}}.`],
      ['style', 'Change your style', `Pick another style of mission, but stay in {blue:${duty.place}}.`],
      ['transfer', 'Transfer', 'Move to a new unit in a different part of the world.'],
      ['leave', 'Extended R&R', 'Let some other pilot take the risks for a while.'],
    ];
    rows.forEach(([icon, title, text], i) => {
      choiceRow(g, this.hits, { x: 4, y: 34 + i * 41, w: W - 8, h: 39 }, (b) => drawIcon(g, b, icon), `${i + 1}  ${title}`, text,
        () => this.choose(i), { selected: i === this.sel, picW: 44 });
    });
  }
}
