import { describe, expect, it } from 'vitest';
import { BTN, collectiveRate, DEAD_ZONE, flightAxes, mixAxis, pedalTaps, pressedSince, shapeAxis } from './gamepad';
import { Input } from './input';

/** A fake standard pad: buttons by number, four axes. */
function pad(pressed: number[] = [], axes = [0, 0, 0, 0], index = 0): Gamepad {
  return {
    index, id: 'Test Pad (STANDARD GAMEPAD Vendor: 0000)', connected: true, mapping: 'standard', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0, touched: false })),
  } as unknown as Gamepad;
}

function input() {
  return new Input(new EventTarget() as unknown as Window, new EventTarget() as unknown as HTMLElement, (x, y) => [x, y]);
}

describe('stick shaping', () => {
  it('is 0 inside the dead zone and keeps the full range', () => {
    expect(shapeAxis(DEAD_ZONE * 0.9)).toBe(0);
    expect(shapeAxis(-0.05)).toBe(0);
    expect(shapeAxis(1)).toBeCloseTo(1);
    expect(shapeAxis(-1)).toBeCloseTo(-1);
    expect(shapeAxis(NaN)).toBe(0);
  });
  it('is gentle near the centre and grows steadily', () => {
    const half = shapeAxis(0.5);
    expect(half).toBeGreaterThan(0.1);
    expect(half).toBeLessThan(0.4);
    expect(shapeAxis(0.7)).toBeGreaterThan(half);
    expect(shapeAxis(-0.5)).toBeCloseTo(-half);
  });
  it('maps sticks to the flight: up is up and forward', () => {
    const a = flightAxes({ buttons: [], axes: [1, -1, -1, -1] });
    expect(a.pedal).toBeCloseTo(1);
    expect(a.collective).toBeCloseTo(1);
    expect(a.cyclicX).toBeCloseTo(-1);
    expect(a.cyclicY).toBeCloseTo(1);
  });
});

describe('pad helpers', () => {
  it('finds new presses only', () => {
    expect(pressedSince([true, false, false], [true, true, false])).toEqual([1]);
    expect(pressedSince([], [false, true])).toEqual([1]);
  });
  it('taps the pedal once per push past half way', () => {
    expect(pedalTaps(0, 0.6)).toEqual(['KeyD']);
    expect(pedalTaps(0.6, 0.9)).toEqual([]);
    expect(pedalTaps(0.2, -0.7)).toEqual(['KeyA']);
  });
  it('moves the lever slow half way and fast all the way', () => {
    expect(collectiveRate(1, 0.25)).toBeCloseTo(0.25);
    expect(collectiveRate(-0.5, 0.25)).toBeCloseTo(-0.0625);
  });
  it('lets a held key win over the stick', () => {
    expect(mixAxis(0, 0.4)).toBe(0.4);
    expect(mixAxis(-1, 0.4)).toBe(-1);
  });
});

describe('Input with a pad', () => {
  it('waits for a button before taking a pad, and says so once', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([], [0, 0, 1, 0])]);
    expect(i.axes.cyclicX).toBe(0);
    expect(i.padConnected).toBeNull();
    i.poll('flight', 1 / 60, [pad([BTN.A])]);
    expect(i.padConnected).toBe('Test Pad');
    expect(i.padActive).toBe(true);
  });

  it('held LB calls the guns, held R3 a barrage, held L3 a Copperhead; a tap on L3 is still the laser', () => {
    const i = input();
    for (let t = 0; t < 0.7; t += 1 / 60) i.poll('flight', 1 / 60, [pad([BTN.LB])]);
    expect(i.takePressed()).toEqual(['KeyK']);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual([]);
    for (let t = 0; t < 0.7; t += 1 / 60) i.poll('flight', 1 / 60, [pad([BTN.R3])]);
    expect(i.takePressed()).toEqual(['PadBarrage']);
    i.poll('flight', 1 / 60, [pad()]);
    i.takePressed();
    for (let t = 0; t < 0.7; t += 1 / 60) i.poll('flight', 1 / 60, [pad([BTN.L3])]);
    expect(i.takePressed()).toEqual(['Semicolon']);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 1 / 60, [pad([BTN.L3])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['KeyG']);
  });

  it('turns buttons into the flight keys, with the trigger held as Space', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.X])]);
    i.takeKeys();
    i.poll('flight', 1 / 60, [pad([BTN.RT, BTN.LB], [0, -1, 0.5, 0])]);
    // LB stores a target when let go soon (held, it calls the guns)
    expect(i.takePressed().sort()).toEqual(['Space']);
    expect(i.held('Space')).toBe(true);
    expect(i.axes.collective).toBeCloseTo(1);
    expect(i.axes.cyclicX).toBeGreaterThan(0);
    i.poll('flight', 1 / 60, [pad([BTN.RT])]);
    expect(i.takePressed()).toEqual(['KeyT']);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.held('Space')).toBe(false);
  });

  it('on the map D-pad UP opens the orders, the sticks still fly and BACK still calls the wingman', () => {
    const i = input();
    i.poll('map', 1 / 60, [pad([BTN.UP], [0, -1, 0.5, 0])]);
    expect(i.takePressed()).toEqual(['Enter']);
    expect(i.axes.collective).toBeCloseTo(1);
    expect(i.axes.cyclicX).toBeGreaterThan(0);
    for (let t = 0; t < 0.7; t += 1 / 60) i.poll('map', 1 / 60, [pad([BTN.BACK])]);
    expect(i.takePressed()).toEqual(['Period']);
    // in flight UP is still the look ahead, as it is let go (held, it sweeps the radar)
    i.poll('flight', 1 / 60, [pad()]);
    i.poll('flight', 1 / 60, [pad([BTN.UP])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['KeyR']);
  });

  it('in flight a held D-pad UP sweeps the radar, and does not look ahead', () => {
    const i = input();
    for (let t = 0; t < 0.7; t += 1 / 60) i.poll('flight', 1 / 60, [pad([BTN.UP])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['PadRadar']);
  });

  it('in flight a held RB starts the thermal scan; a tap is still the next weapon', () => {
    const i = input();
    for (let t = 0; t < 0.7; t += 1 / 60) i.poll('flight', 1 / 60, [pad([BTN.RB])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['Quote']);
    i.poll('flight', 1 / 60, [pad([BTN.RB])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['PadWeapon']);
  });

  it('in menus moves a pointer and A clicks where it is', () => {
    const i = input();
    i.poll('menu', 1 / 60, [pad([BTN.A])]);
    expect(i.takePressed()).toEqual(['Enter']); // no pointer yet: A is Enter
    i.poll('menu', 0.5, [pad([], [1, 0, 0, 0])]);
    expect(i.padPointer).toBe(true);
    expect(i.mouse![0]).toBeGreaterThan(160);
    i.poll('menu', 1 / 60, [pad([BTN.A])]);
    expect(i.takePressed()).toEqual([]);
    expect(i.takeClicks()).toHaveLength(1);
    expect(i.axes.collective).toBe(0);
  });

  it('X in a menu picks the next support choice', () => {
    const i = input();
    i.poll('menu', 1 / 60, [pad([BTN.X])]);
    expect(i.takeKeys()).toEqual([{ code: 'PadX', char: null, shift: false, direct: true }]);
  });

  it('Y in a menu turns the wingman on or off', () => {
    const i = input();
    i.poll('menu', 1 / 60, [pad([BTN.Y])]);
    expect(i.takeKeys()).toEqual([{ code: 'PadWing', char: null, shift: false, direct: true }]);
  });

  it('sends Shift+Tab and nothing while typing', () => {
    const i = input();
    i.poll('menu', 1 / 60, [pad([BTN.LB])]);
    expect(i.takeKeys()).toEqual([{ code: 'Tab', char: null, shift: true, direct: true }]);
    i.poll('none', 1 / 60, [pad([BTN.B])]);
    expect(i.takeKeys()).toEqual([]);
  });

  it('BACK: a tap is the map when let go, a hold the wingman menu', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.BACK])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 0.1, [pad()]);
    expect(i.takePressed()).toEqual(['KeyM']);
    i.poll('flight', 1 / 60, [pad([BTN.BACK])]);
    i.poll('flight', 0.3, [pad([BTN.BACK])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 0.3, [pad([BTN.BACK])]);
    expect(i.takePressed()).toEqual(['Period']);
    i.poll('flight', 0.3, [pad([BTN.BACK])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual([]); // no map after the hold
  });

  it('LT: a tap is the next target, held and let go the nearest, held with the D-pad the target picks', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 0.1, [pad()]);
    expect(i.takePressed()).toEqual(['Tab']);
    // held past the hold time: nothing yet, the nearest when let go
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 0.4, [pad([BTN.LT])]);
    i.poll('flight', 0.4, [pad([BTN.LT])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['KeyB']);
    // held a while, then the D-pad: the picks, no look, no nearest and no Tab after
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 0.4, [pad([BTN.LT])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT, BTN.UP])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT, BTN.LEFT])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT, BTN.RIGHT])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT, BTN.RIGHT, BTN.DOWN])]);
    // DOWN held past its own hold time while LT is down: no night vision
    i.poll('flight', 0.6, [pad([BTN.LT, BTN.DOWN])]);
    i.poll('flight', 0.6, [pad([BTN.LT, BTN.DOWN])]);
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 1 / 60, [pad()]);
    // LT let go after the picks: the radar page's brackets pick (in flight only)
    expect(i.takePressed()).toEqual(['Slash', 'BracketLeft', 'BracketRight', 'Comma', 'PadChordEnd']);
    // the D-pad alone looks again
    i.poll('flight', 1 / 60, [pad([BTN.LEFT])]);
    expect(i.takePressed()).toEqual(['KeyQ']);
  });

  it('LT on the map: with the D-pad the picks (not the orders), held and let go the nearest', () => {
    const i = input();
    i.poll('map', 1 / 60, [pad([BTN.LT])]);
    i.poll('map', 1 / 60, [pad([BTN.LT, BTN.UP])]);
    i.poll('map', 1 / 60, [pad([BTN.LT])]);
    i.poll('map', 1 / 60, [pad([BTN.LT, BTN.LEFT])]);
    i.poll('map', 1 / 60, [pad([BTN.LT])]);
    i.poll('map', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['Slash', 'BracketLeft']);
    i.poll('map', 1 / 60, [pad([BTN.LT])]);
    i.poll('map', 0.4, [pad([BTN.LT])]);
    i.poll('map', 0.4, [pad([BTN.LT])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('map', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['KeyB']);
    // UP alone still opens the orders
    i.poll('map', 1 / 60, [pad([BTN.UP])]);
    expect(i.takePressed()).toEqual(['Enter']);
  });

  it('LT + D-pad in menus: the picks (the war\'s mission offers), the D-pad alone still moves', () => {
    const i = input();
    i.poll('menu', 1 / 60, [pad([BTN.LT])]);
    i.poll('menu', 1 / 60, [pad([BTN.LT, BTN.RIGHT])]);
    i.poll('menu', 1 / 60, [pad([BTN.LT])]);
    i.poll('menu', 1 / 60, [pad([BTN.LT, BTN.DOWN])]);
    i.poll('menu', 1 / 60, [pad([BTN.LT])]);
    i.poll('menu', 0.6, [pad()]);
    expect(i.takePressed()).toEqual(['BracketRight', 'Comma']);
    i.poll('menu', 1 / 60, [pad([BTN.DOWN])]);
    expect(i.takePressed()).toEqual(['ArrowDown']);
  });

  it('START: a tap pauses when let go, a hold is fast time', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.START])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 0.1, [pad()]);
    expect(i.takePressed()).toEqual(['Escape']);
    i.poll('flight', 1 / 60, [pad([BTN.START])]);
    i.poll('flight', 0.3, [pad([BTN.START])]);
    i.poll('flight', 0.3, [pad([BTN.START])]);
    expect(i.takePressed()).toEqual(['Equal']);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual([]); // no pause after the hold
  });

  it('A and B: a tap is chaff or a flare when let go, a hold the radar or IR jammer', () => {
    for (const mode of ['flight', 'wingMenu'] as const) {
      for (const [btn, tap, hold] of [[BTN.A, 'KeyC', 'Digit8'], [BTN.B, 'KeyF', 'Digit0']] as const) {
        const i = input();
        i.poll(mode, 1 / 60, [pad([btn])]);
        expect(i.takePressed()).toEqual([]);
        i.poll(mode, 0.1, [pad()]);
        expect(i.takePressed()).toEqual([tap]);
        i.poll(mode, 1 / 60, [pad([btn])]);
        i.poll(mode, 0.3, [pad([btn])]);
        i.poll(mode, 0.3, [pad([btn])]);
        expect(i.takePressed()).toEqual([hold]);
        i.poll(mode, 1 / 60, [pad()]);
        expect(i.takePressed()).toEqual([]); // no chaff or flare after the hold
      }
    }
  });

  it('D-pad DOWN: a tap turns the page when let go, a hold night vision; an order in the wingman menu', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.DOWN])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 0.1, [pad()]);
    expect(i.takePressed()).toEqual(['KeyN']);
    i.poll('flight', 1 / 60, [pad([BTN.DOWN])]);
    i.poll('flight', 0.3, [pad([BTN.DOWN])]);
    i.poll('flight', 0.3, [pad([BTN.DOWN])]);
    expect(i.takePressed()).toEqual(['KeyY']);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual([]); // no page turn after the hold
    const w = input();
    w.poll('wingMenu', 1 / 60, [pad([BTN.DOWN])]);
    expect(w.takePressed()).toEqual(['Digit4']);
  });

  it('LT: a tap is the next target when let go, a short hold the nearest when let go', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    expect(i.takePressed()).toEqual([]);
    i.poll('flight', 0.1, [pad()]);
    expect(i.takePressed()).toEqual(['Tab']);
    i.poll('flight', 1 / 60, [pad([BTN.LT])]);
    i.poll('flight', 0.2, [pad([BTN.LT])]);
    i.poll('flight', 0.15, [pad([BTN.LT])]);
    expect(i.takePressed()).toEqual([]); // held: it may yet be a chord with the D-pad
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['KeyB']); // well before the half second of the other holds, and no Tab
  });

  it('in the wingman menu the D-pad and Y give the orders and the sticks still fly', () => {
    const i = input();
    i.poll('wingMenu', 1 / 60, [pad([BTN.UP], [0, -1, 0, 0])]);
    expect(i.takePressed()).toEqual(['Digit1']);
    expect(i.axes.collective).toBeCloseTo(1);
    i.poll('wingMenu', 1 / 60, [pad([BTN.Y])]);
    expect(i.takePressed()).toEqual(['Digit5']);
    i.poll('flight', 1 / 60, [pad([BTN.UP])]);
    i.poll('flight', 1 / 60, [pad()]);
    expect(i.takePressed()).toEqual(['KeyR']);
  });

  it('lets go when the pad is unplugged', () => {
    const i = input();
    i.poll('flight', 1 / 60, [pad([BTN.RT], [0, 0, 1, 0])]);
    expect(i.held('Space')).toBe(true);
    i.poll('flight', 1 / 60, []);
    expect(i.held('Space')).toBe(false);
    expect(i.axes.cyclicX).toBe(0);
  });
});

describe('Input with a pad while typing', () => {
  it('sends the picker keys and moves no pointer', () => {
    const i = input();
    i.poll('typing', 1 / 60, [pad([BTN.A])]);
    i.poll('typing', 1 / 60, [pad([])]);
    i.poll('typing', 1 / 60, [pad([BTN.RIGHT])]);
    i.poll('typing', 1 / 60, [pad([BTN.B])]);
    i.poll('typing', 1 / 60, [pad([BTN.START])]);
    i.poll('typing', 1 / 60, [pad([], [1, 0, 0, 0])]);
    expect(i.takeKeys().map((k) => k.code)).toEqual(['PadPick', 'ArrowRight', 'Backspace', 'Enter']);
    expect(i.mouse).toBeNull();
  });
});
