// The application: owns the display, keyboard, sound, settings and pilot roster, runs the
// frame loop and moves between screens. A mission runs
//   intro -> roster -> assignment -> briefing -> checklist -> arming -> transit -> flight
//   -> debrief -> [medal ceremony] -> service record -> what next
// and "what next" leads back to a new mission, the assignment pages or the roster.

import { Display } from './display';
import { Input } from './input';
import { Sound } from '../audio/sound';
import { WorldView } from '../render/world';
import { loadRoster, saveRoster, type Roster } from '../save/roster';
import { DEFAULT_KIOWA, DEFAULT_LOADOUT, type KiowaLoadout, type Loadout } from '../sim/loadout';
import { KiowaArmingScreen } from './kiowaArming';
import type { Mission, MissionOptions } from '../sim/mission';
import type { UnitGroup } from '../sim/units';
import { warOffers } from '../sim/offers';
import { ChoiceScreen } from './warScreens';
import { riskFactor } from '../sim/scoring';
import { generateWorld, setSectorScale, type World } from '../sim/terrain';
import { Game, type FlightReport } from './game';
import type { PadMode } from './gamepad';
import { hush } from './voice';
import { KeysScreen } from './keysScreen';
import { applyFront, frontStrength, newFront, type Front } from '../sim/front';
import { applyWar, ensurePlan, newWar, warFits, type War } from '../sim/war';
import { seedOrbat } from '../sim/orbat';
import { drawPadPointer } from '../ui/widgets';
import { H, W } from '../ui/gfx';
import { drawTurnCard, needsTurn, touchOnly } from './orientation';
import type { TouchMode } from './touch';
import { DebriefScreen, SummaryScreen } from './careerScreens';
import { ArmingScreen, BriefingScreen, ChecklistScreen, RosterScreen, TransitScreen } from './menus';
import { IntroScreen } from './intro';
import { CoopScreen } from './coopScreen';
import type { CoopSession, MissionMsg } from '../net/session';
import { createCombat } from '../sim/combat';
import { generateMission } from '../sim/mission';
import { loadSettings, type Settings } from './settings';
import { setRegion, type RegionId } from '../sim/region';
import { applyRegionPalette } from '../render/palette';
import { FullscreenButton } from './fullscreen';

/** One sector per region; missions vary the enemy, not the ground. Training flies over Europe. */
const WORLD_SEEDS: Record<RegionId, number> = { europe: 1986, mideast: 1991, seasia: 1966, camerica: 1983 };

export function regionFor(s: Settings): RegionId {
  return s.training ? 'europe' : s.region;
}

/** Set the region everywhere (generator, units, missions, colours) and build its sector. */
function buildWorld(s: Settings): World {
  const id = regionFor(s);
  setRegion(id);
  applyRegionPalette(id);
  return generateWorld(WORLD_SEEDS[id], s.terrain);
}

export interface Screen {
  update(dt: number): void;
  render(): void;
  /** What the pad's buttons mean on this screen; menus when left out. */
  padMode?(): PadMode;
  /** Where the on-screen touch controls are up (touch.ts); nowhere when left out. */
  touchMode?(): TouchMode;
  /** The full-screen button is up in the corner (fullscreen.ts); not when left out. */
  fullscreenButton?(): boolean;
  /** A tablet's first tap here turns full screen on (fullscreen.ts); not when left out. */
  fullscreenOnTap?(): boolean;
}

/** Shared services handed to every screen. */
export interface AppContext {
  display: Display;
  input: Input;
  sound: Sound;
  settings: Settings;
  world: World;
  view: WorldView;
}

export class App {
  readonly ctx: AppContext;
  readonly roster: Roster;
  private screen: Screen;
  private last = 0;
  /** A colour over the new screen that clears in `total` seconds (the intro's white flash). */
  private fade: { color: string; left: number; total: number } | null = null;
  private fullscreen: FullscreenButton;
  /** Time the turn-sideways card has been up, for its little animation. */
  private turnClock = 0;
  /** The mission being prepared or flown. */
  mission: Mission | null = null;
  loadout: Loadout = { ...DEFAULT_LOADOUT };
  /** The Kiowa's load, for a co-op pilot in the Kiowa seat. */
  kiowaLoadout: KiowaLoadout = { ...DEFAULT_KIOWA };

  /** Flying the Kiowa: in a co-op room, in its seat. */
  get inKiowa(): boolean {
    return !!this.coop?.open && this.coop.seat === 'kiowa';
  }
  risk = 1;
  /** Co-op: the room you are in with another player (net/session.ts), or null alone. */
  coop: CoopSession | null = null;

  constructor(root: HTMLElement) {
    const settings = loadSettings();
    const display = new Display(root, settings.retro);
    const input = new Input(window, display.overlay, (x, y) => display.toLogical(x, y));
    const sound = new Sound();
    sound.setEnabled(settings.sound);
    // ?sector=1 builds the old 14.4 km map, for comparison
    if (new URLSearchParams(location.search).get('sector') === '1') setSectorScale(1);
    const world = buildWorld(settings);
    this.ctx = { display, input, sound, settings, world, view: new WorldView(world) };
    this.fullscreen = new FullscreenButton(root, (x, y) => display.toLogical(x, y));
    this.roster = loadRoster(localStorage);
    this.screen = new IntroScreen(this);
  }

  /** Rebuild the sector and its 3D view after the terrain or the region changes. */
  rebuildWorld() {
    const ctx = this.ctx;
    ctx.view.dispose();
    ctx.world = buildWorld(ctx.settings);
    ctx.view = new WorldView(ctx.world);
  }

  saveRoster() {
    saveRoster(localStorage, this.roster);
  }

  get pilot() {
    return this.roster.slots[this.roster.last];
  }

  /** The pilot's front in the region flown now; null in training. Made on first use. */
  get front(): Front | null {
    const p = this.pilot;
    const s = this.ctx.settings;
    if (!p || s.training) return null;
    return ((p.fronts ??= {})[regionFor(s)] ??= newFront());
  }

  /**
   * The pilot's war in the region flown now (war.ts); null in training or with the war set off.
   * Made from the front on first use, and again when the zones changed (another terrain); its
   * plans for the next turn made when it has none.
   */
  get war(): War | null {
    const p = this.pilot;
    const f = this.front;
    if (!p || !f || !this.ctx.settings.war) return null;
    const wars = (p.wars ??= {});
    const id = regionFor(this.ctx.settings);
    let w = wars[id];
    if (!warFits(this.ctx.world, w)) w = wars[id] = newWar(this.ctx.world, f.km);
    ensurePlan(this.ctx.world, w);
    return w;
  }

  /** The flight in progress, for the browser console. */
  get game(): Game | null {
    return this.screen instanceof Game ? this.screen : null;
  }

  get current(): Screen {
    return this.screen;
  }

  /** Start the next screen under `color`, clearing over `seconds`. */
  fadeFrom(color: string, seconds: number) {
    this.fade = { color, left: seconds, total: seconds };
  }

  go(s: Screen) {
    this.ctx.display.overlay.style.cursor = '';
    this.screen = s;
  }

  /** The intro, which ends on the roster. */
  title() {
    this.go(new IntroScreen(this));
  }
  rosterScreen() {
    this.go(new RosterScreen(this));
  }
  summary() {
    this.go(new SummaryScreen(this));
  }
  briefing() {
    this.go(new BriefingScreen(this));
  }
  /** A fresh mission: with the war, HQ offers three on the war map (offers.ts); otherwise straight to the orders. */
  newMission() {
    const co = this.coop?.open ? this.coop : null;
    // in co-op the lead chooses: the wingman waits in the room for the orders
    if (co && (co.role === 'guest' || co.state !== 'ready')) return this.coopRoom();
    const seed = Math.floor(Math.random() * 1e6);
    // the enemy keeps to its zones of the pilot's war, and forward bases in zones not ours are overrun
    const frontKm = this.front?.km ?? null;
    const strength = this.front ? frontStrength(this.front) : null;
    const war = this.war;
    applyFront(this.ctx.world, frontKm, strength);
    applyWar(this.ctx.world, war);
    // the enemy's groups are placed once and remembered from then on (orbat.ts)
    if (war && !war.orbat) {
      war.orbat = seedOrbat(this.ctx.world, seed);
      applyWar(this.ctx.world, war);
    }
    const groups = createCombat(this.ctx.world, seed).groups;
    const offers = war ? warOffers(this.ctx.world, seed, groups) : [];
    if (war && offers.length) return this.go(new ChoiceScreen(this, { seed, groups, offers }, war));
    this.orders(seed, groups);
  }

  /** The orders for a seed, aimed at the mission chosen on the war map if one was; then the briefing. */
  orders(seed: number, groups: UnitGroup[], aim?: MissionOptions['aim']) {
    const co = this.coop?.open && this.coop.state === 'ready' ? this.coop : null;
    const s = this.ctx.settings;
    this.mission = generateMission(seed, this.ctx.world, groups, this.roster.line, { time: s.timeOfDay, weather: s.weather, aim });
    const war = this.war;
    const frontKm = this.front?.km ?? null;
    const strength = this.front ? frontStrength(this.front) : null;
    co?.send({ t: 'mission', mission: this.mission, region: regionFor(s), terrain: s.terrain, frontKm, strength, war: war?.zones ?? null, plan: war?.plan ?? null, orbat: war?.orbat ?? null, habits: war?.habits ?? null });
    this.briefing();
  }

  coopRoom() {
    this.go(new CoopScreen(this));
  }

  /** Leave the co-op room; a wingman gets their own region and terrain back. */
  leaveCoop() {
    const co = this.coop;
    if (!co) return;
    co.close();
    this.coop = null;
    const s = this.ctx.settings;
    if (co.saved && (co.saved.region !== s.region || co.saved.terrain !== s.terrain)) {
      s.region = co.saved.region;
      s.terrain = co.saved.terrain;
      this.rebuildWorld();
    }
  }

  /** The lead's orders reach the wingman: the same sector, the same front, the same mission. */
  private takeCoopMission(m: MissionMsg) {
    const co = this.coop!;
    const s = this.ctx.settings;
    co.saved ??= { region: s.region, terrain: s.terrain };
    if (s.region !== m.region || s.terrain !== m.terrain) {
      s.region = m.region;
      s.terrain = m.terrain;
      this.rebuildWorld();
    }
    applyFront(this.ctx.world, m.frontKm, m.strength ?? null);
    // an older lead sends no zones: the straight line then
    applyWar(this.ctx.world, m.war ? { key: '', zones: m.war, plan: m.plan ?? undefined, orbat: m.orbat ?? undefined, habits: m.habits ?? undefined } : null);
    this.mission = m.mission;
    this.briefing();
  }

  /** Between flights: keep the room alive, drop stale flight traffic, take the lead's orders. */
  private stepCoop() {
    const co = this.coop;
    if (!co || this.screen instanceof Game) return;
    co.takeFlight();
    const waiting = this.screen instanceof CoopScreen || this.screen instanceof BriefingScreen || this.screen instanceof ChecklistScreen
      || this.screen instanceof ArmingScreen || this.screen instanceof KiowaArmingScreen || this.screen instanceof TransitScreen || this.screen instanceof SummaryScreen;
    if (co.mission && waiting) {
      const m = co.mission;
      co.mission = null;
      this.takeCoopMission(m);
    }
  }
  checklist() {
    this.go(new ChecklistScreen(this));
  }
  arming() {
    this.go(this.inKiowa ? new KiowaArmingScreen(this) : new ArmingScreen(this));
  }
  transit() {
    this.go(new TransitScreen(this));
  }

  fly() {
    const m = this.mission;
    if (!m) return this.summary();
    const s = this.ctx.settings;
    this.risk = riskFactor({ style: this.roster.style, realisticFlight: s.realisticFlight, realisticLanding: s.realisticLanding, line: this.roster.line, night: m.night });
    const co = this.coop?.state === 'ready' ? this.coop : undefined;
    this.go(new Game(this.ctx, m, this.inKiowa ? this.kiowaLoadout : this.loadout, (r) => this.debrief(r), (g) => this.go(new KeysScreen(this, g)), co));
  }

  debrief(r: FlightReport) {
    hush();
    this.ctx.sound.update(null);
    this.ctx.sound.warning(false);
    this.go(new DebriefScreen(this, r));
  }

  start() {
    const frame = (t: number) => {
      const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0;
      this.last = t;
      const input = this.ctx.input;
      input.touch.mode = this.screen.touchMode?.() ?? null;
      input.poll(this.screen.padMode?.() ?? 'menu', dt);
      // a tablet held upright: everything waits (and hears nothing) until it is turned
      const upright = needsTurn(window.innerWidth, window.innerHeight, touchOnly());
      if (upright) {
        input.takeKeys();
        input.takeClicks();
        this.ctx.sound.update(null);
        this.ctx.sound.warning(false);
        this.turnClock += dt;
      } else this.screen.update(dt);
      this.stepCoop();
      this.fullscreen.shown = !upright && !!this.screen.fullscreenButton?.();
      this.fullscreen.firstTap = !upright && !!this.screen.fullscreenOnTap?.();
      input.padConnected = null; // only a flight says so, and only when it happens in the flight
      this.screen.render();
      if (this.fade) {
        const f = this.fade;
        const g = this.ctx.display.gfx;
        g.ctx.globalAlpha = Math.max(0, f.left / f.total);
        g.rect(0, 0, W, H, f.color);
        g.ctx.globalAlpha = 1;
        f.left -= dt;
        if (f.left <= 0) this.fade = null;
      }
      if (upright) drawTurnCard(this.ctx.display.gfx, this.turnClock);
      else this.fullscreen.draw(this.ctx.display.gfx, input.mouse);
      if (!upright && input.padPointer && input.mouse) drawPadPointer(this.ctx.display.gfx, input.mouse[0], input.mouse[1]);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}
