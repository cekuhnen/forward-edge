// Player settings kept between sessions in local storage.

import type { FlightSettings } from '../sim/flight';
import type { TerrainKind } from '../sim/terrain';
import type { SupportChoice, TimeOfDay, WeatherSetting } from '../sim/mission';
import type { RegionId } from '../sim/region';
import type { CockpitStyle } from '../ui/cockpitLayout';
import { cleanBindings, type Bindings } from './keybinds';

const KEY = 'lowlevel.settings';

export interface Settings extends FlightSettings {
  retro: boolean;
  sound: boolean;
  /** Full-screen view with a head-up display instead of the instrument panel. */
  hud: boolean;
  /** HUD symbols in the cockpit window (U). */
  windowHud: boolean;
  /** The 1989 sight: a plain cross, and boxes round the targets (K on the pause card). */
  classicSight: boolean;
  /** The Apache's instrument panel: modern, or the flat 16-colour Classic one (L on the pause card). */
  cockpit: CockpitStyle;
  /** Cannon fires as long as Space is held, not in bursts of 20 (B on the pause card). */
  autoFire: boolean;
  /** By night the outside view is seen through night vision goggles (Y). */
  nightVision: boolean;
  /** Day only, whatever the orders say, or night only (reality page). */
  timeOfDay: TimeOfDay;
  /** Clear skies always, or real weather that changes by mission (reality page). */
  weather: WeatherSetting;
  /** Training: no damage, endless stores and fuel, crashes forgiven, nothing scored. */
  training: boolean;
  /** The enemy pops smoke, scatters to cover and searches toward you when hit (reality page). */
  enemyReactions: boolean;
  /** Careers fight the war on the zones (war.ts, PLAN.md 17); off, the straight line of front.ts. */
  war: boolean;
  /** Flight keys moved from their defaults (keybinds.ts). */
  keys: Bindings;
  /** Mouse flying: a click on the view captures the mouse, which then moves the cyclic. */
  mouseFlight: boolean;
  /** Mouse flying: pull back to climb (off) or push forward to climb (on: flight-sim style is off). */
  mouseInvert: boolean;
  /** Take the AI wingman along (transit screen); it costs points. */
  wingman: boolean;
  /** Ground team or scout asked for on the transit screen (a standoff strike assigns its own); it costs points. */
  support: SupportChoice;
  /** Radio messages read aloud by the browser's speech (pause card, radio page). */
  voice: boolean;
  /** Where the pilot serves when not in training (duty page). */
  region: RegionId;
  /** CLASSIC pyramid hills or RUGGED mountain ranges (assignment screen). */
  terrain: TerrainKind;
  /** The player picked the terrain themselves; until then it follows the default. */
  terrainChosen?: boolean;
}

/** Terrain for players who have not picked one. */
export const DEFAULT_TERRAIN: TerrainKind = 'rugged';

export function loadSettings(store: Pick<Storage, 'getItem'> = localStorage): Settings {
  const d: Settings = { retro: false, sound: true, realisticFlight: false, realisticLanding: false, pedalMode: 'hold', hud: false, windowHud: true, classicSight: false, cockpit: 'modern', autoFire: false, nightVision: true, timeOfDay: 'orders', weather: 'real', enemyReactions: true, war: true, voice: false, wingman: false, support: 'none', keys: {}, mouseFlight: false, mouseInvert: false, training: false, region: 'europe', terrain: DEFAULT_TERRAIN };
  try {
    const saved = JSON.parse(store.getItem(KEY) ?? '{}');
    // before the orders chose day or night, a player who picked night always flew at night
    if (saved.timeOfDay === undefined && saved.night === true) saved.timeOfDay = 'night';
    delete saved.night;
    const s: Settings = { ...d, ...saved };
    // bindings that do not make sense (edited by hand, or from a later version) go back to the defaults
    s.keys = cleanBindings(saved.keys);
    // settings saved before RUGGED became the default carry CLASSIC without anyone choosing it
    if (!s.terrainChosen) s.terrain = DEFAULT_TERRAIN;
    return s;
  } catch {
    return d;
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
