// Arming the OH-58D Kiowa Warrior (co-op only): one station either side of the cabin, the .50
// gun pod on the left only, then rounds, fuel and decoys. Same metal look as the Apache's page
// (menus.ts), fewer things on it: a light scout with little power to spare.

import { clamp } from '../sim/math';
import {
  KIOWA_MAX_CARTRIDGES, KIOWA_MAX_FUEL, KIOWA_MAX_ROUNDS, KIOWA_POD_NAMES, KIOWA_PODS, loadoutWeight, maxWeightFor, storesFor, type KiowaLoadout,
} from '../sim/loadout';
import { textWidth } from '../ui/font';
import { H, W, type Gfx } from '../ui/gfx';
import { grooves, inset, METAL, plate } from '../ui/theme';
import { area, button } from '../ui/widgets';
import { cycle, Menu } from './menu';

type Row = 'left' | 'right' | 'rounds' | 'fuel' | 'flares' | 'chaff';
const ROWS: Row[] = ['left', 'right', 'rounds', 'fuel', 'flares', 'chaff'];
const LABELS: Record<Row, string> = { left: 'LEFT STATION', right: 'RIGHT STATION', rounds: '.50 CAL ROUNDS', fuel: 'FUEL GAL', flares: 'FLARES', chaff: 'CHAFF' };

export class KiowaArmingScreen extends Menu {
  private row = 0;
  private warnAt = -9;

  private get l(): KiowaLoadout {
    return this.app.kiowaLoadout;
  }

  private get limit() {
    return maxWeightFor(this.l, this.app.mission?.tempF ?? 59);
  }

  private change(r: Row, dir: number) {
    const l = this.l;
    if (r === 'left' || r === 'right') l[r] = cycle(KIOWA_PODS[r], l[r], dir);
    if (r === 'rounds') l.rounds = clamp(l.rounds + dir * 50, 0, KIOWA_MAX_ROUNDS);
    if (r === 'fuel') l.fuel = clamp(l.fuel + dir * 8, 40, KIOWA_MAX_FUEL);
    if (r === 'flares' || r === 'chaff') l[r] = clamp(l[r] + dir * 5, 0, KIOWA_MAX_CARTRIDGES);
  }

  private clear() {
    Object.assign(this.l, { left: 'empty', right: 'empty', rounds: 0, fuel: 40, flares: 0, chaff: 0 });
  }

  private accept() {
    if (loadoutWeight(this.l) > this.limit) this.warnAt = this.clock;
    else this.app.transit();
  }

  protected key(code: string) {
    const dir = code === 'ArrowLeft' || code === 'Minus' ? -1 : code === 'ArrowRight' || code === 'Equal' ? 1 : 0;
    if (code === 'ArrowUp') this.row = (this.row + ROWS.length - 1) % ROWS.length;
    else if (code === 'ArrowDown' || code === 'Tab') this.row = (this.row + 1) % ROWS.length;
    else if (code === 'Escape') this.app.briefing();
    else if (code === 'KeyC') this.clear();
    else if (code === 'Enter' || code === 'Space') this.accept();
    else if (dir) this.change(ROWS[this.row], dir);
  }

  protected draw(g: Gfx) {
    const l = this.l;
    g.rect(0, 0, W, H, METAL.lo);
    plate(g, 0, 0, W, 182, false);
    grooves(g, 0, 182, W, 18);
    g.rect(6, 5, W - 12, 14, METAL.sky);
    g.text('ARMING YOUR OH-58D KIOWA WARRIOR', W / 2, 8, METAL.title, 'bold', 'center');

    // --- one row per choice, - and + either side
    const gun = l.left === 'gun' || l.right === 'gun';
    const value = (r: Row): string => r === 'left' || r === 'right' ? KIOWA_POD_NAMES[l[r]] : r === 'rounds' ? (gun ? String(l.rounds) : 'NO GUN') : String(l[r]);
    ROWS.forEach((r, i) => {
      const y = 26 + i * 15;
      const sel = i === this.row;
      inset(g, 40, y, W - 80, 11, sel ? '#101c60' : METAL.inset);
      area(this.hits, { x: 40, y, w: W - 80, h: 11 }, () => (this.row = i));
      g.text(LABELS[r], 46, y + 2, sel ? METAL.title : METAL.label, 'bold');
      g.text(value(r), W - 46, y + 2, METAL.readout, 'bold', 'right');
      button(g, this.hits, { x: 8, y, w: 26, h: 11 }, '-', () => { this.row = i; this.change(r, -1); }, { style: 'green', font: 'big' });
      button(g, this.hits, { x: W - 34, y, w: 26, h: 11 }, '+', () => { this.row = i; this.change(r, 1); }, { style: 'green', font: 'big' });
    });

    // --- what it comes to
    const st = storesFor(l);
    const ry = 120;
    inset(g, 8, ry, W - 16, 56);
    // rockets by warhead: high explosive and flechette
    const items: [string, number][] = [['.50', st.cannon], ['HE', st.rockets - st.flechette], ['FLE', st.flechette], ['HELLFIRE', st.hellfire], ['STINGER', st.sidewinder]];
    // spread evenly across the panel by their drawn widths
    const widths = items.map(([k, v]) => textWidth(k, 'bold') + 4 + textWidth(String(v), 'bold'));
    const gap = (W - 28 - widths.reduce((a, b) => a + b, 0)) / (items.length - 1);
    let x = 14;
    items.forEach(([k, v], i) => {
      g.text(k, x, ry + 5, '#ffffff', 'bold');
      g.text(String(v), x + textWidth(k, 'bold') + 4, ry + 5, METAL.readout, 'bold');
      x += widths[i] + gap;
    });
    const gross = loadoutWeight(l);
    const over = gross > this.limit;
    const flash = over && (this.clock - this.warnAt < 2 ? this.blink : true);
    g.text('CURRENT WEIGHT', 150, ry + 22, '#ffffff', 'bold', 'right');
    g.text(String(gross), 158, ry + 22, over ? '#ff4030' : METAL.readout, 'bold');
    g.text('MAXIMUM WEIGHT', 150, ry + 33, '#ffffff', 'bold', 'right');
    g.text(String(this.limit), 158, ry + 33, METAL.readout, 'bold');
    if (flash) g.text('OVER: LEAVE SOMETHING BEHIND', W / 2, ry + 45, '#ff4030', 'bold', 'center');
    else g.text('Laser on what you lock: the Apache can fire on it', W / 2, ry + 45, METAL.hi, 'small', 'center');

    button(g, this.hits, { x: 8, y: 185, w: 98, h: 12 }, 'BRIEFING', () => this.app.briefing(), { style: 'grey' });
    button(g, this.hits, { x: 116, y: 185, w: 90, h: 12 }, 'CLEAR', () => this.clear(), { style: 'red' });
    button(g, this.hits, { x: 214, y: 185, w: 100, h: 12 }, 'CONTINUE', () => this.accept(), { style: 'red' });
  }
}
