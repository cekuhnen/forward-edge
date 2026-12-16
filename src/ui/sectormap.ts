// The full sector map page, shared by the briefing and the flight: 12 x 12 grid cells at true
// shape, framed by blue edge bars with boxed grid numbers, big outlined symbols over quiet
// relief, and a side panel with grid references, a legend and the keys.

import { PAL } from '../render/palette';
import { CELL, HALF, SECTOR, gridRef, type World } from '../sim/terrain';
import { Gfx, H, W } from './gfx';
import { drawZones } from './zonemap';
import { drawBaseLabels, drawCross, drawHeliSprite, drawMapShots, type MapShot, drawTerrainMap, drawTroops, drawTroopSymbol, toScreen, TROOP_GOLD, type MapTroop, type MapView, type TroopSymbol, MapLabels, pointLabel, LABEL_OBJECTIVE, LABEL_TEAM, LABEL_FRONT, COST_TROOP } from './mapdraw';
import { textWidth } from './font';
import { area, type Hits } from './widgets';

/** One cell is 18 by 15 logical pixels, which is square on the 4:3 screen. */
const CELL_W = 18;
const CELL_H = 15;
const BAR = 14;
const TOP = 3;
const BAR_BLUE = '#1838a8';
const PANEL_X = BAR * 2 + CELL_W * 12 + 2;

/** Where the map sits on screen. Worked out on use, because the sector can be resized. */
export function sectorView(): MapView {
  return { x: BAR, y: TOP, w: CELL_W * 12, h: CELL_H * 12, cx: 0, cz: 0, scale: SECTOR / (CELL_W * 12) };
}

export interface MapObjective {
  x: number;
  z: number;
  name: string;
  done: boolean;
}

/** The ground team: where it is, the objective it overlooks, and its laser when on. */
export interface MapTeam {
  x: number;
  z: number;
  callsign: string;
  /** The objective it overlooks: the green arc of good firing positions is drawn there. */
  over: { x: number; z: number };
  lost?: boolean;
  /** Where its laser is, when lasing. */
  laser?: { x: number; z: number };
  /** A scout helicopter, drawn as one. */
  air?: boolean;
  /** Draw the firing arc (false while a scout is not on station). */
  arc?: boolean;
  /** Not drawn (a scout on the pad). */
  hidden?: boolean;
}

const TEAM_BLUE = '#70b0ff';
const ARC_GREEN = '#70ff70';
/** How far out the arc is drawn, metres. */
const ARC_RADIUS = 4500;

/**
 * The team as a friendly box, its laser as a red line, and at the objective the arc a
 * Hellfire riding its laser must come from (within 60 degrees of the team's own line).
 */
export function drawTeam(g: Gfx, v: MapView, t: MapTeam, clock: number, labels?: MapLabels) {
  if (t.hidden) return;
  const b = Math.atan2(t.x - t.over.x, -(t.z - t.over.z));
  if (!t.lost && t.arc !== false) {
    const pts: [number, number][] = [];
    for (let k = -6; k <= 6; k++) {
      const a = b + (k / 6) * (Math.PI / 3);
      pts.push(toScreen(v, t.over.x + Math.sin(a) * ARC_RADIUS, t.over.z - Math.cos(a) * ARC_RADIUS));
    }
    const o = toScreen(v, t.over.x, t.over.z);
    g.polyline([pts[0], o, pts[pts.length - 1]], ARC_GREEN, 0.5);
    g.polyline(pts, ARC_GREEN, 0.8);
  }
  const [x, y] = toScreen(v, t.x, t.z);
  if (t.laser && Math.floor(clock * 4) % 2 === 0) {
    g.line(x, y, ...toScreen(v, t.laser.x, t.laser.z), '#ff4040', 0.6);
  }
  const c = t.lost ? PAL.white : TEAM_BLUE;
  const bx = Math.round(x) - 3, by = Math.round(y) - 2;
  g.rect(bx - 1, by - 1, 8, 6, PAL.black);
  if (t.air) {
    // a helicopter: rotor bar over a body
    g.rect(bx, by, 7, 1, c);
    g.rect(bx + 2, by + 2, 3, 2, c);
    if (t.lost) g.line(bx, by, bx + 6, by + 4, PAL.white, 0.6);
  } else {
    g.frame(bx, by, 6, 4, c);
    if (t.lost) g.line(bx, by, bx + 6, by + 4, c, 0.6);
    else g.rect(bx + 2, by + 1, 2, 2, c);
  }
  pointLabel(g, labels, t.callsign, x, y, 4, c, LABEL_TEAM);
}

export interface PanelLine {
  label: string;
  value: string;
  color: string;
}

export interface SectorPage {
  world: World;
  clock: number;
  objectives: MapObjective[];
  troops: MapTroop[];
  /** The helicopter, blinking, in flight. */
  heli?: { x: number; z: number; heading: number };
  /** The INS waypoint cross. */
  ins?: { x: number; z: number };
  /** A blinking cross on the home base, in the briefing. */
  markHome?: boolean;
  /** Grid references at the top of the side panel. */
  lines: PanelLine[];
  /** Short key hints at the foot of the side panel, two to a line at most; one with an action can be clicked. */
  keys: [string, string, (() => void)?][];
  /** Where the clickable key hints go. */
  hits?: Hits;
  /** A warning at the top of the panel, such as STILL FLYING. */
  note?: string;
  /** The ground team, in missions that have one. */
  team?: MapTeam;
  /** The wingman's Apache. */
  wing?: MapWing;
  /** Co-op: the other player's missiles in flight. */
  shots?: MapShot[];
  /** Your own missiles in flight. */
  ownShots?: MapShot[];
  /** In place of the troop legend (the replay's marks). */
  legend?: LegendItem[];
  /** Drawn over the map before the helicopter (the replay's track and marks); its labels go in `labels`. */
  overlay?: (g: Gfx, v: MapView, labels: MapLabels) => void;
}

export interface MapWing {
  x: number;
  z: number;
  heading: number;
  lost: boolean;
}

export interface LegendItem {
  label: string;
  draw: (g: Gfx, x: number, y: number) => void;
}

/** Objective markers: a flashing box with its name, white once achieved. */
export function drawObjectives(g: Gfx, v: MapView, objectives: MapObjective[], clock: number, labels?: MapLabels) {
  const blink = Math.floor(clock * 2) % 2 === 0;
  for (const o of objectives) {
    const [x, y] = toScreen(v, o.x, o.z);
    const c = o.done ? PAL.white : PAL.violet;
    const bx = Math.round(x) - 5, by = Math.round(y) - 4;
    if (o.done || blink) {
      g.frame(bx - 1, by - 1, 12, 10, PAL.black);
      g.frame(bx, by, 10, 8, c);
    }
    pointLabel(g, labels, o.name, x, y, 5, c, LABEL_OBJECTIVE);
  }
}

/** Grid numbers in boxes on the blue bars: rows on both sides, columns along the bottom. */
function drawGridBars(g: Gfx, v: MapView) {
  g.rect(0, v.y, BAR, v.h, BAR_BLUE);
  g.rect(v.x + v.w, v.y, BAR, v.h, BAR_BLUE);
  g.rect(0, v.y + v.h, v.w + 2 * BAR, 12, BAR_BLUE);
  for (let i = 0; i < 12; i++) {
    const n = String(i + 1).padStart(2, '0');
    // rows count up from the south, as grid references do
    const y = v.y + v.h - (i + 1) * CELL_H;
    for (const x of [1, v.x + v.w + 1]) {
      g.rect(x, y + 3, BAR - 2, 9, PAL.black);
      g.frame(x, y + 3, BAR - 2, 9, PAL.white);
      g.text(n, x + (BAR - 2) / 2, y + 5, PAL.white, 'small', 'center');
    }
    const x = v.x + i * CELL_W;
    g.rect(x + 2, v.y + v.h + 2, CELL_W - 4, 9, PAL.black);
    g.frame(x + 2, v.y + v.h + 2, CELL_W - 4, 9, PAL.white);
    g.text(n, x + CELL_W / 2, v.y + v.h + 4, PAL.white, 'small', 'center');
  }
}

const LEGEND: [TroopSymbol, string][] = [
  ['armor', 'ARMOR'], ['infantry', 'INFANTRY'], ['aa', 'AA GUNS'], ['sam', 'MISSILES'], ['bunker', 'BUNKER'], ['supply', 'SUPPLY'],
];

export function drawSectorPage(g: Gfx, p: SectorPage) {
  const v = sectorView();
  g.rect(0, 0, W, H, PAL.black);
  drawTerrainMap(g, p.world, v, PAL.grass, true);
  // the war's zones over the ground (war.ts), under the grid; no strength pieces here: on the
  // sector map the only troop marks are real ones, known enemy groups and our own units
  if (p.world.war) drawZones(g, v, p.world.war);
  // thin cell lines
  for (let i = 1; i < 12; i++) {
    const [gx] = toScreen(v, -HALF + i * CELL, 0);
    const [, gy] = toScreen(v, 0, -HALF + i * CELL);
    g.rect(Math.round(gx), v.y, 1, v.h, 'rgba(0,0,40,0.28)');
    g.rect(v.x, Math.round(gy), v.w, 1, 'rgba(0,0,40,0.28)');
  }
  drawGridBars(g, v);
  // every label is placed at the end, clear of the others and of the markers
  const labels = new MapLabels(v);
  drawBaseLabels(g, p.world, v, labels);
  if (p.world.front !== undefined) drawFront(g, v, p.world.front, labels);
  drawTroops(g, v, p.troops, p.clock, 0.75);
  for (const t of p.troops) {
    const [tx, ty] = toScreen(v, t.x, t.z);
    labels.mark(tx, ty, t.symbols.length * 4.5 + 1, 5, COST_TROOP);
  }
  drawObjectives(g, v, p.objectives, p.clock, labels);
  if (p.team) drawTeam(g, v, p.team, p.clock, labels);
  if (p.markHome) labels.mark(...toScreen(v, p.world.home.x, p.world.home.z), 10, 10);
  const blink = Math.floor(p.clock * 3) % 2 === 0;
  if (p.markHome && blink) {
    const [hx, hy] = toScreen(v, p.world.home.x, p.world.home.z);
    drawCross(g, hx + 0.5, hy + 0.5, 5, PAL.black);
    drawCross(g, hx, hy, 5, PAL.yellow);
  }
  if (p.ins) {
    const [ix, iy] = toScreen(v, p.ins.x, p.ins.z);
    drawCross(g, ix + 0.5, iy + 0.5, 4, PAL.black);
    drawCross(g, ix, iy, 4, PAL.red);
  }
  p.overlay?.(g, v, labels);
  labels.draw(g);
  if (p.wing) {
    const [wx, wy] = toScreen(v, p.wing.x, p.wing.z);
    if (p.wing.lost) drawCross(g, wx, wy, 3, '#70b0ff');
    else drawHeliSprite(g, wx, wy, p.wing.heading, '#70b0ff', 9, p.clock);
  }
  if (p.shots?.length) drawMapShots(g, v, p.shots, '#70b0ff', p.clock);
  if (p.ownShots?.length) drawMapShots(g, v, p.ownShots, PAL.yellow, p.clock);
  // the turning rotor is enough to find the helicopter, so it stays on screen
  if (p.heli) {
    const [hx, hy] = toScreen(v, p.heli.x, p.heli.z);
    drawHeliSprite(g, hx + 0.6, hy + 0.6, p.heli.heading, PAL.black, 7, p.clock);
    drawHeliSprite(g, hx, hy, p.heli.heading, PAL.yellow, 7, p.clock);
  }
  drawPanel(g, p);
}

function drawPanel(g: Gfx, p: SectorPage) {
  const x = PANEL_X, w = W - PANEL_X - 2, cx = x + w / 2;
  g.rect(x, TOP, w, H - TOP - 3, BAR_BLUE);
  g.frame(x, TOP, w, H - TOP - 3, '#5878e0');
  g.text('SECTOR', cx, TOP + 4, PAL.white, 'bold', 'center');
  g.text('MAP', cx, TOP + 13, PAL.white, 'bold', 'center');
  let y = TOP + 26;
  if (p.note) {
    g.text(p.note, cx, y, PAL.amber, 'small', 'center');
    y += 10;
  }
  for (const l of p.lines) {
    g.text(l.label, x + 4, y, l.color, 'small');
    g.text(l.value, x + w - 4, y, l.color, 'small', 'right');
    y += 9;
  }
  y += 4;
  // short of room (a busy mission's many lines), the symbols' legend goes so the keys stay on screen
  const legendH = p.legend ? p.legend.length * 8 + 3 : LEGEND.length * 8 + 11;
  const fits = y + legendH + p.keys.length * 8 <= H - 3;
  g.rect(x + 3, y - 3, w - 6, 1, '#5878e0');
  if (!fits) {
    // no legend
  } else if (p.legend) {
    for (const item of p.legend) {
      item.draw(g, x + 8, y + 2);
      g.text(item.label, x + 15, y, PAL.white, 'small');
      y += 8;
    }
    y += 3;
  } else {
    for (const [sym, name] of LEGEND) {
      drawTroopSymbol(g, sym, x + 8, y + 2, TROOP_GOLD);
      g.text(name, x + 15, y, PAL.white, 'small');
      y += 8;
    }
    const [bx] = [x + 6];
    g.rect(bx - 2, y, 5, 4, PAL.white);
    g.rect(bx + 1, y, 2, 2, PAL.black);
    g.text('OUR BASE', x + 15, y, PAL.white, 'small');
    y += 11;
  }
  if (fits) g.rect(x + 3, y - 3, w - 6, 1, '#5878e0');
  for (const [k, what, act] of p.keys) {
    if (act && p.hits) {
      const box = { x: x + 2, y: y - 2, w: w - 4, h: 8 };
      if (p.hits.over(box)) g.rect(box.x, box.y, box.w, box.h, '#3858c8');
      area(p.hits, box, act);
    }
    g.text(k, x + 4, y, PAL.yellow, 'small');
    g.text(what, x + w - 4, y, PAL.white, 'small', 'right');
    y += 8;
  }
}

/** The front line (front.ts): a red dashed line across the map, the enemy north of it. */
export function drawFront(g: Gfx, v: MapView, z: number, labels?: MapLabels) {
  const [, y] = toScreen(v, 0, z);
  if (y < v.y || y > v.y + v.h) return;
  const ctx = g.ctx;
  ctx.save();
  ctx.setLineDash([4, 3]);
  g.line(v.x, y + 0.6, v.x + v.w, y + 0.6, 'rgba(0,0,0,0.6)', 1);
  g.line(v.x, y, v.x + v.w, y, '#ff4040', 1);
  ctx.restore();
  // over the line at the left, or wherever along it is free
  const w = textWidth('FRONT', 'small') + 2;
  const over = Math.round(y - 8), under = Math.round(y + 2);
  const xs = [v.x + 1, v.x + v.w - w - 1, Math.round(v.x + v.w / 2 - w / 2), Math.round(v.x + v.w / 4 - w / 2), Math.round(v.x + (v.w * 3) / 4 - w / 2)];
  const spots = [...xs.map((x): [number, number] => [x, over]), ...xs.map((x): [number, number] => [x, under])];
  if (labels) labels.ask('FRONT', '#ff6060', spots, LABEL_FRONT);
  else g.text('FRONT', v.x + 2, y - 6, '#ff6060', 'small');
}

/** The usual top lines for an objective pair. */
export function objectiveLines(primary: { x: number; z: number }, secondary: { x: number; z: number }): PanelLine[] {
  return [
    { label: 'PRI', value: gridRef(primary.x, primary.z), color: PAL.violet },
    { label: 'SEC', value: gridRef(secondary.x, secondary.z), color: PAL.violet },
  ];
}
