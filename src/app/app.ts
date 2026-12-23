// The application: owns the display, keyboard, sound, settings and pilot roster, runs the
// frame loop and moves between screens. A mission runs
//   intro -> roster -> assignment -> briefing -> checklist -> arming -> transit -> flight
//   -> debrief -> [medal ceremony] -> service record -> what next
// and "what next" leads back to a new mission, the assignment pages or the roster.

import { hokumsFor } from '../sim/hokum';
import { Display } from './display';
import { Input } from './input';
import { Sound } from '../audio/sound';
import { WorldView } from '../render/world';
import { loadRoster, saveRoster, type Roster } from '../save/roster';
import { copyLoadout, DEFAULT_KIOWA, DEFAULT_LOADOUT, type KiowaLoadout, type Loadout } from '../sim/loadout';
import { KiowaArmingScreen } from './kiowaArming';
import type { Mission, MissionOptions } from '../sim/mission';
import type { UnitGroup } from '../sim/units';
import { warOffers, type OfferKind } from '../sim/offers';
import { markFlanks, type Side } from '../sim/theater';
import { fixCompany, grounded, newCompany, type Company } from '../sim/company';
import { StandDownScreen } from './companyScreens';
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
import { sectorSeed, setRegion, type RegionId } from '../sim/region';
import { applyRegionPalette } from '../render/palette';
import { FullscreenButton } from './fullscreen';


export function regionFor(s: Settings): RegionId {
  return s.training ? 'europe' : s.region;
}

/** Set the region everywhere (generator, units, missions, colours) and build its nth sector. */
function buildWorld(s: Settings, sector: number): World {
  const id = regionFor(s);
  setRegion(id);
  applyRegionPalette(id);
  const n = s.training ? 0 : sector;
  const world = generateWorld(sectorSeed(id, n), s.terrain);
  world.sector = n;
  return world;
}

/** What a built world was made from: a change in any of them builds another. */
interface Built {
  region: RegionId;
  terrain: Settings['terrain'];
  sector: number;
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
  loadout: Loadout = copyLoadout(DEFAULT_LOADOUT);
  /** The Kiowa's load, for a co-op pilot in the Kiowa seat. */
  kiowaLoadout: KiowaLoadout = { ...DEFAULT_KIOWA };

  /** Flying the Kiowa: in a co-op room, in its seat. */
  get inKiowa(): boolean {
    return !!this.coop?.open && this.coop.seat === 'kiowa';
  }
  risk = 1;
  /** Co-op: the room you are in with another player (net/session.ts), or null alone. */
  coop: CoopSession | null = null;
  /** What the world now built was made from. */
  private built: Built;
  /** A war on a sector that is not the pilot's own (a co-op wingman over the lead's): flown, never saved. */
  private visiting: War | null = null;
  /** The missions offered on the war map and not chosen: fought without you at the war turn (PLAN.md 20.2). */
  unflown: { kind: OfferKind; zone: number }[] = [];
  /** The side of the flank mission chosen on the war map (PLAN.md 21.4), or null. */
  flankFlown: Side | null = null;

  constructor(root: HTMLElement) {
    const settings = loadSettings();
    const display = new Display(root, settings.retro);
    const input = new Input(window, display.overlay, (x, y) => display.toLogical(x, y));
    const sound = new Sound();
    sound.setEnabled(settings.sound);
    sound.listenForGestures();
    // ?sector=1 builds the old 14.4 km map, for comparison
    if (new URLSearchParams(location.search).get('sector') === '1') setSectorScale(1);
    this.built = { region: regionFor(settings), terrain: settings.terrain, sector: 0 };
    const world = buildWorld(settings, 0);
    this.ctx = { display, input, sound, settings, world, view: new WorldView(world) };
    this.fullscreen = new FullscreenButton(root, (x, y) => display.toLogical(x, y));
    this.roster = loadRoster(localStorage);
    this.screen = new IntroScreen(this);
  }

  /** Rebuild the sector and its 3D view after the terrain, the region or the pilot's sector changes. */
  rebuildWorld(sector = this.sector) {
    const ctx = this.ctx;
    ctx.view.dispose();
    this.built = { region: regionFor(ctx.settings), terrain: ctx.settings.terrain, sector: ctx.settings.training ? 0 : sector };
    this.visiting = null;
    ctx.world = buildWorld(ctx.settings, sector);
    ctx.view = new WorldView(ctx.world);
  }

  /**
   * The world is the pilot's own sector: rebuilt if another pilot, a region won or a setting left
   * it on another. Not for a co-op wingman, who flies over the lead's (takeCoopMission).
   */
  ensureWorld() {
    if (this.coop?.open && this.coop.role === 'guest') return;
    const s = this.ctx.settings, b = this.built;
    const sector = s.training ? 0 : this.sector;
    if (b.region !== regionFor(s) || b.terrain !== s.terrain || b.sector !== sector) this.rebuildWorld(sector);
  }

  /** The pilot's sector in the region flown now: how many times they have won it. */
  get sector(): number {
    return this.front?.sector ?? 0;
  }

  /** The world built is the pilot's own sector (not another pilot's, nor a co-op lead's). */
  get onOwnSector(): boolean {
    return this.built.sector === (this.ctx.settings.training ? 0 : this.sector);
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
    const old: War | undefined = wars[id];
    let w = old;
    if (!warFits(this.ctx.world, w)) {
      // the world is another sector than the pilot's: a war for this flight only, theirs kept
      if (!this.onOwnSector) {
        if (!warFits(this.ctx.world, this.visiting ?? undefined)) this.visiting = { ...newWar(this.ctx.world, 0), habits: old?.habits };
        w = this.visiting!;
      } else {
        // a new sector or terrain starts the war again; what the enemy learnt of the pilot it keeps
        w = wars[id] = { ...newWar(this.ctx.world, f.km), habits: old?.habits, collapsed: old?.collapsed, company: old?.company };
      }
    }
    // Easy flight: the enemy's line doesn't run the war (PLAN.md 20.3)
    ensurePlan(this.ctx.world, w, this.ctx.settings.realisticFlight ? this.roster.line : undefined);
    return w;
  }

  /**
   * The pilot's company in this region's war (company.ts): its Apaches, crews and depot. Null
   * without a war (training, the war set off) and for a co-op wingman, who flies the lead's war.
   */
  get company(): Company | null {
    if (this.coop?.open && this.coop.role === 'guest') return null;
    const w = this.war;
    if (!w || !this.onOwnSector) return null;
    return fixCompany((w.company ??= newCompany()));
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
    this.ensureWorld();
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
    this.ensureWorld();
    const seed = Math.floor(Math.random() * 1e6);
    // the enemy keeps to its zones of the pilot's war, and forward bases in zones not ours are overrun
    const frontKm = this.front?.km ?? null;
    const strength = this.front ? frontStrength(this.front) : null;
    const war = this.war;
    applyFront(this.ctx.world, frontKm, strength);
    applyWar(this.ctx.world, war);
    // the brigades either side: an open flank changes the war turn and the offers (theater.ts)
    if (this.front) markFlanks(this.ctx.world, this.front);
    // the enemy line lays out its groups' air defence (units.ts layered)
    this.ctx.world.enemyLine = this.roster.line;
    // a Hokum hunts in the 1997 cockpit in Western Europe, two on hazardous duty, until the war's is shot down (hokum.ts)
    this.ctx.world.hokums = hokumsFor(regionFor(this.ctx.settings), this.ctx.settings.cockpit, this.roster.style, war?.hokum?.downTurn !== undefined);
    // the enemy's groups are placed once and remembered from then on (orbat.ts)
    if (war && !war.orbat) {
      war.orbat = seedOrbat(this.ctx.world, seed);
      applyWar(this.ctx.world, war);
    }
    const groups = createCombat(this.ctx.world, seed).groups;
    const offers = war ? warOffers(this.ctx.world, seed, groups) : [];
    this.unflown = [];
    this.flankFlown = null;
    // nothing ready to fly, or you are wounded: the war turns without you (company.ts)
    const down = !co && this.company ? grounded(this.company) : null;
    if (war && down) {
      this.unflown = offers.map((o) => ({ kind: o.kind, zone: o.zone }));
      return this.go(new StandDownScreen(this, down, seed));
    }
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
    co?.send({ t: 'mission', mission: this.mission, region: regionFor(s), terrain: s.terrain, sector: this.built.sector, frontKm, strength, war: war?.zones ?? null, plan: war?.plan ?? null, orbat: war?.orbat ?? null, habits: war?.habits ?? null, bridges: war?.bridges ?? null, hokums: this.ctx.world.hokums ?? 0 });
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
    if (co.saved) {
      s.region = co.saved.region;
      s.terrain = co.saved.terrain;
    }
    this.ensureWorld();
  }

  /** The lead's orders reach the wingman: the same sector, the same front, the same mission. */
  private takeCoopMission(m: MissionMsg) {
    const co = this.coop!;
    const s = this.ctx.settings;
    co.saved ??= { region: s.region, terrain: s.terrain };
    // an older lead sends no sector: its region's first
    const sector = m.sector ?? 0;
    if (s.region !== m.region || s.terrain !== m.terrain || this.built.sector !== sector || this.built.region !== m.region || this.built.terrain !== m.terrain) {
      s.region = m.region;
      s.terrain = m.terrain;
      this.rebuildWorld(sector);
    }
    applyFront(this.ctx.world, m.frontKm, m.strength ?? null);
    // an older lead sends no zones: the straight line then
    applyWar(this.ctx.world, m.war ? { key: '', zones: m.war, plan: m.plan ?? undefined, orbat: m.orbat ?? undefined, habits: m.habits ?? undefined, bridges: m.bridges ?? undefined } : null);
    this.ctx.world.enemyLine = m.mission.line;
    // the same Hokums as the lead, so both place the same units
    this.ctx.world.hokums = m.hokums ?? 0;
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
    this.go(new Game(this.ctx, m, this.inKiowa ? this.kiowaLoadout : this.loadout, (r) => this.debrief(r), (g) => this.go(new KeysScreen(this, g)), co, this.company?.depot ?? null));
  }

  debrief(r: FlightReport) {
    hush();
    this.ctx.sound.update(null);
    this.ctx.sound.warning(false);
    this.ctx.sound.laser(false);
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
        this.ctx.sound.laser(false);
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
