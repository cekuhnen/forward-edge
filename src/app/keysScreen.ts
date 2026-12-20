// The KEYS page: every flight action and the key that does it, in three groups. Click an action
// (or pick it with the arrows and press Enter), then press the new key: a key another action
// had swaps with it. Also the mouse flying switches. Reached from the summary (K) and the pause
// card (C); Esc goes back.

import type { Gfx } from '../ui/gfx';
import { H, W } from '../ui/gfx';
import { inset, METAL, plate } from '../ui/theme';
import { button } from '../ui/widgets';
import type { App, Screen } from './app';
import { ACTIONS, actionFor, bind, isDefault, keyFor, keyName, type Action } from './keybinds';
import { Menu } from './menu';
import { saveSettings } from './settings';

const GROUPS: Action['group'][] = ['FLYING', 'VIEW', 'TARGETS', 'COMBAT'];
const ROW = 9;
const TOP = 30;

export class KeysScreen extends Menu {
  private group = 0;
  private row = 0;
  /** Waiting for the new key for this action. */
  private waiting: Action | null = null;
  private note = '';
  private noteAt = -99;

  constructor(app: App, private back: Screen) {
    super(app);
  }

  private get settings() {
    return this.app.ctx.settings;
  }

  private get rows(): Action[] {
    return ACTIONS.filter((a) => a.group === GROUPS[this.group]);
  }

  private say(s: string) {
    this.note = s;
    this.noteAt = this.clock;
  }

  private done() {
    saveSettings(this.settings);
    this.app.go(this.back);
  }

  protected key(code: string) {
    if (this.waiting) {
      const a = this.waiting;
      this.waiting = null;
      if (code === 'Escape') return this.say('NOT CHANGED');
      const next = bind(this.settings.keys, a.code, code);
      if (!next) return this.say(`${keyName(code)} IS KEPT FOR MENUS AND PAUSE`);
      const other = actionFor(this.settings.keys, code);
      const was = keyFor(this.settings.keys, a.code);
      this.settings.keys = next;
      saveSettings(this.settings);
      const swapped = ACTIONS.find((x) => x.code === other && x !== a);
      this.say(swapped ? `${a.label}: ${keyName(code)}. ${swapped.label} MOVED TO ${keyName(was)}` : `${a.label}: ${keyName(code)}`);
      return;
    }
    const n = this.rows.length;
    if (code === 'Escape') this.done();
    else if (code === 'ArrowUp') this.row = (this.row + n - 1) % n;
    else if (code === 'ArrowDown') this.row = (this.row + 1) % n;
    else if (code === 'ArrowLeft' || code === 'ArrowRight') this.setGroup((this.group + (code === 'ArrowLeft' ? 2 : 1)) % 3);
    else if (code === 'Enter' || code === 'Space') this.pick(this.rows[this.row]);
    else if (code === 'KeyM') this.toggleMouse();
    else if (code === 'KeyI') this.toggleInvert();
  }

  private setGroup(i: number) {
    this.group = i;
    this.row = Math.min(this.row, this.rows.length - 1);
  }

  private pick(a: Action) {
    this.row = this.rows.indexOf(a);
    this.waiting = a;
  }

  private reset() {
    this.settings.keys = {};
    saveSettings(this.settings);
    this.say('ALL KEYS BACK TO THE DEFAULTS');
  }

  private toggleMouse() {
    this.settings.mouseFlight = !this.settings.mouseFlight;
    saveSettings(this.settings);
  }

  private toggleInvert() {
    this.settings.mouseInvert = !this.settings.mouseInvert;
    saveSettings(this.settings);
  }

  protected draw(g: Gfx) {
    const s = this.settings;
    plate(g, 0, 0, W, H, false);
    g.text('KEYS', W / 2, 4, METAL.title, 'bold', 'center');
    // group tabs
    GROUPS.forEach((name, i) => {
      button(g, this.hits, { x: 8 + i * 52, y: 14, w: 49, h: 11 }, name, () => this.setGroup(i), { style: i === this.group ? 'cyan' : 'grey', font: 'small' });
    });
    g.text('LEFT RIGHT: GROUP', 222, 17, METAL.hi, 'small');
    // the actions
    const rows = this.rows;
    inset(g, 8, TOP - 2, 206, rows.length * ROW + 3);
    rows.forEach((a, i) => {
      const y = TOP + i * ROW;
      const sel = i === this.row;
      const box = { x: 8, y: y - 1, w: 206, h: ROW };
      const over = this.hits.over(box);
      if (sel || over) g.rect(box.x, box.y, box.w, box.h, sel ? '#203048' : '#18202c');
      this.hits.add(box, () => this.pick(a));
      const key = keyFor(s.keys, a.code);
      const moved = key !== a.code;
      g.text(a.label, 12, y, sel ? '#ffffff' : '#c0c8d0', 'small');
      const waiting = this.waiting === a;
      const label = waiting ? (Math.floor(this.clock * 3) % 2 ? 'PRESS A KEY' : '') : keyName(key);
      g.text(label, 210, y, waiting ? METAL.title : moved ? METAL.greenHi : METAL.readout, 'small', 'right');
    });
    // the side: mouse flying and the buttons
    const x = 222;
    g.text('MOUSE FLYING', x, 32, '#ffffff', 'small');
    button(g, this.hits, { x, y: 40, w: 92, h: 11 }, s.mouseFlight ? 'ON - M' : 'OFF - M', () => this.toggleMouse(), { style: s.mouseFlight ? 'green' : 'grey', font: 'small' });
    g.text('PULL TO CLIMB', x, 56, '#ffffff', 'small');
    button(g, this.hits, { x, y: 64, w: 92, h: 11 }, s.mouseInvert ? 'INVERTED - I' : 'AS A STICK - I', () => this.toggleInvert(), { style: 'grey', font: 'small' });
    const help = s.mouseFlight
      ? ['CLICK THE VIEW IN', 'FLIGHT TO TAKE', 'THE MOUSE. MOVE:', 'CYCLIC. WHEEL:', 'COLLECTIVE. LEFT:', 'LOCK, FIRE. RIGHT:', 'NEXT TARGET.', 'ESC LETS GO.']
      : ['A CLICK ON THE VIEW', 'WILL TAKE THE', 'MOUSE; IT THEN', 'MOVES THE CYCLIC.'];
    help.forEach((l, i) => g.text(l, x, 82 + i * 7, METAL.hi, 'small'));
    // the boxes round units in sight, and the radar page's contacts, take a click (or a tap) in either case
    ['CLICK A UNIT BOX OR', 'RADAR BLIP TO LOCK.'].forEach((l, i) => g.text(l, x, 139 + i * 7, METAL.hi, 'small'));
    button(g, this.hits, { x, y: 156, w: 92, h: 12 }, 'RESET ALL', () => this.reset(), { style: 'red', font: 'small', disabled: isDefault(s.keys) });
    button(g, this.hits, { x, y: 172, w: 92, h: 14 }, 'DONE - ESC', () => this.done(), { style: 'green' });
    // the last thing that happened, or how to use the page
    const recent = this.clock - this.noteAt < 4;
    const foot = this.waiting ? `PRESS THE NEW KEY FOR ${this.waiting.label}. ESC KEEPS IT`
      : recent ? this.note : 'CLICK AN ACTION, OR ARROWS AND ENTER, THEN PRESS THE NEW KEY';
    g.text(foot, 8, 190, recent && !this.waiting ? METAL.title : '#ffffff', 'small');
  }
}
