// Dev page (sounds.html): every weapon sound at a few ranges, and the cockpit mix with its
// engine, rotor, collective and speed on sliders, to check the synthesis by ear. A scrolling
// spectrogram and a level readout show what is playing.

import type { CombatSound } from '../sim/combat';
import type { Heli } from '../sim/flight';
import { Sound } from '../audio/sound';

const sound = new Sound();
const main = document.createElement('main');
document.body.appendChild(main);
main.innerHTML = '<h1>Forward Edge sounds</h1><p>Click any button to start audio. Headphones show the low end best.</p>';

const section = (title: string) => {
  const h = document.createElement('h2');
  h.textContent = title;
  main.appendChild(h);
  const div = document.createElement('div');
  main.appendChild(div);
  return div;
};
const button = (to: HTMLElement, text: string, act: () => void) => {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = () => {
    start();
    act();
  };
  to.appendChild(b);
};
const later = (s: number, f: () => void) => setTimeout(f, s * 1000);

// --- the cockpit mix: a stand-in craft the sliders drive
const craft = { eng: [0, 0], rotor: 0, coll: 0.5, vx: 0, vy: 0, vz: 0 };
let engineOn = false;
const sliders: Record<string, HTMLInputElement> = {};

let analyser: AnalyserNode | null = null;
function start() {
  sound.start();
  if (analyser) return;
  // the mix is private to Sound; a dev page may reach in to listen to it
  const inner = sound as unknown as { ctx: AudioContext; master: GainNode };
  analyser = inner.ctx.createAnalyser();
  analyser.fftSize = 2048;
  inner.master.connect(analyser);
  // for poking at from the console
  Object.assign(window, { sound, analyser });
  requestAnimationFrame(draw);
}

const weapons = section('Our weapons');
button(weapons, 'Chain gun: 20-round burst', () => {
  for (let i = 0; i < 20; i++) later(i * (60 / 625), () => sound.sfx('cannon', 0));
});
button(weapons, 'Chain gun: 5 rounds', () => {
  for (let i = 0; i < 5; i++) later(i * (60 / 625), () => sound.sfx('cannon', 0));
});
button(weapons, 'Hydra pair', () => sound.sfx('rocket', 0));
button(weapons, 'Hydra ripple (4 pairs)', () => {
  for (let i = 0; i < 4; i++) later(i * 0.25, () => sound.sfx('rocket', 0));
});
button(weapons, 'Hellfire', () => sound.sfx('hellfire', 0));
button(weapons, 'Sidewinder', () => sound.sfx('sidewinder', 0));
button(weapons, 'Turret slew', () => sound.whir(0.8));

const range = section('At range (metres)');
const at = (kind: CombatSound, d: number, label: string = kind) => button(range, `${label} ${d} m`, () => sound.sfx(kind, d));
for (const d of [80, 400, 1500]) at('explosion', d);
for (const d of [300, 1200]) at('impact', d);
for (const d of [600, 2500]) at('enemyGun', d, 'ZSU');
for (const d of [300, 1200]) at('mg', d, 'MG');
for (const d of [1000, 3000]) at('launch', d, 'SAM launch');
at('flyby', 4, 'near miss');
at('hit', 0, 'hit on us');
at('incoming', 100, 'shell incoming');

const warn = section('Warnings');
button(warn, 'Missile warning 3 s', () => {
  sound.warning(true);
  later(3, () => sound.warning(false));
});
button(warn, 'Laser warning 3 s (Hokum)', () => {
  sound.laser(true);
  later(3, () => sound.laser(false));
});

const eng = section('Cockpit');
const slider = (key: string, label: string, min: number, max: number, value: number, step = 0.01) => {
  const l = document.createElement('label');
  l.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${value}"><output></output>`;
  const input = l.querySelector('input')!;
  const out = l.querySelector('output')!;
  out.textContent = String(value);
  input.oninput = () => (out.textContent = input.value);
  sliders[key] = input;
  eng.appendChild(l);
};
const set = (key: string, v: number) => {
  sliders[key].value = String(v);
  sliders[key].dispatchEvent(new Event('input'));
};
let ramp: { from: Record<string, number>; to: Record<string, number>; t0: number; secs: number } | null = null;
const rampTo = (to: Record<string, number>, secs: number) => {
  const from: Record<string, number> = {};
  for (const k of Object.keys(to)) from[k] = Number(sliders[k].value);
  ramp = { from, to, t0: performance.now(), secs };
};
button(eng, 'Engine sound on/off', () => (engineOn = !engineOn));
button(eng, 'Start-up', () => {
  engineOn = true;
  set('eng', 0);
  set('rotor', 0);
  rampTo({ eng: 1, rotor: 1 }, 25);
});
button(eng, 'Hover', () => {
  engineOn = true;
  rampTo({ eng: 1, rotor: 1, coll: 0.6, speed: 0, sink: 0 }, 2);
});
button(eng, 'Cruise 120 kt', () => {
  engineOn = true;
  rampTo({ eng: 1, rotor: 1, coll: 0.55, speed: 120, sink: 0 }, 4);
});
button(eng, 'Hard climb', () => {
  engineOn = true;
  rampTo({ eng: 1, rotor: 0.98, coll: 1, speed: 60, sink: 0 }, 2);
});
button(eng, 'Fast descent', () => {
  engineOn = true;
  rampTo({ eng: 0.8, rotor: 1.03, coll: 0.15, speed: 90, sink: 1200 }, 3);
});
button(eng, 'Shutdown', () => rampTo({ eng: 0, rotor: 0 }, 30));
slider('eng', 'Engine spool', 0, 1, 0);
slider('rotor', 'Rotor rpm', 0, 1.1, 0);
slider('coll', 'Collective', 0, 1, 0.5);
slider('speed', 'Airspeed (kt)', 0, 180, 0, 1);
slider('sink', 'Descent (fpm)', 0, 2000, 0, 10);

const level = document.createElement('div');
level.id = 'level';
main.appendChild(level);
const canvas = document.createElement('canvas');
canvas.width = 720;
canvas.height = 180;
main.appendChild(canvas);
const g = canvas.getContext('2d')!;

function tick() {
  if (ramp) {
    const k = Math.min(1, (performance.now() - ramp.t0) / 1000 / ramp.secs);
    for (const key of Object.keys(ramp.to)) set(key, +(ramp.from[key] + (ramp.to[key] - ramp.from[key]) * k).toFixed(3));
    if (k >= 1) ramp = null;
  }
  const v = (k: string) => Number(sliders[k].value);
  craft.eng = [v('eng'), v('eng')];
  craft.rotor = v('rotor');
  craft.coll = v('coll');
  craft.vx = v('speed') * 0.514444;
  craft.vy = -v('sink') * 0.00508;
  sound.update(engineOn ? (craft as unknown as Heli) : null);
}
setInterval(tick, 50);

// scrolling spectrogram, 0 to 8 kHz, low at the bottom
const freq = new Uint8Array(1024);
const wave = new Float32Array(2048);
function draw() {
  const a = analyser!;
  a.getByteFrequencyData(freq);
  a.getFloatTimeDomainData(wave);
  g.drawImage(canvas, -2, 0);
  const binHz = a.context.sampleRate / a.fftSize;
  const top = Math.floor(8000 / binHz);
  for (let y = 0; y < canvas.height; y++) {
    const bin = Math.floor((1 - y / canvas.height) * top);
    const m = freq[bin];
    g.fillStyle = `rgb(${m},${Math.max(0, m - 60)},${Math.max(0, 255 - m * 2) * (m > 10 ? 1 : 0)})`;
    g.fillRect(canvas.width - 2, y, 2, 1);
  }
  let sq = 0;
  let peak = 0;
  for (const x of wave) {
    sq += x * x;
    peak = Math.max(peak, Math.abs(x));
  }
  level.textContent = `level ${(20 * Math.log10(Math.sqrt(sq / wave.length) + 1e-6)).toFixed(1)} dB RMS, peak ${peak.toFixed(2)}`;
  requestAnimationFrame(draw);
}
