// Gamepad: the browser's Gamepad API, "standard" layout (Xbox, PlayStation and most pads on a Mac).
// Buttons are turned into the same key codes the keyboard sends, so every screen and the flight
// work with a pad without knowing about it. The sticks give analog values for the flight.
//
// Pure functions only: input.ts reads the pad and keeps the state.

/**
 * What the buttons mean depends on what is on screen. wingMenu: flying with the wingman's order menu open;
 * map: flying with the sector map up.
 */
export type PadMode = 'flight' | 'map' | 'wingMenu' | 'gameMenu' | 'menu' | 'typing' | 'none';

/** Shaped stick values, -1 to 1, 0 inside the dead zone. */
export interface PadAxes {
  /** Right stick: + right. */
  cyclicX: number;
  /** Right stick: + forward (stick pushed up, nose down). */
  cyclicY: number;
  /** Left stick up and down: + up. */
  collective: number;
  /** Left stick left and right: + right pedal. */
  pedal: number;
}

export const NO_AXES: PadAxes = { cyclicX: 0, cyclicY: 0, collective: 0, pedal: 0 };

export const DEAD_ZONE = 0.12;
const CURVE = 1.5;
/** A trigger, or a stick used as a button, counts as pressed past this. */
export const PRESS_AT = 0.5;

/** Dead zone, then a gentle curve so small moves are fine; the full range is kept. */
export function shapeAxis(v: number, dead = DEAD_ZONE, curve = CURVE): number {
  const a = Math.abs(v);
  if (!(a > dead)) return 0;
  const t = Math.min(1, (a - dead) / (1 - dead));
  return Math.sign(v) * Math.pow(t, curve);
}

// Standard layout button numbers.
export const BTN = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11,
  UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
} as const;

/**
 * Key code each button sends. Codes starting with "Pad" are handled by the game itself:
 * PadWeapon picks the next weapon, PadY is height hold in the air and start-up or shut-down
 * on the ground, PadA is a click where the pad pointer is (or Enter when it is hidden), PadX picks the
 * next support on the transit screen and PadWing turns the wingman on or off.
 */
const FLIGHT_KEYS: Partial<Record<number, string>> = {
    [BTN.A]: 'KeyC', // chaff (hold: radar jammer, PAD_LONG)
    [BTN.B]: 'KeyF', // flare (hold: IR jammer)
    [BTN.X]: 'KeyZ', // hover hold
    [BTN.Y]: 'PadY',
    [BTN.LB]: 'KeyT', // store target
    [BTN.RB]: 'PadWeapon', // next weapon (hold: thermal scan, PAD_LONG)
    [BTN.LT]: 'Tab', // next target (held and let go: the nearest, PAD_LONG; held with the D-pad: PAD_CHORDS)
    [BTN.RT]: 'Space', // lock / fire
    [BTN.BACK]: 'KeyM', // sector map
    [BTN.START]: 'Escape', // pause
    [BTN.L3]: 'KeyG', // spotter laser
    [BTN.R3]: 'KeyJ', // scout
    [BTN.UP]: 'KeyR', // look ahead (hold: radar sweep, PAD_LONG)
    [BTN.DOWN]: 'KeyN', // centre screen page (hold: night vision, PAD_LONG)
    [BTN.LEFT]: 'KeyQ',
    [BTN.RIGHT]: 'KeyE',
};

export const PAD_KEYS: Record<Exclude<PadMode, 'none'>, Partial<Record<number, string>>> = {
  flight: FLIGHT_KEYS,
  // on the map the D-pad's looks do nothing, so UP opens the mission orders (Enter); the rest still flies
  map: { ...FLIGHT_KEYS, [BTN.UP]: 'Enter' },
  // the wingman's orders (the number keys), for the few seconds the menu is open; the rest still flies
  wingMenu: {
    ...FLIGHT_KEYS,
    [BTN.UP]: 'Digit1', // follow
    [BTN.LEFT]: 'Digit2', // hold
    [BTN.RIGHT]: 'Digit3', // engage
    [BTN.DOWN]: 'Digit4', // hunt
    [BTN.Y]: 'Digit5', // return to base
  },
  // the pause card, damage report, after-landing menu and result inside a flight
  gameMenu: {
    [BTN.A]: 'PadA',
    [BTN.B]: 'Escape',
    [BTN.START]: 'Escape',
    [BTN.RB]: 'KeyS', // pause card: next page
    [BTN.UP]: 'ArrowUp',
    [BTN.DOWN]: 'ArrowDown',
    [BTN.LEFT]: 'ArrowLeft',
    [BTN.RIGHT]: 'ArrowRight',
  },
  // the letter picker (letterPicker.ts): the D-pad moves, A types, B deletes, START ends
  typing: {
    [BTN.A]: 'PadPick',
    [BTN.B]: 'Backspace',
    [BTN.START]: 'Enter',
    [BTN.UP]: 'ArrowUp',
    [BTN.DOWN]: 'ArrowDown',
    [BTN.LEFT]: 'ArrowLeft',
    [BTN.RIGHT]: 'ArrowRight',
  },
  menu: {
    [BTN.A]: 'PadA',
    [BTN.B]: 'Escape',
    [BTN.START]: 'Enter',
    [BTN.X]: 'PadX', // transit screen: next support choice
    [BTN.Y]: 'PadWing', // transit screen: wingman on or off
    [BTN.LB]: 'Shift+Tab',
    [BTN.RB]: 'Tab',
    [BTN.UP]: 'ArrowUp',
    [BTN.DOWN]: 'ArrowDown',
    [BTN.LEFT]: 'ArrowLeft',
    [BTN.RIGHT]: 'ArrowRight',
  },
};

/** The wingman menu's pad buttons, in order (1 to 5), for the prompt on the radio. */
export const WING_PAD_NAMES = ['UP', 'LEFT', 'RIGHT', 'DOWN', 'Y'];

/**
 * Buttons that do something else when held: the long code goes out once the button has been
 * down LONG_PRESS seconds, the button's usual code only when it is let go sooner.
 */
export const PAD_LONG: Partial<Record<PadMode, Partial<Record<number, string>>>> = {
  // hold BACK: the wingman's orders (a tap is the sector map); hold START: fast time (a tap pauses);
  // hold A or B: the jammer against the seekers its chaff or flare fools, on or off (as Shift+C, Shift+F);
  // hold LT: the nearest target (as B; in flight when let go, see PAD_CHORDS); hold LB: a fire mission from our guns (as K), hold R3: a barrage (Shift+K);
  // hold L3: a Copperhead on the laser spot (as Semicolon; a tap is the spotter laser);
  // hold DOWN: night vision on or off (as Y; not with the wingman's menu up, where DOWN is an order);
  // hold RB: the thermal scan (as Quote; in flight only);
  // hold UP: a radar sweep (as Shift+R; in flight only: on the map UP is the orders, in the wingman's menu an order)
  flight: { [BTN.BACK]: 'Period', [BTN.START]: 'Equal', [BTN.A]: 'Digit8', [BTN.B]: 'Digit0', [BTN.LT]: 'KeyB', [BTN.LB]: 'KeyK', [BTN.R3]: 'PadBarrage', [BTN.L3]: 'Semicolon', [BTN.DOWN]: 'KeyY', [BTN.UP]: 'PadRadar', [BTN.RB]: 'Quote' },
  map: { [BTN.BACK]: 'Period', [BTN.START]: 'Equal', [BTN.A]: 'Digit8', [BTN.B]: 'Digit0', [BTN.LT]: 'KeyB', [BTN.LB]: 'KeyK', [BTN.R3]: 'PadBarrage', [BTN.L3]: 'Semicolon', [BTN.DOWN]: 'KeyY' },
  wingMenu: { [BTN.BACK]: 'Period', [BTN.START]: 'Equal', [BTN.A]: 'Digit8', [BTN.B]: 'Digit0', [BTN.LT]: 'KeyB', [BTN.LB]: 'KeyK', [BTN.R3]: 'PadBarrage', [BTN.L3]: 'Semicolon' },
};

/**
 * Hold LT and press the D-pad: the target picks, as the keyboard's / , [ ] (UP ahead, DOWN left to
 * right, LEFT the enemy only, RIGHT our own only); on the map they jump the INS cross. The D-pad's own meaning is left out while LT is
 * down. With chords on, LT's hold gives the nearest only when it is let go without one (a pick
 * steps on from the lock, so the nearest must not slip in first); a chord also takes LT's tap.
 */
const TARGET_CHORD = { mod: BTN.LT, keys: { [BTN.UP]: 'Slash', [BTN.DOWN]: 'Comma', [BTN.LEFT]: 'BracketLeft', [BTN.RIGHT]: 'BracketRight' } };
export const PAD_CHORDS: Partial<Record<PadMode, { mod: number; keys: Partial<Record<number, string>> }>> = {
  flight: TARGET_CHORD,
  wingMenu: TARGET_CHORD,
  // on the map the same picks jump the INS cross (mapPicks.ts)
  map: TARGET_CHORD,
  // in menus they pick a brigade on the theater map (theaterPicks.ts); other menus pay them no mind
  menu: TARGET_CHORD,
};

/** Seconds a button is held for its long code. */
export const LONG_PRESS = 0.5;
/** Shorter for the buttons used in a fight: the nearest target can't wait half a second. */
export const LONG_PRESS_FAST: Partial<Record<number, number>> = { [BTN.LT]: 0.3 };

/** Buttons whose key stays held while the button is down (the rest are presses only). */
export const PAD_HELD = new Set(['Space']);

/** One reading of a pad, reduced to what we use. */
export interface PadReading {
  /** Pressed state of each button (triggers past PRESS_AT). */
  buttons: boolean[];
  /** Raw axes: left x, left y, right x, right y (y + is down, as the API gives it). */
  axes: number[];
}

/** Read a browser Gamepad into a PadReading. */
export function readPad(p: Pick<Gamepad, 'buttons' | 'axes'>): PadReading {
  return {
    buttons: Array.from(p.buttons, (b) => b.pressed || b.value > PRESS_AT),
    axes: Array.from(p.axes),
  };
}

/** Buttons that went down since the last reading. */
export function pressedSince(prev: boolean[], now: boolean[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < now.length; i++) if (now[i] && !prev[i]) out.push(i);
  return out;
}

/** The flight sticks from a reading. */
export function flightAxes(r: PadReading): PadAxes {
  const a = (i: number) => r.axes[i] ?? 0;
  return {
    pedal: shapeAxis(a(0)),
    collective: shapeAxis(-a(1)),
    cyclicX: shapeAxis(a(2)),
    cyclicY: shapeAxis(-a(3)),
  };
}

/** Pedal as taps (for the tap pedal setting): a press each time the stick goes past half way. */
export function pedalTaps(prev: number, now: number): string[] {
  const out: string[] = [];
  if (now <= -PRESS_AT && prev > -PRESS_AT) out.push('KeyA');
  if (now >= PRESS_AT && prev < PRESS_AT) out.push('KeyD');
  return out;
}

/**
 * Collective lever rate from the stick, lever units per second: the square of the deflection,
 * so half way is about the keyboard's slow rate and all the way its fast rate.
 */
export function collectiveRate(v: number, fast: number): number {
  return v * Math.abs(v) * fast;
}

/** Combine a keyboard axis (-1, 0, 1) and a pad axis: a key held wins. */
export function mixAxis(key: number, pad: number): number {
  return key !== 0 ? key : pad;
}
