// The pilot roster: eight slots kept in the browser's local storage, versioned so later
// releases can read older saves.

import type { Medal } from '../sim/career';
import type { Front } from '../sim/front';
import type { War } from '../sim/war';
import type { PilotStatus } from '../sim/fate';
import type { RegionId } from '../sim/region';
import type { EnemyLine } from '../sim/mission';
import type { Style } from '../sim/scoring';

export const RANKS = ['SERGEANT', 'WO1', '2ND LT', '1ST LT', 'CAPTAIN', 'MAJOR', 'LT COLONEL', 'COLONEL'];
export const SLOTS = 8;
export const NAME_LENGTH = 14;
const KEY = 'lowlevel.roster';

export interface Pilot {
  name: string;
  rank: number;
  score: number;
  missions: number;
  kills: number;
  best: number;
  reprimands: number;
  medals: Partial<Record<Medal, number>>;
  /** Successful missions in each region (five make a tour). Missing in saves before regions. */
  tours?: Partial<Record<RegionId, number>>;
  /** Where the front line stands in each region (front.ts). Missing in saves before the front moved. */
  fronts?: Partial<Record<RegionId, Front>>;
  /** The war's zones in each region (war.ts). Missing in saves before zones: made from the front. */
  wars?: Partial<Record<RegionId, War>>;
  /** Sectors given up after a second collapse (PLAN.md 20.5). Missing in older saves: none. */
  sectorsLost?: number;
  status: PilotStatus;
}

/** One of the best single missions ever flown on this computer. */
export interface TopMission {
  rank: number;
  name: string;
  points: number;
  medals: string;
}

export interface Roster {
  version: 1;
  slots: (Pilot | null)[];
  /** Last pilot flown and the last assignment choices. */
  last: number;
  style: Style;
  line: EnemyLine;
  /** The two best missions, best first. */
  top: TopMission[];
}

/** The bits of Storage we use, so tests can pass a plain object. */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function emptyRoster(): Roster {
  return { version: 1, slots: Array.from({ length: SLOTS }, () => null), last: 0, style: 'regular', line: 3, top: defaultTop() };
}

/** Invented names to beat on a fresh install. */
export function defaultTop(): TopMission[] {
  return [
    { rank: 7, name: '"DUSTOFF" MARSH', points: 3600, medals: 'DSC SS BSV ACM NDS' },
    { rank: 6, name: '"BUZZ" OKAFOR', points: 2100, medals: 'SS BSV ACM NDS' },
  ];
}

/** Put a mission on the board if it beats one of the two. */
export function recordTop(r: Roster, entry: TopMission) {
  r.top = [...r.top, entry].sort((a, b) => b.points - a.points).slice(0, 2);
}

export function newPilot(name: string): Pilot {
  return { name: name.toUpperCase().slice(0, NAME_LENGTH), rank: 0, score: 0, missions: 0, kills: 0, best: 0, reprimands: 0, medals: {}, status: 'active' };
}

export function loadRoster(store: KeyValue): Roster {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return emptyRoster();
    const r = JSON.parse(raw) as Roster;
    if (r.version !== 1 || !Array.isArray(r.slots)) return emptyRoster();
    // pilots saved before decorations existed get an empty medal case
    const slots = Array.from({ length: SLOTS }, (_, i) => {
      const p = r.slots[i];
      return p ? { ...p, medals: p.medals ?? {} } : null;
    });
    return { ...emptyRoster(), ...r, slots, top: Array.isArray(r.top) ? r.top : defaultTop() };
  } catch {
    return emptyRoster();
  }
}

export function saveRoster(store: KeyValue, r: Roster) {
  store.setItem(KEY, JSON.stringify(r));
}

/** Book a finished mission to a pilot's record. */
export function recordMission(p: Pilot, points: number, kills: number) {
  p.missions++;
  p.score += points;
  p.kills += kills;
  p.best = Math.max(p.best, points);
}
