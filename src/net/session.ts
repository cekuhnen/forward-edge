// A co-op session: two players in one room, from the lobby through every mission they fly
// together until one leaves. It lives on the App, across screens.
//
//   host: open() -> 'waiting' with a code -> the friend joins -> 'ready'
//   guest: join(code) -> 'joining' -> 'ready'
//
// In the lobby and between flights the two say hello and the host sends each new mission;
// in flight the messages go to the CoopFlight (coopFlight.ts).

import type { Mission } from '../sim/mission';
import type { FrameId } from '../sim/airframe';
import type { RegionId } from '../sim/region';
import type { TerrainKind } from '../sim/terrain';
import type { BridgeRecord, WarPlan, ZoneState } from '../sim/war';
import type { Orbat } from '../sim/orbat';
import type { Habits } from '../sim/learn';
import { isFlightMsg, type FlightMsg } from './coopFlight';
import { joinRoom, openRoom, type Link, type Room } from './transport';

/** Bumped when the messages change: two different versions can't fly together. */
export const COOP_VERSION = 1;
/**
 * Seconds of silence after which the other side is taken as gone. A browser tab in the
 * background stops drawing but its timers still run, so the pings go on while a player looks
 * at another window.
 */
const SILENCE = 30;
const PING_GAP = 2;

export interface MissionMsg {
  t: 'mission';
  mission: Mission;
  region: RegionId;
  terrain: TerrainKind;
  /** Which of the region's maps the host is on (App.sector). Missing from older hosts: the first. */
  sector?: number;
  /** The host's front line in the region (km), so both have the same bases. */
  frontKm: number | null;
  /** The host's enemy strength there (front.ts), so both place the same groups. Missing from older hosts. */
  strength?: number | null;
  /** The host's zones there (war.ts), so both have the same front. Missing from older hosts. */
  war?: ZoneState[] | null;
  /** The host's war plans (war.ts): the first groups stand where they point. Missing from older hosts. */
  plan?: WarPlan | null;
  /** The host's enemy groups (orbat.ts) and what its enemy has learnt (learn.ts). Missing from older hosts. */
  orbat?: Orbat | null;
  habits?: Habits | null;
  /** The host's bridges standing or down (war.ts, PLAN.md 24.1). Missing from older hosts: all standing. */
  bridges?: BridgeRecord[] | null;
  /** Hokums in the host's sector (hokum.ts, PLAN.md section 33). Missing from older hosts: none. */
  hokums?: number;
}

export type LobbyMsg =
  | { t: 'hello'; name: string; ver: number }
  | { t: 'seat'; frame: FrameId }
  | MissionMsg
  | { t: 'ping' }
  | { t: 'bye' };

export type SessionState = 'opening' | 'waiting' | 'joining' | 'ready' | 'closed';

export class CoopSession {
  state: SessionState;
  code = '';
  mateName = '';
  /** The aircraft the other pilot has chosen, and yours. */
  mateSeat: FrameId = 'apache';
  seat: FrameId = 'apache';
  /** Why the session closed or failed, for the screen. */
  error = '';
  /** The host's latest mission, not yet taken up (guest). */
  mission: MissionMsg | null = null;
  /** The seed of the last mission the other pilot finished flying. */
  mateEnded = -1;
  /** Flight messages, for the flight in progress to take. */
  private flightInbox: FlightMsg[] = [];
  private link: Link | null = null;
  private room: Room | null = null;
  private quiet = 0;
  private pingT = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The guest's own region and terrain, given back when the session ends. */
  saved: { region: RegionId; terrain: TerrainKind } | null = null;

  private constructor(readonly role: 'host' | 'guest', private myName: string) {
    this.state = role === 'host' ? 'opening' : 'joining';
  }

  static host(name: string): CoopSession {
    const s = new CoopSession('host', name);
    openRoom((link) => s.attach(link), (why) => s.fail(why))
      .then((room) => {
        if (s.state === 'closed') return room.close();
        s.room = room;
        s.code = room.code;
        s.state = 'waiting';
      })
      .catch((e: Error) => s.fail(e.message));
    return s;
  }

  static join(name: string, code: string): CoopSession {
    const s = new CoopSession('guest', name);
    s.code = code;
    joinRoom(code)
      .then((link) => {
        if (s.state === 'closed') return link.close();
        s.attach(link);
      })
      .catch((e: Error) => s.fail(e.message));
    return s;
  }

  /** For tests: a session on a link that is already open. */
  static onLink(role: 'host' | 'guest', name: string, link: Link): CoopSession {
    const s = new CoopSession(role, name);
    s.attach(link);
    return s;
  }

  get open() {
    return this.state !== 'closed';
  }

  private attach(link: Link) {
    this.link = link;
    link.onMessage = (m) => this.receive(m as LobbyMsg | FlightMsg);
    link.onClose = () => this.fail(this.mateName ? `CONTACT LOST WITH ${this.mateName}` : 'THE CONNECTION CLOSED');
    link.send({ t: 'hello', name: this.myName, ver: COOP_VERSION });
    this.timer = setInterval(() => this.tick(1), 1000);
  }

  private receive(m: LobbyMsg | FlightMsg) {
    this.quiet = 0;
    if (isFlightMsg(m)) {
      if (m.t === 'gone') this.mateEnded = m.seed;
      this.flightInbox.push(m);
      return;
    }
    if (m.t === 'hello') {
      if (m.ver !== COOP_VERSION) {
        this.send({ t: 'bye' });
        this.fail('THE OTHER GAME IS A DIFFERENT VERSION. RELOAD BOTH');
        return;
      }
      this.mateName = m.name.slice(0, 16).toUpperCase();
      this.state = 'ready';
      this.send({ t: 'seat', frame: this.seat });
    } else if (m.t === 'seat') {
      this.mateSeat = m.frame === 'kiowa' ? 'kiowa' : 'apache';
    } else if (m.t === 'mission' && this.role === 'guest') this.mission = m;
    else if (m.t === 'bye') this.fail(`${this.mateName || 'THE OTHER PILOT'} LEFT`);
  }

  send(m: LobbyMsg | FlightMsg) {
    this.link?.send(m);
  }

  /** Take the Apache or the Kiowa; the other pilot is told. */
  setSeat(frame: FrameId) {
    this.seat = frame;
    this.send({ t: 'seat', frame });
  }

  /** Flight messages that came in since the last call. */
  takeFlight(): FlightMsg[] {
    return this.flightInbox.splice(0);
  }

  /** Once a second (a timer, not the frame loop): keep the link alive and notice when it dies. */
  private tick(dt: number) {
    if (this.state !== 'ready') return;
    this.quiet += dt;
    this.pingT -= dt;
    if (this.pingT <= 0) {
      this.pingT = PING_GAP;
      this.send({ t: 'ping' });
    }
    if (this.quiet > SILENCE) this.fail(`CONTACT LOST WITH ${this.mateName}`);
  }

  private fail(why: string) {
    if (this.state === 'closed') return;
    this.error = why;
    this.state = 'closed';
    if (this.timer) clearInterval(this.timer);
    this.room?.close();
    this.link?.close();
  }

  /** Leave the room. */
  close() {
    if (this.state === 'closed') return;
    this.send({ t: 'bye' });
    this.error = '';
    this.fail('');
  }
}
