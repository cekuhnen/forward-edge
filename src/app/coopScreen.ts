// The co-op room on paper (PLAN.md section 15): host a flight and read out the code, or join
// one by typing the code in. Once both are in, the host chooses the mission as usual; the
// guest waits here and is taken to the same briefing when it comes (App.update).

import { PAPER, PAPER_COLORS, paperBar, paperPage, rule } from '../ui/theme';
import { button } from '../ui/widgets';
import { W, type Gfx } from '../ui/gfx';
import { LetterPicker, DELETE, DONE, wantPicker, type PickResult } from './letterPicker';
import { bigText, Menu } from './menu';
import type { App } from './app';
import type { PadMode } from './gamepad';
import { CoopSession } from '../net/session';
import { cleanCode, CODE_CHARS, CODE_LENGTH } from '../net/transport';

const P = PAPER;

/** The code's letters for a pad or a tablet. */
const CODE_GRID = [CODE_CHARS.slice(0, 8), CODE_CHARS.slice(8, 16), CODE_CHARS.slice(16)].map((r) => [...r]).concat([[DELETE, DONE]]);

export class CoopScreen extends Menu {
  private code = '';
  private typingCode = false;
  private picker = new LetterPicker(CODE_GRID);

  constructor(app: App) {
    super(app);
  }

  private get session() {
    return this.app.coop;
  }

  protected get typing() {
    return this.typingCode;
  }

  padMode(): PadMode {
    return this.typingCode ? 'typing' : 'menu';
  }

  private host() {
    if (this.blocked()) return;
    this.app.coop = CoopSession.host(this.app.pilot!.name);
  }

  private startJoin() {
    if (this.blocked()) return;
    this.typingCode = true;
    this.code = '';
    this.picker.reset();
  }

  private join() {
    if (this.code.length < CODE_LENGTH) return;
    this.typingCode = false;
    this.app.coop = CoopSession.join(this.app.pilot!.name, this.code);
  }

  /** Co-op is flown on a combat duty by an active pilot. */
  private blocked(): boolean {
    return this.app.ctx.settings.training || !this.app.pilot || this.app.pilot.status !== 'active';
  }

  private leave() {
    this.app.leaveCoop();
    this.typingCode = false;
  }

  private back() {
    // a session still going stays open: the room is kept while you look at other pages
    if (this.session?.open) this.app.summary();
    else {
      this.app.leaveCoop();
      this.app.summary();
    }
  }

  protected typed(chars: string[]) {
    if (!this.typingCode) return;
    this.code = cleanCode(this.code + chars.join(''));
  }

  private picked(r: PickResult) {
    if (!r) return;
    if ('char' in r) this.typed([r.char]);
    else if ('del' in r) this.code = this.code.slice(0, -1);
    else this.join();
  }

  protected key(code: string) {
    if (this.typingCode) {
      if (code === 'Backspace' || code === 'Delete') {
        if (this.code === '' && this.app.ctx.input.padActive) this.typingCode = false;
        else this.code = this.code.slice(0, -1);
      } else if (code === 'Escape') this.typingCode = false;
      else if (code === 'Enter') this.join();
      else this.picked(this.picker.key(code));
      return;
    }
    const s = this.session;
    if (code === 'Escape') this.back();
    else if (!s?.open && code === 'KeyH') this.host();
    else if (!s?.open && code === 'KeyJ') this.startJoin();
    else if (s?.open && code === 'KeyL') this.leave();
    else if (s?.state === 'ready' && code === 'KeyA') s.setSeat('apache');
    else if (s?.state === 'ready' && code === 'KeyK') s.setSeat('kiowa');
    else if (s?.role === 'host' && s.state === 'ready' && (code === 'Enter' || code === 'Space')) this.app.newMission();
  }

  protected draw(g: Gfx) {
    paperPage(g);
    paperBar(g, 16);
    g.text('CO-OP: FLY WITH A FRIEND', 8, 5, P.ink, 'bold');
    button(g, this.hits, { x: 252, y: 2, w: 65, h: 12 }, 'BACK', () => this.back(), { style: 'grey' });
    const s = this.session;
    if (this.typingCode) this.drawJoin(g);
    else if (!s || !s.open) this.drawChoice(g, s?.error ?? '');
    else this.drawRoom(g, s);
  }

  private drawChoice(g: Gfx, error: string) {
    let y = 26;
    y += g.rich('Two pilots, two computers, one battle. Fly two {blue:AH-64A Apaches}, or a hunter-killer team: the {blue:OH-58D Kiowa} scouts and lases, the Apache shoots. The enemy shoots at both of you.', 14, y, W - 28, P.text, PAPER_COLORS) + 6;
    y += g.rich('One {blue:hosts}: the game gives a four-letter code to send to the friend by chat or phone. The other {blue:joins} with the code. The host chooses the mission, and the friend gets the same orders.', 14, y, W - 28, P.text, PAPER_COLORS) + 6;
    y += g.rich('The code goes through PeerJS, a free public service that introduces the two browsers. After that they talk directly.', 14, y, W - 28, P.text, PAPER_COLORS, 'small') + 8;
    if (error) {
      g.text(error, W / 2, y, P.red, 'bold', 'center');
      y += 12;
    }
    // the buttons sit at the foot of the page, under the small print and any warning
    const why = this.app.ctx.settings.training ? 'Co-op needs a combat duty: change DUTY.' : !this.app.pilot || this.app.pilot.status !== 'active' ? 'Choose an active pilot first.' : '';
    if (why) g.rich(`{red:${why}}`, 14, y, W - 28, P.text, PAPER_COLORS);
    button(g, this.hits, { x: 30, y: 174, w: 120, h: 22 }, 'HOST (H)', () => this.host(), { style: 'green', sub: 'OPEN A ROOM', disabled: !!why });
    button(g, this.hits, { x: 170, y: 174, w: 120, h: 22 }, 'JOIN (J)', () => this.startJoin(), { style: 'cyan', sub: 'TYPE A CODE', disabled: !!why });
  }

  private drawJoin(g: Gfx) {
    g.text('ROOM CODE FROM YOUR FRIEND', W / 2, 30, P.ink, 'bold', 'center');
    const bw = 22, gap = 6, x0 = W / 2 - (CODE_LENGTH * bw + (CODE_LENGTH - 1) * gap) / 2;
    for (let i = 0; i < CODE_LENGTH; i++) {
      const x = x0 + i * (bw + gap);
      g.frame(x, 42, bw, 26, i === this.code.length && this.blink ? P.red : P.ink);
      if (this.code[i]) bigText(g, this.code[i], x + bw / 2, 50, 1.5, P.blue);
    }
    const pad = this.app.ctx.input.padActive;
    if (wantPicker(pad)) {
      const { w } = this.picker.size();
      this.picker.draw(g, this.hits, (W - w) / 2, 80, { cell: '#e4e4e8', hover: '#c8c8d0', text: P.ink, word: P.blue, cursor: P.blue, cursorText: P.bg }, pad, (r) => this.picked(r));
    } else {
      g.text('TYPE THE FOUR LETTERS, THEN ENTER', W / 2, 84, P.text, 'small', 'center');
      button(g, this.hits, { x: 110, y: 100, w: 100, h: 16 }, 'JOIN', () => this.join(), { style: 'green', disabled: this.code.length < CODE_LENGTH });
    }
    button(g, this.hits, { x: 4, y: 182, w: 80, h: 14 }, 'CANCEL', () => (this.typingCode = false), { style: 'grey' });
  }

  private drawRoom(g: Gfx, s: CoopSession) {
    const me = this.app.pilot?.name ?? '';
    if (s.role === 'host' && (s.state === 'opening' || s.state === 'waiting')) {
      if (s.state === 'opening') g.text('OPENING A ROOM...', W / 2, 60, P.ink, 'bold', 'center');
      else {
        g.text('ROOM CODE', W / 2, 30, P.ink, 'bold', 'center');
        bigText(g, s.code, W / 2, 44, 3, P.red);
        g.rich('Send this code to your friend. They choose {blue:CO-OP}, then {blue:JOIN}, and type it in.', 14, 92, W - 28, P.text, PAPER_COLORS);
        if (this.blink) g.text('WAITING FOR YOUR WINGMAN...', W / 2, 124, P.blue, 'bold', 'center');
      }
    } else if (s.state === 'joining') {
      if (this.blink) g.text(`LOOKING FOR ROOM ${s.code}...`, W / 2, 60, P.blue, 'bold', 'center');
    } else {
      // both are in
      g.text('IN THE ROOM', W / 2, 26, P.ink, 'bold', 'center');
      rule(g, 60, 36, W - 120);
      const kind = (f: string) => (f === 'kiowa' ? 'OH-58D KIOWA' : 'AH-64A APACHE');
      const host = s.role === 'host' ? me : s.mateName, guest = s.role === 'host' ? s.mateName : me;
      const hostSeat = s.role === 'host' ? s.seat : s.mateSeat, guestSeat = s.role === 'host' ? s.mateSeat : s.seat;
      g.rich(`Lead: {blue:${host}} in the {blue:${kind(hostSeat)}}`, 40, 42, W, P.ink, PAPER_COLORS);
      g.rich(`Wingman: {blue:${guest}} in the {blue:${kind(guestSeat)}}`, 40, 53, W, P.ink, PAPER_COLORS);
      // your seat: the Apache shoots, the Kiowa scouts and lases for it
      g.text('YOU FLY:', 30, 73, P.ink, 'bold');
      button(g, this.hits, { x: 100, y: 66, w: 100, h: 22 }, 'APACHE (A)', () => s.setSeat('apache'), { style: s.seat === 'apache' ? 'green' : 'grey', sub: 'THE SHOOTER' });
      button(g, this.hits, { x: 208, y: 66, w: 100, h: 22 }, 'KIOWA (K)', () => s.setSeat('kiowa'), { style: s.seat === 'kiowa' ? 'green' : 'grey', sub: 'THE SCOUT' });
      const job = s.seat === 'kiowa'
        ? 'The Kiowa is light and quick to turn, slower flat out, and harder to spot. What you lock, your laser marks: the Apache can fire its Hellfires on it from behind cover. Hinds go for you first.'
        : 'The Apache carries the heavy weapons. A Kiowa wingman lasing a target lets you fire your Hellfires on it without a lock of your own.';
      g.rich(job, 14, 94, W - 28, P.text, PAPER_COLORS, 'small');
      if (s.role === 'host') {
        g.rich('You lead: choose the mission. Your wingman gets the same orders.', 14, 128, W - 28, P.text, PAPER_COLORS, 'small');
        button(g, this.hits, { x: 110, y: 148, w: 140, h: 22 }, 'CHOOSE MISSION', () => this.app.newMission(), { style: 'green', sub: 'ENTER' });
      } else {
        g.rich(`{blue:${s.mateName}} leads and chooses the mission. The orders come here.`, 14, 128, W - 28, P.text, PAPER_COLORS, 'small');
        if (this.blink) g.text('WAITING FOR THE ORDERS...', W / 2, 152, P.blue, 'bold', 'center');
      }
    }
    button(g, this.hits, { x: 4, y: 182, w: 96, h: 14 }, 'LEAVE (L)', () => this.leave(), { style: 'red' });
  }
}
