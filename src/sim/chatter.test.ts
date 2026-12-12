import { describe, expect, it } from 'vitest';
import { CHAT_GAP, chat, createChat, flush, wordings } from './chatter';
import { rng } from './math';

describe('radio chatter', () => {
  it('talks when the radio is free and not the same words twice running', () => {
    const s = createChat(rng(1));
    const lines: string[] = [];
    for (let i = 0; i < 6; i++) {
      const l = chat(s, i * 10, -99, { kind: 'kill', name: 'TANK' });
      expect(l).not.toBeNull();
      lines.push(l!);
    }
    for (let i = 1; i < lines.length; i++) expect(lines[i]).not.toBe(lines[i - 1]);
    for (const l of lines) expect(wordings({ kind: 'kill', name: 'TANK' })).toContain(l);
  });

  it('keeps to the cooldown', () => {
    const s = createChat(rng(2));
    expect(chat(s, 0, -99, { kind: 'kill', name: 'TANK' })).not.toBeNull();
    expect(chat(s, 3, -99, { kind: 'kill', name: 'BMP' })).toBeNull();
    expect(chat(s, 7, -99, { kind: 'kill', name: 'BMP' })).not.toBeNull();
  });

  it('waits for a busy radio, then the most important line goes out', () => {
    const s = createChat(rng(3));
    expect(chat(s, 10, 9, { kind: 'kill', name: 'TANK' })).toBeNull();
    expect(chat(s, 10.1, 9, { kind: 'hind', clock: 2, km: 1.5 })).toBeNull();
    expect(chat(s, 10.2, 9, { kind: 'kill', name: 'BMP' })).toBeNull(); // less important: the Hind keeps its place
    expect(flush(s, 10.5, 9)).toBeNull(); // still busy
    const l = flush(s, 9 + CHAT_GAP + 0.1, 9);
    expect(l).toMatch(/HIND/);
    expect(flush(s, 20, 9)).toBeNull();
  });

  it('drops a line that waited too long', () => {
    const s = createChat(rng(4));
    chat(s, 0, 0, { kind: 'bingo' });
    expect(flush(s, 30, 0)).toBeNull();
  });

  it('calls bingo once a flight', () => {
    const s = createChat(rng(5));
    expect(chat(s, 0, -99, { kind: 'bingo' })).not.toBeNull();
    expect(chat(s, 500, -99, { kind: 'bingo' })).toBeNull();
  });
});
