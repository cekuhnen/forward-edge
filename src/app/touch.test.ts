import { describe, expect, it } from 'vitest';
import { PAD_RADIUS, PAD_ZONES, TouchControls, touchButtons } from './touch';
import { pauseTaps, PAD_PAGE, RADIO_PAGE } from '../ui/screens';
import { CLASSIC_PICKS, SIDE_PICKS } from '../ui/cockpitLayout';

const EXTRAS = { yLabel: 'START', lase: false, scout: false };

function flying() {
  const t = new TouchControls();
  t.mode = 'flight';
  return t;
}

const centre = (b: { x: number; y: number; w: number; h: number }): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];

describe('touch controls', () => {
  it('are nowhere outside a flight, and a tap on no control stays a tap', () => {
    const t = new TouchControls();
    expect(t.down(1, 30, 170)).toBeNull();
    const f = flying();
    expect(f.down(1, 160, 150)).toBeNull(); // the centre screen
  });

  it('buttons send their codes, FIRE stays held while the finger is down', () => {
    const t = flying();
    const fire = t.buttons().find((b) => b.id === 'fire')!;
    expect(t.down(1, ...centre(fire.box))).toBe('Space');
    expect(t.held.has('Space')).toBe(true);
    expect(t.pressed('fire')).toBe(true);
    t.up(1);
    expect(t.held.has('Space')).toBe(false);
    const target = t.buttons().find((b) => b.id === 'target')!;
    expect(t.down(2, ...centre(target.box))).toBe(''); // taken, but tap or hold is not known yet
    expect(t.held.size).toBe(0);
  });

  it('TARGET: a tap is the next target when the finger lifts, a short hold the nearest', () => {
    const t = flying();
    const target = t.buttons().find((b) => b.id === 'target')!;
    t.down(1, ...centre(target.box));
    expect(t.tick(0.1)).toEqual([]);
    expect(t.up(1)).toBe('Tab');
    t.down(2, ...centre(target.box));
    expect(t.tick(0.2)).toEqual([]);
    expect(t.tick(0.15)).toEqual(['KeyB']);
    expect(t.tick(0.5)).toEqual([]); // once
    expect(t.up(2)).toBeNull(); // no Tab after the hold
  });

  it('the target picks send the keyboard\'s / , [ ], in flight and on the map', () => {
    const t = flying();
    const codes = ['pickAhead', 'pickFront', 'pickEnemy', 'pickFriend'].map((id) => {
      const b = t.buttons().find((b) => b.id === id)!;
      const code = t.down(1, ...centre(b.box));
      t.up(1);
      return code;
    });
    expect(codes).toEqual(['Slash', 'Comma', 'BracketLeft', 'BracketRight']);
    expect(touchButtons('map', EXTRAS).filter((b) => b.id.startsWith('pick')).map((b) => b.code)).toEqual(['Slash', 'Comma', 'BracketLeft', 'BracketRight']);
  });

  it('a finger on one of the cockpit\'s pick buttons presses it, though it lies in a thumb pad\'s area', () => {
    for (const [view, picks] of [['classic panel', CLASSIC_PICKS], ['modern left', SIDE_PICKS.modern.left], ['kiowa right', SIDE_PICKS.kiowa.right]] as const) {
      const t = flying();
      t.extras = { ...EXTRAS, panel: picks };
      const enemy = picks.find((p) => p.code === 'BracketLeft')!;
      const inPad = Object.values(PAD_ZONES).some((z) => enemy.box.x >= z.x && enemy.box.x <= z.x + z.w && enemy.box.y >= z.y);
      expect(inPad, view).toBe(true);
      expect(t.down(1, ...centre(enemy.box)), view).toBe('BracketLeft');
      expect(t.pad('left') ?? t.pad('right'), view).toBeNull();
      t.up(1);
      // just beside the stack the pad still takes the thumb
      expect(t.down(2, enemy.box.x + enemy.box.w + 6, enemy.box.y + 3), view).toBe('');
    }
  });

  it('the right pad is the cyclic, centred where the thumb lands, and springs back', () => {
    const t = flying();
    const [x, y] = centre(PAD_ZONES.right);
    expect(t.down(1, x, y)).toBe('');
    expect(t.axes().cyclicX).toBe(0);
    t.move(1, x + PAD_RADIUS, y); // all the way right
    expect(t.axes().cyclicX).toBeCloseTo(1);
    t.move(1, x, y - PAD_RADIUS / 1.2); // all the way up: stick forward
    expect(t.axes().cyclicY).toBeCloseTo(1);
    expect(t.axes().cyclicX).toBe(0);
    t.move(1, x + PAD_RADIUS * 3, y); // past the ring: still full
    expect(t.axes().cyclicX).toBeCloseTo(1);
    t.up(1);
    expect(t.axes()).toEqual({ cyclicX: 0, cyclicY: 0, collective: 0, pedal: 0 });
  });

  it('the left pad is collective and pedals; two thumbs fly at once', () => {
    const t = flying();
    const [lx, ly] = centre(PAD_ZONES.left), [rx, ry] = centre(PAD_ZONES.right);
    t.down(1, lx, ly);
    t.down(2, rx, ry);
    t.move(1, lx - PAD_RADIUS, ly);
    t.move(2, rx, ry + PAD_RADIUS / 1.2);
    const a = t.axes();
    expect(a.pedal).toBeCloseTo(-1);
    expect(a.cyclicY).toBeCloseTo(-1);
    // a second finger in a held pad's corner does not take it over
    expect(t.down(3, lx + 5, ly)).toBeNull();
  });

  it('lets go of everything when the flight leaves the cockpit', () => {
    const t = flying();
    const fire = t.buttons().find((b) => b.id === 'fire')!;
    t.down(1, ...centre(fire.box));
    t.down(2, ...centre(PAD_ZONES.right));
    t.mode = null;
    expect(t.held.size).toBe(0);
    expect(t.pad('right')).toBeNull();
  });

  it('shows the map only what it needs, and the helpers only when there are some', () => {
    expect(touchButtons('map', EXTRAS).map((b) => b.id)).toEqual(['pause', 'map', 'missionOrders', 'pickAhead', 'pickFront', 'pickEnemy', 'pickFriend']);
    // the team and the scout can be called from the map too
    expect(touchButtons('map', { ...EXTRAS, lase: true, scout: true }).map((b) => b.id)).toEqual(['pause', 'map', 'missionOrders', 'pickAhead', 'pickFront', 'pickEnemy', 'pickFriend', 'lase', 'scout']);
    // the mission orders are Enter, and make room for the wingman's orders
    expect(touchButtons('map', EXTRAS).find((b) => b.id === 'missionOrders')?.code).toBe('Enter');
    expect(touchButtons('map', { ...EXTRAS, wing: true, wingMenu: true }).some((b) => b.id === 'missionOrders')).toBe(false);
    expect(touchButtons('flight', EXTRAS).some((b) => b.id === 'missionOrders')).toBe(false);
    const t = new TouchControls();
    t.mode = 'map';
    expect(t.pads()).toEqual(['right']);
    expect(touchButtons('flight', EXTRAS).some((b) => b.id === 'lase')).toBe(false);
    const ids = touchButtons('flight', { yLabel: 'HEIGHT', lase: true, scout: true }).map((b) => b.id);
    expect(ids).toContain('lase');
    expect(ids).toContain('scout');
  });

  it('WING opens the wingman orders, which come up as buttons beside it, in flight and on the map', () => {
    expect(touchButtons('flight', EXTRAS).some((b) => b.id === 'wing')).toBe(false);
    for (const mode of ['flight', 'map'] as const) {
      const closed = touchButtons(mode, { ...EXTRAS, wing: true });
      expect(closed.find((b) => b.id === 'wing')?.code).toBe('Period');
      expect(closed.some((b) => b.id.startsWith('order'))).toBe(false);
      const open = touchButtons(mode, { ...EXTRAS, wing: true, wingMenu: true }).filter((b) => b.id.startsWith('order'));
      expect(open.map((b) => b.label)).toEqual(['FOLLOW', 'HOLD', 'ENGAGE', 'HUNT', 'RTB']);
      expect(open.map((b) => b.code)).toEqual(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5']);
    }
    const t = new TouchControls();
    t.mode = 'flight';
    t.extras = { ...EXTRAS, wing: true, wingMenu: true };
    expect(t.down(1, 89 + 2 * 28 + 5, 6)).toBe('Digit3');
  });

  it('X2 is fast time, lit while on, X4 at 4x, in flight and on the map, never in co-op', () => {
    for (const mode of ['flight', 'map'] as const) {
      const off = touchButtons(mode, { ...EXTRAS, fast: 1 }).find((b) => b.id === 'fast');
      expect(off?.code).toBe('Equal');
      expect(off?.lit).toBe(false);
      expect(off?.label).toBe('X2');
      expect(touchButtons(mode, { ...EXTRAS, fast: 2 }).find((b) => b.id === 'fast')?.lit).toBe(true);
      const four = touchButtons(mode, { ...EXTRAS, fast: 4 }).find((b) => b.id === 'fast');
      expect(four?.lit).toBe(true);
      expect(four?.label).toBe('X4');
      expect(touchButtons(mode, { ...EXTRAS, fast: null }).some((b) => b.id === 'fast')).toBe(false);
      // the wingman's orders take its place while they are up
      expect(touchButtons(mode, { ...EXTRAS, fast: 1, wing: true, wingMenu: true }).some((b) => b.id === 'fast')).toBe(false);
    }
    const t = new TouchControls();
    t.mode = 'flight';
    t.extras = { ...EXTRAS, fast: 1 };
    expect(t.down(1, 214, 8)).toBe('Equal');
  });

  it('NVG turns night vision on and off, by night in flight only, lit while on', () => {
    const on = touchButtons('flight', { ...EXTRAS, nightVision: true }).find((b) => b.id === 'nvg');
    expect(on?.code).toBe('KeyY');
    expect(on?.lit).toBe(true);
    expect(touchButtons('flight', { ...EXTRAS, nightVision: false }).find((b) => b.id === 'nvg')?.lit).toBe(false);
    // by day, on the map, and while the wingman's orders are up: no NVG
    expect(touchButtons('flight', { ...EXTRAS, nightVision: null }).some((b) => b.id === 'nvg')).toBe(false);
    expect(touchButtons('map', { ...EXTRAS, nightVision: true }).some((b) => b.id === 'nvg')).toBe(false);
    expect(touchButtons('flight', { ...EXTRAS, nightVision: true, wing: true, wingMenu: true }).some((b) => b.id === 'nvg')).toBe(false);
    const t = flying();
    t.extras = { ...EXTRAS, nightVision: false };
    expect(t.down(1, ...centre(on!.box))).toBe('KeyY');
  });

  it('a RADAR button only where there is a radar, clear of every other button', () => {
    expect(touchButtons('flight', EXTRAS).some((b) => b.id === 'radar')).toBe(false);
    const bs = touchButtons('flight', { ...EXTRAS, radar: true, lase: true, scout: true });
    const r = bs.find((b) => b.id === 'radar')!;
    expect(r.code).toBe('PadRadar');
    const overlap = (a: typeof r.box, b: typeof r.box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(bs.filter((b) => b !== r && overlap(b.box, r.box))).toEqual([]);
  });

  it('the jammers switch on and off in flight, lit while on, under the flare and chaff', () => {
    const bs = touchButtons('flight', EXTRAS);
    const ir = bs.find((b) => b.id === 'irJam')!, radar = bs.find((b) => b.id === 'radarJam')!;
    expect([ir.code, radar.code]).toEqual(['Digit0', 'Digit8']);
    expect(ir.lit || radar.lit).toBe(false);
    const chaff = bs.find((b) => b.id === 'chaff')!;
    expect(ir.box.x).toBe(chaff.box.x);
    expect(ir.box.y).toBeGreaterThan(chaff.box.y);
    const lit = touchButtons('flight', { ...EXTRAS, irJam: true, radarJam: false });
    expect(lit.find((b) => b.id === 'irJam')?.lit).toBe(true);
    expect(lit.find((b) => b.id === 'radarJam')?.lit).toBe(false);
    // nothing to jam on the map
    expect(touchButtons('map', EXTRAS).some((b) => b.id.endsWith('Jam'))).toBe(false);
    const t = flying();
    expect(t.down(1, ...centre(radar.box))).toBe('Digit8');
    expect(t.held.size).toBe(0);
  });

  it('keeps buttons apart and clear of the thumb pad corners', () => {
    const all = { yLabel: 'START', lase: true, scout: true, wing: true, fast: 1, nightVision: true };
    for (const extras of [{ ...all, wingMenu: true }, { ...all, wingMenu: false }]) {
      const bs = touchButtons('flight', extras);
      const overlap = (a: typeof bs[0]['box'], b: typeof bs[0]['box']) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      for (const a of bs) {
        for (const b of bs) if (a !== b) expect(overlap(a.box, b.box), `${a.id} ${b.id}`).toBe(false);
        for (const z of Object.values(PAD_ZONES)) expect(overlap(a.box, z), a.id).toBe(false);
      }
    }
  });
});

describe('pause card taps', () => {
  it('cover the settings lines of a keys page and the change-keys label', () => {
    const codes = pauseTaps(0).map((t) => t.code);
    expect(codes).toEqual(['KeyF', 'KeyG', 'KeyT', 'KeyK', 'KeyN', 'KeyP', 'KeyS', 'KeyB', 'KeyC', 'KeyL', 'KeyM']);
    expect(pauseTaps(PAD_PAGE).map((t) => t.code)).not.toContain('KeyC');
  });

  it('give the radio page its switch only where the browser can speak', () => {
    expect(pauseTaps(RADIO_PAGE).map((t) => t.code)).toEqual(['KeyR', 'KeyP']);
    expect(pauseTaps(RADIO_PAGE, false).map((t) => t.code)).toEqual(['KeyP']);
  });
});
