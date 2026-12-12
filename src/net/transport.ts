// How the two computers reach each other (PLAN.md section 15).
//
// The host opens a room under a short code; the friend types the code in. The code is only for
// the introduction: PeerJS's free public broker passes it on, and after that the two browsers
// talk directly over a WebRTC data channel. Everything else in the game sees only a Link, so
// the broker can be swapped for our own later, and tests use an in-memory pair.

import type { DataConnection, Peer as PeerType } from 'peerjs';

export interface Link {
  send(msg: unknown): void;
  /** Called for every message from the other side. */
  onMessage: (msg: unknown) => void;
  /** Called once when the other side goes away or the connection fails. */
  onClose: () => void;
  close(): void;
}

/** A room the host has opened. */
export interface Room {
  code: string;
  close(): void;
}

/** Letters that can't be mistaken for each other when read out or typed. */
export const CODE_CHARS = 'ACDEFHJKMNPQRTUVWXY34679';
export const CODE_LENGTH = 4;
const PREFIX = 'lowlevel-coop-v1-';

export function randomCode(rand = Math.random): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}

export function cleanCode(s: string): string {
  return s.toUpperCase().split('').filter((ch) => CODE_CHARS.includes(ch)).join('').slice(0, CODE_LENGTH);
}

async function loadPeer(): Promise<typeof PeerType> {
  // loaded only when someone plays co-op
  return (await import('peerjs')).Peer;
}

function wrap(conn: DataConnection, peer: PeerType): Link {
  let closed = false;
  const link: Link = {
    send(msg) {
      if (!closed && conn.open) conn.send(msg);
    },
    onMessage: () => {},
    onClose: () => {},
    close() {
      if (closed) return;
      closed = true;
      conn.close();
      peer.destroy();
    },
  };
  const gone = () => {
    if (closed) return;
    closed = true;
    peer.destroy();
    link.onClose();
  };
  conn.on('data', (d) => link.onMessage(d));
  conn.on('close', gone);
  conn.on('error', gone);
  return link;
}

/**
 * Open a room: resolves with its code once the broker has it. `onJoin` gets the link when the
 * friend comes in (one friend; later ones are turned away).
 */
export async function openRoom(onJoin: (link: Link) => void, onError: (why: string) => void): Promise<Room> {
  const Peer = await loadPeer();
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = randomCode();
    const peer = new Peer(PREFIX + code);
    const ok = await new Promise<boolean | string>((resolve) => {
      peer.on('open', () => resolve(true));
      peer.on('error', (e) => resolve(e.type === 'unavailable-id' ? false : e.type));
    });
    if (ok === false) {
      peer.destroy();
      continue;
    }
    if (ok !== true) {
      peer.destroy();
      throw new Error(brokerError(ok));
    }
    let joined = false;
    peer.on('connection', (conn) => {
      if (joined) {
        conn.on('open', () => conn.close());
        return;
      }
      joined = true;
      conn.on('open', () => onJoin(wrap(conn, peer)));
    });
    peer.on('error', (e) => {
      if (!joined) onError(brokerError(e.type));
    });
    return { code, close: () => { if (!joined) peer.destroy(); } };
  }
  throw new Error('NO FREE ROOM CODE. TRY AGAIN');
}

/** Join the room with this code. */
export async function joinRoom(code: string): Promise<Link> {
  const Peer = await loadPeer();
  const peer = new Peer();
  await new Promise<void>((resolve, reject) => {
    peer.on('open', () => resolve());
    peer.on('error', (e) => reject(new Error(brokerError(e.type))));
  });
  return new Promise<Link>((resolve, reject) => {
    const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    const timer = setTimeout(() => {
      peer.destroy();
      reject(new Error('NO ANSWER FROM THAT ROOM'));
    }, 15000);
    conn.on('open', () => {
      clearTimeout(timer);
      resolve(wrap(conn, peer));
    });
    peer.on('error', (e) => {
      clearTimeout(timer);
      peer.destroy();
      reject(new Error(e.type === 'peer-unavailable' ? 'NO ROOM WITH THAT CODE' : brokerError(e.type)));
    });
  });
}

function brokerError(type: string): string {
  if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') return 'CANNOT REACH THE MEETING SERVICE';
  if (type === 'browser-incompatible') return 'THIS BROWSER CANNOT PLAY CO-OP';
  if (type === 'webrtc') return 'THE CONNECTION FAILED';
  return `CONNECTION ERROR (${type.toUpperCase()})`;
}

/** Two links joined in memory, for tests: what one sends, the other gets (in order, at once). */
export function memoryPair(): [Link, Link] {
  const make = (): Link & { other?: Link; open: boolean } => ({
    open: true,
    send(msg) {
      if (this.open && this.other) this.other.onMessage(JSON.parse(JSON.stringify(msg)));
    },
    onMessage: () => {},
    onClose: () => {},
    close() {
      if (!this.open) return;
      this.open = false;
      const o = this.other as (Link & { open: boolean }) | undefined;
      if (o?.open) {
        o.open = false;
        o.onClose();
      }
    },
  });
  const a = make(), b = make();
  a.other = b;
  b.other = a;
  return [a, b];
}
