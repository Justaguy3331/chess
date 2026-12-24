import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, Position, perft, WHITE, BLACK, QUEEN, ROOK, BISHOP, KNIGHT } from '../js/chess.js';

const PROMO = { q: QUEEN, r: ROOK, b: BISHOP, n: KNIGHT };

/** Plays moves written as "e2e4 e7e5 a7a8q", failing on any illegal one. */
function play(game, text) {
  for (const w of text.trim().split(/\s+/)) {
    const done = game.move({ from: w.slice(0, 2), to: w.slice(2, 4), promotion: PROMO[w[4]] ?? 0 });
    assert.ok(done, `${w} should be legal in ${game.fen()}`);
  }
  return game;
}
const can = (game, from, to) => game.legalMoves(from).some((m) => m.to === to);
const sans = (game) => game.history.map((h) => h.san);

// ---- Move generation: published node counts -------------------------------

const PERFT = [
  ['start', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281]],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['pins and en passant', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238, 674624]],
  ['promotions', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333]],
  ['castling through check', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ['quiet middlegame', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890]],
];
for (const [name, fen, counts] of PERFT) {
  test(`move generator: ${name}`, () => {
    const pos = new Position(fen);
    counts.forEach((n, i) => assert.equal(perft(pos, i + 1), n, `depth ${i + 1}`));
    assert.equal(pos.fen(), fen, 'make/unmake restores the position');
  });
}

test('the incremental hash matches a fresh one', () => {
  const pos = new Position(PERFT[1][1]);
  const walk = (depth) => {
    const { h1, h2 } = pos;
    pos.rehash();
    assert.deepEqual([pos.h1, pos.h2], [h1, h2]);
    if (!depth) return;
    for (const m of pos.pseudoMoves()) {
      if (pos.make(m)) walk(depth - 1);
      pos.unmake();
    }
  };
  walk(2);
});

// ---- Check, checkmate, stalemate ------------------------------------------

test('checkmate ends the game', () => {
  const g = play(new Game(), 'f2f3 e7e5 g2g4 d8h4');
  assert.deepEqual(g.result, { winner: BLACK, reason: 'checkmate' });
  assert.equal(sans(g).at(-1), 'Qh4#');
  assert.equal(g.legalMoves().length, 0);
});

test('a pinned piece may not expose its king', () => {
  const g = new Game('4r2k/8/8/8/8/8/4N3/4K3 w - - 0 1');
  assert.equal(g.legalMoves('e2').length, 0);
});

test('stalemate is a draw', () => {
  const g = play(new Game('7k/8/5K2/6Q1/8/8/8/8 w - - 0 1'), 'g5g6');
  assert.deepEqual(g.result, { winner: null, reason: 'stalemate' });
});

// ---- Castling -------------------------------------------------------------

const ROOKS = 'r3k2r/8/8/8/8/8/8/R3K2R';

test('castling both ways moves the rook too', () => {
  const g = play(new Game(`${ROOKS} w KQkq - 0 1`), 'e1g1 e8c8');
  assert.equal(g.fen().split(' ')[0], '2kr3r/8/8/8/8/8/8/R4RK1');
  assert.deepEqual(sans(g), ['O-O', 'O-O-O']);
});

test('no castling after the king or that rook has moved, even if it returns', () => {
  let g = play(new Game(`${ROOKS} w KQkq - 0 1`), 'h1g1 a8b8 g1h1 b8a8');
  assert.ok(!can(g, 'e1', 'g1') && can(g, 'e1', 'c1'));
  g = play(g, 'a1b1');
  assert.ok(can(g, 'e8', 'g8') && !can(g, 'e8', 'c8'));
  g = play(new Game(`${ROOKS} w KQkq - 0 1`), 'e1e2 e8e7 e2e1 e7e8');
  assert.ok(!can(g, 'e1', 'g1') && !can(g, 'e1', 'c1'));
});

test('no castling with a rook that was captured', () => {
  const g = play(new Game('r3k2r/8/8/3B4/8/8/8/4K3 w kq - 0 1'), 'd5a8');
  assert.ok(!can(g, 'e8', 'c8'));
  assert.equal(g.pos.rights(), 'k');
});

test('no castling out of, through, or into check, or over pieces', () => {
  const both = (fen) => {
    const g = new Game(fen);
    return [can(g, 'e1', 'g1'), can(g, 'e1', 'c1')];
  };
  assert.deepEqual(both('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), [false, false], 'out of check');
  assert.deepEqual(both('5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), [false, true], 'through f1');
  assert.deepEqual(both('6r1/2k5/8/8/8/8/8/R3K2R w KQ - 0 1'), [false, true], 'into g1');
  assert.deepEqual(both('3r4/2k5/8/8/8/8/8/R3K2R w KQ - 0 1'), [true, false], 'through d1');
  assert.deepEqual(both('4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1'), [false, false], 'pieces between');
});

test('castling is fine when only the rook or b1 is attacked', () => {
  const g = new Game('1r5r/2k5/8/8/8/8/8/R3K2R w KQ - 0 1');
  assert.ok(can(g, 'e1', 'g1') && can(g, 'e1', 'c1'));
});

// ---- En passant -----------------------------------------------------------

test('en passant removes the passed pawn', () => {
  const g = play(new Game(), 'e2e4 a7a6 e4e5 d7d5');
  assert.ok(g.legalMoves('e5').some((m) => m.to === 'd6' && m.enPassant));
  play(g, 'e5d6');
  assert.equal(sans(g).at(-1), 'exd6');
  assert.equal(g.fen().split(' ')[0], 'rnbqkbnr/1pp1pppp/p2P4/8/8/8/PPPP1PPP/RNBQKBNR');
});

test('en passant is only possible on the very next move', () => {
  const g = play(new Game(), 'e2e4 a7a6 e4e5 d7d5 h2h3 h7h6');
  assert.ok(!can(g, 'e5', 'd6'));
});

test('a single step does not allow en passant', () => {
  const g = play(new Game(), 'e2e4 d7d6 e4e5 a7a6 h2h3 d6d5');
  assert.ok(!can(g, 'e5', 'd6'));
});

test('no en passant when it would uncover a check along the row', () => {
  const g = play(new Game('8/2p5/8/KP5r/8/8/8/7k b - - 0 1'), 'c7c5');
  assert.ok(!can(g, 'b5', 'c6'));
});

test('en passant can be the only way out of check', () => {
  const g = play(new Game('8/3p4/8/4P3/2K5/8/8/7k b - - 0 1'), 'd7d5');
  assert.ok(g.pos.inCheck() && can(g, 'e5', 'd6'));
});

// ---- Promotion ------------------------------------------------------------

test('a pawn must promote, to any of four pieces', () => {
  const g = new Game('1n5k/P7/8/8/8/8/8/K7 w - - 0 1');
  const to = (sq) => g.legalMoves('a7').filter((m) => m.to === sq).map((m) => m.promotion);
  assert.deepEqual(to('a8'), [QUEEN, ROOK, BISHOP, KNIGHT]);
  assert.deepEqual(to('b8'), [QUEEN, ROOK, BISHOP, KNIGHT]);
  assert.equal(g.move({ from: 'a7', to: 'a8' }), null, 'must name a piece');
  play(g, 'a7b8n');
  assert.equal(sans(g)[0], 'axb8=N');
});

// ---- Repetition -----------------------------------------------------------

const SHUFFLE = 'g1f3 g8f6 f3g1 f6g8 ';

test('threefold repetition is claimed, not automatic', () => {
  const g = play(new Game(), SHUFFLE.repeat(2));
  assert.equal(g.repetitions(), 3);
  assert.equal(g.result, null);
  assert.equal(g.claims()[0].reason, 'threefold');
  assert.ok(g.claimDraw());
  assert.deepEqual(g.result, { winner: null, reason: 'threefold' });
});

test('threefold can be claimed by naming the move that completes it', () => {
  const g = play(new Game(), SHUFFLE + 'g1f3 g8f6 f3g1');
  const claims = g.claims();
  assert.deepEqual(claims.map((c) => [c.reason, c.move.san]), [['threefold', 'Ng8']]);
  assert.ok(g.claimDraw());
});

test('no claim after two occurrences', () => {
  const g = play(new Game(), SHUFFLE);
  assert.equal(g.claims().length, 0);
  assert.equal(g.claimDraw(), false);
});

test('fivefold repetition ends the game', () => {
  const g = play(new Game(), SHUFFLE.repeat(4));
  assert.deepEqual(g.result, { winner: null, reason: 'fivefold' });
});

test('losing castling rights makes a different position', () => {
  const g = play(new Game(`${ROOKS} w KQkq - 0 1`), 'h1g1 h8g8 g1h1 g8h8 h1g1 h8g8 g1h1 g8h8');
  assert.equal(g.repetitions(), 2);
});

test('an en passant right makes a different position, if it is real', () => {
  const back = ' g8f6 g1f3 f6g8 f3g1'.repeat(2);
  let g = play(new Game(), `e2e4${back}`);
  assert.equal(g.repetitions(), 3, 'no pawn could capture');
  g = play(new Game('rnbqkbnr/ppp1pppp/8/8/3p4/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), `e2e4${back}`);
  assert.equal(g.repetitions(), 2, 'the first time, dxe3 was possible');
});

// ---- 50 and 75 moves ------------------------------------------------------

test('the 50-move rule is claimed after 50 moves each', () => {
  const g = play(new Game('7k/8/8/8/8/8/R7/K7 w - - 98 80'), 'a2b2');
  assert.equal(g.pos.half, 99);
  assert.ok(g.claims().every((c) => c.reason === 'fifty-move' && c.move), 'by naming a move');
  play(g, 'h8g8');
  assert.equal(g.result, null);
  assert.deepEqual(g.claims(), [{ reason: 'fifty-move', move: null }]);
  assert.ok(g.claimDraw());
  assert.deepEqual(g.result, { winner: null, reason: 'fifty-move' });
});

test('captures and pawn moves reset the count', () => {
  assert.equal(play(new Game('7k/8/8/8/8/8/RP6/K7 w - - 99 80'), 'b2b3').pos.half, 0);
  assert.equal(play(new Game('7k/8/8/8/8/n7/RP6/K7 w - - 99 80'), 'a2a3').pos.half, 0);
});

test('the 75-move rule ends the game', () => {
  const g = play(new Game('7k/8/8/8/8/8/R7/K7 w - - 149 100'), 'a2b2');
  assert.deepEqual(g.result, { winner: null, reason: 'seventy-five-move' });
});

test('checkmate on the 75th move still wins', () => {
  const g = play(new Game('7k/8/6K1/8/8/8/R7/8 w - - 149 100'), 'a2a8');
  assert.deepEqual(g.result, { winner: WHITE, reason: 'checkmate' });
});

// ---- Dead positions -------------------------------------------------------

test('insufficient material', () => {
  const dead = (placement) => new Game(`${placement} w - - 0 1`).result?.reason === 'insufficient-material';
  assert.ok(dead('7k/8/8/8/8/8/8/K7'), 'K v K');
  assert.ok(dead('7k/8/8/8/8/8/8/KB6'), 'KB v K');
  assert.ok(dead('7k/8/8/8/8/8/8/KN6'), 'KN v K');
  assert.ok(dead('6bk/8/8/8/8/8/8/KB6'), 'same-shade bishops');
  assert.ok(!dead('5b1k/8/8/8/8/8/8/KB6'), 'opposite-shade bishops');
  assert.ok(!dead('7k/8/8/8/8/8/8/KNN5'), 'two knights');
  assert.ok(!dead('6nk/8/8/8/8/8/8/KN6'), 'KN v KN');
  assert.ok(!dead('7k/8/8/8/8/8/P7/K7'), 'pawn');
});

test('a capture that leaves bare kings ends the game', () => {
  const g = play(new Game('7k/8/8/8/8/8/r7/K7 w - - 0 1'), 'a1a2');
  assert.deepEqual(g.result, { winner: null, reason: 'insufficient-material' });
});

test('a completely locked pawn wall is a dead position', () => {
  const wall = '4k3/8/8/p1p1p1p1/P1P1P1P1/8/8/4K3 w - - 0 1';
  const holed = '4k3/8/8/p1p1p3/P1P1P3/8/8/4K3 w - - 0 1';
  assert.equal(new Game(holed).result, null, 'the king can walk round');
  assert.equal(new Game(wall).result?.reason, 'locked-position', 'every gap is guarded');
  const sealed = '4k3/8/1p1p1p1p/pPpPpPpP/P1P1P1P1/8/8/4K3 w - - 0 1';
  assert.equal(new Game(sealed).result?.reason, 'locked-position');
});

// ---- Ending by the players ------------------------------------------------

test('resignation and time lose, unless the opponent cannot mate', () => {
  let g = new Game();
  g.resign(WHITE);
  assert.deepEqual(g.result, { winner: BLACK, reason: 'resignation' });
  g = new Game();
  g.timeout(BLACK);
  assert.deepEqual(g.result, { winner: WHITE, reason: 'timeout' });
  g = new Game('7k/8/8/8/8/8/R7/K7 w - - 0 1');
  g.timeout(WHITE);
  assert.deepEqual(g.result, { winner: null, reason: 'timeout-no-mate' });
  g = new Game('6nk/8/8/8/8/8/R7/K7 w - - 0 1');
  g.timeout(WHITE);
  assert.equal(g.result.winner, BLACK, 'a knight can mate with a rook in the way');
});

test('a draw by agreement needs a move from each side', () => {
  const g = play(new Game(), 'e2e4');
  assert.equal(g.agreeDraw(), false);
  play(g, 'e7e5');
  assert.ok(g.agreeDraw());
  assert.equal(g.move({ from: 'g1', to: 'f3' }), null, 'the game is over');
});

// ---- Notation, undo, set-up -----------------------------------------------

test('notation tells apart pieces that reach the same square', () => {
  const san = (fen, mv) => sans(play(new Game(fen), mv))[0];
  assert.equal(san('3k4/8/8/8/8/8/8/RK5R w - - 0 1', 'h1g1'), 'Rg1');
  assert.equal(san('7k/8/8/8/8/5N2/8/KN6 w - - 0 1', 'b1d2'), 'Nbd2');
  assert.equal(san('7k/R7/8/8/8/8/8/RK6 w - - 0 1', 'a1a4'), 'R1a4');
  assert.equal(san('6k1/8/8/8/Q6Q/8/K7/7Q w - - 0 1', 'h4e4'), 'Qh4e4');
});

test('a full game exports to PGN', () => {
  const g = play(new Game(), 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6 h5f7');
  const pgn = g.pgn({ white: 'A', black: 'B', date: new Date(2026, 0, 2) });
  assert.match(pgn, /\[Date "2026.01.02"\]/);
  assert.match(pgn, /1\. e4 e5 2\. Bc4 Nc6 3\. Qh5 Nf6 4\. Qxf7# \{Checkmate\} 1-0/);
});

test('undo restores everything, including a finished game', () => {
  const g = play(new Game(), 'e2e4 a7a6 e4e5 d7d5');
  const before = g.fen();
  play(g, 'e5d6');
  g.undo();
  assert.equal(g.fen(), before);
  assert.ok(can(g, 'e5', 'd6'));
  const mate = play(new Game(), 'f2f3 e7e5 g2g4 d8h4');
  mate.undo();
  assert.equal(mate.result, null);
});

test('impossible set-ups are refused with a reason', () => {
  assert.throws(() => new Game('8/8/8/8/8/8/8/K7 w - - 0 1'), /exactly one king/);
  assert.throws(() => new Game('7k/8/8/8/8/8/8/K6P w - - 0 1'), /Pawns cannot stand/);
  assert.throws(() => new Game('7k/8/8/8/8/8/8/K6R w - - 0 1'), /king in check/);
  assert.throws(() => new Game('hello'), /8 rows/);
});
