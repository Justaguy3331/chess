import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, Position, GALACTIC_FEN, START_FEN, STARTS, SUPERNOVA, QUEEN, KING, WHITE, BLACK, perft, squareIndex, squareName } from '../js/chess.js';
import { think } from '../js/ai.js';
import { RULES } from '../js/rules.js';
import { merge, moveCode, newOnline, parseMove, snapshot } from '../js/online.js';

const play = (game, text) => {
  for (const code of text.split(' ')) assert.ok(game.move(parseMove(code)), `${code} should be legal in ${game.fen()}`);
  return game;
};
const goes = (game, from) => game.legalMoves(from).map((m) => m.to).sort().join(' ');

// ---- A second, deliberately simple set of rules to compare with -------------
// It shares no code with the engine: a map from "file,rank" to letters, and moves that build
// a whole new position each time.

const FILES = 'abcdefghij';
const LINES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const SLANTS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const JUMPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const AROUND = [...LINES, ...SLANTS];
const SLIDES = { r: LINES, b: SLANTS, q: AROUND, s: AROUND };

function read(fen) {
  const [rows, turn, rights, ep] = fen.split(' ');
  const at = {};
  let width = 0;
  rows.split('/').forEach((row, i) => {
    let x = 0;
    for (const t of row.match(/10|\d|[a-z]/gi)) {
      if (/\d/.test(t)) x += Number(t);
      else at[`${x++},${7 - i}`] = t;
    }
    width = x;
  });
  return { at, turn, rights, ep: ep === '-' ? null : `${FILES.indexOf(ep[0])},${ep[1] - 1}`, width };
}
const sideOf = (c) => (c === c.toUpperCase() ? 'w' : 'b');
const square = (key) => FILES[key.split(',')[0]] + (Number(key.split(',')[1]) + 1);

function reach(p, key, attacksOnly) {
  const [x, y] = key.split(',').map(Number);
  const c = p.at[key];
  const kind = c.toLowerCase();
  const inside = (a, b) => a >= 0 && a < p.width && b >= 0 && b < 8;
  const out = [];
  const tryOne = (a, b) => {
    if (inside(a, b) && (!p.at[`${a},${b}`] || sideOf(p.at[`${a},${b}`]) !== sideOf(c))) out.push(`${a},${b}`);
  };
  if (kind === 'p') {
    const up = sideOf(c) === 'w' ? 1 : -1;
    for (const dx of [-1, 1]) {
      const t = `${x + dx},${y + up}`;
      if (inside(x + dx, y + up) && (attacksOnly || t === p.ep || (p.at[t] && sideOf(p.at[t]) !== sideOf(c)))) out.push(t);
    }
    if (!attacksOnly && !p.at[`${x},${y + up}`]) {
      out.push(`${x},${y + up}`);
      if (y === (up === 1 ? 1 : 6) && !p.at[`${x},${y + 2 * up}`]) out.push(`${x},${y + 2 * up}`);
    }
  }
  if (kind === 'n' || kind === 's') for (const [dx, dy] of JUMPS) tryOne(x + dx, y + dy);
  if (kind === 'k') for (const [dx, dy] of AROUND) tryOne(x + dx, y + dy);
  for (const [dx, dy] of SLIDES[kind] ?? []) {
    for (let n = 1; inside(x + n * dx, y + n * dy); n += 1) {
      tryOne(x + n * dx, y + n * dy);
      if (p.at[`${x + n * dx},${y + n * dy}`]) break;
    }
  }
  return out;
}
const hit = (p, key, by) => Object.keys(p.at).some((k) => sideOf(p.at[k]) === by && reach(p, k, true).includes(key));
const kingOf = (p, side) => Object.keys(p.at).find((k) => p.at[k] === (side === 'w' ? 'K' : 'k'));
const other = (side) => (side === 'w' ? 'b' : 'w');

function after(p, from, to, promo) {
  const at = { ...p.at };
  const c = at[from];
  const [fx, fy] = from.split(',').map(Number);
  const [tx, ty] = to.split(',').map(Number);
  const took = at[to];
  delete at[from];
  at[to] = promo ?? c;
  if (/p/i.test(c) && fx !== tx && !took) delete at[`${tx},${fy}`];
  if (/s/i.test(c) && took) {
    for (const [dx, dy] of AROUND) {
      const k = `${tx + dx},${ty + dy}`;
      if (at[k] && sideOf(at[k]) !== p.turn && !/k/i.test(at[k])) delete at[k];
    }
  }
  if (/k/i.test(c) && Math.abs(tx - fx) === 2) {
    const [rook, lands] = tx > fx ? [p.width - 2 + (p.width === 8 ? 1 : 0), tx - 1] : [p.width === 8 ? 0 : 1, tx + 1];
    at[`${lands},${fy}`] = at[`${rook},${fy}`];
    delete at[`${rook},${fy}`];
  }
  const [k, a, h] = p.width === 8 ? [4, 0, 7] : [5, 1, 8];
  // A right is gone for good once its king or rook is not at home, or a new piece arrived there.
  const kept = (sq, piece) => at[sq] === piece && to !== sq;
  const rights = [...p.rights].filter((r) => {
    const y = r === r.toUpperCase() ? 0 : 7;
    const white = y === 0;
    return kept(`${k},${y}`, white ? 'K' : 'k') && kept(`${/k/i.test(r) ? h : a},${y}`, white ? 'R' : 'r');
  }).join('');
  const double = /p/i.test(c) && Math.abs(ty - fy) === 2;
  return { at, turn: other(p.turn), rights, ep: double ? `${fx},${(fy + ty) / 2}` : null, width: p.width };
}

function simpleMoves(p) {
  const out = [];
  for (const from of Object.keys(p.at).filter((k) => sideOf(p.at[k]) === p.turn)) {
    for (const to of reach(p, from)) {
      const last = /p/i.test(p.at[from]) && /,[07]$/.test(to);
      const choices = !last ? [undefined] : [...(p.width === 10 ? 'sqrbn' : 'qrbn')];
      for (const promo of choices) {
        const next = after(p, from, to, promo && (p.turn === 'w' ? promo.toUpperCase() : promo));
        if (!hit(next, kingOf(next, p.turn), next.turn)) out.push([square(from) + square(to) + (promo ?? ''), next]);
      }
    }
  }
  const y = p.turn === 'w' ? 0 : 7;
  const [k, a, h] = p.width === 8 ? [4, 0, 7] : [5, 1, 8];
  for (const [letter, dir, rook] of [['k', 1, h], ['q', -1, a]]) {
    if (!p.rights.includes(p.turn === 'w' ? letter.toUpperCase() : letter)) continue;
    let free = true;
    for (let x = k + dir; x !== rook; x += dir) free &&= !p.at[`${x},${y}`];
    for (const x of [k, k + dir, k + 2 * dir]) free &&= !hit(p, `${x},${y}`, other(p.turn));
    if (!free) continue;
    // On the wide board something may stand outside the rook, and castling can open its line.
    const next = after(p, `${k},${y}`, `${k + 2 * dir},${y}`);
    if (!hit(next, `${k + 2 * dir},${y}`, next.turn)) out.push([square(`${k},${y}`) + square(`${k + 2 * dir},${y}`), next]);
  }
  return out;
}
const codes = (game) => game.pos.legalMoves().map((m) => moveCode(game.describe(m))).sort();

test('the simple rules agree with published counts, so they can be trusted', () => {
  const count = (p, depth) => (depth ? simpleMoves(p).reduce((n, [, next]) => n + count(next, depth - 1), 0) : 1);
  assert.equal(count(read(START_FEN), 3), 8902);
  assert.equal(count(read('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'), 2), 2039);
});

test('Galactic positions: both sets of rules find the same moves and end up the same', () => {
  let seed = 5;
  const random = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  const seen = { blast: 0, castle: 0, enPassant: 0, promotion: 0, over: 0 };
  const starts = [
    GALACTIC_FEN,
    'sr3k2rs/pppppppppp/10/10/10/10/PPPPPPPPPP/SR3K2RS w KQkq - 0 1',
    '1r3k2r1/P8p/3s6/10/10/6S3/p8P/1R3K2R1 w KQkq - 0 1',
    '1r3k2r1/1p1p1p1p1p/10/p1p1p1p1p1/1P1P1P1P1P/10/P1P1P1P1P1/1R3K2R1 w KQkq - 0 1',
  ];
  for (let n = 0; n < 60; n += 1) {
    const game = new Game(starts[n % 4]);
    let simple = read(game.fen());
    for (let i = 0; i < 70 && !game.result; i += 1) {
      const next = new Map(simpleMoves(simple));
      assert.deepEqual(codes(game), [...next.keys()].sort(), game.fen());
      const moves = game.legalMoves();
      const rare = moves.filter((m) => m.blasted.length || m.castle || m.enPassant || m.promotion);
      const mv = moves.find((m) => m.enPassant)
        ?? (rare.length && random(3) === 0 ? rare[random(rare.length)] : moves[random(moves.length)]);
      const before = game.fen();
      game.move(mv);
      simple = next.get(moveCode(mv));
      const shown = read(game.fen());
      assert.deepEqual(shown.at, simple.at, `${before} ${moveCode(mv)}`);
      assert.equal(shown.rights.replace('-', ''), simple.rights, `${before} ${moveCode(mv)}`);
      seen.blast += mv.blasted.length > 0;
      seen.castle += Boolean(mv.castle);
      seen.enPassant += mv.enPassant;
      seen.promotion += mv.promotion === SUPERNOVA;
    }
    seen.over += Boolean(game.result);
    // Taking everything back leads to the start again, blasted pieces included.
    while (game.undo());
    assert.equal(game.fen(), starts[n % 4]);
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 5, `${what} came up ${times} times`);
});

test('the incremental hash matches a fresh one, blasts included', () => {
  const pos = new Position('1r3k2r1/P2p3p2/3sp5/3Pn5/10/4Sp4/p6P2/1R3K2R1 w KQkq - 0 1');
  const walk = (depth) => {
    const { h1, h2 } = pos;
    pos.rehash();
    assert.deepEqual([pos.h1, pos.h2], [h1, h2]);
    if (depth) for (const m of pos.pseudoMoves()) {
      if (pos.make(m)) walk(depth - 1);
      pos.unmake();
    }
  };
  walk(2);
});

// ---- The mode in detail -----------------------------------------------------

test('the board has ten files, with a Supernova and a pawn at each end', () => {
  const g = new Game(GALACTIC_FEN);
  assert.equal(g.variant, 'galactic');
  assert.equal(new Game().variant, 'classic');
  assert.equal(g.fen(), GALACTIC_FEN);
  const novas = g.pos.pieces().filter((p) => p.type === SUPERNOVA).map((p) => squareName(p.sq));
  assert.deepEqual(novas, ['a1', 'j1', 'a8', 'j8']);
  assert.equal(squareName(squareIndex('j8')), 'j8');
  assert.equal(perft(g.pos, 1), 26);
});

test('a Supernova moves like a queen and a knight', () => {
  const set = (piece) => new Game(`5k4/9p/2p7/10/4${piece}5/10/4P5/5K4 w - - 0 1`);
  const g = set('S');
  const like = (piece) => set(piece).legalMoves('e4').map((m) => m.to);
  assert.equal(goes(g, 'e4'), [...like('Q'), ...like('N')].sort().join(' '));
});

test('its capture destroys every enemy next to it, but no king and none of its own side', () => {
  const g = play(new Game('10/3rkb4/3npp4/3PP5/10/4S5/10/5K4 w - - 0 1'), 'e5f6');
  assert.equal(g.history[0].blasted.length, 0, 'other pieces do not blast');
  const h = new Game('10/3rkb4/3npp4/3P1P4/10/4S5/10/5K4 w - - 0 1');
  const [mv] = h.legalMoves('e3').filter((m) => m.to === 'e6');
  assert.deepEqual(mv.blasted.map((b) => b.square).sort(), ['d6', 'd7', 'f6', 'f7']);
  h.move(mv);
  assert.equal(h.fen().split(' ')[0], '10/4k5/4S5/3P1P4/10/10/10/5K4');
  h.undo();
  assert.equal(h.fen().split(' ')[0], '10/3rkb4/3npp4/3P1P4/10/4S5/10/5K4');
  const quiet = h.legalMoves('e3').find((m) => m.to === 'e5');
  assert.deepEqual(quiet.blasted, [], 'only a capture sets it off');
});

test('a blast that would open a line to the own king is not allowed', () => {
  // Taking e5 also destroys the pawn on f4, which stands between the f8 rook and the king.
  const takes = (fen) => new Game(fen).legalMoves('a1').some((m) => m.to === 'e5');
  assert.equal(takes('5r1k2/10/10/4n5/5p4/10/10/S4K4 w - - 0 1'), false);
  assert.equal(takes('4r2k2/10/10/4n5/5p4/10/10/S4K4 w - - 0 1'), true);
});

test('blasting a rook at home ends castling on that side', () => {
  const g = play(new Game('1r3k2rn/9p/10/10/10/10/9S/1R3K2R1 w KQkq - 0 1'), 'j2j7');
  assert.equal(g.fen().split(' ')[0], '1r3k4/9S/10/10/10/10/10/1R3K2R1');
  assert.equal(g.fen().split(' ')[2], 'KQq');
});

test('no castling that opens a line from the corner to the king', () => {
  const g = (corner) => new Game(`5k4/10/10/10/10/10/9P/${corner}R3K2R1 w KQ - 0 1`);
  assert.ok(g('1').legalMoves('f1').some((m) => m.castle === 'queen'));
  assert.ok(!g('q').legalMoves('f1').some((m) => m.castle === 'queen'));
});

test('castling: the king goes two squares, the rook to its other side', () => {
  const g = play(new Game('1r3k2r1/10/10/10/10/10/10/1R3K2R1 w KQkq - 0 1'), 'f1h1 f8d8');
  assert.equal(g.fen().split(' ')[0], '3kr3r1/10/10/10/10/10/10/1R4RK2');
  assert.deepEqual(g.history.map((m) => m.san), ['O-O', 'O-O-O']);
});

test('a pawn can become a Supernova, and the best choice comes first', () => {
  const g = new Game('5k4/P9/10/10/10/10/10/5K4 w - - 0 1');
  assert.deepEqual(g.legalMoves('a7').map((m) => m.promotion).slice(0, 2), [SUPERNOVA, QUEEN]);
  play(g, 'a7a8s');
  assert.equal(g.history[0].san, 'a8=S+');
});

test('a lone Supernova can win on time and is enough to mate', () => {
  const g = new Game('5k4/10/10/10/10/10/9S/5K4 w - - 0 1');
  assert.equal(g.result, null);
  g.timeout(BLACK);
  assert.deepEqual(g.result, { winner: WHITE, reason: 'timeout' });
});

test('normal chess knows no Supernova, and set-ups are checked', () => {
  assert.throws(() => new Position('4k3/8/8/8/8/8/8/S3K3 w - - 0 1'), /not a chess piece/);
  assert.throws(() => new Position(GALACTIC_FEN.replace('/10/', '/9/')), /10 squares/);
  assert.throws(() => new Position(GALACTIC_FEN.replace('KQkq -', 'KQkq k3')), /en passant/);
  assert.throws(() => new Position('10/8/8/8/8/8/8/8 w - - 0 1'), /./);
  assert.ok(!new Game('4k3/P7/8/8/8/8/8/4K3 w - - 0 1').legalMoves('a7').some((m) => m.promotion === SUPERNOVA));
});

test('premoves cover every legal Galactic move', () => {
  const g = new Game('1r3k2r1/P2p3p2/3sp5/3Pn5/10/4Sp4/p6P2/1R3K2R1 w KQkq - 0 1');
  for (const mv of g.legalMoves()) {
    assert.ok(g.pos.premoves(squareIndex(mv.from)).includes(squareIndex(mv.to)), moveCode(mv));
  }
});

test('every example in the rules list can be played, and the Galactic ones do what they say', () => {
  const rules = RULES.flatMap((group) => group.items).filter((rule) => rule.fen);
  for (const rule of rules) {
    const g = new Game(rule.fen);
    assert.equal(g.result, null, rule.name);
    if (rule.moves) play(g, rule.moves.trim());
  }
  const example = (name) => new Game(rules.find((rule) => rule.name === name).fen);
  assert.equal(example('The board').fen(), GALACTIC_FEN);
  assert.ok(example('Supernova').legalMoves('e4').length > 30);
  assert.ok(example('Promotion to a Supernova').legalMoves('a7').some((m) => m.promotion === SUPERNOVA));
  const takes = example('Blast').legalMoves('d4').filter((m) => m.blasted.length);
  for (const to of ['a7', 'g7']) assert.ok(takes.some((m) => m.to === to), to);
});

test('the PGN says which mode it was', () => {
  const g = play(new Game(STARTS.galactic), 'a1b3 a8b6');
  assert.match(g.pgn(), /\[Variant "Galactic"\]/);
  assert.match(g.pgn(), /1\. Sb3 Sb6/);
  assert.doesNotMatch(new Game().pgn(), /Variant/);
});

test('an online Galactic game stays equal on both sides, blasts and promotions included', () => {
  const start = '1r3k2r1/P2p3p2/3sp5/3Pn5/10/4Sp4/p6P2/1R3K2R1 w KQkq - 0 1';
  const [w, b] = [WHITE, BLACK].map((me) => ({
    game: new Game(start), settings: { clock: null }, clocks: null, online: newOnline({ gid: 'g', peer: { id: 'x', name: 'X' }, me }),
  }));
  const wire = (t) => JSON.parse(JSON.stringify(snapshot(t)));
  assert.ok(w.game.move(parseMove('e3e5')).blasted.length);
  assert.ok(merge(b, wire(w)).move.blasted.length);
  assert.ok(b.game.move(b.game.legalMoves().find((m) => m.promotion === SUPERNOVA) ?? b.game.legalMoves()[0]));
  merge(w, wire(b));
  assert.equal(w.game.fen(), b.game.fen());
  assert.equal(w.game.history.length, 2);
});

// ---- The computer player ----------------------------------------------------

test('the computer mates, and sees what a blast is worth', () => {
  const best = (startFen, level = 'hard') => moveCode(new Game(startFen).describe(think({ startFen, level, maxMs: 800 }).move));
  const mate = '5k4/10/5K4/10/10/10/10/S9 w - - 0 1';
  const g = new Game(mate);
  g.move(parseMove(best(mate)));
  assert.equal(g.result?.reason, 'checkmate');
  // The lone queen on j4 or the pawn on d7 with a rook, a knight and a bishop around it.
  assert.equal(best('k9/2rnb5/3p6/10/3S5q/10/9P/K9 w - - 0 1', 'medium').slice(0, 2), 'd4');
});

test('the computer plays legal Galactic moves at every level', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    const g = new Game(GALACTIC_FEN);
    while (!g.result && g.history.length < 40) {
      const { move } = think({ startFen: g.startFen, moves: g.history.map((h) => h.code), level, maxMs: 25 });
      assert.ok(g.move(g.describe(move)));
    }
  }
});
