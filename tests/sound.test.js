import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, render } from '../js/sound.js';

const RATE = 48000;

test('every sound can be computed, is loud enough, never clips and ends in silence', () => {
  for (const name of SOUNDS) {
    const samples = render(name, RATE);
    const peak = samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    assert.ok(samples.every(Number.isFinite), name);
    assert.ok(peak > 0.2 && peak < 1, `${name}: ${peak}`);
    const tail = samples.slice(-48).reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    assert.ok(tail < 0.05, `${name} breaks off at ${tail}`);
  }
});

test('a move is a short knock, over before the next one', () => {
  for (const name of ['move', 'capture']) assert.ok(render(name, RATE).length < 0.2 * RATE, name);
});
