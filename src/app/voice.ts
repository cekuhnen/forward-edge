// Spoken radio (an option, off by default): the browser's own speech reads each radio message.
// It cannot go through our radio filter and the voices differ from one computer to the next,
// so it is an extra. Messages that pile up are dropped rather than read late.

/** How a radio line is read aloud: callsigns and grids said the way a radio operator would. */
export function spokenForm(msg: string): string {
  return msg
    .replace(/(\d\d)-(\d\d)/g, '$1 $2') // grid 06-03
    .replace(/(\d)\.(\d) KM/g, '$1 point $2 kilometres')
    .replace(/\bFT\b/g, 'feet')
    .replace(/\bKT\b/g, 'knots')
    .replace(/:\s*/g, ', ')
    .toLowerCase();
}

let lastVoice: SpeechSynthesisVoice | null | undefined;

function pickVoice(): SpeechSynthesisVoice | null {
  if (lastVoice !== undefined) return lastVoice;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null; // not loaded yet: try again next time
  lastVoice = voices.find((v) => /^en[-_]US/i.test(v.lang)) ?? voices.find((v) => /^en/i.test(v.lang)) ?? null;
  return lastVoice;
}

/** Read a radio message aloud. */
export function speak(msg: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  // more than one waiting: the radio has moved on, say the latest
  if (synth.pending) synth.cancel();
  const u = new SpeechSynthesisUtterance(spokenForm(msg));
  const v = pickVoice();
  if (v) u.voice = v;
  u.rate = 1.15;
  u.pitch = 0.9;
  synth.speak(u);
}

/** Stop talking (leaving the flight). */
export function hush() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
}

/** Whether this browser can speak at all. */
export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}
