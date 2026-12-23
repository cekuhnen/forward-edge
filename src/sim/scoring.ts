// Mission score. The manual gives no formula, so these are our numbers (PLAN.md section 9):
//
//   points   = (primary 1000 + secondary 600 + target values) x risk x time x survival
//   risk     = duty style x reality, 0.5 (very low) to 2.0 (ultimate)
//   time     = 1.0 up to 30 minutes (20 on the small sector), then 3% less per minute, never below 0.5
//   survival = landed at a friendly base 1.0, elsewhere 0.7, crashed 0.4
//
// Achieving neither objective rates a poor mission whatever else was destroyed.
// Each of our own units destroyed costs FRIENDLY_PENALTY points.
// Asking for help costs points (HELP_COST): each laser call to the ground team or the scout,
// sending the scout forward (moving it again costs less), and taking the wingman along. The
// wingman's own kills count for the objectives but give half their target value, and so does a tank
// the gun left disabled, immobilized or blinded (finishing it earns the other half). Support the
// mission assigns (a standoff strike) is free, and flying that strike unseen by the air defence
// umbrella earns UNSEEN_BONUS.

import type { EnemyLine } from './mission';
import type { UnitKind } from './units';
import { SCALE } from './terrain';

export type Style = 'regular' | 'volunteer' | 'hazardous';
export const STYLE_NAMES: Record<Style, string> = { regular: 'REGULAR', volunteer: 'VOLUNTEER', hazardous: 'VOLUNTEER HAZARDOUS' };

export const TARGET_VALUE: Record<UnitKind, number> = {
  tank: 100, bmp: 80, btr: 70, zsu: 120, s60: 130, sa9: 140, truck: 40, infantry: 50, bunker: 90, hind: 300, hokum: 450, hip: 200, vulcan: 0,
  // our own: FRIENDLY_PENALTY instead
  m1: 0, m2: 0, m113: 0, m35: 0, gi: 0, m109: 0, hmmwv: 0, m551: 0,
};

/** Points off for each of our own units destroyed. */
export const FRIENDLY_PENALTY = 300;

/** Points off for each kind of help asked for. */
export const HELP_COST = { lase: 50, scoutLaunch: 100, scoutMove: 50, wingman: 200, fire: 75, barrage: 200, mortar: 40 };
/** A standoff strike's primary achieved without the umbrella ever seeing you. */
export const UNSEEN_BONUS = 400;
/** A Hind raid on one of our bases beaten before the base fell (raid.ts, PLAN.md 18.1). */
export const QUICK_BONUS = 300;
/** The Hind raid beaten before either raider reached the base (raid.ts, PLAN.md 18.1 rework). */
export const CLEAN_BONUS = 200;
/** Share of the target value the wingman's kills give you. */
export const WING_SHARE = 0.5;
/** Share of a tank's value for leaving it disabled, immobilized or blinded (combat.ts): finishing it earns the rest. */
export const DISABLED_SHARE = 0.5;

export interface HelpUsed {
  lase: number;
  scoutLaunch: number;
  scoutMove: number;
  wingman: boolean;
  /** Fire missions and heavy barrages from our battery (redleg.ts). */
  fire?: number;
  barrage?: number;
  /** Calls on the mortars (mortars.ts). */
  mortar?: number;
}

/** What the help asked for costs, in points. */
export function helpCost(h: HelpUsed): number {
  return h.lase * HELP_COST.lase + h.scoutLaunch * HELP_COST.scoutLaunch + h.scoutMove * HELP_COST.scoutMove + (h.wingman ? HELP_COST.wingman : 0)
    + (h.fire ?? 0) * HELP_COST.fire + (h.barrage ?? 0) * HELP_COST.barrage + (h.mortar ?? 0) * HELP_COST.mortar;
}

export interface RiskInput {
  style: Style;
  realisticFlight: boolean;
  realisticLanding: boolean;
  line: EnemyLine;
  /** Night missions pay more. */
  night?: boolean;
}

export function riskFactor(r: RiskInput): number {
  const style = { regular: 0.8, volunteer: 1.0, hazardous: 1.25 }[r.style];
  const line = { 1: 1.3, 2: 1.15, 3: 1.0 }[r.line];
  const v = style * (r.realisticFlight ? 1.2 : 1) * (r.realisticLanding ? 1.1 : 1) * line * (r.night ? 1.2 : 1);
  return Math.min(2, Math.max(0.5, Math.round(v * 100) / 100));
}

export function riskName(f: number): string {
  return f < 0.75 ? 'VERY LOW' : f < 1 ? 'LOW' : f < 1.3 ? 'MEDIUM' : f < 1.7 ? 'HIGH' : 'ULTIMATE';
}

export type Ending = 'base' | 'field' | 'crash' | 'abort';

export interface Outcome {
  primary: boolean;
  secondary: boolean;
  /** Enemy units destroyed. */
  kills: UnitKind[];
  /** Seconds from start to the end of the flight. */
  elapsed: number;
  ending: Ending;
  risk: number;
  /** Our own units destroyed. */
  friendlyKills?: number;
  /** Enemy units the wingman destroyed: half value. */
  wingKills?: UnitKind[];
  /** Enemy units our battery destroyed on your call (redleg.ts): half value too. */
  artyKills?: UnitKind[];
  /** Tanks left disabled (immobilized or blinded), not destroyed: DISABLED_SHARE of their value. */
  disabled?: UnitKind[];
  /** Help asked for. */
  help?: HelpUsed;
  /** A standoff strike flown unseen (counted only with the primary). */
  unseen?: boolean;
  /** A Hind raid on one of our bases beaten (raid.ts): the QUICK REACTION bonus. */
  quick?: boolean;
  /** The raid intercepted before it reached the base: CLEAN INTERCEPT on top. */
  clean?: boolean;
}

export interface Score {
  /** Objective points, the UNSEEN and QUICK REACTION bonuses included. */
  objectives: number;
  /** The UNSEEN and QUICK REACTION bonuses, already in objectives. */
  bonus: number;
  targets: number;
  /** Points off for help asked for (already taken off targets). */
  help: number;
  timeFactor: number;
  survival: number;
  total: number;
  rating: 'OUTSTANDING' | 'GOOD' | 'POOR';
}

export function timeFactor(seconds: number): number {
  // the flights are longer on a bigger sector, so there is longer before credit starts to go
  const grace = 10 + 10 * SCALE;
  const over = Math.max(0, seconds / 60 - grace);
  return Math.max(0.5, 1 - 0.03 * over);
}

export function scoreMission(o: Outcome): Score {
  const bonus = (o.primary && o.unseen ? UNSEEN_BONUS : 0) + (o.quick ? QUICK_BONUS : 0) + (o.quick && o.clean ? CLEAN_BONUS : 0);
  const objectives = (o.primary ? 1000 : 0) + (o.secondary ? 600 : 0) + bonus;
  const help = o.help ? helpCost(o.help) : 0;
  const wing = Math.round([...(o.wingKills ?? []), ...(o.artyKills ?? [])].reduce((s, k) => s + TARGET_VALUE[k], 0) * WING_SHARE);
  const stopped = Math.round((o.disabled ?? []).reduce((s, k) => s + TARGET_VALUE[k], 0) * DISABLED_SHARE);
  const targets = o.kills.reduce((s, k) => s + TARGET_VALUE[k], 0) + wing + stopped - FRIENDLY_PENALTY * (o.friendlyKills ?? 0) - help;
  const tf = timeFactor(o.elapsed);
  const survival = o.ending === 'base' ? 1 : o.ending === 'crash' ? 0.4 : 0.7;
  const rating = o.primary && o.secondary ? 'OUTSTANDING' : o.primary || o.secondary ? 'GOOD' : 'POOR';
  // a poor mission earns half credit for whatever was destroyed
  const base = (objectives + targets) * (rating === 'POOR' ? 0.5 : 1);
  const total = o.ending === 'abort' ? 0 : Math.max(0, Math.round(base * o.risk * tf * survival));
  return { objectives, bonus, targets, help, timeFactor: tf, survival, total, rating };
}
