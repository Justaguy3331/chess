import test from 'node:test';
import assert from 'node:assert/strict';
import { think } from '../js/ai.js';
import { Game, squareName, moveFrom, moveTo, movePromo } from '../js/chess.js';

const best = (startFen, level = 'hard', maxMs = 800) => {
  const { move } = think({ startFen, level, maxMs });
  return squareName(moveFrom(move)) + squareName(moveTo(move));
};

test('finds mate in one at every level', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    assert.equal(best('6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1', level), 'd1d8');
  }
});

test('finds a mate in two', () => {
  const g = new Game('7k/8/8/8/8/8/R7/1R5K w - - 0 1');
  for (let i = 0; i < 3; i += 1) {
    const { move } = think({
      startFen: g.startFen, moves: g.history.map((h) => h.code), level: 'hard', maxMs: 800,
    });
    g.move({ from: squareName(moveFrom(move)), to: squareName(moveTo(move)), promotion: movePromo(move) });
  }
  assert.equal(g.result?.reason, 'checkmate');
});

test('takes a hanging queen, and does not take a guarded pawn with one', () => {
  assert.equal(best('6k1/8/8/3q4/8/4N3/8/K7 w - - 0 1'), 'e3d5');
  assert.notEqual(best('6k1/8/2p5/3p4/8/8/8/K2Q4 w - - 0 1'), 'd1d5');
});

test('avoids stalemating a lost opponent', () => {
  assert.notEqual(best('7k/8/5K2/6Q1/8/8/8/8 w - - 0 1'), 'g5g6');
});

test('plays legal moves through a whole game', () => {
  const g = new Game();
  while (!g.result && g.history.length < 60) {
    const { move } = think({
      startFen: g.startFen, moves: g.history.map((h) => h.code), level: 'easy', maxMs: 40,
    });
    const request = { from: squareName(moveFrom(move)), to: squareName(moveTo(move)), promotion: movePromo(move) };
    assert.ok(g.move(request));
  }
});
