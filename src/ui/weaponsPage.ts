// The weapons page on the centre screen (modern Apache and Kiowa panels, which have no stores
// strip): the helicopter from above with what is left on each station, and under it every
// weapon aboard with its count, chaff and flares too. The selected weapon is lit in both. A
// click or tap on a station or a line selects that weapon (and the rocket warhead).

import type { HellfireKind, Stores, Warhead, Weapon } from '../sim/combat';
import { flechettesIn, stationLoads, type AnyLoadout, type StationLoad } from '../sim/loadout';
import { MFD_SCREEN } from './cockpitLayout';
import type { Gfx } from './gfx';

/** What a line or a station selects. */
export interface WeaponPick {
  weapon: Weapon;
  warhead?: Warhead;
  hellfire?: HellfireKind;
}

export interface WeaponsPageState {
  loadout: AnyLoadout;
  stores: Stores;
  selected: Weapon;
  warhead: Warhead;
  hellfireKind: HellfireKind;
  kiowa: boolean;
}

const GRID = '#1f5a30';
const LINE = '#3a9c52';
const INK = '#d8ffe0';
const EMPTY = '#ff4a3a';
const COLOR: Record<StationLoad['kind'], string> = {
  aim9: '#8cc4ff', stinger: '#8cc4ff', starstreak: '#70ffd0', hellfire: '#ff6a5a', longbow: '#ff9a7a', rockets19: '#ffb040', rockets7: '#ffb040', flechette7: '#ffd8a0', gun: '#ffe060', empty: '#4a5a50',
};

/** The wing line, and how far out each station sits from the middle (screen pixels). */
const WING_DY = 9;
const SLOT_DX: Record<StationLoad['slot'], number> = { tip: 29, outer: 19, inner: 10, station: 15 };
/** The list under the drawing: two columns, rows this tall. */
const LIST_DY = 24;
const ROW = 6.5;

interface Line {
  label: string;
  count: number;
  color: string;
  pick: WeaponPick | null;
  lit: boolean;
}

/** The list: each weapon aboard (or loaded and now spent), then chaff and flares. */
function lines(p: WeaponsPageState): Line[] {
  const s = p.stores;
  const loads = stationLoads(p.loadout, s);
  const has = (k: StationLoad['kind'][]) => loads.some((l) => k.includes(l.kind));
  const sel = (pk: WeaponPick) => p.selected === pk.weapon && (pk.warhead === undefined || p.warhead === pk.warhead) && (pk.hellfire === undefined || p.hellfireKind === pk.hellfire);
  const out: Line[] = [];
  const add = (label: string, count: number, color: string, pick: WeaponPick | null) =>
    out.push({ label, count, color, pick, lit: pick !== null && sel(pick) });
  // the Apache's chain gun is under the nose, not on a station
  if (!p.kiowa || has(['gun'])) add(p.kiowa ? '.50' : 'GUN', s.cannon, COLOR.gun, { weapon: 'cannon' });
  // laser Hellfires and Longbows apart (6 again switches in flight)
  if (has(['hellfire'])) add('HF', s.hellfire - s.longbow, COLOR.hellfire, { weapon: 'hellfire', hellfire: 'laser' });
  if (has(['longbow'])) add('LBHF', s.longbow, COLOR.longbow, { weapon: 'hellfire', hellfire: 'longbow' });
  const fl = s.flechette, he = s.rockets - fl;
  const flechettesLoaded = has(['flechette7']) || (!p.kiowa && rocketMixHasFlechette(p.loadout));
  if (has(['rockets19', 'rockets7']) && (he > 0 || !flechettesLoaded)) add('HE', he, COLOR.rockets19, { weapon: 'rockets', warhead: 'he' });
  if (flechettesLoaded) add('FLE', fl, COLOR.flechette7, { weapon: 'rockets', warhead: 'flechette' });
  if (has(['aim9'])) add('AIM9', s.sidewinder, COLOR.aim9, { weapon: 'sidewinder' });
  if (has(['stinger'])) add('STGR', s.sidewinder, COLOR.stinger, { weapon: 'sidewinder' });
  if (has(['starstreak'])) add('STRK', s.starstreak, COLOR.starstreak, { weapon: 'starstreak' });
  add('CHF', s.chaff, '#c8d0d8', null);
  add('FLR', s.flares, '#ffffff', null);
  return out;
}

function rocketMixHasFlechette(l: AnyLoadout): boolean {
  if ('frame' in l) return false;
  return l.pylons.some((p, i) => flechettesIn(p, l.mixes[i]) > 0);
}

/** Where each station and line sits, for drawing and for picking. */
function layout(p: WeaponsPageState) {
  const r = MFD_SCREEN;
  const cx = r.x + r.w / 2, wy = r.y + WING_DY;
  const stations = stationLoads(p.loadout, p.stores).map((s) => ({ s, x: cx + s.side * SLOT_DX[s.slot], y: wy }));
  const ls = lines(p).map((l, i) => ({ l, x: r.x + 1 + (i % 2) * (r.w / 2), y: r.y + LIST_DY + Math.floor(i / 2) * ROW, w: r.w / 2 - 2 }));
  return { cx, wy, stations, lines: ls };
}

const pickOf = (s: StationLoad, p: WeaponsPageState): WeaponPick | null =>
  s.weapon === null ? null : s.weapon === 'rockets' ? { weapon: 'rockets', warhead: s.kind === 'flechette7' ? 'flechette' : s.kind === 'rockets7' && p.kiowa ? 'he' : undefined } : s.weapon === 'hellfire' ? { weapon: 'hellfire', hellfire: s.kind === 'longbow' ? 'longbow' : 'laser' } : { weapon: s.weapon };

/** The weapon a click at x, y picks: a line, or a station (within reach). */
export function weaponsPick(p: WeaponsPageState, x: number, y: number, reach = 4): WeaponPick | null {
  const { stations, lines: ls } = layout(p);
  for (const { l, x: lx, y: ly, w } of ls) if (l.pick && x >= lx && x <= lx + w && y >= ly - 1 && y <= ly + ROW - 1) return l.pick;
  let best: { d: number; pick: WeaponPick | null } | null = null;
  for (const { s, x: sx, y: sy } of stations) {
    const d = Math.hypot(x - sx, (y - sy - 3) * 0.6);
    if (d <= reach + 2 && (!best || d < best.d)) best = { d, pick: pickOf(s, p) };
  }
  return best?.pick ?? null;
}

/** A station's store, small, centred on x at the wing line. */
function glyph(g: Gfx, s: StationLoad, x: number, y: number) {
  const c = s.count > 0 ? COLOR[s.kind] : GRID;
  switch (s.kind) {
    case 'hellfire':
    case 'longbow':
      for (const dx of [-1.5, 1.5]) g.rect(x + dx - 0.5, y - 3, 1, 6, c);
      break;
    case 'rockets19':
    case 'rockets7':
    case 'flechette7': {
      const w = s.kind === 'rockets19' ? 4 : 3;
      g.rect(x - w / 2, y - 3, w, 6, c);
      break;
    }
    case 'starstreak':
      for (const dx of s.slot === 'tip' ? [0] : [-1.4, 0, 1.4]) g.rect(x + dx - 0.3, y - 3, 0.6, 6, c);
      break;
    case 'aim9':
    case 'stinger':
      g.rect(x - 0.5, y - 3.5, 1, 7, c);
      break;
    case 'gun':
      g.rect(x - 1.5, y - 1.5, 3, 3, c);
      g.rect(x - 0.3, y - 4, 0.6, 3, c);
      break;
    case 'empty':
      g.rect(x - 0.5, y - 0.5, 1, 1, COLOR.empty);
      break;
  }
}

export function drawWeaponsPage(g: Gfx, p: WeaponsPageState) {
  const r = MFD_SCREEN;
  g.rect(r.x, r.y, r.w, r.h, '#031008');
  const { cx, wy, stations, lines: ls } = layout(p);
  // the helicopter from above: the fuselage, and the stub wings across it
  const tail = p.kiowa ? 14 : 17;
  g.rect(cx - 1.5, r.y + 2, 3, tail, LINE);
  g.rect(cx - 0.5, r.y + 2 + tail, 1, 3, LINE);
  const span = Math.max(...stations.map((t) => Math.abs(t.x - cx))) + 2;
  g.rect(cx - span, wy - 0.5, span * 2, 1, LINE);
  for (const { s, x, y } of stations) {
    glyph(g, s, x, y);
    const kindUp = s.weapon !== 'hellfire' || (s.kind === 'longbow') === (p.hellfireKind === 'longbow');
    if (s.weapon !== null && s.weapon === p.selected && kindUp && s.count > 0) g.frame(x - 3, y - 5, 6, 10, INK, 0.5);
    if (s.full > 0) g.text(String(s.count), x, y + 6, s.count > 0 ? INK : EMPTY, 'small', 'center');
  }
  g.rect(r.x + 2, r.y + LIST_DY - 2.5, r.w - 4, 0.5, GRID);
  for (const { l, x, y, w } of ls) {
    // the one selected: boxed in its colour (a filled bar would drown under the scanlines)
    if (l.lit) g.frame(x - 0.5, y - 1.5, w + 1, ROW + 0.5, l.color, 0.6);
    g.text(l.label, x + 1, y, l.color, 'small');
    g.text(String(l.count), x + w - 1, y, l.count > 0 ? INK : EMPTY, 'small', 'right');
  }
}
