// One mission's flight: start up at the home base, fly to the objectives, fight, and land
// again. The app (app.ts) runs the screens around it and gets a report when it ends.

import { isSpotted, lastSeen } from '../sim/spotting';
import { createCoop, MATE_TIMEOUT } from '../sim/coop';
import { CoopFlight, type Gone } from '../net/coopFlight';
import type { CoopSession } from '../net/session';
import { FULL_SCREEN } from './display';
import type { AppContext } from './app';
import { WorldView } from '../render/world';
import { baseAt, gridRef, HALF, terrainHeight, type World, type XZ } from '../sim/terrain';
import { firstOnMap, MAP_PICK_CODES, MAP_PICK_NONE, mapPickOrder, stepOnMap, type MapPickCode, type MapPoint } from './mapPicks';
import {
  createCombat, EASY_ROCKET_AZ, easyRocketCue, eyePos, hellfireStatus, MAX_STORED, noseAngles, gunState, rangeTo, rocketCue, weaponAccuracy, stepCombat, TADS_RANGE, threatPicture, unitCentre, type Combat, type CombatInput, type Stores, type Weapon,
} from '../sim/combat';
import { threatOf, unitName, UNIT_TYPES } from '../sim/units';
import { createLog, mark, sample, type FlightLog } from '../sim/flightlog';
import { createWingman, orderWing, ORDER_NAMES, WING_CALLSIGN, WING_ORDERS } from '../sim/wingman';
import { CLEAN_BONUS, QUICK_BONUS, UNSEEN_BONUS, type HelpUsed } from '../sim/scoring';
import { chat, createChat, flush, type ChatEvent, type ChatState } from '../sim/chatter';
import { canSpeak, hush, speak } from './voice';
import { actionFor, withKeys } from './keybinds';
import { LETTERS, LetterPicker, wantPicker, type PickResult } from './letterPicker';
import { drawTouch, type TouchExtras, type TouchMode } from './touch';
import { PAL } from '../render/palette';
import { newMouseStick, stepMouseStick, type MouseStick } from './mouseflight';
import { rng } from '../sim/math';
import { clockTime } from './menu';
import { CLASSIC_PICKS, SHIELD_PICKS, SIDE_PICKS, MFD_SCREEN, MFD_TITLE, WINDOW_HUD_AREA, windowBottom } from '../ui/cockpitLayout';
import { weaponsPick, type WeaponPick, type WeaponsPageState } from '../ui/weaponsPage';
import { type Gfx, H, PIXEL_ASPECT, W } from '../ui/gfx';
import { createHeli, noControls, stepHeli, type Env, type Heli } from '../sim/flight';
import { KT } from '../sim/math';
import { needOf, type Depot } from '../sim/company';
import { dryWeight, fuelTanks, isKiowa, oneSided, stingersAboard, storesFor, type AnyLoadout } from '../sim/loadout';
import { objectiveDone, SKIES, type Mission } from '../sim/mission';
import { decideFate, enemyNear, type Fate, type PilotStatus } from '../sim/fate';
import type { Ending } from '../sim/scoring';
import type { UnitKind } from '../sim/units';
import { saveSettings } from './settings';
import { createTeam, teamSpot } from '../sim/team';
import { eta } from '../sim/scout';
import type { MapTeam } from '../ui/screens';
import { masked, SKILL } from '../sim/enemy';
import { groundKt, hoverControls, startHover, type HoverHold } from '../sim/autopilot';
import { heightHoldCollective, nudgeHeightHold, startHeightHold, terrainWarning, type HeightHold } from '../sim/terrainfollow';
import { FT } from '../sim/math';
import { createDamage } from '../sim/damage';
import {
  answerChallenge, challengeDue, createClearance, forgetDistant, rearm, reinforce, repair, REARM_MINUTES, REPAIR_MINUTES,
  type Clearance,
} from '../sim/bases';
import { enemyTurn, HOT_REARM_MINUTES, sightingsOf } from '../sim/onpad';
import { baseOut, createRaid, raidPass, raidPlace, raidReports, stepRaid, type Raid } from '../sim/raid';
import { createDigIn, digInPass, stepDigIn, type DigIn } from '../sim/digin';
import { flashKind, type FlashKind, type FlashNews } from '../sim/flash';
import { orbatAfter, type Orbat } from '../sim/orbat';
import { enemySide } from '../sim/war';
import { flightStyle, type FlightStyle } from '../sim/learn';
import { createSearch, searchCircle, searchPass, stepSearch, type Search } from '../sim/search';
import { liveFixes } from '../sim/postfix';
import type { MapArty } from '../ui/mapdraw';
import { hasMortars, SHEAF as MORTAR_SHEAF } from '../sim/mortars';
import { BARRAGE_DOUBLE, hasBattery, missionsLeft, type FireCall } from '../sim/redleg';
import { hasCopperhead } from '../sim/copperhead';
import { hasIcm, shellSet } from '../sim/icm';
import { FIELD_RADIUS, hasMines, minefields } from '../sim/mines';
import { dudFields, dudLanding } from '../sim/duds';
import { contactPass, createContact, stepContact, type Contact } from '../sim/contact';
import { airmobilePass, createAirmobile, stepAirmobile, type Airmobile } from '../sim/airmobile';
import { createSupply, stepSupply, supplyPass, type Supply } from '../sim/supply';
import { createSappers, sappersBridge, sappersPass, stepSappers, type Sappers } from '../sim/sappers';
import type { OurLoss } from '../sim/front';
import { troopChange, troopNews } from '../sim/troops';
import { clamp, wrapPi } from '../sim/math';
import { drawCockpit, VIEW_CENTRE_Y, type CockpitState, type RadarPicture, type TargetMark, type Targeting } from '../ui/cockpit';
import { beamAngle, mastView, type MastView, RANGE as RADAR_RANGE, type ScanSource } from '../sim/radar';
import { scanAngle, THERMAL_RANGE } from '../sim/thermal';
import { onRadarScreen, PICK_REACH, radarBlipAt, stepRadarCursor, type PickedBlip } from '../ui/radarPick';
import { drawHud, markBox } from '../ui/hud';
import { drawChallenge, drawDamage, drawLanded, drawPause, drawResult, drawSectorMap, PAD_PAGE, PAUSE_PAGES, pauseTaps, RADIO_PAGE } from '../ui/screens';
import { sectorView } from '../ui/sectormap';
import { button, Hits } from '../ui/widgets';
import { PAPER, paperBar, paperPage } from '../ui/theme';
import { drawOrders } from './orders';
import { collectiveRate, mixAxis, WING_PAD_NAMES, type PadMode } from './gamepad';
import { airFrom, toWorld, troopsFrom } from '../ui/mapdraw';

const STEP = 1 / 60;
/** Collective lever speed in full travel per second (held, Shift held) and the smallest step for a tap. */
const COLLECTIVE_SLOW = 0.06;
const COLLECTIVE_FAST = 0.25;
const COLLECTIVE_TAP = 0.008;
/** Keys handled as single presses inside the simulation step. */
/** Metres per pixel on the cockpit map, from closest to widest. */
const MAP_SCALES = [4, 8, 15, 30, 60, 120];

/** "FLEW INTO THE TREES" -> "Flew into the trees". */
const sentenceCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

const SIM_KEYS = new Set(['KeyG', 'KeyJ', 'KeyK', 'Semicolon', 'PadBarrage', 'Quote', 'KeyT', 'KeyA', 'KeyD', 'KeyX', 'Digit1', 'Digit2', 'Digit3', 'KeyW', 'KeyS', 'Space', 'Tab', 'KeyB', 'Slash', 'Comma', 'BracketLeft', 'BracketRight', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'KeyF', 'KeyC', 'Digit8', 'Digit0']);
type CrtMode = 'tads' | 'map' | 'down' | 'msg' | 'radar' | 'thermal' | 'wpn';
/** The centre screen's pages in N order; the radar page only where there is a radar (radarOn). */
const CRT_PAGES: CrtMode[] = ['tads', 'map', 'down', 'msg', 'radar', 'thermal', 'wpn'];
/** Seconds between looks at whether the radar dome sees over the crest toward the INS cross. */
const MAST_LOOK = 0.25;
/** Seconds within which a map pick pressed again walks on through the same order. */
const MAP_PICK_AGAIN = 3;
/** Seconds the wingman's order menu waits for a number. */
const WING_MENU_TIME = 5;
const WINCHESTER: Record<Weapon, string> = { hellfire: 'HELLFIRES', rockets: 'ROCKETS', sidewinder: 'SIDEWINDERS', cannon: 'GUN', starstreak: 'STARSTREAKS' };
/** The ground unit that asks for help with the secondary. */
const HELP_CALLSIGN = 'IRON 6';
/** Radio messages kept for the pause card. */
const RADIO_LOG = 14;
/** The clock hour (1 to 12) of a point seen from the helicopter. */
function clockHour(h: Heli, x: number, z: number): number {
  const b = Math.atan2(x - h.x, -(z - h.z)) - h.heading;
  const hour = ((Math.round((b / (2 * Math.PI)) * 12) % 12) + 12) % 12;
  return hour === 0 ? 12 : hour;
}
const SHOT_NAMES: Record<Weapon, string> = { hellfire: 'HELLFIRE', rockets: 'ROCKETS', sidewinder: 'AIM-9', cannon: '30MM GUN', starstreak: 'STARSTREAK' };
const WEAPON_KEYS: Record<string, Weapon> = { Digit4: 'sidewinder', Digit5: 'rockets', Digit6: 'hellfire', Digit7: 'cannon' };
/** How a flight ended, for the debrief. */
export interface FlightReport {
  /** The sector's Hokum (PLAN.md section 33): met this flight, or every one shot down. */
  hokum?: 'met' | 'down';
  ending: Ending;
  primary: boolean;
  secondary: boolean;
  kills: UnitKind[];
  elapsed: number;
  hits: number;
  friendlyKills: number;
  lines: string[];
  /** A training flight: shown in the debrief but not scored or recorded. */
  training: boolean;
  night: boolean;
  /** Hurt in flight or in the crash: a Purple Heart. */
  wounded: boolean;
  /** Killed or taken prisoner ends the pilot's career. */
  status: PilotStatus;
  /** Where you flew and what happened, for the replay map. */
  log: FlightLog;
  /** Enemy units the wingman destroyed: half points. */
  wingKills: UnitKind[];
  /** Enemy units our battery destroyed on your call: half value. */
  artyKills: UnitKind[];
  /** Enemy tanks left disabled (immobilized or blinded), not destroyed: half value. */
  disabled: UnitKind[];
  /** Help asked for: it costs points. */
  help: HelpUsed;
  /** A standoff strike's primary achieved without the umbrella ever seeing you: a bonus. */
  unseen: boolean;
  /** Flash traffic beaten: a Hind raid on one of our bases (raid.ts) or a column stopped (digin.ts): a bonus. */
  quick: boolean;
  /** The raid beaten before either Hind reached the base (raid.ts): a bonus on top. */
  clean: boolean;
  /** Where a column dug in (digin.ts): the war makes that zone stronger for the enemy. */
  dugIn: XZ[];
  /** Bridges the enemy's sappers dropped (sappers.ts): not yours, in the debrief. */
  sapped: number[];
  /** Dud fields this flight's ICM left (duds.ts, PLAN.md 39.3): the war keeps them. */
  duds: XZ[];
  /** Our minefields laid this flight (mines.ts, 39.4): they last into the war turn after it. */
  mines: XZ[];
  /** Our troops (troops.ts): each zone's change in our strength, and a line on how they did. */
  troops: { zone: number; change: number }[];
  troopNews: string;
  /** For the war (front.ts): every enemy unit destroyed this flight, by anyone, and our losses. */
  destroyed: UnitKind[];
  losses: OurLoss[];
  /** The same with where each happened, for the war's zones (war.ts). */
  killsAt: { kind: UnitKind; x: number; z: number }[];
  lossesAt: { loss: OurLoss; x: number; z: number }[];
  /** With the war: what the flight left of the enemy's groups (orbat.ts), and how you fought (learn.ts). */
  orbat?: Orbat;
  style?: FlightStyle;
  /** For the company's depot (company.ts): missiles and rockets fired, and what was still aboard at the end. */
  spent?: { hellfire: number; longbow: number; rockets: number; sidewinder: number; starstreak: number };
  aboard?: { hellfire: number; longbow: number; rockets: number; sidewinder: number; starstreak: number };
  /** The AI wingman went down. */
  wingLost?: boolean;
}

type Mode = 'flying' | 'map' | 'paused' | 'ended' | 'challenge' | 'landed' | 'damage' | 'orders';

export class Game {
  private world: World;
  /** Chosen on the assignment screen; fixed for the flight. */
  readonly night: boolean;
  readonly training: boolean;
  private view: WorldView;
  private env: Env;
  private heli!: Heli;
  private mode: Mode = 'flying';
  private pausedFrom: Mode = 'flying';
  /** Where the orders page was opened: the pause card or the map, where it goes back to. */
  private ordersFrom: 'paused' | 'map' = 'paused';
  /** Co-op: the other pilot paused the flight (their name), or null when you did. */
  private pausedBy: string | null = null;
  /** The pause card's page: keys for flying, for combat, then the spotters. */
  private pausePage = 0;
  private look: -1 | 0 | 1 = 0;
  private crtMode: CrtMode = 'msg';
  /** The page the target camera took over from, to go back to once there is no target. */
  private crtBeforeTads: CrtMode | null = null;
  /** Seconds with neither a lock nor a TARGET prompt. */
  private noTargetFor = 0;
  /** Zoom step of the small map: metres per pixel is MAP_SCALES[mapZoom]. */
  private mapZoom = 3;
  private message = '';
  private messageAt = 0;
  private unread = false;
  private tutorial = 0;
  /** The ground team has called in on the radio. */
  private teamHailed = false;
  private insX = 0;
  private insZ = 0;
  private flash = 0;
  /** The clock runs at 2x (=), on the map and in flight. */
  /** The clock's rate: 1, 2 or 4 (=). */
  private timeRate = 1;
  private endTimer = 0;
  private resultLines: string[] = [];
  private hits = new Hits();
  /** The report has gone to the debrief. */
  private done = false;
  private acc = 0;
  private ending: Ending = 'abort';
  private fate: Fate = { wounded: false, status: 'active' };
  private primaryDone = false;
  private secondaryDone = false;
  private combat!: Combat;
  private liftoffAt = 0;
  /** Each base's view of us: cleared, hostile, or not yet asked. */
  private clearance: Clearance[] = [];
  private challengeBase = -1;
  private reply = '';
  /** The after-landing menu: which base we are on (-1 outside any), the damage list, the last service. */
  private landedBase = -1;
  /** Flash traffic (flash.ts): the Hind raid on one of our bases (raid.ts), or the dig-in race (digin.ts). */
  private raid: Raid | null = null;
  private digIn: DigIn | null = null;
  private search: Search | null = null;
  private contact: Contact | null = null;
  private airmobile: Airmobile | null = null;
  private supply: Supply | null = null;
  private sappers: Sappers | null = null;
  private inspect = false;
  private serviceNote = '';
  /** What HQ heard the enemy doing while we were on the ground (onpad.ts). */
  private intel = '';
  /** The combat's unitsVersion the drawing was built for: units added or brought back rebuild it. */
  private unitsSeen = 0;
  /** Off the ground since the last shut-down, so the next shut-down opens the menu. */
  private flown = false;
  private clock = 0;
  /** The flight recorder, for the replay map after the debrief. */
  private log: FlightLog = createLog();
  /** Enemy units that have seen us at least once (each is marked on the replay once). */
  private seenBy = new Set<number>();
  /** Radio chatter (chatter.ts) and the last messages, for the pause card's radio page. */
  private chat: ChatState = createChat(Math.random);
  private radioLog: { t: number; msg: string }[] = [];
  /** The countersign without a keyboard. */
  private picker = new LetterPicker(LETTERS);
  /** Mouse flying: the virtual cyclic the captured mouse moves. */
  private mouseStick: MouseStick = newMouseStick();
  /** The mouse flying prompt has been given this flight. */
  private mouseTold = false;
  /** When the wingman's order menu was opened (it takes a number for a few seconds). */
  private wingMenuAt = -99;
  /** Fuel at take-off, for the bingo call. */
  private fuelFull = 1;
  /** Seconds into the flight the ground asks for help with the secondary. */
  private helpAt = 0;

  constructor(
    private ctx: AppContext,
    readonly mission: Mission,
    private loadout: AnyLoadout,
    private onDone: (r: FlightReport) => void,
    /** Open the KEYS page from the pause card; it comes back to this flight. */
    private onKeys?: (back: Game) => void,
    /** Co-op: the room this flight is flown in with another player. */
    private coop?: CoopSession,
    /** The company's depot at take-off (company.ts), which a rearm draws on; none without a company. */
    private depot: Depot | null = null,
  ) {
    this.world = ctx.world;
    this.night = mission.night;
    this.training = ctx.settings.training;
    this.view = ctx.view;
    // the wind blows from windFrom, so the air moves the opposite way
    const toward = ((mission.windFrom + 180) * Math.PI) / 180;
    const w = mission.windKt * KT;
    this.env = { world: this.world, windX: Math.sin(toward) * w, windZ: -Math.cos(toward) * w, tempF: mission.tempF, turbulence: SKIES[mission.sky].turbulence };
    this.view.setVisibility(mission.visibility);
    this.newFlight();
  }

  private get settings() {
    return this.ctx.settings;
  }

  /** What the pad's buttons do: fly in the air and on the map, menus on the cards, the letter picker for the countersign. */
  padMode(): PadMode {
    if (this.mode === 'flying' || this.mode === 'map') return this.wingMenuOpen() ? 'wingMenu' : this.mode === 'map' ? 'map' : 'flight';
    if (this.mode === 'challenge') return 'typing';
    return 'gameMenu';
  }

  /** The wingman's order menu is waiting for a number (or a pad button). */
  private wingMenuOpen(): boolean {
    return this.combat.wing !== null && this.heli.time - this.wingMenuAt < WING_MENU_TIME;
  }

  /**
   * A prompt naming keys, pad buttons or the on-screen touch controls; {Code} in the key form
   * becomes the key bound to that action. The touch form is the pad's unless given.
   */
  private hint(key: string, pad: string, touch = pad): string {
    return this.input.touchActive ? touch : this.input.padActive ? pad : withKeys(this.settings.keys, key);
  }

  /** The touch controls are up in flight and on the map (touch.ts). */
  fullscreenButton(): boolean {
    return this.mode === 'paused';
  }

  touchMode(): TouchMode {
    return this.mode === 'flying' ? 'flight' : this.mode === 'map' ? 'map' : null;
  }

  /** What the touch buttons say now: the start-up button follows the pad's Y. */
  private touchExtras(): TouchExtras {
    const h = this.heli;
    const team = this.combat.team;
    const y = this.padY()[0];
    const yLabel = y === 'KeyL' ? 'HEIGHT' : y === 'Digit1' || y === 'Digit2' ? 'START' : this.padY().length === 1 ? 'ROTOR' : 'STOP';
    const wing = this.combat.wing !== null && this.combat.wing.mode !== 'down' && this.combat.wing.mode !== 'wreck';
    return {
      yLabel: h.crashed ? 'HEIGHT' : yLabel, lase: !!team && team.state !== 'lost', scout: !!team?.scout && team.state !== 'lost', wing, wingMenu: wing && this.wingMenuOpen(),
      // co-op: one clock for both, so no fast time
      fast: this.coopFlight ? null : this.timeRate,
      nightVision: this.night ? this.settings.nightVision : null,
      irJam: this.combat.irJam, radarJam: this.combat.radarJam,
      radar: this.radarOn(),
      scanning: this.combat.thermal.scanAt !== null,
      // the panel's or side console's pick buttons, so a finger on one is not taken for a thumb pad
      panel: this.mode === 'flying' ? this.panelPicks() : [],
    };
  }

  /** An action's key is held down, by its binding. */
  private held(code: string): boolean {
    return this.input.held(code, this.settings.keys);
  }

  /** How to start up: one engine in the Kiowa, two in the Apache. */
  private startHint(): string {
    return isKiowa(this.loadout) ? this.hint('PRESS {Digit1} TO START THE ENGINE', 'PRESS Y TO START THE ENGINE', 'TAP START TO START THE ENGINE')
      : this.hint('PRESS {Digit1} AND {Digit2} TO START ENGINES', 'PRESS Y TO START ENGINES', 'TAP START TO START ENGINES');
  }

  /** Pad Y: height hold in the air; on the ground the next start-up step, or shut-down. */
  private padY() {
    const h = this.heli;
    if (!h.onGround || h.crashed) return ['KeyL'];
    if (!h.engOn[0] || !h.engOn[1]) return [...(h.engOn[0] ? [] : ['Digit1']), ...(h.engOn[1] ? [] : ['Digit2'])];
    if (!h.rotorEngaged) return ['Digit3'];
    return ['Digit3', 'Digit1', 'Digit2'];
  }

  /** Pad RB: the next weapon that has stores left, in the 4 to 7 key order; rockets step HE, then flechettes. */
  private padWeapon(): string {
    const c = this.combat;
    if (c.selected === 'rockets' && c.warhead === 'he' && c.stores.flechette > 0) return 'Digit5';
    // AIM-9, then the Starstreak
    if (c.selected === 'sidewinder' && c.stores.starstreak > 0) return 'Digit4';
    const order = ['Digit4', 'Digit5', 'Digit6', 'Digit7'];
    const now = order.findIndex((k) => WEAPON_KEYS[k] === (c.selected === 'starstreak' ? 'sidewinder' : c.selected));
    const left = (k: string) => c.stores[WEAPON_KEYS[k]] + (k === 'Digit4' ? c.stores.starstreak : 0);
    for (let i = 1; i <= order.length; i++) {
      const k = order[(now + i) % order.length];
      if (left(k) > 0) return k;
    }
    return order[(now + 1) % order.length];
  }
  private get display() {
    return this.ctx.display;
  }
  private get input() {
    return this.ctx.input;
  }
  private get sound() {
    return this.ctx.sound;
  }

  private save() {
    saveSettings(this.settings);
  }

  /** Enemy helicopters HQ reports while their flash traffic is on: the raid's Hinds, the Hips and their escort. */
  private reportedAir(): number[] {
    return [
      // the raid's Hinds as they are only once you have had them in sight: before that, HQ's reports (raidReports)
      ...(this.raid?.state === 'on' && this.raid.contact ? this.raid.ids : []),
      ...(this.airmobile?.state === 'on' ? [...this.airmobile.hips.map((f) => f.id), this.airmobile.escort] : []),
      ...(this.supply?.state === 'on' && this.supply.carrier === 'hips' ? this.supply.ids : []),
    ];
  }

  /** Units you destroyed so far, enemy only (the wingman's are its own). */
  private kills(): UnitKind[] {
    return this.combat.units.filter((u) => !u.alive && u.enemy && !u.killer).map((u) => u.kind);
  }

  /** With the war: what this flight left of the enemy's stored groups, and how you fought. */
  private warMemory(): Pick<FlightReport, 'orbat' | 'style' | 'hokum'> {
    const war = this.world.war;
    if (!war?.orbat || this.training) return {};
    const c = this.combat;
    const hokums = c.units.filter((u) => u.kind === 'hokum' && u.enemy);
    return {
      orbat: orbatAfter(c.units, c.groups, war.orbat),
      style: flightStyle(c.units, this.log.track, (x, z) => enemySide(this.world, x, z), this.primaryDone),
      // the sector's Hokum, met or shot down (hokum.ts): the war remembers it
      hokum: hokums.length && hokums.every((u) => !u.alive) ? 'down' : c.hokumMet ? 'met' : undefined,
    };
  }

  /** Our battery and mortars on the sector map: the calls on their way and missions left; null with neither. */
  private mapArty(): { calls: MapArty[]; missions: string; mortars: string | null; shell: string | null } | null {
    const c = this.combat;
    const guns = hasBattery(c), tubes = hasMortars(c);
    if (this.training || (!guns && !tubes)) return null;
    const m = c.redleg.mission, mo = c.redleg.mortars;
    const calls: MapArty[] = [];
    if (m) calls.push({ x: m.aim[0], z: m.aim[2], r: m.sheaf * 2, label: m.phase === 'effect' ? 'SPLASH' : 'REDLEG' });
    if (mo.mission) calls.push({ x: mo.mission.aim[0], z: mo.mission.aim[2], r: MORTAR_SHEAF * 2, label: mo.mission.phase === 'effect' ? 'SPLASH' : 'MORTARS' });
    const cu = c.redleg.copperhead;
    if (cu.shell) calls.push({ x: cu.shell.aim[0], z: cu.shell.aim[2], r: 20, label: cu.shell.splash ? 'LASE' : 'CPHD' });
    const fa = c.redleg.mines.fascam;
    if (fa) calls.push({ x: fa.aim[0], z: fa.aim[2], r: FIELD_RADIUS, label: 'FASCAM' });
    for (const f of minefields(this.world)) calls.push({ x: f.x, z: f.z, r: f.r, label: 'MINES', mine: true });
    for (const d of dudFields(c, this.world)) calls.push({ x: d.x, z: d.z, r: d.r, label: 'DUDS', dud: true });
    return {
      calls,
      // the Copperheads left ride along, the panel is short: "3 + 2 CPHD" is 3 missions and 2 Copperheads
      // with ICM set, its missions left in the Copperheads' place: "3 + 2 ICM"
      missions: !guns ? '' : m || cu.shell || fa ? 'FIRING' : c.time < c.redleg.readyAt ? 'RELAYING'
        : shellSet(c) === 'icm' ? `${missionsLeft(c)} + ${c.redleg.icmLeft} ICM`
        : shellSet(c) === 'mines' ? `${missionsLeft(c)} + ${c.redleg.mines.left} MINES`
        : hasCopperhead(c) ? `${missionsLeft(c)} + ${cu.left} CPHD` : `${missionsLeft(c)} LEFT`,
      mortars: !tubes ? null : mo.mission ? 'FIRING' : c.time < mo.readyAt ? 'RELAYING' : `${mo.missions} LEFT`,
      shell: guns && (hasIcm() || hasMines()) ? `SHELL ${shellSet(c).toUpperCase()}` : null,
    };
  }

  private report(): FlightReport {
    return {
      ending: this.ending,
      primary: this.primaryDone,
      secondary: this.secondaryDone,
      training: this.training,
      night: this.night,
      kills: this.kills(),
      wingKills: this.combat.units.filter((u) => !u.alive && u.enemy && u.killer === 'wing').map((u) => u.kind),
      artyKills: this.combat.units.filter((u) => !u.alive && u.enemy && u.killer === 'arty').map((u) => u.kind),
      disabled: this.combat.units.filter((u) => u.alive && u.enemy && (u.immobile || u.blind || u.crippled)).map((u) => u.kind),
      help: { ...this.combat.help, wingman: this.combat.wing !== null },
      unseen: this.unseen(),
      quick: this.raid?.state === 'beaten' || this.digIn?.state === 'beaten' || this.search?.state === 'beaten' || this.contact?.state === 'beaten' || this.airmobile?.state === 'beaten' || this.supply?.state === 'beaten' || this.sappers?.state === 'beaten',
      clean: !!this.raid?.clean,
      // a dug-in column, and an air assault's troops on the ground: a stronger enemy where they are
      dugIn: [...(this.digIn?.state === 'dug' ? [this.digIn.at] : []), ...(this.airmobile?.state === 'landed' ? [this.airmobile.lz] : [])],
      sapped: [
        ...(this.sappers?.state === 'blown' ? [this.sappers.bridge] : []),
        ...(this.combat.troops.column?.seize?.state === 'blown' ? [this.combat.troops.column.seize.bridge] : []),
        ...(this.raid?.state === 'lost' && this.raid.bridge >= 0 ? [this.raid.bridge] : []),
      ],
      duds: [...this.combat.redleg.duds],
      mines: minefields(this.world).map((f): XZ => [f.x, f.z]),
      troops: this.world.war ? troopChange(this.combat, this.world.war) : [],
      troopNews: troopNews(this.combat),
      destroyed: this.combat.units.filter((u) => !u.alive && u.enemy).map((u) => u.kind),
      losses: this.losses().map((l) => l.loss),
      spent: { ...this.combat.spent },
      // laser Hellfires and Longbows apart, as the depot keeps them
      aboard: needOf(this.combat.stores),
      wingLost: !!this.combat.wing && (this.combat.wing.mode === 'down' || this.combat.wing.mode === 'wreck'),
      killsAt: this.combat.units.filter((u) => !u.alive && u.enemy).map((u) => ({ kind: u.kind, x: u.x, z: u.z })),
      lossesAt: this.losses(),
      ...this.warMemory(),
      elapsed: this.heli.time,
      hits: this.combat.damage.hits,
      friendlyKills: this.combat.friendlyKills,
      lines: this.resultLines,
      wounded: this.fate.wounded,
      status: this.fate.status,
      log: this.log,
    };
  }

  /** Our side's losses this flight, for the war: the ground team or scout, the wingman, our own units. */
  private losses(): { loss: OurLoss; x: number; z: number }[] {
    const c = this.combat;
    const home = this.world.home;
    const out: { loss: OurLoss; x: number; z: number }[] = [];
    if (c.team?.state === 'lost') out.push({ loss: c.team.scout ? 'scout' : 'team', x: c.team.p[0], z: c.team.p[2] });
    if (c.wing && (c.wing.mode === 'down' || c.wing.mode === 'wreck')) out.push({ loss: 'wingman', x: c.wing.x, z: c.wing.z });
    // our own units destroyed: where the dead ones are, or home when they cannot be told apart
    // (our troops you hit count in the zones' strength through troopChange, not here)
    const dead = c.units.filter((u) => !u.alive && !u.enemy && !u.troop);
    const troopsHit = c.units.filter((u) => !u.alive && u.troop && u.killer !== 'troops' && u.killer !== 'mate').length;
    for (let i = 0; i < c.friendlyKills - troopsHit; i++) out.push({ loss: 'own', x: dead[i]?.x ?? home.x, z: dead[i]?.z ?? home.z });
    // a base put out of action (a bridge the raid dropped is down in the war instead: HOLD IT)
    if (this.raid?.state === 'lost' && this.raid.bridge < 0) {
      const b = this.world.bases[this.raid.base] ?? home;
      out.push({ loss: 'base', x: b.x, z: b.z });
    }
    // your own aircraft, shot down or crashed: where it fell (PLAN.md 20.5)
    if (this.ending === 'crash') out.push({ loss: 'apache', x: this.heli.x, z: this.heli.z });
    return out;
  }

  /** A standoff strike flown as meant: the primary achieved and no unit of the umbrella ever saw you. */
  private unseen(): boolean {
    return this.mission.standoff && this.primaryDone && ![...this.seenBy].some((i) => this.combat.units[i].umbrella);
  }

  private newFlight() {
    const home = this.world.home;
    // co-op: the wingman starts beside the lead, not inside it
    const hx = home.x + (this.coop?.role === 'guest' ? 25 : 0);
    this.heli = createHeli(hx, home.z, 0, terrainHeight(this.world, hx, home.z), isKiowa(this.loadout) ? 'kiowa' : undefined);
    this.heli.dryLb = dryWeight(this.loadout);
    this.heli.fuel = fuelTanks(this.loadout);
    this.ending = 'abort';
    this.fate = { wounded: false, status: 'active' };
    this.primaryDone = false;
    this.secondaryDone = false;
    this.mode = 'flying';
    this.look = 0;
    this.crtMode = 'msg';
    this.crtBeforeTads = null;
    this.tutorial = 0;
    this.teamHailed = false;
    this.flash = 0;
    this.timeRate = 1;
    this.endTimer = 0;
    this.insX = this.mission.primary.x;
    this.insZ = this.mission.primary.z;
    this.combat = createCombat(this.world, this.mission.seed, this.mission.umbrella, this.mission.ground ?? null, [this.mission.primary.x, this.mission.primary.z]);
    // DROP THE BRIDGE (PLAN.md 24.5): done when a span of it falls
    if (this.mission.bridge != null) this.combat.bridgeGoal = { bridge: this.mission.bridge, done: false };
    // ?flash=raid (or digin, search, ...) forces that flash traffic, due 20 s after lift-off: for testing
    const forced = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('flash') as FlashKind | null : null;
    // no sappers flash on TAKE THE BRIDGE INTACT: that mission has its own
    const flash = forced ?? flashKind(this.mission.seed, !!this.world.war, sappersBridge(this.world) >= 0 && !this.mission.ground?.seize);
    this.raid = createRaid(this.mission.seed, flash === 'raid');
    this.digIn = createDigIn(this.mission.seed, flash === 'digin');
    this.search = createSearch(this.mission.seed, flash === 'search');
    this.contact = createContact(this.mission.seed, flash === 'contact');
    this.airmobile = createAirmobile(this.mission.seed, flash === 'airmobile');
    this.supply = createSupply(this.mission.seed, flash === 'supply');
    this.sappers = createSappers(this.mission.seed, flash === 'sappers');
    if (forced) for (const t of [this.raid, this.digIn, this.search, this.contact, this.airmobile, this.supply, this.sappers]) t.dueAir = t.retryAir = 20;
    this.log = createLog();
    this.seenBy.clear();
    this.chat = createChat(rng(this.mission.seed * 17 + 5));
    this.radioLog = [];
    this.fuelFull = Math.max(1, this.heli.fuel[0] + this.heli.fuel[1]);
    this.helpAt = 240 + (this.mission.seed % 120);
    this.combat.stores = storesFor(this.loadout);
    this.combat.stingers = stingersAboard(this.loadout);
    this.combat.sides = oneSided(this.loadout);
    this.combat.skill = SKILL[this.mission.line];
    this.combat.line = this.mission.line;
    this.combat.night = this.night;
    this.combat.airSight = SKIES[this.mission.sky].sight;
    this.combat.team = this.mission.team ? createTeam(this.world, this.mission.team) : null;
    this.combat.wing = this.settings.wingman && !this.training ? createWingman(this.world, this.heli) : null;
    // a standoff strike's orders send the guns along: fire missions are free
    this.combat.redleg.free = !!this.mission.standoff;
    this.startCoop();
    this.wingMenuAt = -99;
    this.mouseTold = false;
    this.combat.react.on = this.settings.enemyReactions;
    this.combat.react.wind = [this.env.windX, this.env.windZ];
    this.hover = null;
    this.heightHold = null;
    this.view.combat.setUnits(this.combat.units);
    this.unitsSeen = this.combat.unitsVersion;
    this.intel = '';
    this.clearance = createClearance(this.world);
    this.challengeBase = -1;
    this.flown = false;
    this.radio(this.startHint());
  }

  private radio(msg: string) {
    // {Code} tokens name the key bound to that action now
    msg = withKeys(this.settings.keys, msg);
    this.message = msg;
    this.messageAt = this.heli.time;
    this.radioLog.push({ t: this.heli.time, msg });
    if (this.radioLog.length > RADIO_LOG) this.radioLog.shift();
    if (this.settings.voice) speak(msg);
    // the message runs along the foot of the window, so it is only missed when looking out the side
    this.unread = this.crtMode !== 'msg' && !this.settings.hud && this.look !== 0;
    this.sound.chirp();
  }

  /** Step the centre screen through its pages: forward with N or a click on it, back with Shift+N. */
  private cycleCrt(step: 1 | -1) {
    const pages = CRT_PAGES.filter((p) => (p !== 'radar' || this.radarOn()) && (p !== 'wpn' || this.weaponsPageOn()));
    const i = pages.indexOf(this.crtMode);
    this.setCrt(pages[(i + step + pages.length) % pages.length]);
  }

  /** The weapons page: on the panels without the stores strip (the modern Apache's, the Kiowa's). */
  private weaponsPageOn(): boolean {
    return this.heli.frame === 'kiowa' || this.settings.cockpit !== 'classic';
  }

  /** What the weapons page shows and picks from. */
  private weaponsState(): WeaponsPageState {
    const c = this.combat;
    return { loadout: this.loadout, stores: c.stores, selected: c.selected, warhead: c.warhead, hellfireKind: c.hellfireKind, kiowa: this.heli.frame === 'kiowa' };
  }

  /** The mast radar (PLAN.md 22.4): Realistic flight, the modern Apache; the Kiowa and the 1989 panel have none. */
  private radarOn(): boolean {
    return this.settings.realisticFlight && this.heli.frame !== 'kiowa' && this.settings.cockpit !== 'classic';
  }

  /** Shift+R: sweep the radar, or say why there is none (its power comes from the engines' generators). */
  private radarKey(): boolean {
    const powered = this.heli.engOn[0] || this.heli.engOn[1];
    if (this.radarOn() && powered) return true;
    const c = this.combat;
    c.note = this.heli.frame === 'kiowa' ? 'NO RADAR ON THE KIOWA' : this.settings.cockpit === 'classic' ? 'NO RADAR IN THE 1989 COCKPIT' : !this.radarOn() ? 'RADAR: REALISTIC FLIGHT ONLY' : 'RADAR: NO POWER. START AN ENGINE';
    c.noteAt = c.time;
    return false;
  }

  /** The radar or thermal page is up: contacts to pick and store. */
  private scanPage(): ScanSource | null {
    return this.crtMode === 'radar' || this.crtMode === 'thermal' ? this.crtMode : null;
  }

  /** Low and slow behind cover: does the radar dome see the ground at the INS cross, and the body show? Null when it is no question. */
  private mastCue(): MastView | null {
    const h = this.heli;
    if (!this.radarOn() || h.onGround || h.agl > 60 || Math.hypot(h.vx, h.vz) > 25) return null;
    if (Math.abs(h.time - this.mastAt) >= MAST_LOOK) {
      this.mastAt = h.time;
      this.mastSees = mastView(this.world, h, this.insX, this.insZ);
    }
    return this.mastSees;
  }

  /** A page picked by hand: no automatic return from the target camera after this. */
  private setCrt(m: CrtMode) {
    this.crtMode = m;
    this.crtBeforeTads = null;
    if (m === 'msg') this.unread = false;
  }

  // ---------------------------------------------------------------- input

  private handleKeys() {
    for (const key of this.input.takeKeys()) {
      const { char, shift } = key;
      let code = key.code;
      // in flight a key does the action it is bound to (keybinds.ts); pad and mouse buttons already name theirs
      if (!key.direct && (this.mode === 'flying' || this.mode === 'map')) code = actionFor(this.settings.keys, code);
      this.sound.start();
      if (code === 'PadWeapon') code = this.padWeapon();
      if (code === 'PadY') {
        const codes = this.padY();
        if (codes[0] === 'KeyL') code = 'KeyL';
        else {
          if (this.mode === 'flying') this.pendingEdges.push(...codes);
          continue;
        }
      }
      // the challenge takes typed letters, so no other key works while it is open
      if (this.mode === 'challenge') {
        this.challengeKey(code, char);
        continue;
      }
      // the pad on the radar page: hold LT and LEFT / RIGHT walk brackets over the contacts; LT let go picks
      if (this.mode === 'flying' && key.direct && this.input.padActive && this.scanPage() && (code === 'BracketLeft' || code === 'BracketRight')) {
        this.radarCursorStep(code === 'BracketLeft' ? -1 : 1);
        continue;
      }
      if (code === 'PadChordEnd') {
        if (this.mode === 'flying') this.radarCursorPick();
        continue;
      }
      // the wingman's orders: . opens the menu on the radio, then a number
      if (this.combat.wing && (this.mode === 'flying' || this.mode === 'map')) {
        if (code === 'Period') {
          this.wingMenuAt = this.heli.time;
          // on a touch screen the orders come up as buttons along the top (touch.ts)
          if (key.direct && this.input.touchActive) this.radio(`${this.combat.wing.callsign}: TAP AN ORDER`);
          else {
            const names = key.direct && this.input.padActive ? WING_PAD_NAMES : WING_ORDERS.map((_, i) => `${i + 1}`);
            this.radio(`${this.combat.wing.callsign}: ${WING_ORDERS.map((o, i) => `${names[i]} ${ORDER_NAMES[o]}`).join(' ')}`);
          }
          continue;
        }
        // the number keys as they are, whatever the flight actions on them were moved to
        const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(key.code);
        if (n >= 0 && this.wingMenuOpen()) {
          this.wingMenuAt = -99;
          const before = this.combat.alertAt;
          orderWing(this.combat, this.combat.wing, WING_ORDERS[n], this.world);
          // its answer goes out on the radio now (the combat step only passes on its own alerts)
          if (this.combat.alertAt !== before) this.radio(this.combat.alert);
          else if (this.combat.noteAt === this.combat.time) this.radio(this.combat.note);
          continue;
        }
      }
      if (code === 'KeyO') {
        this.settings.retro = !this.settings.retro;
        this.display.setRetro(this.settings.retro);
        this.save();
        continue;
      }
      if (code === 'KeyH') {
        this.settings.hud = !this.settings.hud;
        if (this.settings.hud) this.unread = false;
        this.save();
        continue;
      }
      if (code === 'KeyU') {
        this.settings.windowHud = !this.settings.windowHud;
        this.save();
        continue;
      }
      if (code === 'KeyV') {
        this.settings.sound = !this.settings.sound;
        this.sound.setEnabled(this.settings.sound);
        this.save();
        this.radio(this.settings.sound ? 'SOUND ON' : 'SOUND OFF. {KeyV} TURNS IT ON');
        continue;
      }
      if (code === 'KeyY') {
        this.settings.nightVision = !this.settings.nightVision;
        this.save();
        if (this.night) this.radio(this.settings.nightVision ? 'NIGHT VISION ON' : this.hint('NIGHT VISION OFF. {KeyY} TURNS IT ON', 'NIGHT VISION OFF. HOLD DOWN TURNS IT ON', 'NIGHT VISION OFF. NVG TURNS IT ON'));
        continue;
      }
      if ((this.mode === 'flying' || this.mode === 'map') && SIM_KEYS.has(code)) {
        // F and C mean something else with Shift, judged at the moment of the press
        this.pendingEdges.push(shift && (code === 'KeyF' || code === 'KeyC' || code === 'KeyT' || code === 'KeyK') ? `Shift+${code}` : code);
      }
      switch (this.mode) {
        case 'paused':
          if (code === 'KeyP' || code === 'Escape') this.resume();
          else if (code === 'KeyF') this.settings.realisticFlight = !this.settings.realisticFlight;
          else if (code === 'KeyG') this.settings.realisticLanding = !this.settings.realisticLanding;
          else if (code === 'KeyT') this.settings.pedalMode = this.settings.pedalMode === 'tap' ? 'hold' : 'tap';
          else if (code === 'KeyK') this.settings.classicSight = !this.settings.classicSight;
          else if (code === 'KeyL') this.settings.cockpit = this.settings.cockpit === 'classic' ? 'modern' : 'classic';
          else if (code === 'KeyB') this.settings.autoFire = !this.settings.autoFire;
          else if (code === 'KeyR' && this.pausePage === RADIO_PAGE && canSpeak()) {
            this.settings.voice = !this.settings.voice;
            if (!this.settings.voice) hush();
          }
          else if (code === 'KeyS') this.pausePage = (this.pausePage + 1) % PAUSE_PAGES;
          else if (code === 'KeyM') this.openOrders();
          else if (code === 'KeyC' && this.onKeys) {
            this.onKeys(this);
            return;
          }
          else if (code === 'KeyN') {
            this.ending = 'abort';
            this.coopLeave('left');
            this.onDone(this.report());
            return;
          }
          this.save();
          break;
        case 'orders':
          // back to the pause card or the map it was opened from
          if (code === 'KeyM' || code === 'Escape' || code === 'KeyP' || code === 'Enter' || code === 'Space') this.mode = this.ordersFrom;
          break;
        case 'damage':
          if (code === 'KeyI' || code === 'Escape' || code === 'Enter' || code === 'Space') this.mode = this.pausedFrom;
          else if (code === 'KeyP') {
            this.mode = 'paused';
            this.pausedBy = null;
            this.coopFlight?.setPause(true);
          }
          break;
        case 'landed':
          if (this.landedKey(code)) return;
          break;
        case 'ended':
          if ((code === 'Space' || code === 'Enter') && this.endTimer > 1) {
            this.finish();
            return;
          }
          break;
        case 'map':
          if (code === 'KeyM' || code === 'Escape') this.mode = 'flying';
          else if (code === 'Enter') this.openOrders();
          else if (code === 'KeyP') this.pause();
          else if (code === 'KeyI') this.damageReport();
          else if (code === 'Equal') this.toggleFastTime();
          break;
        case 'flying':
          if (code === 'KeyP' || code === 'Escape') this.pause();
          else if (code === 'KeyM') this.mode = 'map';
          else if (code === 'KeyI') this.damageReport();
          else if (code === 'KeyQ') this.look = -1;
          else if (code === 'KeyE') this.look = 1;
          // Shift+R sweeps the radar, R alone looks ahead
          else if ((code === 'KeyR' && shift) || code === 'PadRadar') this.pendingEdges.push('Shift+KeyR');
          else if (code === 'KeyR') this.look = 0;
          else if (code === 'KeyZ') this.toggleHover();
          else if (code === 'KeyL') this.toggleHeightHold();
          else if (code === 'Equal') this.toggleFastTime();
          // = is fast time, so - alone steps the map screen out, and from the widest back in close
          else if (code === 'Minus') this.mapZoom = (this.mapZoom + 1) % MAP_SCALES.length;
          else if (code === 'KeyN') this.cycleCrt(shift ? -1 : 1);
          else if (code === 'Digit9') this.setCrt(this.crtMode === 'tads' ? 'map' : 'tads');
          break;
      }
    }
    this.hits.mouse = this.input.mouse;
    for (const [x, y] of this.input.takeClicks()) {
      if (this.mode === 'landed' || this.mode === 'ended' || this.mode === 'damage' || this.mode === 'challenge' || this.mode === 'orders') {
        this.hits.click(x, y);
        if (this.done) return;
        continue;
      }
      const onMfd = this.look === 0 && !this.settings.hud && x >= MFD_TITLE.x && x <= MFD_TITLE.x + MFD_TITLE.w && y >= MFD_TITLE.y && y <= MFD_SCREEN.y + MFD_SCREEN.h;
      if (this.mode === 'flying' && onMfd) {
        // on the radar page a click on the picture picks a contact (a miss does nothing)
        if (this.scanPage() && onRadarScreen(x, y)) this.radarClick(x, y);
        // on the weapons page a click on a station or a line selects that weapon
        else if (this.crtMode === 'wpn' && onRadarScreen(x, y)) this.pendingWeaponPick = weaponsPick(this.weaponsState(), x, y, this.input.touchActive ? 6 : 4) ?? this.pendingWeaponPick;
        // a click on the centre screen or its title line turns the page
        else this.cycleCrt(1);
        continue;
      }
      // a click or tap on one of the panel's target pick buttons is its key
      const pick = this.mode === 'flying' ? this.panelPicks().find((p) => x >= p.box.x && x <= p.box.x + p.box.w && y >= p.box.y && y <= p.box.y + p.box.h) : undefined;
      if (pick) {
        this.pendingEdges.push(pick.code);
        continue;
      }
      // a click or tap on a unit's box locks it
      const box = this.mode === 'flying' ? this.boxAt(x, y) : null;
      if (box !== null) {
        this.pendingLock = box;
        continue;
      }
      if (this.mode === 'flying' && this.settings.mouseFlight) {
        // anywhere else: the mouse takes the cyclic (Esc lets it go)
        this.input.lock();
        if (!this.mouseTold) this.radio('MOUSE FLYING. WHEEL: COLLECTIVE. CLICK: LOCK, FIRE. ESC: LET GO');
        this.mouseTold = true;
        continue;
      }
      if (this.mode === 'flying') continue;
      if (this.mode === 'paused') {
        // a tap on one of the card's lines is its key (no keyboard on a tablet)
        const t = pauseTaps(this.pausePage, canSpeak()).find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
        if (t) this.input.requeue([{ code: t.code, char: null, shift: false, direct: true }]);
        continue;
      }
      if (this.mode !== 'map') continue;
      // the ORDERS line in the side panel
      if (this.hits.click(x, y)) continue;
      const v = sectorView();
      if (x < v.x || x > v.x + v.w || y < v.y || y > v.y + v.h) continue;
      [this.insX, this.insZ] = toWorld(v, x, y);
    }
  }

  /** The countersign from the letter picker (a pad, or taps). */
  private challengePick(r: PickResult) {
    if (!r) return;
    if ('char' in r) {
      if (this.reply.length < 12) this.reply += r.char;
    } else if ('del' in r) this.reply = this.reply.slice(0, -1);
    else this.challengeKey('Enter', null);
  }

  private challengeKey(code: string, char: string | null) {
    if (code === 'PadPick' || code.startsWith('Arrow')) this.challengePick(this.picker.key(code));
    else if (code === 'Backspace' || code === 'Delete') this.reply = this.reply.slice(0, -1);
    else if (code === 'Enter' || code === 'Escape') {
      const base = this.world.bases[this.challengeBase];
      const ok = answerChallenge(this.combat, this.clearance, this.challengeBase, code === 'Escape' ? '' : this.reply, this.mission.countersign);
      this.radio(ok ? `${base.name}: CLEARED TO LAND` : `${base.name}: WRONG COUNTERSIGN. GUNS FREE`);
      this.mode = 'flying';
      this.challengeBase = -1;
    } else if (char && /^[a-zA-Z]$/.test(char) && this.reply.length < 12) this.reply += char.toUpperCase();
  }

  private get serviceable(): boolean {
    const i = this.landedBase;
    return i >= 0 && this.world.bases[i].friendly && this.clearance[i] !== 'hostile' && !baseOut(this.raid, i);
  }

  /** Keys on the after-landing menu: the row numbers, as drawn (drawLanded). Returns true when the flight is handed back. */
  private landedKey(code: string): boolean {
    const h = this.heli;
    const c = this.combat;
    if (code === 'Digit1') this.inspect = !this.inspect;
    else if (code === 'Digit2' || code === 'Escape') {
      this.mode = 'flying';
      if (this.intel) this.radio(this.intel);
      this.radio(this.startHint());
    } else if (code === 'Digit3' && this.serviceable) this.service('hot');
    else if (code === 'Digit4' && this.serviceable) this.service('rearm');
    else if (code === 'Digit5' && this.serviceable && c.damage.systems.some((s) => s > 0)) this.service('repair');
    else if (code === 'Digit6') {
      const base = this.landedBase >= 0 ? this.world.bases[this.landedBase] : undefined;
      this.ending = this.serviceable ? 'base' : 'field';
      const landing = h.lastLanding === 'perfect' ? 'You landed {ink:perfectly}.' : 'You {ink:landed hard}.';
      const where = this.serviceable ? `You are {ink:behind friendly lines} at ${base!.name}.` : base && baseOut(this.raid, this.landedBase) ? `You are {ink:at ${base.name}}, which the raid put out of action.` : base ? `You are {ink:at ${base.name}}, but they will not serve you.` : 'You are {ink:outside any friendly base}.';
      this.end([landing, where, this.damageLine(), this.objectiveLine(), this.killLine()], false);
    } else if (code === 'KeyP') this.pause();
    return false;
  }

  /**
   * The ground crew at work: a hot rearm, a rearm, or a rearm with repairs. The enemy uses the
   * minutes (onpad.ts). In co-op each pilot keeps their own clock, so it takes no turn there; a
   * repair still lets it bring back some of its dead, as before.
   */
  private service(kind: 'hot' | 'rearm' | 'repair') {
    const h = this.heli;
    const c = this.combat;
    const minutes = kind === 'hot' ? HOT_REARM_MINUTES : kind === 'rearm' ? REARM_MINUTES : REPAIR_MINUTES;
    const short = rearm(c, h, this.loadout, kind === 'hot', this.depot);
    if (kind === 'repair') repair(c);
    let back = 0;
    if (this.coopFlight) {
      if (kind === 'repair') back = reinforce(c, (g) => objectiveDone(c, g));
    } else {
      const base = this.world.bases[this.landedBase];
      const r = enemyTurn(c, this.world, { minutes, sightings: sightingsOf(this.log), at: [h.x, h.z], base: base.name, now: h.time });
      back = r.back;
      // a newer word from HQ replaces the last; with none, the last stands
      if (r.intel) this.intel = r.intel;
    }
    if (back > 0 || c.unitsVersion !== this.unitsSeen) {
      this.view.combat.setUnits(c.units);
      this.unitsSeen = c.unitsVersion;
    }
    // flash traffic goes on meanwhile; how it ended is HQ's word on the landed page
    for (const n of [this.raid && raidPass(this.raid, c, this.world, minutes * 60), this.digIn && digInPass(this.digIn, c, this.world, minutes * 60), this.search && searchPass(this.search, c, this.world, minutes * 60), this.contact && contactPass(this.contact, c, this.world, minutes * 60), this.airmobile && airmobilePass(this.airmobile, c, this.world, minutes * 60), this.supply && supplyPass(this.supply, c, this.world, minutes * 60), this.sappers && sappersPass(this.sappers, c, this.world, minutes * 60)]) {
      if (!n) continue;
      this.flashNews(n);
      if (n.radio.length) this.intel = n.radio[n.radio.length - 1];
    }
    h.time += minutes * 60;
    this.serviceNote = kind === 'hot' ? `HOT REARM IN ${minutes} MINUTES. HALF LOAD`
      : kind === 'rearm' ? `REARMED AND REFUELED IN ${minutes} MINUTES`
        : back > 0 && this.coopFlight ? `REPAIRED IN ${minutes} MIN. ENEMY REINFORCED` : `REARMED AND REPAIRED IN ${minutes} MINUTES`;
    if (short) this.serviceNote = `${kind === 'repair' ? 'REPAIRED' : 'REARMED'} IN ${minutes} MIN. DEPOT RAN SHORT`;
  }

  /** =: the clock from 1x to 2x to 4x and back to 1x. Not in co-op: both pilots share one clock. */
  private toggleFastTime() {
    if (this.coopFlight) {
      this.radio('NO FAST TIME IN CO-OP');
      return;
    }
    this.timeRate = this.timeRate >= 4 ? 1 : this.timeRate * 2;
    if (this.mode === 'flying') this.radio(this.timeRate > 1 ? `TIME X${this.timeRate}` : 'TIME NORMAL');
  }

  /** Hand the flight back for the debrief, once. */
  private finish() {
    if (this.done || this.endTimer <= 1) return;
    this.done = true;
    this.onDone(this.report());
  }

  /** Pause: in co-op the other pilot's game pauses too, unless it was they who paused (`by`). */
  private pause(by: string | null = null) {
    this.pausedFrom = this.mode;
    this.mode = 'paused';
    this.pausePage = this.input.padActive ? PAD_PAGE : 0;
    this.pausedBy = by;
    if (!by) this.coopFlight?.setPause(true);
  }

  /** Continue: in co-op, for both pilots, whoever paused. */
  private resume() {
    this.mode = this.pausedFrom;
    this.pausedBy = null;
    this.coopFlight?.setPause(false);
  }

  /** Co-op: the other pilot paused or continued the flight. */
  private matePause(on: boolean) {
    const name = this.coopFlight?.mateName ?? '';
    // a pause while you are busy (damage page, landing) takes hold when you get back to flying: see update()
    if (on && (this.mode === 'flying' || this.mode === 'map')) this.pause(name);
    if (!on && (this.mode === 'paused' || (this.mode === 'orders' && this.ordersFrom === 'paused'))) {
      this.mode = this.pausedFrom;
      this.pausedBy = null;
      this.radio(`${name} CONTINUED`);
    }
  }

  /** The line under the pause card in co-op. */
  private coopPauseLine(): string | undefined {
    const f = this.coopFlight;
    if (!f) return undefined;
    if (f.over) return this.pausedBy ? `${this.pausedBy} HAS LEFT THE FLIGHT` : undefined;
    return this.pausedBy ? `PAUSED BY ${this.pausedBy}. P CONTINUES FOR BOTH` : `${f.mateName} IS PAUSED TOO`;
  }

  /** The systems damage page in flight, with the sim held still until it is closed. */
  private damageReport() {
    this.pausedFrom = this.mode;
    this.mode = 'damage';
  }

  /** What the damage page shows, in flight or on the ground. */
  private damageInfo(inspect: boolean) {
    const base = this.landedBase >= 0 ? this.world.bases[this.landedBase] : null;
    const c = this.combat;
    return {
      place: base ? base.name : 'IN THE FIELD',
      serviceable: this.serviceable,
      refused: base !== null && !this.serviceable && !baseOut(this.raid, this.landedBase),
      damaged: c.damage.systems.some((s) => s > 0),
      inspect,
      systems: c.damage.systems,
      note: this.serviceNote || (baseOut(this.raid, this.landedBase) ? 'PAD HIT IN THE RAID: NO FUEL OR AMMO' : ''),
      intel: this.intel,
      fuel: Math.round(this.heli.fuel[0] + this.heli.fuel[1]),
      stores: c.stores,
      elapsed: this.heli.time,
    };
  }

  // ---------------------------------------------------------------- update

  /** Co-op: this flight joins the battle with the other player, unless they have already flown it. */
  private startCoop() {
    this.coopFlight?.leave('left');
    this.coopFlight = null;
    const co = this.coop;
    if (!co?.open || co.state !== 'ready' || co.mateEnded === this.mission.seed) return;
    const c = this.combat;
    c.coop = createCoop(co.role);
    // the lead's AI support stays with the lead; no AI wingman with a real one
    if (co.role === 'guest') c.team = null;
    c.wing = null;
    co.takeFlight();
    this.coopFlight = new CoopFlight(c, this.world, (m) => co.send(m), co.mateName, this.mission.seed);
    this.radio(co.role === 'host' ? `${co.mateName} FLIES WITH YOU` : `FLYING WITH ${co.mateName}. THE ENEMY IS THEIRS`);
  }

  /** Co-op traffic in: the other helicopter, enemy fire at you, kills. */
  private coopIn() {
    const f = this.coopFlight;
    if (!f) return;
    if (!this.coop?.open) f.end('lost');
    for (const m of this.coop?.takeFlight() ?? []) if (!f.over) f.handle(m, this.heli);
    for (const line of f.radio.splice(0)) this.radio(line);
    for (const on of f.pauses.splice(0)) this.matePause(on);
    // the other pilot's guns, rockets and Hellfires, as loud as they are near
    const h = this.heli;
    for (const e of f.sounds.splice(0)) this.sound.sfx(e.sound, Math.hypot(e.p[0] - h.x, e.p[1] - h.y, e.p[2] - h.z));
    // their pause, waiting for you to close the damage page or leave the landing menu
    if (f.matePaused && !f.over && (this.mode === 'flying' || this.mode === 'map')) this.pause(f.mateName);
  }

  /** Co-op: the other player's Apache on the sector map, drawn as a wingman is. */
  private mapMate() {
    const m = this.combat.coop?.mates[0];
    return m && m.age < MATE_TIMEOUT ? { x: m.h.x, z: m.h.z, heading: m.h.heading, lost: m.h.crashed } : undefined;
  }

  /** Your own missiles in flight, for the maps: not the AI wingman's. */
  private ownShots() {
    return this.combat.missiles.filter((m) => !m.by).map((m) => ({ x: m.p[0], z: m.p[2], vx: m.v[0], vz: m.v[2] }));
  }

  /** Co-op: the other player's missiles in flight, for the maps. */
  private mateShots() {
    return (this.combat.coop?.ghosts.missiles ?? []).map((m) => ({ x: m.p[0], z: m.p[2], vx: m.v[0], vz: m.v[2] }));
  }

  /** Co-op traffic out, after the frame's steps. */
  private coopOut(dt: number) {
    this.coopFlight?.step(dt, this.heli, this.mode === 'paused');
  }

  /** Co-op: this flight is over; the other player fights on alone. */
  private coopLeave(why: Gone) {
    this.coopFlight?.leave(why);
    this.coopFlight = null;
  }

  update(dt: number) {
    this.coopIn();
    if (this.input.padConnected) {
      const h = this.heli;
      this.radio(h.onGround && !h.engOn[0] && !h.engOn[1] ? 'CONTROLLER ON. PRESS Y TO START ENGINES' : `${this.input.padConnected.toUpperCase().slice(0, 28)} CONNECTED`);
      this.input.padConnected = null;
    }
    this.handleKeys();
    this.stepMouse(dt);
    this.flash = Math.max(0, this.flash - dt * 1.5);
    this.clock += dt;
    if (this.mode === 'ended') this.endTimer += dt;
    if (this.mode === 'paused' || this.mode === 'orders' || this.mode === 'challenge' || this.mode === 'landed' || this.mode === 'damage') {
      this.sound.update(null);
      this.sound.warning(false);
      this.sound.laser(false);
      this.coopOut(dt);
      return;
    }
    // the INS cursor moves with the arrows on the map
    if (this.mode === 'map') {
      const sp = 1500 * dt;
      const i = this.input;
      if (this.held('ArrowLeft')) this.insX -= sp;
      if (this.held('ArrowRight')) this.insX += sp;
      if (this.held('ArrowUp')) this.insZ -= sp;
      if (this.held('ArrowDown')) this.insZ += sp;
      // and with the pad's right stick
      this.insX += i.axes.cyclicX * sp;
      this.insZ -= i.axes.cyclicY * sp;
      this.insX = clamp(this.insX, -HALF, HALF);
      this.insZ = clamp(this.insZ, -HALF, HALF);
    }
    // co-op: one clock for both, so no fast time
    const speed = (this.mode === 'map' || this.mode === 'flying') && !this.coopFlight ? this.timeRate : 1;
    const hitBefore = this.combat.hitAt;
    this.acc += dt * speed;
    let first = true;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.tick(first);
      first = false;
      // tick() may have opened the challenge or the landing menu
      const now = this.mode as Mode;
      if (now === 'challenge' || now === 'landed') {
        this.acc = 0;
        break;
      }
    }
    if (this.timeRate > 1) {
      // fast time stops for a landing, a challenge, the end, an incoming missile or a hit
      const now = this.mode as Mode;
      const busy = now === 'challenge' || now === 'landed' || now === 'ended';
      const danger = (now === 'flying' || now === 'map') && (this.combat.hitAt !== hitBefore || this.warnings().missile);
      if (busy || danger) this.timeRate = 1;
      if (danger) this.radio('TIME NORMAL');
    }
    this.coopOut(dt);
    this.sound.update(this.heli);
    this.sound.warning(this.mode === 'flying' && (this.warnings().missile || terrainWarning(this.world, this.heli)));
    this.sound.laser(this.mode === 'flying' && !!this.warnings().laser);
  }

  /** Mouse flying: the captured mouse moves the virtual stick; anything else lets the mouse go. */
  private stepMouse(dt: number) {
    const i = this.input;
    if (!this.settings.mouseFlight || this.mode !== 'flying') {
      i.unlock();
      this.mouseStick = newMouseStick();
      return;
    }
    if (!i.locked) {
      // Esc gave the mouse back: the stick centres
      this.mouseStick = newMouseStick();
      return;
    }
    const [dx, dy] = i.takeMouseMove();
    this.mouseStick = stepMouseStick(this.mouseStick, dx, dy, dt, this.settings.mouseInvert);
  }

  private controls(edges: string[]) {
    const c = noControls();
    const i = this.input;
    if (this.mode === 'flying') {
      // the pad's stick and the mouse's virtual one add up; a held key wins
      const m = this.mouseStick;
      c.stickY = mixAxis((this.held('ArrowUp') ? 1 : 0) - (this.held('ArrowDown') ? 1 : 0), clamp(i.axes.cyclicY + m.y, -1, 1));
      c.stickX = mixAxis((this.held('ArrowRight') ? 1 : 0) - (this.held('ArrowLeft') ? 1 : 0), clamp(i.axes.cyclicX + m.x, -1, 1));
    }
    const rate = i.shift ? COLLECTIVE_FAST : COLLECTIVE_SLOW;
    const keyLever = (this.held('KeyW') ? 1 : 0) - (this.held('KeyS') ? 1 : 0);
    c.collective = keyLever !== 0 ? keyLever * rate * STEP : collectiveRate(i.axes.collective, COLLECTIVE_FAST) * STEP;
    if (this.mode === 'flying') c.pedalHold = mixAxis((this.held('KeyD') ? 1 : 0) - (this.held('KeyA') ? 1 : 0), i.axes.pedal);
    for (const code of edges) {
      if (code === 'KeyA') c.pedalLeft++;
      if (code === 'KeyD') c.pedalRight++;
      if (code === 'KeyX') c.pedalStop = true;
      if (code === 'Digit1') c.toggleEngine1 = true;
      if (code === 'Digit2') c.toggleEngine2 = true;
      if (code === 'Digit3') c.toggleRotor = true;
      // a tap on W or S always moves the lever at least a little
      if (code === 'KeyW') c.collective = Math.max(c.collective, COLLECTIVE_TAP);
      if (code === 'KeyS') c.collective = Math.min(c.collective, -COLLECTIVE_TAP);
    }
    if (this.heightHold) {
      const h = this.heli;
      if (h.onGround || !h.rotorEngaged || h.crashed) {
        this.heightHold = null;
        this.radio('HEIGHT HOLD OFF');
      } else {
        // W and S set the height: a tap moves it 10 ft, holding the key runs it up or down
        const tap = edges.filter((e) => e === 'KeyW').length - edges.filter((e) => e === 'KeyS').length;
        const run = mixAxis((this.held('KeyW') ? 1 : 0) - (this.held('KeyS') ? 1 : 0), i.axes.collective);
        nudgeHeightHold(this.heightHold, tap * 10 * FT + run * 12 * STEP);
        c.collective = heightHoldCollective(this.heightHold, this.world, h, this.settings, STEP);
      }
    }
    if (this.hover) {
      // the pilot takes over by touching the cyclic or the collective
      const touched = c.stickX !== 0 || c.stickY !== 0 || c.collective !== 0;
      if (touched || this.heli.onGround || !this.heli.rotorEngaged) {
        this.hover = null;
        this.radio(this.heli.onGround ? 'HOVER HOLD OFF' : 'HOVER HOLD OFF. YOU HAVE CONTROL');
      } else {
        const was = this.hover.settled;
        Object.assign(c, hoverControls(this.hover, this.heli, this.settings, STEP));
        if (!was && this.hover.settled) this.radio(this.hint('HOVERING. ARROWS OR {KeyW} {KeyS} TAKE OVER', 'HOVERING. A STICK TAKES OVER', 'HOVERING. A THUMB PAD TAKES OVER'));
      }
    }
    return c;
  }

  /** Z: bring the craft to a stop and hold it there, or hand control back. */
  private toggleHover() {
    const h = this.heli;
    if (this.hover) {
      this.hover = null;
      this.radio('HOVER HOLD OFF. YOU HAVE CONTROL');
    } else if (h.onGround || !h.rotorEngaged || h.crashed) {
      this.radio('HOVER HOLD NEEDS THE AIRCRAFT IN THE AIR');
    } else {
      this.hover = startHover(h);
      this.heightHold = null;
      this.radio(groundKt(h) < 3 ? 'HOVER HOLD ON' : 'HOVER HOLD: SLOWING TO A HOVER');
    }
  }

  /** L: hold a height above the ground, following the terrain; W and S set it. */
  private toggleHeightHold() {
    const h = this.heli;
    if (this.heightHold) {
      this.heightHold = null;
      this.radio('HEIGHT HOLD OFF. YOU HAVE THE COLLECTIVE');
    } else if (h.onGround || !h.rotorEngaged || h.crashed) {
      this.radio('HEIGHT HOLD NEEDS THE AIRCRAFT IN THE AIR');
    } else {
      this.heightHold = startHeightHold(h);
      this.hover = null;
      this.radio(`HEIGHT HOLD ${Math.round(this.heightHold.agl / FT)} FT. W S SET HEIGHT`);
    }
  }

  /** Terrain-following height hold, while engaged (L). */
  private heightHold: HeightHold | null = null;
  /** Co-op: the battle shared with the other player this flight (net/coopFlight.ts). */
  private coopFlight: CoopFlight | null = null;

  private pendingEdges: string[] = [];
  /** A unit whose box was clicked or tapped: locked on the next step. */
  private pendingLock: number | null = null;
  /** A contact clicked on the radar page, for the next combat step; and the last such click. */
  private pendingRadarPick: number | null = null;
  /** A weapon picked on the weapons page, for the next step. */
  private pendingWeaponPick: WeaponPick | null = null;
  /** What the radar dome saw of the ground at the INS cross, and when that was looked at. */
  private mastSees: MastView | null = null;
  private mastAt = -99;
  private lastRadarPick: PickedBlip | null = null;
  /** The pad's brackets on the radar page while LT is held (radarPick.ts stepRadarCursor). */
  private radarCursor: number | null = null;
  /** Every unit's box on screen last frame, for clicks and taps. */
  private boxes: (TargetMark & { id: number })[] = [];
  /** The map's last pick run: pressed again within MAP_PICK_AGAIN it walks the same order on. */
  private mapRun: { code: MapPickCode; order: MapPoint[]; at: number } | null = null;
  /** The last target pick and when (this.clock), to light its Classic push-button. */
  private pickCode: string | null = null;
  private pickAt = -99;
  /** When Shift+K last called the guns (combat time): again within BARRAGE_DOUBLE makes it a barrage. */
  private gunsCalledAt = -99;

  /** What K, Shift+K, the pad's barrage and Semicolon (a Copperhead) ask of our fire this step. */
  private fireCall(edges: string[]): FireCall | undefined {
    if (edges.includes('PadBarrage')) return 'barrage';
    // Semicolon: a Copperhead in flight; with the map up, the guns' next shell (icm.ts)
    if (edges.includes('Semicolon')) return this.mode === 'map' ? 'shell' : 'copperhead';
    if (edges.includes('Shift+KeyK')) {
      const again = this.combat.time - this.gunsCalledAt < BARRAGE_DOUBLE;
      this.gunsCalledAt = again ? -99 : this.combat.time;
      return again ? 'barrage' : 'guns';
    }
    return edges.includes('KeyK') ? 'fire' : undefined;
  }
  /** Hover hold autopilot, while engaged (Z). */
  private hover: HoverHold | null = null;

  /**
   * Training: hits do no harm, stores and fuel never run out, and a crash just puts you
   * back on the ground, upright and unhurt, engines running.
   */
  private trainingAid(h: Heli, ev: ReturnType<typeof stepHeli>) {
    const c = this.combat;
    const engines = [...h.engOn] as [boolean, boolean];
    if (c.downed || c.damage.hits > 0 || c.damage.systems.some((s) => s > 0)) {
      c.damage = createDamage();
      c.downed = null;
      h.engOn = engines;
    }
    const full = storesFor(this.loadout);
    for (const k of Object.keys(full) as (keyof typeof full)[]) c.stores[k] = Math.max(c.stores[k], full[k]);
    const fuel = fuelTanks(this.loadout);
    h.fuel = [Math.max(h.fuel[0], fuel[0]), Math.max(h.fuel[1], fuel[1])];
    if (ev.crash) {
      ev.crash = undefined;
      ev.touchdown = undefined;
      h.crashed = false;
      h.crashReason = '';
      h.onGround = true;
      h.pitch = 0;
      h.roll = 0;
      h.vx = h.vy = h.vz = 0;
      this.flash = 0.6;
      this.radio(this.hint('TRAINING: CRASH FORGIVEN. {KeyW} TO LIFT OFF', 'TRAINING: CRASH FORGIVEN. LIFT OFF'));
    }
  }

  private tick(first: boolean) {
    if (this.mode === 'ended') return;
    const h = this.heli;
    const edges = first ? this.pendingEdges : [];
    if (first) this.pendingEdges = [];
    const c = this.controls(edges);
    const ev = stepHeli(h, c, this.env, this.settings, STEP);
    this.stepCombat(edges);
    this.stepFlash();
    if (this.training) this.trainingAid(h, ev);
    if (this.combat.downed) {
      this.flash = 1;
      this.ending = 'crash';
      this.end(['You were {ink:shot down}.', `${sentenceCase(this.combat.downed)}.`, this.objectiveLine(), this.killLine()], true);
      return;
    }
    if (ev.crash) {
      this.flash = 1;
      this.ending = 'crash';
      this.end(['You {ink:crashed}.', `${sentenceCase(ev.crash)}.`, this.objectiveLine(), this.killLine()], true);
      return;
    }
    sample(this.log, { t: h.time, x: h.x, z: h.z, agl: h.agl, kt: groundKt(h) });
    this.stepChatter();
    if (ev.liftoff) mark(this.log, { t: h.time, x: h.x, z: h.z, kind: 'liftoff', label: 'TAKE-OFF' });
    if (ev.touchdown) mark(this.log, { t: h.time, x: h.x, z: h.z, kind: 'landed', label: ev.touchdown === 'perfect' ? 'LANDED' : 'HARD LANDING' });
    // a dud field (39.3): one may go off under you
    if (ev.touchdown) dudLanding(this.combat, this.world, h.x, h.z);
    if (ev.touchdown) {
      const txt = ev.touchdown === 'perfect' ? 'PERFECT LANDING' : 'HARD LANDING';
      this.radio(`${txt}. 1 AND 2 SHUT DOWN ENGINES`);
      this.crtMode = 'msg';
      this.unread = false;
    }
    if (ev.liftoff) this.flown = true;
    if (ev.liftoff && this.tutorial < 3) {
      this.tutorial = 3;
      this.liftoffAt = h.time;
      this.radio(this.hint('ARROWS FLY. {KeyA} {KeyD} TAIL ROTOR. {KeyM} FOR MAP', 'RIGHT STICK FLIES. BACK FOR MAP', 'RIGHT THUMB PAD FLIES. LEFT: COLLECTIVE'));
    }
    // tutorial prompts during start-up
    if (this.tutorial === 0 && h.eng[0] > 0.75 && h.eng[1] > 0.75) {
      this.tutorial = 1;
      this.radio(this.hint('PRESS {Digit3} TO ENGAGE ROTOR', 'PRESS Y TO ENGAGE ROTOR', 'TAP ROTOR TO ENGAGE ROTOR'));
    } else if (this.tutorial === 1 && h.rotorEngaged && h.rotor > 0.9) {
      this.tutorial = 2;
      this.radio(this.hint('RAISE COLLECTIVE WITH {KeyW}. SHIFT+{KeyW} IS FAST', 'LEFT STICK UP RAISES COLLECTIVE', 'LEFT THUMB PAD UP RAISES COLLECTIVE'));
    }
    if (this.tutorial === 3 && h.time - this.liftoffAt > 10) {
      this.tutorial = 4;
      const p = this.mission.primary;
      this.radio(`PRIMARY: ${p.task} AT ${p.grid}. INS SET`);
    }
    // the ground team calls in once you are within 6 km of it
    const team = this.combat.team;
    if (team && !team.scout && !this.teamHailed && team.state === 'ready' && Math.hypot(h.x - team.p[0], h.z - team.p[2]) < 6000) {
      this.teamHailed = true;
      this.radio(`${team.callsign}: IN POSITION AT ${this.mission.team!.grid}. ${this.hint('{KeyG}', 'L3', 'LASE')} FOR LASER`);
    }
    // the scout reminds you once you are airborne
    if (team?.scout && !this.teamHailed && team.scout.mode === 'pad' && !h.onGround && h.agl > 15) {
      this.teamHailed = true;
      this.radio(`${team.callsign}: SCOUT ON THE PAD. ${this.hint('{KeyJ}', 'R3', 'SCOUT')} TO SEND ME FORWARD`);
    }
    // objectives
    if (!this.primaryDone && objectiveDone(this.combat, this.mission.primary.group)) {
      this.primaryDone = true;
      const p = this.mission.primary;
      mark(this.log, { t: h.time, x: p.x, z: p.z, kind: 'objective', label: 'PRIMARY DONE' });
      const s2 = this.mission.secondary;
      this.radio(this.secondaryDone ? 'PRIMARY OBJECTIVE ACHIEVED. RETURN TO BASE' : `PRIMARY ACHIEVED. SECONDARY AT ${s2.grid}`);
      if (!this.secondaryDone) {
        this.insX = s2.x;
        this.insZ = s2.z;
      }
    }
    if (!this.secondaryDone && objectiveDone(this.combat, this.mission.secondary.group)) {
      this.secondaryDone = true;
      const s2 = this.mission.secondary;
      mark(this.log, { t: h.time, x: s2.x, z: s2.z, kind: 'objective', label: 'SECONDARY DONE' });
      this.radio(this.primaryDone ? 'SECONDARY OBJECTIVE ACHIEVED. RETURN TO BASE' : 'SECONDARY OBJECTIVE ACHIEVED');
    }
    // our bases challenge us on the way in
    forgetDistant(this.world, this.clearance, this.combat, h);
    const due = challengeDue(this.world, this.clearance, h);
    if (due >= 0 && (this.mode === 'flying' || this.mode === 'map')) {
      this.challengeBase = due;
      this.reply = '';
      this.picker.reset();
      this.mode = 'challenge';
      this.look = 0;
      this.radio(`${this.world.bases[due].name}: HALT. ${this.mission.password}`);
      return;
    }
    // on the ground, engines off and rotor stopped, after having flown: the after-landing menu
    if (h.onGround && this.flown && !h.engOn[0] && !h.engOn[1] && h.rotor < 0.05) {
      const base = baseAt(this.world, h.x, h.z);
      this.landedBase = base ? this.world.bases.indexOf(base) : -1;
      this.inspect = false;
      this.serviceNote = '';
      this.intel = '';
      this.flown = false;
      this.look = 0;
      this.mode = 'landed';
    }
  }

  /** Flash traffic steps on with the battle (not in training or co-op). */
  private stepFlash() {
    const h = this.heli;
    const fuel = (h.fuel[0] + h.fuel[1]) / this.fuelFull;
    const allowed = !this.training && !this.coopFlight;
    if (this.raid) this.flashNews(stepRaid(this.raid, this.combat, this.world, h, fuel, STEP, allowed));
    if (this.digIn) this.flashNews(stepDigIn(this.digIn, this.combat, this.world, h, fuel, STEP, allowed));
    if (this.search) this.flashNews(stepSearch(this.search, this.combat, this.world, h, fuel, STEP, allowed));
    if (this.contact) this.flashNews(stepContact(this.contact, this.combat, this.world, h, fuel, STEP, allowed));
    if (this.airmobile) this.flashNews(stepAirmobile(this.airmobile, this.combat, this.world, h, fuel, STEP, allowed));
    if (this.supply) this.flashNews(stepSupply(this.supply, this.combat, this.world, h, fuel, STEP, allowed));
    if (this.sappers) this.flashNews(stepSappers(this.sappers, this.combat, this.world, h, fuel, STEP, allowed));
  }

  private flashNews(n: FlashNews) {
    const h = this.heli;
    for (const e of n.events) this.sound.sfx(e.sound, Math.hypot(e.p[0] - h.x, e.p[1] - h.y, e.p[2] - h.z));
    if (this.combat.unitsVersion !== this.unitsSeen) {
      this.view.combat.setUnits(this.combat.units);
      this.unitsSeen = this.combat.unitsVersion;
    }
    if (n.ins === 'restore') {
      // back to the objective still open, if there is one
      const o = !this.primaryDone ? this.mission.primary : !this.secondaryDone ? this.mission.secondary : null;
      if (o) [this.insX, this.insZ] = [o.x, o.z];
    } else if (n.ins) [this.insX, this.insZ] = n.ins;
    for (const m of n.marks) mark(this.log, { t: h.time, ...m });
    for (const line of n.radio) this.radio(line);
  }

  private damageLine(): string {
    const n = this.combat.damage.hits;
    return n === 0 ? 'The craft is {ink:undamaged}.' : `The craft took {ink:${n} damaging hit${n === 1 ? '' : 's'}}.`;
  }

  private objectiveLine(): string {
    const p = this.primaryDone, s = this.secondaryDone;
    return p && s ? '{ink:Both objectives} are complete.' : p ? 'The {ink:primary objective} is complete.'
      : s ? 'The {ink:secondary objective} is complete.' : '{ink:No objective} is complete.';
  }

  private killLine(): string {
    const k = this.combat.kills;
    return k === 0 ? '{ink:No enemy units} destroyed.' : `{ink:${k} enemy unit${k === 1 ? '' : 's'}} destroyed.`;
  }

  private stepCombat(edges: string[]) {
    const flying = this.mode === 'flying';
    const input: CombatInput = {
      firePressed: flying && edges.includes('Space'),
      fireHeld: flying && this.held('Space'),
      nextTarget: flying && edges.includes('Tab') && !this.input.shift,
      prevTarget: flying && edges.includes('Tab') && this.input.shift,
      nearestTarget: flying && edges.includes('KeyB'),
      aheadTarget: flying && edges.includes('Slash'),
      frontTarget: flying && edges.includes('Comma'),
      enemyTarget: flying && edges.includes('BracketLeft'),
      friendTarget: flying && edges.includes('BracketRight'),
      lockUnit: flying ? this.pendingLock : null,
      radarPick: flying ? this.pendingRadarPick : null,
      pick: flying ? this.pendingWeaponPick : null,
      // T on the radar page with nothing locked stores the radar's contacts
      storeTarget: flying && edges.includes('KeyT') && !(this.scanPage() && this.combat.lock === null),
      storeRadar: flying && edges.includes('KeyT') && this.scanPage() !== null && this.combat.lock === null,
      scanPage: this.scanPage() ?? undefined,
      thermalScan: flying && edges.includes('Quote'),
      clearStored: flying && edges.includes('Shift+KeyT'),
      radarSweep: flying && edges.includes('Shift+KeyR') && this.radarKey(),
      // the team and the scout answer the radio while the map is up too
      callTeam: (flying || this.mode === 'map') && edges.includes('KeyG'),
      // K: our battery on the lock, a stored target or a post's fix; on the map, on the INS cross. Shift+K: a barrage
      // K: the mortars if they can, else the guns; Shift+K: the guns, and again at once a barrage (pad: hold R3)
      callFire: !(flying || this.mode === 'map') ? undefined : this.fireCall(edges),
      mapIns: this.mode === 'map' ? [this.insX, this.insZ] : null,
      sendScout: (flying || this.mode === 'map') && edges.includes('KeyJ'),
      select: null,
      look: this.look,
      realistic: this.settings.realisticFlight,
      autoFire: this.settings.autoFire,
    };
    this.pendingLock = null;
    this.pendingRadarPick = null;
    this.pendingWeaponPick = null;
    if (this.mode === 'map') for (const e of edges) if ((MAP_PICK_CODES as readonly string[]).includes(e)) this.mapPick(e as MapPickCode);
    const picked = flying ? edges.find((e) => CLASSIC_PICKS.some((p) => p.code === e)) : undefined;
    if (picked) [this.pickCode, this.pickAt] = [picked, this.clock];
    for (const e of edges) if (WEAPON_KEYS[e]) input.select = WEAPON_KEYS[e];
    if (flying) {
      // F flare, C chaff; with Shift, the jammer against the same kind of seeker (also 0 and 8)
      input.flare = edges.includes('KeyF');
      input.chaff = edges.includes('KeyC');
      input.toggleIrJam = edges.includes('Shift+KeyF') || edges.includes('Digit0');
      input.toggleRadarJam = edges.includes('Shift+KeyC') || edges.includes('Digit8');
    }
    const hitBefore = this.combat.hitAt;
    const alertBefore = this.combat.alertAt;
    const before = this.combat.lock;
    const promptBefore = this.combat.candidate;
    const storesBefore = { ...this.combat.stores };
    const aliveBefore = this.combat.units.map((u) => u.alive);
    stepCombat(this.combat, this.heli, this.world, input, STEP);
    // a convoy that arrived brought units back: draw them whole again
    if (this.combat.unitsVersion !== this.unitsSeen) {
      this.view.combat.setUnits(this.combat.units);
      this.unitsSeen = this.combat.unitsVersion;
    }
    const c = this.combat;
    // a sweep brings up the radar page; no radar (Easy flight chosen on the pause card), no page
    if (input.radarSweep && c.radar.sweepAt !== null && this.crtMode !== 'radar') {
      if (this.crtMode === 'tads') this.crtBeforeTads = null;
      this.crtMode = 'radar';
    }
    if (input.thermalScan && c.thermal.scanAt !== null && this.crtMode !== 'thermal') {
      if (this.crtMode === 'tads') this.crtBeforeTads = null;
      this.crtMode = 'thermal';
    }
    if (this.crtMode === 'radar' && !this.radarOn()) this.crtMode = 'msg';
    if (this.crtMode === 'wpn' && !this.weaponsPageOn()) this.crtMode = 'msg';
    // a new lock, or a new TARGET prompt, brings up the target camera (a prompt not over the radar page:
    // the sweep finds what it finds, and the page stays up to show it)
    const prompted = c.lock === null && c.candidate !== null && promptBefore === null && !this.scanPage();
    if ((c.lock !== null && c.lock !== before) || prompted) {
      if (this.crtMode !== 'tads') this.crtBeforeTads = this.crtMode;
      this.crtMode = 'tads';
    }
    // and once there has been nothing to aim at for a few seconds, the page you had comes back
    this.noTargetFor = c.lock === null && c.candidate === null ? this.noTargetFor + STEP : 0;
    if (this.noTargetFor > 3 && this.crtMode === 'tads' && this.crtBeforeTads) {
      this.crtMode = this.crtBeforeTads;
      this.crtBeforeTads = null;
    }
    const h = this.heli;
    this.record(storesBefore, aliveBefore);
    for (const e of this.combat.events) this.sound.sfx(e.sound, Math.hypot(e.p[0] - h.x, e.p[1] - h.y, e.p[2] - h.z));
    this.coopFlight?.heard(this.combat.events);
    if (this.combat.hitAt !== hitBefore) this.flash = Math.max(this.flash, 0.45);
    if (this.combat.alertAt !== alertBefore) this.radio(this.combat.alert);
    // our troops on the radio (troops.ts)
    for (const line of this.combat.troops.radio.splice(0)) this.radio(line);
  }

  /** Replay marks for what this combat step changed: shots, hits taken, kills, first sightings. */
  private record(storesBefore: Stores, aliveBefore: boolean[]) {
    const c = this.combat, h = this.heli, t = h.time;
    for (const w of ['hellfire', 'rockets', 'sidewinder', 'cannon'] as const) {
      if (c.stores[w] < storesBefore[w]) mark(this.log, { t, x: h.x, z: h.z, kind: 'fired', label: w === 'sidewinder' && c.stingers ? 'STINGER' : SHOT_NAMES[w] });
    }
    if (c.hitAt === c.time) mark(this.log, { t, x: h.x, z: h.z, kind: 'hit', label: c.alert.replace(/^HIT!?\s*/, '') || 'HIT' });
    c.units.forEach((u, i) => {
      // the ground fight's kills (troops.ts) are nobody's: no call for them
      if (aliveBefore[i] && !u.alive && u.killer !== 'troops') {
        const wing = u.killer === 'wing' ? `${WING_CALLSIGN}: ` : '';
        mark(this.log, { t, x: u.x, z: u.z, kind: 'kill', label: `${wing}${u.enemy ? unitName(u.kind) : `OUR ${unitName(u.kind)}`}` });
        this.chatter(!u.enemy ? { kind: 'friendlyKill', name: unitName(u.kind) }
          : wing ? { kind: 'wingKill', callsign: WING_CALLSIGN, name: unitName(u.kind) } : { kind: 'kill', name: unitName(u.kind) });
      }
      if (u.enemy && u.alive && c.threats[i]?.seen && !c.threats[i].mark && !this.seenBy.has(i)) {
        this.seenBy.add(i);
        mark(this.log, { t, x: u.x, z: u.z, kind: 'spotted', label: `SEEN BY ${unitName(u.kind)}` });
        // a Hind that has seen us: the gunner calls it
        if (u.kind === 'hind' || u.kind === 'hokum') this.chatter({ kind: 'hind', name: u.kind === 'hokum' ? 'HOKUM' : 'HIND', clock: clockHour(h, u.x, u.z), km: Math.hypot(u.x - h.x, u.z - h.z) / 1000 });
      }
    });
    for (const w of ['hellfire', 'rockets', 'sidewinder', 'cannon'] as const) {
      if (storesBefore[w] > 0 && c.stores[w] === 0 && !this.training) this.chatter({ kind: 'winchester', weapon: w === 'sidewinder' && c.stingers ? 'STINGERS' : WINCHESTER[w] });
    }
  }

  /** A chatter event: on the radio now, or once the radio is free. */
  private chatter(ev: ChatEvent) {
    const line = chat(this.chat, this.heli.time, this.messageAt, ev);
    if (line) this.radio(line);
  }

  /** Chatter that comes from the state of the flight rather than one event, and lines that waited. */
  private stepChatter() {
    const h = this.heli;
    if (!this.training && !h.onGround) {
      const fuel = (h.fuel[0] + h.fuel[1]) / this.fuelFull;
      if (fuel < 0.25) this.chatter({ kind: 'bingo' });
      if (fuel < 0.1) this.chatter({ kind: 'fuelCritical' });
      if (h.time > this.helpAt && !this.secondaryDone && !this.training) {
        const s2 = this.mission.secondary;
        this.chatter({ kind: 'help', callsign: HELP_CALLSIGN, task: s2.label, grid: s2.grid });
      }
    }
    if (this.primaryDone && this.secondaryDone && !this.training) this.chatter({ kind: 'objectivesDone' });
    const waiting = flush(this.chat, h.time, this.messageAt);
    if (waiting) this.radio(waiting);
  }

  /** Lamps and the missile warning. */
  private warnings() {
    const c = this.combat;
    const missile = c.enemyMissiles.some((m) => !m.decoyed && !m.at) || c.vikhrs.some((m) => m.at === 'you' && !m.lost);
    let radar = false;
    let ir = missile;
    c.units.forEach((u, i) => {
      const t = threatOf(u.kind, this.mission.line);
      if (!u.alive || u.post || !t || !c.threats[i].seen || c.threats[i].mark || c.threats[i].track <= 0) return;
      if (t.track === 'radar') radar = true;
      if (t.weapon === 'sam') ir = true;
    });
    return { missile, radar, ir, radarJam: c.radarJam, irJam: c.irJam, laser: c.time < c.lasedUntil };
  }

  private crashed = false;

  private end(lines: string[], crashed: boolean) {
    const h = this.heli;
    this.fate = decideFate({
      ending: this.ending, shotDown: !!this.combat.downed, impact: h.crashSpeed, wounds: this.combat.wounds,
      enemyNear: enemyNear(this.combat.units, h.x, h.z), training: this.training, rand: this.combat.rand,
    });
    const f = this.fate;
    const fateLine = f.status === 'kia' ? 'You were {ink:killed in action}.'
      : f.status === 'mia' ? `${f.wounded ? 'Wounded, you' : 'You'} were {ink:taken prisoner}. You are missing in action.`
      : f.wounded ? 'You were {ink:wounded}.' : '';
    // the pilot's fate goes straight after how it ended
    if (fateLine) lines.splice(crashed ? 2 : 1, 0, fateLine);
    const team = this.combat.team;
    if (this.unseen()) lines.push(`{blue:The air defence umbrella never saw you: UNSEEN bonus +${UNSEEN_BONUS}.}`);
    const rp = this.raid ? raidPlace(this.raid) : '';
    const onBridge = (this.raid?.bridge ?? -1) >= 0;
    if (this.raid?.state === 'beaten') lines.push(`{blue:You beat the Hind raid on ${rp}: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    if (this.raid?.clean) lines.push(`{blue:Neither Hind got near ${rp}: CLEAN INTERCEPT bonus +${CLEAN_BONUS}.}`);
    if (this.raid?.state === 'held') lines.push(onBridge ? '{ink:Our troops brought the raiders down.}' : `{ink:${rp}'s Vulcan brought the raiders down.}`);
    if (this.raid?.state === 'lost') lines.push(onBridge ? `{red:The Hind raid dropped ${rp}. Our attack must cross without it.}` : `{red:The Hind raid put ${rp} out of action.}`);
    const d = this.digIn;
    // "on HILL 412", "at KRANZBACH"
    const place = d ? `${d.on.split(' ')[0].toLowerCase()} ${d.name}` : '';
    if (d?.state === 'beaten') lines.push(`{blue:You stopped the column before it dug in ${place}: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    if (d?.state === 'dug') lines.push(`{red:The enemy dug in ${place}.}`);
    // stopped at a bridge down (PLAN.md 24.6): it worked, but no bonus
    if (d?.state === 'turned') lines.push(`{ink:The column for ${d.name} turned back at a bridge down.}`);
    if (this.search?.state === 'beaten') lines.push(`{blue:You hunted down the raiders: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    if (this.search?.state === 'escaped') lines.push('{red:The raiders got back to their lines.}');
    const k = this.contact;
    const at = k ? `${k.on.split(' ')[0].toLowerCase()} ${k.name}` : '';
    if (k?.state === 'beaten') lines.push(`{blue:You broke the armor attack on ${k.callsign} ${at}: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    if (k?.state === 'held') lines.push(`{ink:${k.callsign} beat off the armor attack ${at} without you.}`);
    if (k?.state === 'overrun') lines.push(`{red:Enemy armor overran ${k.callsign} ${at}.}`);
    const am = this.airmobile;
    if (am?.state === 'beaten') lines.push(`{blue:You shot down the Hips before they landed near ${am.name}: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    if (am?.state === 'landed') lines.push(`{red:${am.landed === 1 ? 'A Hip' : 'The Hips'} landed enemy troops near ${am.name}.}`);
    const sp = this.supply;
    if (sp?.state === 'beaten') lines.push(`{blue:You stopped the supply run to the ${sp.label} at ${sp.grid}: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    const sa = this.sappers;
    const bridge = sa && sa.name ? sa.name.replace(/^THE BRIDGE NEAR /, 'the bridge near ').replace(/^THE (.*) BRIDGE$/, 'the $1 bridge') : '';
    if (sa?.state === 'beaten') lines.push(`{blue:You stopped the sappers at ${bridge}: QUICK REACTION bonus +${QUICK_BONUS}.}`);
    if (sa?.state === 'blown') lines.push(`{red:Enemy sappers dropped ${bridge}. Our attack must cross without it.}`);
    if (sa?.state === 'turned') lines.push(`{ink:The sappers for ${bridge} turned back at another bridge down.}`);
    if (sp?.state === 'turned') lines.push(`{ink:The supply trucks for the ${sp.label} at ${sp.grid} turned back at a bridge down.}`);
    if (sp?.state === 'delivered') lines.push(`{red:Supplies got through: ${sp.back} of the ${sp.label} at ${sp.grid} back in action.}`);
    if (team?.state === 'lost') lines.push(`{red:The ${team.scout ? 'scout helicopter' : 'ground team'} ${team.callsign} was lost.}`);
    this.resultLines = lines.filter(Boolean);
    this.coopLeave(this.combat.downed || crashed ? 'down' : 'landed');
    this.crashed = crashed;
    this.mode = 'ended';
    this.endTimer = 0;
    this.look = 0;
  }

  // ---------------------------------------------------------------- render

  render() {
    const d = this.display;
    const h = this.heli;
    this.hits.begin();
    if (this.mode === 'damage') {
      d.clear3D();
      drawDamage(d.begin2D(), this.damageInfo(true), this.hits, () => (this.mode = this.pausedFrom));
      this.hits.end();
      d.overlay.style.cursor = this.hits.pointing ? 'pointer' : '';
      return;
    }
    if (this.mode === 'orders') {
      d.clear3D();
      this.drawOrdersPage(d.begin2D());
      this.hits.end();
      d.overlay.style.cursor = this.hits.pointing ? 'pointer' : '';
      return;
    }
    if (this.mode === 'map') {
      d.clear3D();
      const mg = d.begin2D();
      drawSectorMap(mg, this.world, h, this.insX, this.insZ, h.time, this.timeRate, [
        { ...this.mission.primary, done: this.primaryDone, name: 'PRI' },
        { ...this.mission.secondary, done: this.secondaryDone, name: 'SEC' },
      ], troopsFrom(this.combat.units), this.mapTeam(), this.combat.wing ? {
        x: this.combat.wing.x, z: this.combat.wing.z, heading: this.combat.wing.heading, lost: this.combat.wing.mode === 'down' || this.combat.wing.mode === 'wreck',
      } : this.mapMate(), { msg: this.message, age: h.time - this.messageAt }, this.mateShots(), this.ownShots(), this.mission.ground?.column?.route, searchCircle(this.search), [...airFrom(this.combat.units, this.reportedAir()), ...raidReports(this.raid)], liveFixes(this.combat), this.mapArty(), { hits: this.hits, open: () => this.openOrders(), key: this.input.padActive ? 'UP' : 'ENTER' });
      if (this.input.touchActive) {
        // the wingman's buttons follow its menu here too
        this.input.touch.extras = this.touchExtras();
        drawTouch(mg, this.input.touch);
      }
      this.hits.end();
      d.overlay.style.cursor = this.hits.pointing ? 'pointer' : '';
      return;
    }
    const hud = this.settings.hud;
    // the 3D view always fills the screen; the cockpit raises the line of sight above the panel
    const centre = hud ? 0.5 : VIEW_CENTRE_Y / FULL_SCREEN.h;
    // side views look straight out of the side canopy
    this.view.updateCamera(h, (this.look * Math.PI) / 2, d.aspect(FULL_SCREEN), centre);
    // screen pixels per unit of tan(angle) above the line of sight, for HUD symbols
    const full = 2 * Math.max(centre, 1 - centre);
    const pxPerTan = (full * FULL_SCREEN.h) / 2 / Math.tan((this.view.camera.fov * Math.PI) / 360);
    // by night, night vision shows the outside in green with bright stars: over the whole screen
    // in the HUD view, in the cockpit only in the window HUD's area looking ahead
    const goggles = this.night && this.settings.nightVision;
    const fullGoggles = goggles && hud;
    const windowGoggles = goggles && !hud && this.look === 0;
    const outside = this.night ? (fullGoggles ? 'flir' : 'night') : 'day';
    this.view.setLook(outside);
    this.view.setStars(this.night ? (fullGoggles ? 'goggles' : 'eye') : 'off', d.pixelSize());
    this.view.combat.sync(this.combat, this.view.camera.position);
    // what the view's own effects make heard (an ammunition truck cooking off)
    for (const e of this.view.combat.heard.splice(0)) this.sound.sfx(e.sound, Math.hypot(e.p[0] - this.heli.x, e.p[1] - this.heli.y, e.p[2] - this.heli.z));
    d.render3D(this.view.scene, this.view.camera, FULL_SCREEN);
    if (windowGoggles) {
      this.view.setLook('flir');
      this.view.setStars('goggles', d.pixelSize());
      d.renderClipped(this.view.scene, this.view.camera, FULL_SCREEN, WINDOW_HUD_AREA);
      this.view.setLook(outside);
    }
    const targeting = this.targeting(pxPerTan);
    const cb = this.combat;
    // the camera follows the lock, or else shows what Space would lock
    const id = cb.lock ?? cb.candidate;
    const seen = id !== null ? cb.units[id] : null;
    if (!hud && this.look === 0 && this.crtMode === 'tads') {
      this.view.updateTads(seen ? unitCentre(seen) : null, seen ? UNIT_TYPES[seen.kind].radius : 0, d.aspect(MFD_SCREEN), id !== null ? this.view.combat.unitObject(id) : undefined);
      // by night the target camera sees in the infrared
      if (this.night) this.view.setLook('flir');
      // the infrared camera sees no stars
      this.view.setStars('off');
      d.renderInset(this.view.scene, this.view.tads, MFD_SCREEN);
      this.view.setLook(outside);
    }
    if (!hud && this.look === 0 && this.crtMode === 'down') {
      this.view.updateBelow(h.x, h.y, h.z, h.heading, d.aspect(MFD_SCREEN));
      this.view.setStars('off');
      d.renderInset(this.view.scene, this.view.below, MFD_SCREEN);
    }
    const g = d.begin2D();
    const state: CockpitState = {
      heli: h,
      env: this.env,
      world: this.world,
      crtMode: this.crtMode,
      radar: this.scanPage() ? this.radarPicture() : undefined,
      mastView: this.mastCue(),
      weapons: this.crtMode === 'wpn' ? this.weaponsState() : undefined,
      message: this.message,
      unread: this.unread,
      messageAge: h.time - this.messageAt,
      insX: this.insX,
      insZ: this.insZ,
      look: this.look,
      stores: this.combat.stores,
      stingers: this.combat.stingers,
      hellfireKind: this.combat.hellfireKind,
      sweepFirst: this.settings.realisticFlight && this.combat.selected === 'hellfire' && this.combat.hellfireKind === 'longbow' && this.combat.stores.longbow > 0
        && this.combat.lock !== null && !this.combat.radar.contacts.has(this.combat.lock),
      selected: this.combat.selected,
      warhead: this.combat.warhead,
      targeting,
      flash: this.flash,
      clock: h.time,
      mapScale: MAP_SCALES[this.mapZoom],
      pxPerTan,
      windowHud: this.settings.windowHud,
      classicSight: this.settings.classicSight,
      cockpitStyle: this.settings.cockpit,
      pickLit: this.clock - this.pickAt < 0.4 ? this.pickCode : null,
      hudView: hud,
      night: this.night,
      hoverHold: this.hover ? (this.hover.settled ? 'hold' : 'braking') : null,
      heightHold: this.heightHold ? this.heightHold.agl : null,
      masked: masked(this.combat, h),
      fastTime: this.timeRate,
      pullUp: terrainWarning(this.world, h),
      troops: this.crtMode === 'map' ? troopsFrom(this.combat.units) : [],
      mate: this.crtMode === 'map' ? this.mapMate() : undefined,
      mateShots: this.crtMode === 'map' ? this.mateShots() : undefined,
      ownShots: this.crtMode === 'map' ? this.ownShots() : undefined,
      damage: this.combat.damage.systems,
      threats: threatPicture(this.combat, h),
      warnings: this.warnings(),
    };
    if (hud) drawHud(g, state);
    else drawCockpit(g, state);
    if (this.input.touchActive && this.touchMode()) {
      this.input.touch.extras = this.touchExtras();
      drawTouch(g, this.input.touch);
    }
    if (this.mode === 'flying' && this.input.locked) {
      // mouse flying: a small box with a cross where the mouse has put the stick
      const m = this.mouseStick, bx = 294, by = 30, r = 10;
      g.rect(bx - r, by - r, r * 2 + 1, 1, '#80f088');
      g.rect(bx - r, by + r, r * 2 + 1, 1, '#80f088');
      g.rect(bx - r, by - r, 1, r * 2 + 1, '#80f088');
      g.rect(bx + r, by - r, 1, r * 2 + 1, '#80f088');
      const cx = Math.round(bx + m.x * (r - 2)), cy = Math.round(by - m.y * (r - 2));
      g.rect(cx - 2, cy, 5, 1, '#ffffff');
      g.rect(cx, cy - 2, 1, 5, '#ffffff');
    }
    if (this.mode === 'challenge') {
      const pick = wantPicker(this.input.padActive);
      drawChallenge(g, { base: this.world.bases[this.challengeBase].name, password: this.mission.password, reply: this.reply, clock: this.clock, picker: pick ? (this.input.padActive ? 'pad' : 'touch') : undefined });
      if (pick) {
        const { w } = this.picker.size();
        this.picker.draw(g, this.hits, Math.round(160 - w / 2), 118, { cell: '#0c3018', hover: '#185830', text: PAL.crtLine, word: PAL.yellow, cursor: PAL.crtLine, cursorText: '#031008' }, this.input.padActive, (r) => this.challengePick(r));
      }
    }
    if (this.mode === 'landed') drawLanded(g, this.damageInfo(this.inspect), this.hits, (code) => this.landedKey(code));
    if (this.mode === 'paused') drawPause(g, { ...this.settings, page: this.pausePage, radio: this.radioLog.map((r) => ({ time: clockTime(r.t), msg: r.msg })), canSpeak: canSpeak(), keys: this.settings.keys, coop: this.coopPauseLine() });
    if (this.mode === 'ended' && this.endTimer > 1.2) drawResult(g, { elapsed: h.time, crashed: this.crashed, lines: this.resultLines }, this.hits, () => this.finish());
    this.hits.end();
    d.overlay.style.cursor = this.hits.pointing ? 'pointer' : '';
  }

  /** The orders page, from the pause card or the map; the flight holds still while it is up. */
  private openOrders() {
    this.ordersFrom = this.mode === 'map' ? 'map' : 'paused';
    this.mode = 'orders';
  }

  /** The briefing's orders again, opened from the pause card or the map, with the objectives done so far marked. */
  private drawOrdersPage(g: Gfx) {
    paperPage(g);
    paperBar(g, 16);
    g.text('MISSION ORDERS', 6, 5, PAPER.ink, 'bold');
    button(g, this.hits, { x: 252, y: 2, w: 65, h: 12 }, this.ordersFrom === 'map' ? 'MAP' : 'BACK', () => (this.mode = this.ordersFrom), { style: 'grey' });
    // the sector as on the briefing; none in training
    drawOrders(g, this.mission, this.world, { done: { primary: this.primaryDone, secondary: this.secondaryDone }, sector: this.training ? undefined : this.world.sector ?? 0 });
    if (this.coopPauseLine()) g.text(this.coopPauseLine()!, W / 2, H - 9, PAPER.red, 'small', 'center');
  }

  /** The Classic panel is up: Apache, panel view, looking ahead (side views have their own art). */
  private classicPanel(): boolean {
    return this.settings.cockpit === 'classic' && this.heli.frame !== 'kiowa' && !this.settings.hud && this.look === 0;
  }

  /** The target pick buttons in view: the Classic Apache's panel, along the hood (modern Apache, Kiowa), or a side view's console. */
  private panelPicks(): typeof CLASSIC_PICKS {
    if (this.settings.hud) return [];
    const cabin = this.heli.frame === 'kiowa' ? 'kiowa' : this.settings.cockpit === 'classic' ? 'classic' : 'modern';
    if (this.look !== 0) return SIDE_PICKS[cabin][this.look < 0 ? 'left' : 'right'];
    return cabin === 'classic' ? CLASSIC_PICKS : SHIELD_PICKS;
  }

  /** A click or tap on the radar page's picture: the contact under it, again soon after the next one there. */
  private radarClick(x: number, y: number) {
    const reach = this.input.touchActive ? PICK_REACH.touch : PICK_REACH.mouse;
    const id = radarBlipAt(this.radarPicture().contacts, x, y, reach, this.clock, this.lastRadarPick);
    if (id === null) return;
    this.pendingRadarPick = id;
    this.lastRadarPick = { x, y, at: this.clock, id };
  }

  /** Hold LT, LEFT / RIGHT on the radar page: the brackets one contact over. */
  private radarCursorStep(dir: 1 | -1) {
    this.radarCursor = stepRadarCursor(this.radarPicture().contacts, this.radarCursor, dir, this.combat.lock);
  }

  /** LT let go: the bracketed contact is picked as a click on it would (locked, or stored past the camera's reach). */
  private radarCursorPick() {
    const id = this.radarCursor;
    this.radarCursor = null;
    if (id !== null && this.combat[this.scanPage() ?? 'radar'].contacts.has(id)) this.pendingRadarPick = id;
  }

  /** The unit whose box (with a little margin) is under a click, the nearest centre if boxes overlap. */
  private boxAt(x: number, y: number): number | null {
    // in the cockpit only the window shows the world
    if (!this.settings.hud && y >= windowBottom(x, this.classicPanel() ? 'classic' : 'modern')) return null;
    let best: number | null = null, bestD = Infinity;
    for (const b of this.boxes) {
      const { w, h } = markBox(b, this.settings.classicSight);
      const dx = Math.abs(x - b.x), dy = Math.abs(y - b.y);
      if (dx > w + 3 || dy > h + 3) continue;
      const d = Math.hypot(dx, dy * 1.2);
      if (d < bestD) [best, bestD] = [b.id, d];
    }
    return best;
  }

  /** Where the locked target and the TARGET prompt sit on screen. */
  private targeting(pxPerTan: number): Targeting {
    const c = this.combat;
    const h = this.heli;
    const mark = (id: number | null): TargetMark | null => {
      if (id === null) return null;
      const u = c.units[id];
      const p = this.view.project(unitCentre(u));
      if (!p) return null;
      const r = (UNIT_TYPES[u.kind].radius / Math.max(1, rangeTo(h, u))) * pxPerTan * PIXEL_ASPECT + 2;
      return { x: p[0], y: p[1], r };
    };
    const locked = c.lock !== null ? c.units[c.lock] : null;
    const prompt = c.candidate !== null ? c.units[c.candidate] : null;
    // where the lock is, off the nose: "45L", "AHEAD", "110R"
    let lockBearing = '';
    if (locked) {
      const e = eyePos(h);
      const p = unitCentre(locked);
      const deg = Math.round((noseAngles(h, [p[0] - e[0], p[1] - e[1], p[2] - e[2]]).az * 180) / Math.PI);
      lockBearing = Math.abs(deg) < 3 ? 'AHEAD' : `${Math.abs(deg)}${deg < 0 ? 'L' : 'R'}`;
    }
    // how good a shot the selected weapon has at the lock, or else at the prompt
    const aim = locked ?? prompt;
    let accuracy: 0 | 1 | 2 | 3 = 0;
    if (aim) {
      const e = eyePos(h);
      const p = unitCentre(aim);
      const off = noseAngles(h, [p[0] - e[0], p[1] - e[1], p[2] - e[2]]).az;
      accuracy = weaponAccuracy(c.selected, rangeTo(h, aim), off, !!UNIT_TYPES[aim.kind].air, c.stingers);
    }
    // a small box on every spotted unit in sight (spotting.ts); easy flight shows our own in blue.
    // Any unit in sight can be clicked or tapped, spotted or not: finding it yourself counts
    const marks: Targeting['marks'] = [];
    this.boxes = [];
    for (const u of c.units) {
      if (!u.alive || !(u.enemy || u.troop) || !c.los[u.id] || rangeTo(h, u) > TADS_RANGE) continue;
      const m = mark(u.id);
      if (!m) continue;
      this.boxes.push({ ...m, id: u.id });
      if (u.id !== c.lock && u.id !== c.candidate && isSpotted(c, u.id)) marks.push({ ...m, friendly: !!u.troop && !this.settings.realisticFlight });
    }
    // spotted ones gone out of sight: a faint box where they were last seen
    for (const e of lastSeen(c)) {
      const p = this.view.project(e.p);
      if (!p) continue;
      const u = c.units[e.id];
      const dist = Math.hypot(e.p[0] - h.x, e.p[1] - h.y, e.p[2] - h.z);
      marks.push({ x: p[0], y: p[1], r: (UNIT_TYPES[u.kind].radius / Math.max(1, dist)) * pxPerTan * PIXEL_ASPECT + 2, faded: true });
    }
    // stored targets where TADS last saw them, and the Hellfires on their way
    const stored: Targeting['stored'] = [];
    c.stored.forEach((e, i) => {
      const p = this.view.project(e.p);
      if (!p) return;
      const u = c.units[e.id];
      stored.push({ x: p[0], y: p[1], r: (UNIT_TYPES[u.kind].radius / Math.max(1, rangeTo(h, u))) * pxPerTan * PIXEL_ASPECT + 2, n: i + 1, stale: e.stale });
    });
    const hf = hellfireStatus(c);
    const secs = hf ? `${Math.max(0, Math.ceil(hf.tgo))}S` : '';
    const hellfireLase = !!hf && hf.needsLaser;
    const hellfire = !hf ? '' : hf.team ? (hellfireLase ? `NO TEAM LASER ${secs}` : `HF TEAM ${secs}`)
      : hellfireLase ? `LASE${hf.slot ? ` ${hf.slot}` : ''} ${secs}` : `HF ${secs}${hf.inFlight > 1 ? ` +${hf.inFlight - 1}` : ''}`;
    const team = this.teamLine();
    const spot = teamSpot(c);
    return {
      lock: mark(c.lock),
      locked: locked !== null,
      prompt: mark(c.candidate),
      promptName: prompt ? unitName(prompt.kind) : '',
      // our own troops: easy flight says so, realistic leaves it to you
      promptFriendly: !!prompt?.troop && !this.settings.realisticFlight,
      lockFriendly: !!locked?.troop && !this.settings.realisticFlight,
      lockBearing,
      accuracy,
      marks,
      rocketCue: c.selected === 'rockets' && this.look === 0 ? this.rocketCuePx(pxPerTan) : null,
      stored,
      team: team.text,
      teamAlarm: team.alarm,
      teamMark: spot ? mark(spot.id) : null,
      lockSlot: c.stored.findIndex((e) => e.id === c.lock) + 1,
      hellfire,
      hellfireLase,
      lockName: locked ? unitName(locked.kind) : '',
      lockState: locked ? gunState(c, locked) : '',
      lockRange: locked ? rangeTo(h, locked) : 0,
      note: c.note,
      noteAge: c.time - c.noteAt,
      destroyedAge: c.time - c.destroyedAt,
    };
  }

  /** The radar page (or the thermal scan's): the beam, and each contact where the beam found it, off the nose as it points now. */
  private radarPicture(): RadarPicture {
    const c = this.combat, h = this.heli, thermal = this.crtMode === 'thermal', r = thermal ? c.thermal : c.radar;
    const e = eyePos(h);
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    const beam = thermal ? scanAngle(c) : beamAngle(c);
    const contacts = [...r.contacts.values()].map((k) => {
      const dx = k.p[0] - e[0], dz = k.p[2] - e[2];
      return { id: k.id, ahead: dx * sin - dz * cos, right: dx * cos + dz * sin, kind: k.kind, age: c.time - k.at, slot: c.stored.findIndex((s) => s.id === k.id) + 1, locked: c.lock === k.id, cursor: this.radarCursor === k.id };
    });
    const free = c.stored.length < MAX_STORED && contacts.some((k) => !k.slot);
    return {
      beam: beam === null ? null : wrapPi(beam + r.axis - h.heading),
      contacts,
      range: thermal ? THERMAL_RANGE : RADAR_RANGE,
      hint: thermal ? this.hint('{Quote} SCANS', 'HOLD RB SCANS', 'SCAN LOOKS') : this.hint('SHIFT+{KeyR} SWEEPS', 'HOLD UP SWEEPS', 'RADAR SWEEPS'),
      pickHint: this.hint('CLICK PICKS', 'LT < > PICKS', 'TAP PICKS'),
      storeHint: c.lock === null && free ? this.hint('{KeyT} STORES', 'LB STORES', 'TAP STORE') : '',
    };
  }

  /** The ground team for the sector map. */
  /** Everything on the sector map the picks can jump the INS cross to (mapPicks.ts). */
  private mapPoints(): MapPoint[] {
    const out: MapPoint[] = [];
    const add = (x: number, z: number, side: MapPoint['side'], label: string) => out.push({ x, z, side, label });
    const m = this.mission;
    if (!this.primaryDone) add(m.primary.x, m.primary.z, 'enemy', 'PRIMARY');
    if (!this.secondaryDone) add(m.secondary.x, m.secondary.z, 'enemy', 'SECONDARY');
    for (const t of troopsFrom(this.combat.units)) add(t.x, t.z, t.friendly ? 'ours' : 'enemy', t.friendly ? 'OUR TROOPS' : 'ENEMY');
    for (const f of liveFixes(this.combat)) add(f.x, f.z, 'enemy', 'DF FIX');
    for (const a of [...airFrom(this.combat.units, this.reportedAir()), ...raidReports(this.raid)]) add(a.x, a.z, 'enemy', a.kind === 'hip' ? 'HIP' : 'HIND');
    const team = this.mapTeam();
    if (team && !team.lost && !team.hidden) add(team.x, team.z, 'ours', team.callsign);
    const w = this.combat.wing;
    if (w && w.mode !== 'down' && w.mode !== 'wreck') add(w.x, w.z, 'ours', 'WINGMAN');
    const mate = this.mapMate();
    if (mate && !mate.lost) add(mate.x, mate.z, 'ours', 'YOUR MATE');
    add(this.heli.x, this.heli.z, 'ours', 'OWN SHIP');
    return out;
  }

  /** A target pick on the map: the INS cross jumps to the next thing in that pick's order. */
  private mapPick(code: MapPickCode) {
    const cross: [number, number] = [this.insX, this.insZ];
    const again = this.mapRun?.code === code && this.clock - this.mapRun.at < MAP_PICK_AGAIN;
    const order = again ? this.mapRun!.order : mapPickOrder(code, this.mapPoints(), cross, [this.heli.x, this.heli.z]);
    this.mapRun = { code, order, at: this.clock };
    const p = again ? stepOnMap(order, cross) : firstOnMap(order, cross);
    // a note on the map's message line, not the radio log
    this.message = p ? `INS ON ${p.label} ${gridRef(p.x, p.z)}` : MAP_PICK_NONE[code];
    this.messageAt = this.heli.time;
    if (!p) return;
    this.insX = clamp(p.x, -HALF, HALF);
    this.insZ = clamp(p.z, -HALF, HALF);
  }

  private mapTeam(): MapTeam | undefined {
    const t = this.combat.team;
    if (!t) return undefined;
    const spot = teamSpot(this.combat);
    const s = t.scout;
    return {
      x: t.p[0], z: t.p[2], callsign: t.callsign, over: this.mission.primary, lost: t.state === 'lost', laser: spot ? { x: spot.x, z: spot.z } : undefined,
      // the scout: drawn as a helicopter, the arc only once on station; on the pad it is at home
      air: !!s, arc: !s || s.mode === 'station', hidden: s?.mode === 'pad',
    };
  }

  /** The team's state for the HUD: "TEAM LASE 18S", or empty when it has nothing to say. */
  private teamLine(): { text: string; alarm: boolean } {
    const t = this.combat.team;
    if (!t) return { text: '', alarm: false };
    const s = (n: number) => `${Math.max(0, Math.ceil(n))}S`;
    const sc = t.scout;
    if (sc && t.state !== 'lost') {
      if (sc.mode === 'evade') return { text: `SCOUT HIND ${Math.round(t.hp)}%`, alarm: true };
      if (sc.mode === 'transit') return { text: `SCOUT ENRT ${s(eta(sc))}`, alarm: false };
      if (t.state === 'acquiring') return { text: `SCOUT ACQ ${s(t.timer)}`, alarm: false };
      if (t.state === 'lasing') return { text: `SCOUT LASE ${s(t.window)}`, alarm: false };
      if (sc.mode === 'station') return { text: 'SCOUT READY', alarm: false };
      return { text: '', alarm: false };
    }
    switch (t.state) {
      case 'acquiring': return { text: t.quiet ? 'TEAM QUIET' : `TEAM ACQ ${s(t.timer)}`, alarm: false };
      case 'lasing': return { text: t.quiet ? 'TEAM QUIET' : `TEAM LASE ${s(t.window)}`, alarm: false };
      case 'moving': return { text: `TEAM MOVE ${s(t.timer)}`, alarm: false };
      case 'pinned': return { text: 'TEAM PINNED', alarm: true };
      default: return { text: '', alarm: false };
    }
  }

  /**
   * The rocket steering cue, as pixels left or right of the crosshair. Easy flight also gives
   * the half-width of the window in which the pods pull the rockets onto the lock.
   */
  private rocketCuePx(pxPerTan: number): Targeting['rocketCue'] {
    const easy = !this.settings.realisticFlight;
    const cue = easy ? easyRocketCue(this.combat, this.heli) : rocketCue(this.combat, this.heli);
    if (!cue) return null;
    const x = Math.tan(Math.max(-1.2, Math.min(1.2, cue.steer))) * pxPerTan * PIXEL_ASPECT;
    const window = easy ? Math.tan(EASY_ROCKET_AZ) * pxPerTan * PIXEL_ASPECT : undefined;
    // held on screen, but always outside the window while the lock is
    const edge = Math.max(60, (window ?? 0) + 12);
    return { x: Math.max(-edge, Math.min(edge, x)), pitch: cue.pitch, onTarget: cue.onTarget, window };
  }
}
