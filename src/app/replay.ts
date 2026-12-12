// The replay map, from the debrief: the flight's track on the sector map, coloured by height
// (low cyan, middle yellow, high red: where you were exposed), with the moments that mattered.
// SPACE plays it back at 60x with a helicopter running along the track; the arrows step from
// one moment to the next; ESC goes back to the debrief.

import { PAL } from '../render/palette';
import { heightBand, logEnd, positionAt, type Band, type FlightLog, type Mark, type MarkKind } from '../sim/flightlog';
import { gridRef } from '../sim/terrain';
import type { Gfx } from '../ui/gfx';
import { drawCross, toScreen, type MapView } from '../ui/mapdraw';
import { drawSectorPage, type LegendItem } from '../ui/sectormap';
import type { App, Screen } from './app';
import type { FlightReport } from './game';
import { clockTime, Menu } from './menu';

/** Playback speed: a minute of flight in a second. */
const SPEED = 60;

const BAND_COLOR: Record<Band, string> = { low: '#40e8ff', mid: '#ffe040', high: '#ff4040' };

const MARK_COLOR: Record<MarkKind, string> = {
  spotted: '#ffe040', fired: '#ffffff', hit: '#ff3030', kill: '#ff9020', landed: '#a0ffa0', liftoff: '#a0ffa0', objective: PAL.violet,
};

/** One mark's symbol, centred on (x, y). */
function drawMark(g: Gfx, kind: MarkKind, x: number, y: number) {
  const c = MARK_COLOR[kind];
  switch (kind) {
    case 'spotted':
      // an eye: a ring with a dot
      g.circle(x, y, 2.2, undefined, PAL.black, 1.6);
      g.circle(x, y, 2.2, undefined, c, 0.8);
      g.rect(x - 0.5, y - 0.5, 1, 1, c);
      break;
    case 'fired':
      g.rect(x - 1.5, y - 1.5, 3, 3, PAL.black);
      g.rect(x - 1, y - 1, 2, 2, c);
      break;
    case 'hit':
      drawCross(g, x + 0.5, y + 0.5, 3, PAL.black);
      g.line(x - 2.5, y - 2.5, x + 2.5, y + 2.5, c, 1.2);
      g.line(x - 2.5, y + 2.5, x + 2.5, y - 2.5, c, 1.2);
      break;
    case 'kill':
      // a burst: a filled diamond
      g.poly([[x, y - 3.5], [x + 3.5, y], [x, y + 3.5], [x - 3.5, y]], PAL.black);
      g.poly([[x, y - 2.6], [x + 2.6, y], [x, y + 2.6], [x - 2.6, y]], c);
      break;
    case 'landed':
    case 'liftoff':
      g.rect(x - 2.5, y - 2.5, 5, 5, PAL.black);
      g.frame(x - 2, y - 2, 4, 4, c);
      break;
    case 'objective':
      g.frame(x - 3, y - 3, 6, 6, c);
      break;
  }
}

const LEGEND: LegendItem[] = [
  { label: 'LOW', draw: (g, x, y) => g.rect(x - 3, y, 6, 1.5, BAND_COLOR.low) },
  { label: 'MEDIUM', draw: (g, x, y) => g.rect(x - 3, y, 6, 1.5, BAND_COLOR.mid) },
  { label: 'HIGH', draw: (g, x, y) => g.rect(x - 3, y, 6, 1.5, BAND_COLOR.high) },
  { label: 'SPOTTED', draw: (g, x, y) => drawMark(g, 'spotted', x, y + 1) },
  { label: 'FIRED', draw: (g, x, y) => drawMark(g, 'fired', x, y + 1) },
  { label: 'HIT TAKEN', draw: (g, x, y) => drawMark(g, 'hit', x, y + 1) },
  { label: 'KILL', draw: (g, x, y) => drawMark(g, 'kill', x, y + 1) },
  { label: 'LANDING', draw: (g, x, y) => drawMark(g, 'landed', x, y + 1) },
];

/** The track up to time t, in runs of one colour so the line has few joins. */
export function trackRuns(log: FlightLog, t: number): { band: Band; pts: [number, number][] }[] {
  const runs: { band: Band; pts: [number, number][] }[] = [];
  let prev: [number, number] | null = null;
  for (const p of log.track) {
    if (p.t > t) break;
    const band = heightBand(p.agl);
    const here: [number, number] = [p.x, p.z];
    const last = runs[runs.length - 1];
    if (!last || last.band !== band) runs.push({ band, pts: prev ? [prev, here] : [here] });
    else last.pts.push(here);
    prev = here;
  }
  return runs;
}

export class ReplayScreen extends Menu {
  /** Playback time, seconds into the flight. */
  private t: number;
  private playing = false;
  private readonly end: number;

  constructor(app: App, private r: FlightReport, private back: Screen) {
    super(app);
    this.end = logEnd(r.log);
    this.t = this.end;
  }

  update(dt: number) {
    super.update(dt);
    if (!this.playing) return;
    this.t += dt * SPEED;
    if (this.t >= this.end) {
      this.t = this.end;
      this.playing = false;
    }
  }

  private play() {
    if (this.t >= this.end) this.t = 0;
    this.playing = !this.playing;
  }

  /** Jump to the next moment (dir 1) or the previous one (dir -1). */
  private step(dir: 1 | -1) {
    this.playing = false;
    const times = this.r.log.marks.map((m) => m.t);
    const next = dir > 0 ? times.find((x) => x > this.t + 0.01) : [...times].reverse().find((x) => x < this.t - 0.01);
    this.t = next ?? (dir > 0 ? this.end : 0);
  }

  private done() {
    this.app.go(this.back);
  }

  protected key(code: string) {
    if (code === 'Space' || code === 'Enter') this.play();
    else if (code === 'ArrowRight') this.step(1);
    else if (code === 'ArrowLeft') this.step(-1);
    else if (code === 'Escape' || code === 'KeyM') this.done();
  }

  /** The latest moment at or before the playback time. */
  private current(): Mark | null {
    const ms = this.r.log.marks;
    for (let i = ms.length - 1; i >= 0; i--) if (ms[i].t <= this.t + 0.01) return ms[i];
    return null;
  }

  protected draw(g: Gfx) {
    const log = this.r.log;
    const m = this.app.mission;
    const seen = log.marks.filter((k) => k.t <= this.t + 0.01);
    const count = (k: MarkKind) => seen.filter((x) => x.kind === k).length;
    const pos = positionAt(log, this.t);
    const now = this.current();
    drawSectorPage(g, {
      world: this.app.ctx.world,
      clock: this.clock,
      objectives: m ? [
        { ...m.primary, name: 'PRI', done: this.r.primary && log.marks.some((k) => k.label === 'PRIMARY DONE' && k.t <= this.t) },
        { ...m.secondary, name: 'SEC', done: this.r.secondary && log.marks.some((k) => k.label === 'SECONDARY DONE' && k.t <= this.t) },
      ] : [],
      troops: [],
      heli: pos && log.track.length ? pos : undefined,
      note: this.playing ? 'PLAYING X60' : 'REPLAY',
      lines: [
        { label: 'TIME', value: clockTime(this.t), color: PAL.yellow },
        { label: 'KILLS', value: String(count('kill')), color: '#ff9020' },
        { label: 'HITS', value: String(count('hit')), color: '#ff6060' },
        { label: 'SEEN', value: String(count('spotted')), color: '#ffe040' },
      ],
      legend: LEGEND,
      keys: [['SPACE', this.playing ? 'PAUSE' : 'PLAY'], ['ARROWS', 'STEP'], ['ESC', 'BACK']],
      overlay: (g2, v) => this.drawTrack(g2, v, seen, now),
    });
  }

  private drawTrack(g: Gfx, v: MapView, seen: Mark[], now: Mark | null) {
    g.clip(v.x, v.y, v.w, v.h, () => {
      for (const run of trackRuns(this.r.log, this.t)) {
        const pts = run.pts.map(([x, z]) => toScreen(v, x, z));
        if (pts.length < 2) continue;
        g.polyline(pts.map(([x, y]) => [x + 0.5, y + 0.5] as [number, number]), 'rgba(0,0,0,0.7)', 1.6);
        g.polyline(pts, BAND_COLOR[run.band], 0.9);
      }
      for (const k of seen) {
        const [x, y] = toScreen(v, k.x, k.z);
        drawMark(g, k.kind, x, y);
      }
      // the moment last passed, ringed
      if (now) {
        const [x, y] = toScreen(v, now.x, now.z);
        if (Math.floor(this.clock * 3) % 2 === 0) g.circle(x, y, 5, undefined, PAL.white, 0.8);
      }
    });
    // what that moment was, along the top of the map
    if (now) {
      const s = `${clockTime(now.t)}  ${now.label}  ${gridRef(now.x, now.z)}`;
      g.rect(v.x, v.y, v.w, 9, 'rgba(0,0,0,0.75)');
      g.text(s, v.x + v.w / 2, v.y + 2, MARK_COLOR[now.kind], 'small', 'center');
    }
  }
}
