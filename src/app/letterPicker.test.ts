import { describe, expect, it } from 'vitest';
import { DELETE, DONE, LETTERS, LetterPicker, NAME_CHARS } from './letterPicker';

describe('letter picker', () => {
  it('moves along a row and wraps', () => {
    const p = new LetterPicker(LETTERS);
    expect(p.cell).toBe('A');
    p.key('ArrowLeft');
    expect(p.cell).toBe('J');
    p.key('ArrowRight');
    p.key('ArrowRight');
    expect(p.cell).toBe('B');
  });

  it('keeps its place across rows of other lengths', () => {
    const p = new LetterPicker(LETTERS);
    for (let i = 0; i < 9; i++) p.key('ArrowRight');
    expect(p.cell).toBe('J');
    p.key('ArrowDown');
    expect(p.cell).toBe('T');
    p.key('ArrowDown');
    expect(p.cell).toBe('Z');
    p.key('ArrowDown');
    expect(p.cell).toBe(DONE);
    p.key('ArrowDown');
    expect(p.cell).toBe('J');
    p.key('ArrowUp');
    expect(p.cell).toBe(DONE);
  });

  it('types the letter, deletes and ends', () => {
    const p = new LetterPicker(LETTERS);
    p.key('ArrowRight');
    expect(p.key('PadPick')).toEqual({ char: 'B' });
    expect(p.take(DELETE)).toEqual({ del: true });
    expect(p.take(DONE)).toEqual({ done: true });
    expect(p.key('Enter')).toBeNull();
    expect(p.key('KeyA')).toBeNull();
  });

  it('gives names a space, digits and marks; the countersign only letters', () => {
    const name = new LetterPicker(NAME_CHARS);
    expect(name.take('SPC')).toEqual({ char: ' ' });
    expect(NAME_CHARS.flat()).toContain('7');
    expect(LETTERS.flat().filter((c) => c.length === 1).join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  });
});
