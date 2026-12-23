// The company between missions (PLAN.md 20.4, sim/company.ts): what a flight costs it, the
// depot as the arming screen sees it, and the stand-down turn when nothing can fly.

import { TOUR } from '../sim/career';
import { afterFlight, nextTurn, ready, wingReady, type Company, type Depot } from '../sim/company';
export { depotLine, shortOf, trimToDepot } from '../sim/company';
import { frontStrength, MAX_STRENGTH, START_STRENGTH, wearDown } from '../sim/front';
import { rng } from '../sim/math';
import { evolveOrbat } from '../sim/orbat';
import { applyWar, settleWar, WAVE_FRONT, warKm } from '../sim/war';
import { markFlanks, theaterTurn } from '../sim/theater';
import { Gfx, W } from '../ui/gfx';
import { PAPER, PAPER_COLORS, paperPage } from '../ui/theme';
import { button } from '../ui/widgets';
import { regionFor, type App } from './app';
import type { FlightReport } from './game';
import { Menu } from './menu';
import { WarScreen } from './warScreens';

const NONE: Depot = { hellfire: 0, longbow: 0, rockets: 0, sidewinder: 0, starstreak: 0 };

/** The depot refills faster in Easy flight. */
const easy = (app: App) => !app.ctx.settings.realisticFlight;

/**
 * Charge a scored flight to the company, after its war turn: the turn passes (repairs, the
 * depot's refill, less after a Hind raid on a base), then the flight's cost. The debrief's line.
 */
export function chargeCompany(app: App, r: FlightReport): string {
  const c = app.company;
  if (!c) return '';
  nextTurn(c, { easy: easy(app), raided: r.losses.includes('base') });
  afterFlight(c, { spent: r.spent ?? NONE, aboard: r.aboard ?? NONE, lost: r.ending === 'crash', hits: r.hits, wounded: r.wounded, wingLost: !!r.wingLost });
  return companyNews(c);
}

/** "The company has {3 of 4} Apaches ready and {14} Hellfires in the depot." */
export function companyNews(c: Company): string {
  const n = ready(c);
  const colour = n === 0 ? 'red' : n < c.aircraft.length ? 'blue' : 'green';
  const extra = c.pilotOut > 0 ? ' {red:You are grounded for a turn to recover.}' : n === 0 ? ' {red:None can fly next turn.}' : '';
  return `The company has {${colour}:${n} of ${c.aircraft.length}} Apaches ready and {blue:${c.depot.hellfire}} Hellfires in the depot.${extra}`;
}

/** Why the AI wingman can't come, or null. */
export function noWingman(c: Company | null): string | null {
  if (!c || wingReady(c)) return null;
  return c.wingCrew > 0 ? 'crew not back yet' : 'no Apache ready';
}

/**
 * Nothing can fly (or you are wounded): the war turns without you, all three missions offered
 * fought without air cover (App.unflown), and the company has its turn to recover.
 */
export class StandDownScreen extends Menu {
  constructor(app: App, private why: 'wounded' | 'aircraft', private seed: number) {
    super(app);
  }

  private play() {
    const app = this.app;
    const front = app.front, war = app.war, p = app.pilot, c = app.company;
    if (!front || !war || !p) return app.summary();
    const world = app.ctx.world;
    // (as the debrief's war turn, with no flight: careerScreens.ts DebriefScreen)
    wearDown(front, { destroyed: [], losses: [] });
    const zones = settleWar(world, war, { kills: [], losses: [], objectives: [], strength: frontStrength(front), line: app.roster.line, easy: easy(app), unflown: app.unflown, flanks: world.war?.flanks });
    // the brigades either side fight on (theater.ts); a flank mission offered goes unflown
    const theater = app.onOwnSector
      ? theaterTurn(world, front, { ...zones, unflown: app.unflown.filter((u) => u.kind === 'flank').map((u) => u.zone) }, app.roster.line, rng(this.seed * 53 + 11))
      : [];
    app.unflown = [];
    if (zones.wave.strength) front.strength = Math.min(MAX_STRENGTH, frontStrength(front) + zones.wave.strength * WAVE_FRONT);
    if (zones.won || zones.regionLost) {
      if (zones.won) front.won++;
      front.strength = START_STRENGTH;
      if (app.onOwnSector) front.sector = (front.sector ?? 0) + 1;
    }
    if (zones.regionLost) {
      p.sectorsLost = (p.sectorsLost ?? 0) + 1;
      const region = regionFor(app.ctx.settings);
      const done = p.tours?.[region];
      if (p.tours && done) p.tours[region] = done - (done % TOUR);
    }
    front.km = warKm(world, war);
    applyWar(world, war);
    markFlanks(world, front);
    evolveOrbat(world, war, frontStrength(front), rng(this.seed * 31 + 7));
    if (c) nextTurn(c, { easy: easy(app) });
    app.mission = null;
    app.saveRoster();
    app.go(new WarScreen(app, zones, () => app.summary(), theater));
  }

  protected key(code: string) {
    if (code === 'Enter' || code === 'Space' || code === 'Escape') this.play();
  }

  protected draw(g: Gfx) {
    const P = PAPER;
    paperPage(g);
    const c = this.app.company;
    g.text('STAND DOWN', 10, 14, P.red, 'bold');
    let y = 34;
    const why = this.why === 'wounded'
      ? 'The flight surgeon has {red:grounded you} while your wounds heal.'
      : 'The company has {red:no Apache ready to fly}: the damaged ones are still being repaired, and the replacements have not come.';
    y += g.rich(why, 14, y, W - 28, P.text, PAPER_COLORS) + 6;
    y += g.rich('The war goes on without you. HQ\'s missions are fought {red:without air cover}.', 14, y, W - 28, P.text, PAPER_COLORS) + 6;
    if (c) {
      const due = c.aircraft.filter((t) => t > 0).sort((a, b) => a - b);
      const lines = [
        `Apaches ready: {blue:${ready(c)} of ${c.aircraft.length}}${due.length ? `, the next back in {blue:${due[0]}} turn${due[0] > 1 ? 's' : ''}` : ''}.`,
        `Depot: {blue:${c.depot.hellfire}} Hellfires, {blue:${c.depot.longbow}} Longbows, {blue:${c.depot.rockets}} rockets, {blue:${c.depot.sidewinder}} Sidewinders, {blue:${c.depot.starstreak}} Starstreaks.`,
      ];
      for (const l of lines) y += g.rich(l, 14, y, W - 28, P.text, PAPER_COLORS) + 3;
    }
    button(g, this.hits, { x: 180, y: 180, w: 136, h: 14 }, 'THE WAR TURN', () => this.play(), { style: 'green' });
  }
}
