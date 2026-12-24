// Sounds, made here rather than loaded.
//
// A wooden piece set down on a wooden board is very short: a few resonances that are all but
// gone after three thousandths of a second, a faint trace of them for some more, and a soft
// low thud from the board. That dryness is what makes a move sound crisp. A capture is
// brighter, and has a second, softer contact when the piece comes to rest.

const STORE = 'chess.sound';

// Each resonance: frequency in Hz, seconds to fall to a third, loudness.
const MOVE = [
  [560, 0.0024, 0.8], [640, 0.0026, 1], [870, 0.0024, 0.9], [1100, 0.0016, 0.4],
  [585, 0.011, 0.1], [860, 0.009, 0.06], [1370, 0.009, 0.045],
  [76, 0.024, 0.06],
];
const TAKE = [
  [834, 0.003, 0.65], [1110, 0.003, 0.65], [1470, 0.0031, 0.8], [1920, 0.0034, 1],
  [2350, 0.0014, 0.2], [850, 0.012, 0.09], [1450, 0.01, 0.07], [82, 0.02, 0.05],
];
const REST = [[610, 0.0026, 0.6], [834, 0.0032, 1], [1105, 0.003, 0.8], [1460, 0.002, 0.4]];

/** Adds one contact of wood on wood to `out`, starting at `at` seconds. */
function knock(out, rate, modes, { at = 0, level = 1, click = 0 } = {}) {
  const start = Math.round(at * rate);
  for (let i = 0; start + i < out.length; i += 1) {
    const t = i / rate;
    let v = click * (Math.random() * 2 - 1) * Math.exp(-t / 0.0009);
    for (const [f, fade, loud] of modes) v += loud * Math.exp(-t / fade) * Math.sin(2 * Math.PI * f * t);
    out[start + i] += v * level * Math.min(1, t / 0.0011);
  }
}

/** Adds a tone whose pitch and loudness follow the functions given. */
function glide(out, rate, { at = 0, pitch, level, shape = Math.sin }) {
  const start = Math.round(at * rate);
  let phase = 0;
  for (let i = 0; start + i < out.length; i += 1) {
    const t = i / rate;
    phase += (2 * Math.PI * pitch(t)) / rate;
    out[start + i] += shape(phase) * level(t) * Math.min(1, t / 0.003);
  }
}

/** Adds noise with its high part taken off; a smaller `soft` is duller. */
function hiss(out, rate, { at = 0, soft, level }) {
  const start = Math.round(at * rate);
  let smooth = 0;
  for (let i = 0; start + i < out.length; i += 1) {
    const t = i / rate;
    smooth += soft * (Math.random() * 2 - 1 - smooth);
    out[start + i] += smooth * level(t) * Math.min(1, t / 0.003);
  }
}

const fades = (seconds, loud = 1) => (t) => loud * Math.exp(-t / seconds);
/** Rises to its peak at `peak` seconds, then falls away. */
const swells = (peak, fade, loud = 1) => (t) => loud * (t < peak ? (t / peak) ** 2 : Math.exp((peak - t) / fade));
const buzz = (phase) => Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase);

const note = (out, rate, { at = 0, pitch, level = 0.5, fade = 0.16 }) => {
  glide(out, rate, { at, pitch: () => pitch, level: fades(fade, level) });
  glide(out, rate, { at, pitch: () => pitch * 3.93, level: (t) => 0.28 * level * Math.exp(-t / fade - t / 0.03) });
};

// name: length in seconds, loudest point, what is in it
const RECIPES = {
  move: [0.11, 0.86, (out, rate) => knock(out, rate, MOVE)],
  capture: [0.14, 0.9, (out, rate) => {
    knock(out, rate, TAKE, { click: 0.4 });
    knock(out, rate, REST, { at: 0.034, level: 0.42 });
  }],

  // Galactic mode. Each starts with the piece touching the board, so that it still feels like a move.
  blast: [1.1, 0.85, (out, rate) => {
    knock(out, rate, TAKE, { level: 0.5 });
    glide(out, rate, { at: 0.12, pitch: (t) => 42 + 120 * Math.exp(-t / 0.06), level: fades(0.22) });
    hiss(out, rate, { at: 0.12, soft: 0.09, level: fades(0.16, 3.2) });
  }],
  laser: [0.34, 0.5, (out, rate) => {
    glide(out, rate, { pitch: (t) => 260 + 2300 * Math.exp(-t / 0.05), level: fades(0.075), shape: buzz });
    hiss(out, rate, { at: 0.03, soft: 0.5, level: fades(0.05, 0.5) });
  }],
  swallow: [0.75, 0.62, (out, rate) => {
    knock(out, rate, MOVE, { level: 0.6 });
    glide(out, rate, { at: 0.05, pitch: (t) => 34 + 300 * Math.exp(-t / 0.17), level: swells(0.22, 0.12) });
    hiss(out, rate, { at: 0.05, soft: 0.12, level: swells(0.24, 0.07, 1.6) });
  }],
  abduct: [0.7, 0.42, (out, rate) => {
    knock(out, rate, TAKE, { level: 0.9 });
    const wobble = (t) => 470 + 420 * t + 70 * Math.sin(2 * Math.PI * 11 * t);
    glide(out, rate, { at: 0.06, pitch: wobble, level: swells(0.1, 0.17) });
    glide(out, rate, { at: 0.06, pitch: (t) => 1.5 * wobble(t), level: swells(0.14, 0.13, 0.4) });
  }],
  warp: [0.42, 0.42, (out, rate) => {
    knock(out, rate, MOVE, { level: 1.2 });
    glide(out, rate, { at: 0.02, pitch: (t) => 210 + 2100 * t, level: swells(0.13, 0.05) });
    glide(out, rate, { at: 0.02, pitch: (t) => 980 - 1500 * t, level: swells(0.13, 0.05, 0.6) });
    knock(out, rate, MOVE, { at: 0.17, level: 1.2 });
  }],
  launch: [0.4, 0.62, (out, rate) => {
    knock(out, rate, TAKE, { click: 0.5 });
    glide(out, rate, { at: 0.07, pitch: (t) => 330 + 1500 * t, level: swells(0.05, 0.06, 0.5) });
    glide(out, rate, { at: 0.16, pitch: () => 880, level: fades(0.05, 0.4) });
  }],

  notify: [0.7, 0.34, (out, rate) => {
    note(out, rate, { pitch: 587.3 });
    note(out, rate, { at: 0.11, pitch: 880 });
  }],
  win: [1.5, 0.36, (out, rate) => {
    [523.3, 659.3, 784, 1046.5].forEach((pitch, i) => note(out, rate, { at: i * 0.11, pitch, fade: i === 3 ? 0.4 : 0.2 }));
  }],
  loss: [1.3, 0.34, (out, rate) => {
    [440, 349.2, 261.6].forEach((pitch, i) => note(out, rate, { at: i * 0.17, pitch, fade: i === 2 ? 0.36 : 0.22 }));
  }],
  draw: [0.95, 0.34, (out, rate) => {
    note(out, rate, { pitch: 523.3, fade: 0.2 });
    note(out, rate, { at: 0.13, pitch: 523.3, fade: 0.28 });
  }],
};
export const SOUNDS = Object.keys(RECIPES);

/** The samples of a sound, between -1 and 1. */
export function render(name, rate) {
  const [seconds, peak, make] = RECIPES[name];
  const out = new Float32Array(Math.round(seconds * rate));
  make(out, rate);
  const most = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const tail = Math.round(0.01 * rate);
  return out.map((v, i) => (v / most) * peak * Math.min(1, (out.length - 1 - i) / tail));
}

let context = null;
const buffers = {};
let on = true;
try {
  on = localStorage.getItem(STORE) !== 'off';
} catch { /* no storage, or not in a browser */ }

export const soundOn = () => on;
export function setSound(value) {
  on = value;
  try {
    localStorage.setItem(STORE, on ? 'on' : 'off');
  } catch { /* it just is not remembered */ }
}

/**
 * Browsers allow sound only after the page has been touched, so this runs on every touch. The
 * two sounds of an ordinary move are made right away, so that the first one is not late.
 */
export function wakeSound() {
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    if (context.state === 'suspended') context.resume();
    bufferOf('move');
    bufferOf('capture');
  } catch { /* no sound on this device */ }
}

function bufferOf(name) {
  if (!buffers[name]) {
    const samples = render(name, context.sampleRate);
    buffers[name] = context.createBuffer(1, samples.length, context.sampleRate);
    buffers[name].copyToChannel(samples, 0);
  }
  return buffers[name];
}

export function playSound(name) {
  if (!on || !context || context.state !== 'running') return;
  const source = context.createBufferSource();
  source.buffer = bufferOf(name);
  source.connect(context.destination);
  source.start();
}
