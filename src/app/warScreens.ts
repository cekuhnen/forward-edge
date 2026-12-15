// The war's two pages (PLAN.md 17.5): before a mission HQ offers three on the war map and the
// pilot chooses; after the debrief the war turn plays out on it, under half a minute, any key
// to the end.

import { shortName, type Offer, type OfferKind } from '../sim/offers';
import type { UnitGroup } from '../sim/units';
import { warTag, zoneLayout, type Elsewhere, type Move, type Settlement, type War, type WarPlan, type ZoneLayout, type ZoneState } from '../sim/war';
import { parseRich, textWidth, wrapRich } from '../ui/font';
import { Gfx, H, W } from '../ui/gfx';
import { PAPER, PAPER_COLORS, paperBar, paperPage } from '../ui/theme';
import { toScreen } from '../ui/mapdraw';
import { drawWarMap, markAt, warView, type WarArrow } from '../ui/warmap';
import { button, buttonWidth } from '../ui/widgets';
import { frontStrength } from '../sim/front';
import { ensureTheater, flanksOf, neighbourChance, sideOf, theaterNews, type Flanks, type NeighbourChange } from '../sim/theater';
import { drawTheater, theaterColumns } from '../ui/theatermap';
import type { App, Screen } from './app';
import { Menu } from './menu';
import { OFFER_PICK_NONE, OFFER_PICKS, offerPick, offerPickOrder, type OfferPickCode } from './offerPicks';
import { theaterLines, theaterPickOrder } from './theaterPicks';

const P = PAPER;

const FLANK_WORD = { west: 'LEFT', east: 'RIGHT' } as const;

/** The intel on next turn's plans: where the enemy masses, what HQ means to take; and an open flank (21.4). */
function planLines(layout: ZoneLayout, plan: WarPlan, flanks?: Flanks): string[] {
  const out: string[] = [];
  for (const side of ['west', 'east'] as const) {
    const f = flanks?.[side];
    if (f?.state === 'open') out.push(`{red:${FLANK_WORD[side]} FLANK OPEN: ${f.name} ${Math.abs(f.gap)} KM BEHIND}`);
  }
  const name = (i: number) => shortName(layout.zones[i].name);
  for (const t of [plan.enemy, plan.second]) if (t) out.push(t.from === t.to ? `{red:ENEMY MASSING IN ${name(t.to)}}` : `{red:ENEMY MASSING NEAR ${name(t.to)}}`);
  if (plan.ours) out.push(`{blue:HQ PLANS TO TAKE ${name(plan.ours.to)}}`);
  return out;
}

/** Next turn's plans as dashed arrows. */
function planArrows(plan: WarPlan | undefined): WarArrow[] {
  const out: WarArrow[] = [];
  for (const t of [plan?.enemy, plan?.second]) if (t) out.push({ ...t, side: 'enemy', planned: true });
  if (plan?.ours) out.push({ ...plan.ours, side: 'us', planned: true });
  return out;
}

// ------------------------------------------------------------------------------ choice

/** A mission's seed, its groups and the missions offered for it (offers.ts). */
export interface Choice {
  seed: number;
  groups: UnitGroup[];
  offers: Offer[];
}

const KIND_NAME: Record<OfferKind, string> = { attack: 'OUR ATTACK', spoil: 'SPOIL THEIR ATTACK', deep: 'BEHIND THE LINE', strike: 'AT THE FRONT', flank: 'OUR FLANK' };

/** Seconds within which a target pick pressed again steps on to the next offer. */
const PICK_AGAIN = 3;

export class ChoiceScreen extends Menu {
  private pick = 0;
  /** The last target pick (offerPicks.ts) and when; a note while one finds nothing. */
  private pickRun: { code: OfferPickCode; at: number } | null = null;
  private note: { text: string; at: number } | null = null;

  constructor(app: App, private c: Choice, private war: War) {
    super(app);
  }

  private fly() {
    this.app.unflown = this.c.offers.filter((_, i) => i !== this.pick).map((o) => ({ kind: o.kind, zone: o.zone }));
    const chosen = this.c.offers[this.pick];
    this.app.flankFlown = chosen.kind === 'flank' ? sideOf(chosen.x) : null;
    this.app.orders(this.c.seed, this.c.groups, this.c.offers[this.pick].aim);
  }

  /** A target pick: the offer it lands on is chosen. */
  private pickOffer(code: OfferPickCode) {
    const again = this.pickRun?.code === code && this.clock - this.pickRun.at < PICK_AGAIN;
    this.pickRun = { code, at: this.clock };
    const order = offerPickOrder(code, this.c.offers, zoneLayout(this.app.ctx.world), this.war.zones, this.war.plan);
    const i = offerPick(order, this.pick, again);
    if (i === null) this.note = { text: OFFER_PICK_NONE[code] ?? '', at: this.clock };
    else [this.pick, this.note] = [i, null];
  }

  protected key(code: string) {
    const n = this.c.offers.length;
    const p = OFFER_PICKS.find((p) => p.code === code);
    if (p) this.pickOffer(p.code);
    else if (code === 'Escape') this.app.summary();
    else if (code === 'Enter' || code === 'Space') this.fly();
    else if (code === 'KeyT') openTheater(this.app, this);
    else if (/^(Digit|Numpad)[1-3]$/.test(code)) {
      const i = Number(code.slice(-1)) - 1;
      if (i < n) this.pick = i;
    } else if (code === 'ArrowUp' || code === 'ArrowLeft') this.pick = (this.pick + n - 1) % n;
    else if (code === 'ArrowDown' || code === 'ArrowRight' || code === 'Tab') this.pick = (this.pick + 1) % n;
  }

  protected draw(g: Gfx) {
    const world = this.app.ctx.world;
    const layout = zoneLayout(world);
    const offers = this.c.offers;
    const chosen = offers[this.pick];
    paperPage(g);
    paperBar(g, 16);
    button(g, this.hits, { x: 3, y: 2, w: 44, h: 12 }, 'BACK', () => this.app.summary(), { style: 'grey' });
    g.text('CHOOSE THE MISSION', 104, 5, P.ink, 'bold');
    button(g, this.hits, { x: 248, y: 2, w: 69, h: 12 }, 'CONTINUE', () => this.fly(), { style: 'green' });

    const v = warView(6, 21, 162);
    const zones = new Set<number>([...offers.map((o) => o.zone)]);
    const plan = this.war.plan;
    if (plan?.enemy) zones.add(plan.enemy.to);
    if (plan?.second) zones.add(plan.second.to);
    drawWarMap(g, world, v, layout, this.war.zones, {
      clock: this.clock, arrows: planArrows(plan), names: [...zones], ring: chosen.zone,
      marks: offers.map((o, i) => ({ label: String(i + 1), x: o.x, z: o.z, on: i === this.pick })),
    });
    // a click on a mark chooses it
    offers.forEach((o, i) => {
      const [px, py] = toScreen(v, o.x, o.z).map(Math.round);
      const [mx, my] = markAt(v, layout, px, py);
      this.hits.add({ x: mx - 5, y: my - 5, w: 11, h: 11 }, () => (this.pick = i));
    });

    // under the map: the intel, and how the war stands
    let y = v.y + v.h + 5;
    for (const line of planLines(layout, plan ?? { enemy: null, ours: null }, world.war?.flanks).slice(0, 4)) {
      g.rich(line, 6, y, 154, P.text, PAPER_COLORS, 'small');
      y += 8;
    }
    const tag = warTag(this.war);
    g.text(tag, 6, y, P.text, 'small');
    // the theater just after it
    const bw = buttonWidth('T THEATER', 'small', 4);
    if (this.app.front) button(g, this.hits, { x: 6 + textWidth(tag, 'small') + 6, y: y - 2, w: bw, h: 10 }, 'T THEATER', () => openTheater(this.app, this), { style: 'grey', font: 'small' });

    // the missions, one card each
    const x = 174, w = W - x - 4;
    let cy = 21;
    // (coloured words draw a little wider than wrapping counts: a margin)
    const tw = w - 24;
    const sizes = offers.map((o) => ({
      titleH: g.rich(o.title, 0, -100, tw, P.ink, PAPER_COLORS, 'bold'),
      stakeH: g.rich(o.stake, 0, -100, tw, P.ink, PAPER_COLORS, 'small', 7),
    }));
    // the stake starts at 15 + titleH, with a few pixels under it before the edge; when
    // three long cards would run into the key line, only the chosen one keeps its stake
    const full = sizes.reduce((a, s) => a + 15 + s.titleH + s.stakeH + 4 + 3, 0);
    // (and above the key line, the row of target picks)
    const tight = full > H - 24 - cy;
    offers.forEach((o, i) => {
      const on = i === this.pick;
      const { titleH, stakeH } = sizes[i];
      const stake = on || !tight;
      const h = 15 + titleH + (stake ? stakeH + 4 : 1);
      const box = { x, y: cy, w, h };
      g.rect(box.x, box.y, box.w, box.h, on ? '#e8ecff' : P.bg);
      g.frame(box.x, box.y, box.w, box.h, on ? P.blue : '#c0c0c0', on ? 1.5 : 1);
      g.rect(x + 3, cy + 3, 9, 9, on ? P.blue : '#a0a0a0');
      g.text(String(i + 1), x + 8, cy + 5, P.bg, 'small', 'center');
      g.text(KIND_NAME[o.kind], x + 16, cy + 5, on ? P.blue : P.text, 'small');
      g.rich(o.title, x + 16, cy + 13, tw, on ? P.ink : P.text, PAPER_COLORS, 'bold');
      if (stake) g.rich(o.stake, x + 16, cy + 15 + titleH, tw, P.text, PAPER_COLORS, 'small', 7);
      this.hits.add(box, () => (on ? this.fly() : (this.pick = i)));
      cy += h + 3;
    });
    // the target picks, as / , [ ] (and LT + D-pad): which offer meets the front, their plan or ours
    OFFER_PICKS.forEach((p, i) => {
      const lit = this.pickRun?.code === p.code && this.clock - this.pickRun.at < 0.4;
      button(g, this.hits, { x: x + i * 36, y: H - 22, w: 33, h: 10 }, p.label, () => this.pickOffer(p.code), { style: lit ? 'green' : 'grey', font: 'small' });
    });
    const note = this.note && this.clock - this.note.at < 2 ? this.note.text : '';
    g.text(note || '1 2 3 CHOOSE   ENTER FLY IT   ESC BACK', W / 2 + 74, H - 9, note ? P.red : P.text, 'small', 'center');
  }
}

// ------------------------------------------------------------------------------ the war turn

interface Beat {
  /** Seconds from the start. */
  at: number;
  title: string;
  lines: string[];
}

/** How long the figures take to tick from one step to the next, seconds. */
const TICK = 0.8;
/** Between arrows. */
const ARROW = 0.55;

const lerpZones = (a: ZoneState[], b: ZoneState[], t: number): ZoneState[] =>
  a.map((s, i) => (t >= 1 ? b[i] : { owner: s.owner, us: s.us + (b[i].us - s.us) * t, enemy: s.enemy + (b[i].enemy - s.enemy) * t }));

/** A move in words. */
function moveLine(layout: ZoneLayout, m: Move): string {
  const name = shortName(layout.zones[m.to].name);
  if (m.side === 'enemy') {
    if (m.result === 'taken') return `{red:THEY TAKE ${name}}`;
    if (m.result === 'contested') return `{red:THEY ATTACK ${name}}`;
    return `{blue:${name} HOLDS}`;
  }
  if (m.result === 'taken') return `{green:WE TAKE ${name}}`;
  if (m.result === 'contested') return `{blue:WE ATTACK ${name}}`;
  return `OUR ATTACK ON {blue:${name}} {red:STALLS}`;
}

export class WarScreen extends Menu {
  private beats: Beat[] = [];
  private end = 0;
  /** When the figures move between the steps of the turn, and to what. */
  private steps: { at: number; zones: ZoneState[] }[] = [];
  private arrowsAt = 0;
  /** The attacks shown, one arrow each. */
  private moves: Move[] = [];
  /** When next turn's plans come up; never after a region won (they are for the next sector). */
  private nextTurn = Infinity;

  constructor(app: App, private s: Settlement, private then: () => void, theater: NeighbourChange[] = []) {
    super(app);
    const layout = zoneLayout(app.ctx.world);
    const f = s.frames;
    const name = (i: number) => shortName(layout.zones[i].name);
    let t = 0.6;

    // your mission: what it did to the zones
    const mission: string[] = [];
    f.start.forEach((a, i) => {
      const b = f.mission[i];
      if (a.owner !== b.owner && b.owner === 'contested') mission.push(`{blue:WE ATTACK ${name(i)}}`);
      else if (a.enemy - b.enemy >= 0.5) mission.push(b.enemy < 0.5 ? `{green:${name(i)}}: NOTHING LEFT OF THEM` : `{green:${name(i)}}: THEY ARE DOWN TO ${Math.round(b.enemy)}`);
      else if (a.us - b.us >= 0.5 && i !== layout.home) mission.push(`{red:${name(i)}}: WE ARE DOWN TO ${Math.max(0, Math.round(b.us))}`);
    });
    if (s.spoiled) mission.unshift(`{green:THEIR ATTACK ON ${shortName(s.spoiled)} IS CALLED OFF}`);
    if (!mission.length) mission.push('NO CHANGE ON THE GROUND');
    this.beats.push({ at: t, title: 'YOUR MISSION', lines: mission.slice(0, 5) });
    this.steps.push({ at: t + 0.5, zones: f.mission });
    t += 0.5 + TICK + 0.8;

    // the missions not flown, fought without you; our troops left on their own
    const elsewhere = s.elsewhere.map((e) => elsewhereShort(e));
    for (const n of s.shaken) elsewhere.push(`{red:${shortName(n)}}: OUR TROOPS SHAKEN`);
    if (elsewhere.length) {
      this.beats.push({ at: t, title: 'ELSEWHERE', lines: elsewhere.slice(0, 4) });
      t += 1.4;
    }

    // the brigades either side (theater.ts): T shows them on the theater map
    const along = theaterNews(theater).map((l) => (l.includes('BROKEN') ? `{green:${l}}` : l.includes('PUSHED') ? `{red:${l}}` : l));
    if (along.length) {
      this.beats.push({ at: t, title: 'ALONG THE FRONT', lines: along.slice(0, 3) });
      t += 1.2;
    }

    // the attacks across the borders, one arrow after another
    this.arrowsAt = t;
    // (an attack broken up is told under the mission)
    const moves = s.moves.filter((m) => !(s.spoiled && m.side === 'enemy' && m.planned && m.result === 'held'));
    this.moves = moves;
    this.beats.push({ at: t, title: 'THE ATTACKS', lines: moves.length ? moves.map((m) => moveLine(layout, m)).slice(0, 6) : ['THE FRONT IS QUIET'] });
    t += Math.max(1, moves.length) * ARROW;
    this.steps.push({ at: t, zones: f.attacks });
    t += TICK + 0.8;

    // supply: pockets, trucks, both sides rebuild
    const supply: string[] = [];
    for (const p of s.surrendered) supply.push(p.side === 'enemy' ? `{green:${shortName(p.name)} GIVES UP}` : `{red:${shortName(p.name)} GIVES UP}`);
    for (const c of s.cut) supply.push(c.side === 'enemy' ? `{green:${shortName(c.name)}} IS CUT OFF` : `{red:${shortName(c.name)}} IS CUT OFF`);
    if (s.interdicted) supply.push(`{green:${s.interdicted} OF THEIR ZONES} SHORT OF TRUCKS`);
    if (s.wave.strength) supply.push(`{red:FRESH ENEMY FORMATIONS COME UP}`);
    else if (s.nextWave === 1) supply.push(`{red:MORE OF THEM EXPECTED NEXT TURN}`);
    if (s.thickened.length) supply.push(`{red:MORE AIR DEFENCE AT ${shortName(s.thickened[0])}}`);
    for (const side of s.openFlanks) supply.push(`{red:${FLANK_WORD[side]} FLANK OPEN}: THEY COME ROUND IT`);
    for (const side of s.coveredFlanks) supply.push(`{blue:${FLANK_WORD[side]} FLANK COVERED}: OUR ZONES THERE RECOVER FASTER`);
    if (!supply.length) supply.push('BOTH SIDES BRING UP MORE');
    this.beats.push({ at: t, title: 'SUPPLY', lines: supply.slice(0, 4) });
    this.steps.push({ at: t + 0.3, zones: f.supply });
    t += 0.3 + TICK + 0.8;

    // the region won: the map stays on the victory, the war goes on over a new sector (App.ensureWorld)
    if (s.won) {
      this.beats.push({ at: t, title: 'THE REGION IS WON', lines: ['{green:ON TO A NEW SECTOR}', 'NEW GROUND, A NEW ENEMY LINE. WHAT THEY LEARNT OF YOU, THEY KEEP'] });
      this.end = t + 1.2;
      return;
    }
    // collapsed a second time: the sector is given up, and the war moves to a new one (App.ensureWorld)
    if (s.regionLost) {
      this.beats.push({ at: t, title: 'THE SECTOR IS LOST', lines: ['{red:THE FRONT HAS COLLAPSED AGAIN}', 'HQ GIVES THE SECTOR UP. THE WAR GOES ON ON NEW GROUND'] });
      this.end = t + 1.2;
      return;
    }
    // the front collapsed: the war starts again here
    if (s.collapsed) {
      this.beats.push({ at: t, title: 'THE FRONT COLLAPSED', lines: ['{red:BACK TO THE START LINE}', '{red:ONCE MORE AND THE SECTOR IS LOST}'] });
      t += 1.2;
    }

    // next turn: both sides mass
    this.beats.push({ at: t, title: 'NEXT TURN', lines: planLines(layout, s.plan, app.ctx.world.war?.flanks) });
    this.steps.push({ at: t + 0.2, zones: f.plans });
    this.nextTurn = t + 0.2;
    this.end = t + 0.2 + TICK;
  }

  private get done() {
    return this.clock >= this.end;
  }

  private onward() {
    if (this.done) this.then();
    else this.clock = this.end;
  }

  protected key(code: string) {
    if (code === 'KeyT') openTheater(this.app, this);
    else this.onward();
  }

  /** The zones as they stand at the clock: the last step reached, ticking towards the next. */
  private zonesNow(): ZoneState[] {
    let zones = this.s.frames.start;
    for (const st of this.steps) {
      if (this.clock < st.at) break;
      zones = lerpZones(zones, st.zones, (this.clock - st.at) / TICK);
    }
    return zones;
  }

  protected draw(g: Gfx) {
    const world = this.app.ctx.world;
    const layout = zoneLayout(world);
    const s = this.s;
    paperPage(g);
    paperBar(g, 16);
    g.text('THE WAR', 6, 5, P.ink, 'bold');
    if (this.app.front) button(g, this.hits, { x: 244 - buttonWidth('T THEATER', 'small', 4) - 4, y: 3, w: buttonWidth('T THEATER', 'small', 4), h: 10 }, 'T THEATER', () => openTheater(this.app, this), { style: 'grey', font: 'small' });
    button(g, this.hits, { x: 248, y: 2, w: 69, h: 12 }, this.done ? 'CONTINUE' : 'SKIP', () => this.onward(), { style: this.done ? 'green' : 'grey' });

    const v = warView(6, 21, 186);
    const t = this.clock;
    const nextTurn = this.nextTurn;
    // this turn's attacks while they play, then next turn's plans
    const arrows: WarArrow[] = t >= nextTurn ? planArrows(s.plan)
      : this.moves.map((m, i) => ({ from: m.from, to: m.to, side: m.side, held: m.result === 'held', grow: (t - this.arrowsAt - i * ARROW) / ARROW }));
    const names = new Set<number>();
    for (const m of this.moves) names.add(m.to);
    if (t >= nextTurn) {
      names.clear();
      if (s.plan.enemy) names.add(s.plan.enemy.to);
      if (s.plan.second) names.add(s.plan.second.to);
      if (s.plan.ours) names.add(s.plan.ours.to);
    }
    drawWarMap(g, world, v, layout, this.zonesNow(), { clock: t, arrows: t >= this.arrowsAt ? arrows : [], names: [...names] });

    // the story so far, on the right
    const x = 198, w = W - x - 4;
    let y = 21;
    // the newest steps stay in view: the oldest go when the column is full
    const lineH = (line: string) => wrapRich(parseRich(line, P.text, PAPER_COLORS), w - 10, 'small').length * 7 + 1;
    const shown = this.beats.filter((b) => t >= b.at);
    const height = (b: Beat) => 14 + b.lines.reduce((n, line) => n + lineH(line), 0);
    while (shown.length > 1 && shown.reduce((n, b) => n + height(b), y) > H - 20) shown.shift();
    for (const b of shown) {
      if (y > H - 20) break;
      g.text(b.title, x, y, P.ink, 'bold');
      y += 10;
      for (const line of b.lines) {
        y += g.rich(line, x + 2, y, w - 10, P.text, PAPER_COLORS, 'small', 7) + 1;
        if (y > H - 20) break;
      }
      y += 4;
    }
    g.text(this.done ? 'ENTER CONTINUE' : 'T THEATER   ANY KEY SKIPS', W - 6, H - 9, P.text, 'small', 'right');
    g.text(warTag({ key: '', zones: this.zonesNow() }), 6, v.y + v.h + 5, P.text, 'small');
  }
}

/** A mission not flown, as it went, for the war map. */
function elsewhereShort(e: Elsewhere): string {
  const n = shortName(e.name);
  if (e.kind === 'attack') return e.result === 'held' ? `{red:OUR ATTACK ON ${n} FAILED} WITHOUT YOU` : `OUR ATTACK ON {blue:${n}} WENT IN WITHOUT YOU`;
  if (e.kind === 'spoil') return e.result === 'held' ? `THEIR ATTACK ON {blue:${n}} WENT IN UNOPPOSED` : `{red:THEIR ATTACK ON ${n} WENT IN UNOPPOSED}`;
  return `{red:THEIR SUPPLY REACHED ${n}}`;
}

// ------------------------------------------------------------------------------ the theater

/** The theater map over `back`; any key comes back to it. Nothing in training. */
function openTheater(app: App, back: Screen) {
  if (app.front) app.go(new TheaterScreen(app, back));
}

/** Our sector among the brigades either side (PLAN.md 21.3). */
export class TheaterScreen extends Menu {
  /** The brigade's column taken a closer look at (theaterPicks.ts), west to east; none at first. */
  private pick: number | null = null;
  private pickRun: { code: OfferPickCode; at: number } | null = null;

  constructor(app: App, private back: Screen) {
    super(app);
  }

  private columns() {
    const front = this.app.front!;
    const theater = ensureTheater(front);
    return { theater, cols: theaterColumns(front, theater, front.km, frontStrength(front)), flanks: flanksOf(theater, front.sector ?? 0, front.km) };
  }

  /** A target pick: the column it lands on is looked at. */
  private pickColumn(code: OfferPickCode) {
    const again = this.pickRun?.code === code && this.clock - this.pickRun.at < PICK_AGAIN;
    this.pickRun = { code, at: this.clock };
    const { cols, flanks } = this.columns();
    this.pick = offerPick(theaterPickOrder(code, cols, flanks), this.pick ?? -1, again);
  }

  protected key(code: string) {
    const p = OFFER_PICKS.find((p) => p.code === code);
    if (p) this.pickColumn(p.code);
    else this.app.go(this.back);
  }

  protected draw(g: Gfx) {
    const world = this.app.ctx.world;
    paperPage(g);
    paperBar(g, 16);
    button(g, this.hits, { x: 3, y: 2, w: 44, h: 12 }, 'BACK', () => this.app.go(this.back), { style: 'grey' });
    g.text('THE THEATER', W / 2, 5, P.ink, 'bold', 'center');
    const { theater, cols, flanks } = this.columns();
    // (a little smaller than it could be: room under it for a closer look at one brigade)
    const v = { x: 35, y: 29, size: 50 };
    const mapH = Math.round(v.size / 1.2) * 3;
    drawTheater(g, world, world.war, cols, v, P.text, flanks);
    cols.forEach((_, i) => this.hits.add({ x: v.x + i * v.size, y: v.y, w: v.size, h: mapH }, () => (this.pick = i)));
    if (this.pick !== null) g.frame(v.x + this.pick * v.size - 1, v.y - 1, v.size + 2, mapH + 2, P.blue, 1.5);
    // under the map: how far each stands, west to east
    const by = v.y + mapH + 4;
    cols.forEach((c, i) => {
      const cx = v.x + (i + 0.5) * v.size;
      const km = c.km > 0 ? `+${c.km}` : String(c.km);
      // the brigades next door: red when they leave our flank open, blue when they cover it
      const flank = i === 1 ? flanks.west : i === 3 ? flanks.east : null;
      const colour = c.ours ? P.blue : flank?.state === 'open' ? P.red : flank?.state === 'covered' ? P.blue : P.text;
      g.text(`${km} KM`, cx, by, colour, 'small', 'center');
      g.text(`ENEMY ${Math.round(c.strength)}`, cx, by + 8, c.strength >= 80 ? P.red : P.text, 'small', 'center');
    });
    // the closer look, and the target picks for it, as / , [ ] (and LT + D-pad)
    const ly = by + 17;
    if (this.pick === null) g.text('AHEAD, L-R, ENEMY, OURS OR A CLICK: A CLOSER LOOK AT A BRIGADE', W / 2, ly, P.text, 'small', 'center');
    else {
      const t = this.pick === 2 ? null : theater[this.pick < 2 ? this.pick : this.pick - 1];
      const chance = t ? neighbourChance(t, this.app.roster.line) : 0;
      theaterLines(this.pick, cols, flanks, chance).forEach((l, k) => g.rich(l, v.x, ly + k * 7, 260, P.text, PAPER_COLORS, 'small'));
    }
    OFFER_PICKS.forEach((p, i) => {
      const lit = this.pickRun?.code === p.code && this.clock - this.pickRun.at < 0.4;
      button(g, this.hits, { x: v.x + i * 36, y: H - 11, w: 33, h: 10 }, p.label, () => this.pickColumn(p.code), { style: lit ? 'green' : 'grey', font: 'small' });
    });
    g.text('ANY OTHER KEY BACK', W - 6, H - 9, P.text, 'small', 'right');
  }
}
