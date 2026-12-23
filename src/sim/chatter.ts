// Radio chatter: game events in, radio lines out. The front-seat gunner calls kills, Hinds,
// fuel and empty racks; a ground unit asks for help with the secondary objective. Each event
// has a few wordings picked at random (never the same one twice running), a cooldown, and a
// priority; one line waits while the radio is busy and the most important waiting line goes
// out first, so the radio never floods.
//
// The ground team's and the scout's own calls stay in team.ts and scout.ts.
//
// Pure: no three.js, no DOM.

export type ChatEvent =
  | { kind: 'kill'; name: string }
  | { kind: 'friendlyKill'; name: string }
  | { kind: 'wingKill'; callsign: string; name: string }
  | { kind: 'hind'; clock: number; km: number; name?: string }
  | { kind: 'bingo' }
  | { kind: 'fuelCritical' }
  | { kind: 'winchester'; weapon: string }
  | { kind: 'help'; callsign: string; task: string; grid: string }
  | { kind: 'objectivesDone' };

type Kind = ChatEvent['kind'];

/** Seconds before the same kind of call again, and how much it matters. */
const RULES: Record<Kind, { cooldown: number; priority: number }> = {
  kill: { cooldown: 6, priority: 1 },
  friendlyKill: { cooldown: 0, priority: 3 },
  wingKill: { cooldown: 6, priority: 1 },
  hind: { cooldown: 20, priority: 3 },
  bingo: { cooldown: 9999, priority: 2 },
  fuelCritical: { cooldown: 9999, priority: 3 },
  winchester: { cooldown: 5, priority: 2 },
  help: { cooldown: 9999, priority: 1 },
  objectivesDone: { cooldown: 9999, priority: 2 },
};

/** Least gap after any radio message before chatter talks, seconds. */
export const CHAT_GAP = 2.5;
/** A waiting line goes stale after this. */
const STALE = 8;

export interface ChatState {
  /** Last time each kind went out. */
  last: Partial<Record<Kind, number>>;
  /** Last wording used for each kind. */
  lastLine: Partial<Record<Kind, string>>;
  waiting: { kind: Kind; line: string; at: number } | null;
  rand: () => number;
}

export function createChat(rand: () => number): ChatState {
  return { last: {}, lastLine: {}, waiting: null, rand };
}

/** The wordings for an event. */
export function wordings(ev: ChatEvent): string[] {
  switch (ev.kind) {
    case 'kill':
      return [`GUNNER: SPLASH ONE ${ev.name}`, `GUNNER: ${ev.name} DESTROYED`, `GUNNER: GOOD HIT. ${ev.name} BURNING`, 'GUNNER: TARGET DOWN', `GUNNER: SCRATCH ONE ${ev.name}`];
    case 'friendlyKill':
      return [`GUNNER: CEASE FIRE! THAT WAS OUR ${ev.name}`, `GUNNER: CHECK FIRE! FRIENDLY ${ev.name} HIT`];
    case 'wingKill':
      return [`${ev.callsign}: SPLASH ONE ${ev.name}`, `${ev.callsign}: ${ev.name} DESTROYED`, `${ev.callsign}: GOOD HIT ON ${ev.name}`];
    case 'hind':
      return [`GUNNER: ${ev.name ?? 'HIND'}, ${ev.clock} O'CLOCK, ${ev.km.toFixed(1)} KM`, `GUNNER: ${ev.name ?? 'HIND'} AT ${ev.clock} O'CLOCK. ${ev.km.toFixed(1)} KM`, `GUNNER: HELICOPTER, ${ev.clock} O'CLOCK, ${ev.km.toFixed(1)} KM. IT'S A ${ev.name ?? 'HIND'}`];
    case 'bingo':
      return ['GUNNER: BINGO FUEL. TIME TO HEAD HOME', 'GUNNER: QUARTER TANKS. WE NEED TO START BACK'];
    case 'fuelCritical':
      return ['GUNNER: FUEL CRITICAL. PUT HER DOWN SOON', 'GUNNER: FUEL LOW LIGHT. FIND A PAD NOW'];
    case 'winchester':
      return [`GUNNER: WINCHESTER ${ev.weapon}`, `GUNNER: OUT OF ${ev.weapon}`];
    case 'help':
      return [`${ev.callsign}: ${ev.task} AT ${ev.grid} STILL HOLDING US UP. CAN YOU HIT THEM?`, `${ev.callsign}: WE NEED THAT ${ev.task.replace(/^\w+ /, '')} AT ${ev.grid} GONE. ANY HELP?`];
    case 'objectivesDone':
      return ['GUNNER: THAT DOES IT. LET\'S GO HOME', 'GUNNER: BOTH TARGETS DONE. TAKE US HOME'];
  }
}

/** A wording at random, not the one used last time for this kind. */
function pick(s: ChatState, ev: ChatEvent): string {
  const all = wordings(ev);
  const fresh = all.length > 1 ? all.filter((l) => l !== s.lastLine[ev.kind]) : all;
  return fresh[Math.floor(s.rand() * fresh.length) % fresh.length];
}

/**
 * An event happened. Returns the line to put on the radio now, or null when it waits for the
 * radio to be free (or is dropped: cooling down, or something more important is waiting).
 * `radioAt` is when the radio last carried any message.
 */
export function chat(s: ChatState, now: number, radioAt: number, ev: ChatEvent): string | null {
  const rule = RULES[ev.kind];
  const last = s.last[ev.kind];
  if (last !== undefined && now - last < rule.cooldown) return null;
  const line = pick(s, ev);
  if (now - radioAt < CHAT_GAP) {
    const w = s.waiting;
    if (!w || now - w.at > STALE || RULES[w.kind].priority <= rule.priority) s.waiting = { kind: ev.kind, line, at: now };
    return null;
  }
  return sent(s, ev.kind, line, now);
}

/** Once a step: the waiting line, if the radio is free and the line is not stale. */
export function flush(s: ChatState, now: number, radioAt: number): string | null {
  const w = s.waiting;
  if (!w) return null;
  if (now - w.at > STALE) {
    s.waiting = null;
    return null;
  }
  if (now - radioAt < CHAT_GAP) return null;
  s.waiting = null;
  return sent(s, w.kind, w.line, now);
}

function sent(s: ChatState, kind: Kind, line: string, now: number): string {
  s.last[kind] = now;
  s.lastLine[kind] = line;
  return line;
}
