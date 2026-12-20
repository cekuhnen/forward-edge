// The OPS ORDER page: on the briefing's ORDERS tab, and again in flight from the pause card,
// so the objectives, the password and countersign and the weather can be looked up on the way.

import { maxWeight } from '../sim/loadout';
import type { Mission } from '../sim/mission';
import { gridRef, type World } from '../sim/terrain';
import { Gfx, W } from '../ui/gfx';
import { PAPER, PAPER_COLORS } from '../ui/theme';
import { textWidth } from '../ui/font';
import { num } from './menu';

/** "DESTROY ENEMY ARMOR" -> "Destroy enemy armor". */
export const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

export interface OrdersInfo {
  /** The front or the zones held, top right of the AREA line, and red when worse than at the start. */
  tag?: { text: string; red: boolean };
  /** Which of the region's maps the war is on (0 the first), in the heading; left out in training. */
  sector?: number;
  /** In flight: which objectives are done, marked after each. */
  done?: { primary: boolean; secondary: boolean };
}

/** The orders under a button bar 16 high: objectives, signals, time and weather, departure. */
export function drawOrders(g: Gfx, m: Mission, world: World, o: OrdersInfo = {}) {
  const x = 10, w = W - 20;
  const P = PAPER;
  g.text('OPS ORDER', x, 22, P.ink, 'bold');
  g.text(m.orderNo, x + 72, 22, P.blue, 'bold');
  g.text(`H-HOUR ${m.hHour}`, W - x, 22, P.blue, 'bold', 'right');
  // the map sheet, in the heading: the AREA line has no room beside the front's tag
  if (o.sector !== undefined) {
    g.text('SECTOR', W / 2 - 8, 22, P.ink, 'bold');
    g.text(String(o.sector + 1), W / 2 - 8 + textWidth('SECTOR ', 'bold'), 22, P.blue, 'bold');
  }
  g.text('ATK HEL BN,', x, 31, P.ink, 'bold');
  g.text(m.unit, x + 84, 31, P.blue, 'bold');
  g.text('AREA:', x, 40, P.ink, 'bold');
  g.text(m.region, x + 40, 40, P.blue, 'bold');
  if (o.tag) g.text(o.tag.text, W - x, 40, o.tag.red ? P.red : P.blue, 'bold', 'right');

  let y = 53;
  const section = (title: string, body: string) => {
    g.text(title, x, y, P.ink, 'bold');
    y += 9;
    y += g.rich(body, x + 8, y, w - 8, P.text, PAPER_COLORS) + 3;
  };
  const mark = (done: boolean | undefined) => (done === undefined ? '' : done ? ' {green:DONE.}' : '');
  section('OBJECTIVES:', `${m.standoff ? '{red:STANDOFF STRIKE.} ' : ''}Primary: {blue:${sentence(m.primary.task)}} at grid {blue:${m.primary.grid}}.${mark(o.done?.primary)} ` +
    `Secondary: {blue:${sentence(m.secondary.task)}} at grid {blue:${m.secondary.grid}}.${mark(o.done?.secondary)}` +
    (m.standoff ? (m.team?.kind === 'scout'
      ? ` Scout {blue:${m.team.callsign}}: {blue:J}, {blue:G}. {red:Fire from cover.}`
      : ` Team {blue:${m.team?.callsign}} lases on {blue:G}: {red:fire from cover.}`)
      : m.team?.kind === 'scout' ? ` Scout {blue:${m.team.callsign}} at home: {blue:J} sends it, {blue:G} lases.`
      : m.team ? ` Team {blue:${m.team.callsign}} at {blue:${m.team.grid}} lases on {blue:G}.` : '') +
    groundOrder(m));
  section('SIGNALS:', `Password {blue:${m.password}}, countersign {blue:${m.countersign}}. ` +
    'A forward base will challenge you. {red:Answer wrong and its guns and Stingers open up.}');
  section('TIME AND WEATHER:', `${weatherText(m)} Lift up to {blue:${num(maxWeight(m.tempF))} lb}.`);
  const open = world.bases.filter((b) => b.forward && b.friendly).map((b) => `{blue:${b.name.split(' ').pop()}}`);
  const rearm = open.length ? `Rearm at ${open.join(' or ')}.` : '{red:Forward bases overrun.}';
  section('DEPARTURE:', `Home base {blue:${gridRef(world.home.x, world.home.z)}}. ${rearm}`);
}

/** A ground mission's part in the orders (troops.ts), kept short: the page is full. */
function groundOrder(m: Mission): string {
  const gp = m.ground;
  if (!gp) return '';
  if (gp.seize) return ` {red:Kill the sappers before they blow it. Get half of} {blue:${gp.callsign}} {red:across.}`;
  return gp.task === 'contact'
    ? ` Armor reaches {blue:${gp.callsign}} {red:in 8 minutes.}`
    : ` {red:Get half of} {blue:${gp.callsign}} {red:there.}`;
}

/** "Night. Mist, 4.5 km to see. Wind 18 kts from 170, 51 F." The long form says what it means. */
export function weatherText(m: Mission, long = false): string {
  const km = `${m.visibility / 1000} km`;
  const when = long ? (m.night ? 'A {red:night} mission, the sight on infrared.' : 'A {blue:day} mission.') : m.night ? '{red:Night}.' : '{blue:Day}.';
  const sky = {
    clear: 'Skies {blue:clear}.',
    haze: `{blue:Hazy}, {blue:${km}} to see.`,
    mist: long ? `{red:Mist}, only {red:${km}} to see. They see less of you too.` : `{red:Mist}, {red:${km}} to see.`,
    gusty: long ? '{red:Gusty}: expect turbulence low down.' : '{red:Gusty}.',
  }[m.sky];
  return `${when} ${sky} Wind {blue:${m.windKt} kts} from {blue:${String(m.windFrom).padStart(3, '0')}}, {blue:${m.tempF} F}.`;
}
