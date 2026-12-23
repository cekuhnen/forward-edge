// Key rebinding for the flight. Every flight action is known by its default key
// (KeyboardEvent.code, so by position on the keyboard), and the game keeps asking for those
// codes. The bindings say which physical key now does each action; a key press in flight is
// turned back into the action's default code before the game reads it.
//
// The bindings are a swap list, so they always stay one key per action: binding an action to a
// key that another action has gives that action the first one's old key. P, Esc and Enter stay
// where they are so the pause card and menus can always be reached.

export interface Action {
  /** The default key, which is also how the game asks for the action. */
  code: string;
  label: string;
  group: 'FLYING' | 'VIEW' | 'TARGETS' | 'COMBAT';
}

export const ACTIONS: Action[] = [
  { code: 'ArrowUp', label: 'CYCLIC FORWARD', group: 'FLYING' },
  { code: 'ArrowDown', label: 'CYCLIC BACK', group: 'FLYING' },
  { code: 'ArrowLeft', label: 'CYCLIC LEFT', group: 'FLYING' },
  { code: 'ArrowRight', label: 'CYCLIC RIGHT', group: 'FLYING' },
  { code: 'KeyW', label: 'COLLECTIVE UP', group: 'FLYING' },
  { code: 'KeyS', label: 'COLLECTIVE DOWN', group: 'FLYING' },
  { code: 'KeyA', label: 'TAIL ROTOR LEFT', group: 'FLYING' },
  { code: 'KeyD', label: 'TAIL ROTOR RIGHT', group: 'FLYING' },
  { code: 'KeyX', label: 'TAIL ROTOR STOP', group: 'FLYING' },
  { code: 'KeyZ', label: 'HOVER HOLD', group: 'FLYING' },
  { code: 'KeyL', label: 'HEIGHT HOLD', group: 'FLYING' },
  { code: 'Digit1', label: 'PORT ENGINE', group: 'FLYING' },
  { code: 'Digit2', label: 'STARBOARD ENGINE', group: 'FLYING' },
  { code: 'Digit3', label: 'ROTOR', group: 'FLYING' },
  { code: 'Equal', label: 'FAST TIME X2/X4', group: 'FLYING' },
  { code: 'KeyQ', label: 'LOOK LEFT', group: 'VIEW' },
  { code: 'KeyR', label: 'LOOK AHEAD', group: 'VIEW' },
  { code: 'KeyE', label: 'LOOK RIGHT', group: 'VIEW' },
  { code: 'KeyN', label: 'SCREEN PAGE', group: 'VIEW' },
  { code: 'Digit9', label: 'CAMERA / MAP SCREEN', group: 'VIEW' },
  { code: 'Minus', label: 'MAP SCREEN ZOOM', group: 'VIEW' },
  { code: 'KeyM', label: 'SECTOR MAP', group: 'VIEW' },
  { code: 'KeyI', label: 'DAMAGE REPORT', group: 'VIEW' },
  { code: 'KeyH', label: 'FULL HUD VIEW', group: 'VIEW' },
  { code: 'KeyU', label: 'WINDOW HUD', group: 'VIEW' },
  { code: 'KeyV', label: 'SOUND', group: 'VIEW' },
  { code: 'KeyO', label: 'RETRO LOOK', group: 'VIEW' },
  { code: 'KeyY', label: 'NIGHT VISION', group: 'VIEW' },
  { code: 'Space', label: 'LOCK / FIRE', group: 'COMBAT' },
  { code: 'Tab', label: 'NEXT TARGET (THREAT)', group: 'TARGETS' },
  { code: 'KeyB', label: 'ENEMY AHEAD', group: 'TARGETS' },
  { code: 'Slash', label: 'TARGET AHEAD', group: 'TARGETS' },
  { code: 'Comma', label: 'TARGETS LEFT TO RIGHT', group: 'TARGETS' },
  { code: 'BracketLeft', label: 'NEXT ENEMY', group: 'TARGETS' },
  { code: 'BracketRight', label: 'NEXT FRIENDLY', group: 'TARGETS' },
  { code: 'KeyT', label: 'STORE TARGET', group: 'TARGETS' },
  { code: 'Quote', label: 'THERMAL SCAN', group: 'TARGETS' },
  { code: 'Digit4', label: 'AIM-9 SIDEWINDER', group: 'COMBAT' },
  { code: 'Digit5', label: 'ROCKETS', group: 'COMBAT' },
  { code: 'Digit6', label: 'HELLFIRE', group: 'COMBAT' },
  { code: 'Digit7', label: 'GUN', group: 'COMBAT' },
  { code: 'KeyF', label: 'FLARE', group: 'COMBAT' },
  { code: 'KeyC', label: 'CHAFF', group: 'COMBAT' },
  { code: 'Digit0', label: 'IR JAMMER', group: 'COMBAT' },
  { code: 'Digit8', label: 'RADAR JAMMER', group: 'COMBAT' },
  { code: 'KeyG', label: 'SPOTTER LASER', group: 'COMBAT' },
  { code: 'KeyJ', label: 'SCOUT FORWARD', group: 'COMBAT' },
  { code: 'KeyK', label: 'CALL FOR FIRE', group: 'COMBAT' },
  { code: 'Semicolon', label: 'COPPERHEAD', group: 'COMBAT' },
  { code: 'Period', label: 'WINGMAN ORDERS', group: 'COMBAT' },
];

/** Keys that cannot be taken: the pause card, menus and the browser's own. */
export const RESERVED = new Set(['Escape', 'KeyP', 'Enter', 'NumpadEnter', 'Backspace', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight', 'CapsLock', 'Fn']);

/**
 * Who does what: code -> the key that does it now, only where they differ. Kept a permutation
 * (every key in the list is also a value), so each key does exactly one thing. A key can stand
 * for no action at all (a free key that took over an action gives its old key "nothing").
 */
export type Bindings = Record<string, string>;

/** The key that does an action now. */
export function keyFor(b: Bindings, code: string): string {
  return b[code] ?? code;
}

/** What a key does now, as the default code of its action (or a code no action has). */
export function actionFor(b: Bindings, key: string): string {
  for (const [code, k] of Object.entries(b)) if (k === key) return code;
  return key;
}

/**
 * Bind an action to a key. Whatever that key did moves to the action's old key (a swap).
 * Returns the new bindings, or null for a reserved key.
 */
export function bind(b: Bindings, code: string, key: string): Bindings | null {
  if (RESERVED.has(key)) return null;
  const old = keyFor(b, code);
  if (old === key) return { ...b };
  const other = actionFor(b, key);
  const next = { ...b, [code]: key, [other]: old };
  // entries back at their defaults drop out, so the list stays short
  for (const [c, k] of Object.entries(next)) if (c === k) delete next[c];
  return next;
}

/** Saved bindings, or none if they are broken (not a one-to-one swap list, or a reserved key). */
export function cleanBindings(raw: unknown): Bindings {
  if (!raw || typeof raw !== 'object') return {};
  const e = Object.entries(raw as Record<string, unknown>);
  if (e.some(([c, k]) => typeof k !== 'string' || c === k || RESERVED.has(k) || RESERVED.has(c))) return {};
  const keys = new Set(e.map(([c]) => c)), vals = new Set(e.map(([, k]) => k as string));
  if (vals.size !== e.length || [...vals].some((k) => !keys.has(k))) return {};
  return Object.fromEntries(e) as Bindings;
}

const NAMES: Record<string, string> = {
  Space: 'SPACE', Tab: 'TAB', ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
  // the pixel fonts have = - . , / but no ; ' ` [ ] or \\, so those are spelled out
  Equal: '=', Minus: '-', Period: '.', Comma: ',', Slash: '/', Semicolon: 'SEMI', Quote: 'QUOTE', Backquote: 'TICK',
  BracketLeft: 'L BRKT', BracketRight: 'R BRKT', Backslash: 'BSLASH', IntlBackslash: 'INTL', Delete: 'DEL', Insert: 'INS',
  Home: 'HOME', End: 'END', PageUp: 'PG UP', PageDown: 'PG DN',
};

/** What to call a key on screen: "W", "1", "SPACE", "UP", "NUM 8". */
export function keyName(key: string): string {
  if (NAMES[key]) return NAMES[key];
  if (key.startsWith('Key')) return key.slice(3);
  if (key.startsWith('Digit')) return key.slice(5);
  if (key.startsWith('Numpad')) return `NUM ${key.slice(6).toUpperCase()}`;
  return key.toUpperCase();
}

/** A prompt with {Code} tokens filled in with the keys that do those actions now. */
export function withKeys(b: Bindings, text: string): string {
  return text.replace(/\{(\w+)\}/g, (_, code: string) => keyName(keyFor(b, code)));
}

/** Nothing has been moved from where it started. */
export function isDefault(b: Bindings): boolean {
  return Object.keys(b).length === 0;
}
