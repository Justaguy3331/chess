// Sounds, made here rather than loaded: a wooden piece set down on a wooden board.
//
// A knock on wood is a few resonances that die away within a few hundredths of a second,
// plus the tiny click of the contact itself. The low ones give the weight, the high ones
// the snap.

const STORE = 'chess.sound';

// frequency in Hz, time in seconds to fall to a third, loudness
const WOOD = [
  [196, 0.03, 0.62],
  [410, 0.022, 0.9],
  [790, 0.014, 0.8],
  [1420, 0.008, 0.55],
  [2600, 0.0045, 0.32],
];

/** Adds one knock to `out`, starting at `at` seconds. */
function knock(out, rate, { at = 0, pitch = 1, level = 1, click = 0.45 }) {
  const start = Math.round(at * rate);
  let smooth = 0;
  for (let i = 0; start + i < out.length; i += 1) {
    const t = i / rate;
    const attack = Math.min(1, t / 0.0006);
    let v = 0;
    for (const [f, fade, loud] of WOOD) v += loud * Math.exp(-t / fade) * Math.sin(2 * Math.PI * f * pitch * t);
    smooth += 0.45 * (Math.random() * 2 - 1 - smooth);
    v += click * smooth * Math.exp(-t / 0.0022) * 3;
    out[start + i] += v * level * attack;
  }
}

/** Adds a soft bell-like note. */
function note(out, rate, { at = 0, pitch, level = 0.5, fade = 0.16 }) {
  const start = Math.round(at * rate);
  for (let i = 0; start + i < out.length; i += 1) {
    const t = i / rate;
    const wave = Math.sin(2 * Math.PI * pitch * t)
      + 0.28 * Math.sin(2 * Math.PI * pitch * 3.93 * t) * Math.exp(-t / 0.03);
    out[start + i] += wave * level * Math.exp(-t / fade) * Math.min(1, t / 0.003);
  }
}

/** Adds a deep boom: a falling tone under a rumble of noise. */
function boom(out, rate, { at = 0, level = 1 }) {
  const start = Math.round(at * rate);
  let phase = 0;
  let smooth = 0;
  for (let i = 0; start + i < out.length; i += 1) {
    const t = i / rate;
    phase += (2 * Math.PI * (42 + 120 * Math.exp(-t / 0.06))) / rate;
    smooth += 0.09 * (Math.random() * 2 - 1 - smooth);
    const v = Math.sin(phase) * Math.exp(-t / 0.22) + smooth * 3.2 * Math.exp(-t / 0.16);
    out[start + i] += v * level * Math.min(1, t / 0.003);
  }
}

const RECIPES = {
  move: [0.2, 0.62, (out, rate) => knock(out, rate, {})],
  // A capture is two contacts: the sharp one of the taken piece, then the landing.
  capture: [0.24, 0.72, (out, rate) => {
    knock(out, rate, { pitch: 1.55, level: 0.72, click: 0.55 });
    knock(out, rate, { at: 0.038, pitch: 1.06, level: 1, click: 0.35 });
  }],
  // The Supernova lands, and what stands around it blows up.
  blast: [1.1, 0.85, (out, rate) => {
    knock(out, rate, { level: 0.6 });
    boom(out, rate, { at: 0.14 });
  }],
  notify: [0.7, 0.34, (out, rate) => {
    note(out, rate, { pitch: 587.3 });
    note(out, rate, { at: 0.11, pitch: 880 });
  }],
  end: [0.95, 0.34, (out, rate) => {
    note(out, rate, { pitch: 523.3, fade: 0.2 });
    note(out, rate, { at: 0.13, pitch: 392, fade: 0.28 });
  }],
};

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

/** Browsers allow sound only after the page has been touched, so this runs on every touch. */
export function wakeSound() {
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    if (context.state === 'suspended') context.resume();
  } catch { /* no sound on this device */ }
}

export function playSound(name) {
  if (!on || !context || context.state !== 'running') return;
  if (!buffers[name]) {
    const samples = render(name, context.sampleRate);
    buffers[name] = context.createBuffer(1, samples.length, context.sampleRate);
    buffers[name].copyToChannel(samples, 0);
  }
  const source = context.createBufferSource();
  source.buffer = buffers[name];
  // No two knocks are quite alike.
  if (name === 'move' || name === 'capture') source.playbackRate.value = 0.97 + Math.random() * 0.06;
  source.connect(context.destination);
  source.start();
}
