import { describe, expect, it } from 'vitest';
import { ACTIONS, actionFor, bind, cleanBindings, keyFor, keyName, withKeys, type Bindings } from './keybinds';
import { MOUSE_REST, MOUSE_TRAVEL, newMouseStick, stepMouseStick } from './mouseflight';
import { loadSettings } from './settings';

/** Every key does one thing and every action has one key. */
function oneToOne(b: Bindings) {
  const keys = ACTIONS.map((a) => keyFor(b, a.code));
  expect(new Set(keys).size).toBe(keys.length);
  for (const a of ACTIONS) expect(actionFor(b, keyFor(b, a.code))).toBe(a.code);
}

describe('key bindings', () => {
  it('start with every action on its own key', () => {
    expect(keyFor({}, 'KeyW')).toBe('KeyW');
    expect(actionFor({}, 'KeyW')).toBe('KeyW');
    expect(new Set(ACTIONS.map((a) => a.code)).size).toBe(ACTIONS.length);
  });

  it('move an action to a free key, and its old key does nothing', () => {
    const b = bind({}, 'KeyW', 'Backslash')!;
    expect(keyFor(b, 'KeyW')).toBe('Backslash');
    expect(actionFor(b, 'Backslash')).toBe('KeyW');
    // W now stands for \, which is no flight action
    expect(ACTIONS.some((a) => a.code === actionFor(b, 'KeyW'))).toBe(false);
    oneToOne(b);
  });

  it('swap with the action that had the key', () => {
    const b = bind({}, 'KeyW', 'ArrowUp')!;
    expect(keyFor(b, 'KeyW')).toBe('ArrowUp');
    expect(keyFor(b, 'ArrowUp')).toBe('KeyW');
    oneToOne(b);
    // and back again leaves nothing in the list
    expect(bind(b, 'KeyW', 'KeyW')).toEqual({});
  });

  it('stay one to one through many changes', () => {
    let b: Bindings = {};
    const keys = ['KeyK', 'ArrowUp', 'Digit1', 'KeyB', 'Space', 'KeyW', 'Semicolon', 'Digit6'];
    ACTIONS.slice(0, 16).forEach((a, i) => (b = bind(b, a.code, keys[i % keys.length])!));
    oneToOne(b);
    expect(cleanBindings(b)).toEqual(b);
  });

  it('keep P, Esc and Enter for the pause card and menus', () => {
    expect(bind({}, 'KeyW', 'KeyP')).toBeNull();
    expect(bind({}, 'KeyW', 'Escape')).toBeNull();
    expect(bind({}, 'Space', 'Enter')).toBeNull();
  });

  it('throw away saved bindings that are not one to one', () => {
    expect(cleanBindings({ KeyW: 'KeyK' })).toEqual({});
    expect(cleanBindings({ KeyW: 'KeyP', KeyP: 'KeyW' })).toEqual({});
    expect(cleanBindings('nonsense')).toEqual({});
    expect(cleanBindings({ KeyW: 'KeyK', KeyK: 'KeyW' })).toEqual({ KeyW: 'KeyK', KeyK: 'KeyW' });
    const store = { getItem: () => JSON.stringify({ keys: { KeyW: 'KeyK' } }) };
    expect(loadSettings(store).keys).toEqual({});
  });

  it('name keys and fill prompts with the keys in use', () => {
    expect([keyName('KeyW'), keyName('Digit1'), keyName('Space'), keyName('ArrowUp'), keyName('Period'), keyName('Numpad8')]).toEqual(['W', '1', 'SPACE', 'UP', '.', 'NUM 8']);
    const b = bind({}, 'Digit1', 'KeyK')!;
    expect(withKeys(b, 'PRESS {Digit1} AND {Digit2} TO START ENGINES')).toBe('PRESS K AND 2 TO START ENGINES');
    expect(withKeys({}, '{red:not a key}')).toBe('{red:not a key}');
  });
});

describe('mouse flying stick', () => {
  it('moves with the mouse: away from you is stick forward, unless inverted', () => {
    let s = stepMouseStick(newMouseStick(), MOUSE_TRAVEL / 2, -MOUSE_TRAVEL / 4, 1 / 60, false);
    expect(s.x).toBeCloseTo(0.5);
    expect(s.y).toBeCloseTo(0.25);
    s = stepMouseStick(newMouseStick(), 0, -MOUSE_TRAVEL / 4, 1 / 60, true);
    expect(s.y).toBeCloseTo(-0.25);
    expect(stepMouseStick(newMouseStick(), MOUSE_TRAVEL * 5, 0, 1 / 60, false).x).toBe(1);
  });

  it('holds a moment after the mouse stops, then drifts back to the middle', () => {
    let s = stepMouseStick(newMouseStick(), MOUSE_TRAVEL / 2, 0, 1 / 60, false);
    s = stepMouseStick(s, 0, 0, MOUSE_REST / 2, false);
    expect(s.x).toBeCloseTo(0.5);
    for (let i = 0; i < 300; i++) s = stepMouseStick(s, 0, 0, 1 / 60, false);
    expect(s.x).toBe(0);
  });
});
