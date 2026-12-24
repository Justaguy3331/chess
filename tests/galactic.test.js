import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Game, Position, GALACTIC_FEN, START_FEN, STARTS, WHITE, BLACK, KING, QUEEN, SUPERNOVA, DRONE, BLACK_HOLE,
  WORMHOLE, UFO, MOTHERSHIP, ORBITER, FROST, perft, squareIndex, squareName,
} from '../js/chess.js';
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
// The way each piece slides, and how far.
const SLIDES = {
  r: [LINES, 9], b: [SLANTS, 9], q: [AROUND, 9], s: [AROUND, 9], m: [LINES, 9], h: [AROUND, 2], f: [AROUND, 2], w: [AROUND, 9],
};
const TAKES_NOTHING = 'fw';
// The usual pieces on the wide board, for what they share with the others.
const OLD_LINE_UP = 'srnbqkbnrs/pppppppppp/10/10/10/10/PPPPPPPPPP/SRNBQKBNRS w KQkq - 0 1';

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

const isFrozen = (p, key) => {
  if (/k/i.test(p.at[key])) return false;
  const [x, y] = key.split(',').map(Number);
  return AROUND.some(([dx, dy]) => {
    const c = p.at[`${x + dx},${y + dy}`];
    return c && /f/i.test(c) && sideOf(c) !== sideOf(p.at[key]);
  });
};
// A Drone or pawn may not be put on a row where it could not stand.
const lost = (c, y) => (/d/i.test(c) ? y === (sideOf(c) === 'w' ? 7 : 0) : /p/i.test(c) && (y === 0 || y === 7));

function reach(p, key, attacksOnly) {
  const [x, y] = key.split(',').map(Number);
  const c = p.at[key];
  const kind = c.toLowerCase();
  if (isFrozen(p, key)) return [];
  const inside = (a, b) => a >= 0 && a < p.width && b >= 0 && b < 8;
  const out = new Set();
  const tryOne = (a, b) => {
    if (!inside(a, b)) return;
    const there = p.at[`${a},${b}`];
    if (there && sideOf(there) === sideOf(c)) return;
    if (TAKES_NOTHING.includes(kind) && (there || attacksOnly)) return;
    if (kind === 'k' && /h/i.test(there ?? '') && !attacksOnly) return;
    out.add(`${a},${b}`);
  };
  const up = sideOf(c) === 'w' ? 1 : -1;
  if (kind === 'p') {
    for (const dx of [-1, 1]) {
      const t = `${x + dx},${y + up}`;
      if (inside(x + dx, y + up) && (attacksOnly || t === p.ep || (p.at[t] && sideOf(p.at[t]) !== sideOf(c)))) out.add(t);
    }
  }
  if (kind === 'd') for (const dx of [-1, 0, 1]) tryOne(x + dx, y + up);
  if ('pd'.includes(kind) && !attacksOnly && !p.at[`${x},${y + up}`]) {
    if (inside(x, y + up)) out.add(`${x},${y + up}`);
    if (y === (up === 1 ? 1 : 6) && !p.at[`${x},${y + 2 * up}`]) out.add(`${x},${y + 2 * up}`);
  }
  if (kind === 'n' || kind === 's') for (const [dx, dy] of JUMPS) tryOne(x + dx, y + dy);
  if (kind === 'k') for (const [dx, dy] of AROUND) tryOne(x + dx, y + dy);
  if (kind === 'o') {
    for (let dx = -2; dx <= 2; dx += 1) for (let dy = -2; dy <= 2; dy += 1) if (Math.max(Math.abs(dx), Math.abs(dy)) === 2) tryOne(x + dx, y + dy);
  }
  if (kind === 'u') {
    for (let dx = -3; dx <= 3; dx += 1) for (let dy = -3; dy <= 3; dy += 1) if (dx * dx + dy * dy === 10) tryOne(x + dx, y + dy);
  }
  if (kind === 'c') {
    for (const [dx, dy] of SLANTS) {
      for (let n = 1; inside(0, y + n * dy); n += 1) {
        const a = (x + n * dx + 50) % 10;
        tryOne(a, y + n * dy);
        if (p.at[`${a},${y + n * dy}`]) break;
      }
    }
  }
  if (kind === 'l') {
    if (!attacksOnly) for (const [dx, dy] of AROUND) if (!p.at[`${x + dx},${y + dy}`]) tryOne(x + dx, y + dy);
    for (const [dx, dy] of LINES) {
      for (let n = 1; n <= 3; n += 1) {
        const t = p.at[`${x + n * dx},${y + n * dy}`];
        if (t || attacksOnly) tryOne(x + n * dx, y + n * dy);
        if (t) break;
      }
    }
  }
  const [ways, far] = SLIDES[kind] ?? [[], 0];
  for (const [dx, dy] of ways) {
    for (let n = 1; n <= far && inside(x + n * dx, y + n * dy); n += 1) {
      const t = `${x + n * dx},${y + n * dy}`;
      tryOne(x + n * dx, y + n * dy);
      if (!p.at[t]) continue;
      if (kind === 'w' && !attacksOnly && sideOf(p.at[t]) === sideOf(c) && !lost(p.at[t], y)) out.add(t);
      break;
    }
  }
  return [...out];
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
  const kind = c.toLowerCase();
  const mine = (piece) => (p.turn === 'w' ? piece.toUpperCase() : piece.toLowerCase());
  if (kind === 'l' && took) delete at[to];
  else if (kind === 'w' && took) Object.assign(at, { [from]: took, [to]: c });
  else {
    delete at[from];
    at[to] = promo ?? c;
    const back = kind === 'm' ? mine('d') : kind === 'u' && !/h/i.test(took ?? '') ? mine(took ?? '') : '';
    if (took && back && !lost(back, fy)) at[from] = back;
    if (/h/i.test(took ?? '')) delete at[to];
  }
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
  const kept = (sq, piece) => at[sq] === piece && to !== sq && from !== sq;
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
      const last = /[pd]/i.test(p.at[from]) && /,[07]$/.test(to) && !/h/i.test(p.at[to] ?? '');
      const choices = !last ? [undefined] : [.../d/i.test(p.at[from]) ? 'smou' : p.width === 10 ? 'sqrbn' : 'qrbn'];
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
const letterOfPiece = (mv) => ' pnbrqksdhwlumcof'[mv.piece];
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
  const seen = { blast: 0, castle: 0, enPassant: 0, promotion: 0, over: 0, swap: 0, kingSwap: 0, shot: 0, swallowed: 0, abducted: 0, hatched: 0, round: 0, frozen: 0, checks: 0 };
  const starts = [
    GALACTIC_FEN,
    'moflskhwuc/d1d1d1d1d1/10/10/10/10/D1D1D1D1D1/MOFLSKHWUC w - - 0 1',
    '3wsk1h2/1dD2l3d/2o4u2/m3c2f2/2F2C3M/3U4O1/D2L3d1D/3H1KSW2 w - - 0 1',
    '2cukm4/1D6d1/3h2l3/4f5/10/2L3F3/1d1H4D1/2CUKMW3 w - - 0 1',
    '3w1k4/3f1u4/1l4h3/7o2/2O6l/3H4L1/4U1F3/4KW4 w - - 0 1',
    OLD_LINE_UP,
    'sr3k2rs/pppppppppp/10/10/10/10/PPPPPPPPPP/SR3K2RS w KQkq - 0 1',
    '1r3k2r1/P8p/3s6/10/10/6S3/p8P/1R3K2R1 w KQkq - 0 1',
    '1r3k2r1/1p1p1p1p1p/10/p1p1p1p1p1/1P1P1P1P1P/10/P1P1P1P1P1/1R3K2R1 w KQkq - 0 1',
    '1r3k2r1/P1u2d1wp1/3h2c3/4p2l2/2O4P2/3F1m4/pP2W1U1D1/1R3K2R1 w KQkq - 0 1',
  ];
  for (let n = 0; n < 100; n += 1) {
    const game = new Game(starts[n % starts.length]);
    let simple = read(game.fen());
    for (let i = 0; i < 70 && !game.result; i += 1) {
      const next = new Map(simpleMoves(simple));
      assert.deepEqual(codes(game), [...next.keys()].sort(), game.fen());
      assert.equal(game.pos.inCheck(), hit(simple, kingOf(simple, simple.turn), other(simple.turn)), game.fen());
      seen.frozen += Object.keys(simple.at).some((k) => sideOf(simple.at[k]) === simple.turn && isFrozen(simple, k));
      seen.checks += game.pos.inCheck();
      const moves = game.legalMoves();
      const rare = moves.filter((m) => m.captured || m.swap === KING || m.castle || m.promotion);
      const mv = moves.find((m) => m.enPassant)
        ?? (rare.length && random(3) === 0 ? rare[random(rare.length)] : moves[random(moves.length)]);
      const before = game.fen();
      game.move(mv);
      simple = next.get(moveCode(mv));
      const shown = read(game.fen());
      assert.deepEqual(shown.at, simple.at, `${before} ${moveCode(mv)}`);
      assert.equal(shown.rights.replace('-', ''), simple.rights, `${before} ${moveCode(mv)}`);
      assert.deepEqual(game.pos.kings.map(squareName), ['w', 'b'].map((side) => square(kingOf(simple, side))));
      seen.blast += mv.blasted.length > 0;
      seen.castle += Boolean(mv.castle);
      seen.enPassant += mv.enPassant;
      seen.promotion += mv.promotion > 0;
      seen.swap += mv.swap > 0;
      seen.kingSwap += mv.swap === KING;
      seen.shot += mv.shot;
      seen.swallowed += mv.swallowed;
      seen.abducted += mv.piece === UFO && mv.leaves > 0;
      seen.hatched += mv.piece === MOTHERSHIP && mv.leaves === DRONE;
      const [dx, dy] = [mv.from.charCodeAt(0) - mv.to.charCodeAt(0), mv.from[1] - mv.to[1]].map(Math.abs);
      seen.round += letterOfPiece(mv) === 'c' && dx !== dy;
    }
    seen.over += Boolean(game.result);
    // Taking everything back leads to the start again, whatever the moves have done.
    while (game.undo());
    assert.equal(game.fen(), starts[n % starts.length]);
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 5, `${what} came up ${times} times`);
});

test('the incremental hash matches a fresh one, whatever a move does', () => {
  for (const fen of [
    '1r3k2r1/P2p3p2/3sp5/3Pn5/10/4Sp4/p6P2/1R3K2R1 w KQkq - 0 1',
    '3wsk1h2/1dD2l3d/2o4u2/m3c2f2/2F2C3M/3U4O1/D2L3d1D/3H1KSW2 w - - 0 1',
  ]) {
    const pos = new Position(fen);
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
    assert.equal(pos.fen(), fen);
  }
});

// ---- The mode in detail -----------------------------------------------------

test('the board has ten files, and nothing but the king is left of the usual pieces', () => {
  const g = new Game(GALACTIC_FEN);
  assert.equal(g.variant, 'galactic');
  assert.equal(new Game().variant, 'classic');
  assert.equal(g.fen(), GALACTIC_FEN);
  for (const color of [WHITE, BLACK]) {
    const types = g.pos.pieces().filter((p) => p.color === color).map((p) => p.type);
    assert.equal(types.length, 20);
    assert.deepEqual(types.filter((type) => type <= KING), [KING]);
    assert.equal(types.filter((type) => type === DRONE).length, 10);
    assert.equal(new Set(types).size, 11, 'ten new kinds and the king');
  }
  assert.equal(squareName(squareIndex('j8')), 'j8');
});

test('Drone: one step ahead or aslant, taking the same way, and two from its first row', () => {
  const g = new Game('5k4/10/10/10/3dd5/4D5/D9/5K4 w - - 0 1');
  assert.equal(goes(g, 'e3'), 'd4 e4 f4');
  assert.equal(goes(g, 'a2'), 'a3 a4 b3');
  assert.equal(goes(new Game('5k4/10/10/10/10/D9/D9/5K4 w - - 0 1'), 'a2'), 'b3', 'nothing jumps over the one in front');
  const last = new Game('1o3k4/D9/10/10/10/10/10/5K4 w - - 0 1');
  assert.deepEqual([...new Set(last.legalMoves('a7').map((m) => m.promotion))], [SUPERNOVA, MOTHERSHIP, ORBITER, UFO]);
});

test('Mothership: leaves a Drone where it took off, but only when it takes', () => {
  const g = new Game('5k4/3d6/10/10/10/3M6/10/5K4 w - - 0 1');
  assert.equal(play(g, 'd3d7').fen().split(' ')[0], '5k4/3M6/10/10/10/3D6/10/5K4');
  g.undo();
  assert.equal(play(g, 'd3d6').fen().split(' ')[0], '5k4/3d6/3M6/10/10/10/10/5K4');
  // On the last row a Drone could not stand.
  assert.equal(play(new Game('3M2d3/10/7k2/10/10/10/10/5K4 w - - 0 1'), 'd8g8').fen().split(' ')[0], '6M3/10/7k2/10/10/10/10/5K4');
});

test('UFO: what it takes changes sides and appears where the UFO came from', () => {
  const g = play(new Game('5k4/2m1d5/10/10/3U6/10/10/5K4 w - - 0 1'), 'd4c7');
  assert.equal(g.fen().split(' ')[0], '5k4/2U1d5/10/10/3M6/10/10/5K4');
  assert.equal(g.history[0].leaves, MOTHERSHIP);
  // A white Drone cannot stand on the last row, so there it is simply taken.
  assert.equal(play(new Game('3U6/10/7k2/2d7/10/10/10/5K4 w - - 0 1'), 'd8c5').fen().split(' ')[0], '10/10/7k2/2U7/10/10/10/5K4');
});

test('Laser: takes from where it stands, three squares far, not through others and not aslant', () => {
  const g = new Game('5k4/10/4o5/10/10/2u1L2f2/3d6/5K4 w - - 0 1');
  const takes = () => g.legalMoves('e3').filter((m) => m.captured).map((m) => m.to).sort().join(' ');
  assert.equal(takes(), 'c3 e6 h3');
  assert.equal(play(g, 'e3e6').fen().split(' ')[0], '5k4/10/10/10/10/2u1L2f2/3d6/5K4');
  assert.ok(new Game('5k4/10/5L4/10/10/10/10/5K4 b - - 0 1').pos.inCheck());
  assert.ok(!new Game('5k4/5d4/5L4/10/10/10/10/5K4 b - - 0 1').pos.inCheck());
  assert.ok(!new Game('5k4/6L3/10/10/10/10/10/5K4 b - - 0 1').pos.inCheck());
});

test('Black hole: takes along whatever lands on it, and no king can take it', () => {
  assert.equal(play(new Game('5k4/4o5/10/4H5/10/10/10/5K4 b - - 0 1'), 'e7e5').fen().split(' ')[0], '5k4/10/10/10/10/10/10/5K4');
  // A Mothership still leaves its Drone, a UFO gets nothing.
  assert.equal(play(new Game('5k4/4m5/10/4H5/10/10/10/5K4 b - - 0 1'), 'e7e5').fen().split(' ')[0], '5k4/4d5/10/10/10/10/10/5K4');
  assert.equal(play(new Game('5k4/4u5/10/10/5H4/10/D9/5K4 b - - 0 1'), 'e7f4').fen().split(' ')[0], '5k4/10/10/10/10/10/D9/5K4');
  // A Laser does not land there.
  assert.equal(play(new Game('5k4/4l5/10/4H5/10/10/10/5K4 b - - 0 1'), 'e7e5').fen().split(' ')[0], '5k4/4l5/10/10/10/10/10/5K4');
  const g = new Game('5k4/5H4/10/10/10/10/10/5K4 b - - 0 1');
  assert.ok(g.pos.inCheck());
  assert.ok(!goes(g, 'f8').includes('f7'));
  // A Drone that takes it on the last row is gone, so there is nothing to choose.
  const last = new Game('1h3k4/D9/10/10/10/10/10/5K4 w - - 0 1').legalMoves('a7').filter((m) => m.to === 'b8');
  assert.deepEqual(last.map((m) => [m.promotion, m.swallowed]), [[0, true]]);
});

test('Comet: leaves over the edge and comes back in on the other side', () => {
  const g = new Game('5k4/1o8/10/10/10/10/9C/5K4 b - - 0 1');
  assert.ok(g.pos.inCheck(), 'from j2 over a3, b4, c5, d6 and e7 to f8');
  const h = new Game('7k2/10/10/2d7/10/10/9C/5K4 w - - 0 1');
  assert.equal(goes(h, 'j2'), 'a1 a3 b4 c5 d8 e7 f6 g5 h4 i1 i3');
  const five = new Game('2k7/10/10/10/10/10/4C4D/5K4 w - - 0 1').legalMoves('e2').filter((m) => m.to === 'j7');
  assert.equal(five.length, 1, 'both ways round meet there, but it is one move');
});

test('Frost moon: enemies next to it neither move nor give check, except the king', () => {
  const g = new Game('5k4/3Fm5/10/10/10/10/3L6/5K4 b - - 0 1');
  assert.equal(goes(g, 'e7'), '');
  assert.ok(goes(g, 'f8').length > 0);
  assert.ok(!new Game('5k4/10/10/10/4mF4/10/10/4K5 w - - 0 1').pos.inCheck(), 'a frozen Mothership gives no check');
  assert.ok(new Game('5k4/10/10/10/4m5/10/10/4K5 w - - 0 1').pos.inCheck());
  // Moving the moon away would let the Mothership loose on the king.
  assert.equal(goes(new Game('5k4/10/10/10/4mF4/10/10/4K5 w - - 0 1'), 'f4'), 'e3 e5 f3 f5');
  assert.ok(!goes(g, 'd7'), 'and it is not Whites turn');
});

test('Wormhole: swaps with the first piece of its own side, even with a king in check', () => {
  const g = new Game('5k4/7W2/10/10/10/10/9m/5K1S2 w - - 0 1');
  const swaps = g.legalMoves('h7').filter((m) => m.swap);
  assert.deepEqual(swaps.map((m) => [m.to, m.swap, m.captured]), [['h1', SUPERNOVA, 0]]);
  play(g, 'h7h1');
  assert.equal(g.fen().split(' ')[0], '5k4/7S2/10/10/10/10/9m/5K1W2');
  assert.equal(g.history[0].san, 'W~h1+');
  const king = play(new Game('5m3k/10/10/W9/10/10/10/K4K4 w - - 0 1'.replace('K4K4', '5K4').replace('W9', '1W8')), 'b5f1');
  assert.equal(king.history[0].swap, KING);
  assert.equal(squareName(king.pos.kings[WHITE]), 'b5');
  // A Drone cannot be put on its last row that way.
  assert.ok(!new Game('W4k4/10/10/10/D9/10/10/5K4 w - - 0 1').legalMoves('a8').some((m) => m.swap));
});

test('who can still win: two pieces cannot give check, and a UFO or Comet needs help', () => {
  const alone = (piece, other = '10') => new Game(`5k4/10/${other}/10/10/10/${piece}9/5K4 w - - 0 1`).result?.reason;
  for (const piece of 'WFUC') assert.equal(alone(piece), 'insufficient-material', piece);
  for (const piece of 'DSMOLH') assert.equal(alone(piece), undefined, piece);
  assert.equal(alone('U', 'd9'), undefined);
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
  assert.throws(() => new Position(GALACTIC_FEN.replace('w - -', 'w - k3')), /en passant/);
  assert.throws(() => new Position('D4k4/10/10/10/10/10/10/5K4 w - - 0 1'), /last row/);
  assert.throws(() => new Position('4k3/8/8/8/8/8/3D4/4K3 w - - 0 1'), /not a chess piece/);
  assert.throws(() => new Position('10/8/8/8/8/8/8/8 w - - 0 1'), /./);
  assert.ok(!new Game('4k3/P7/8/8/8/8/8/4K3 w - - 0 1').legalMoves('a7').some((m) => m.promotion === SUPERNOVA));
});

test('premoves cover every legal Galactic move', () => {
  for (const fen of [
    '1r3k2r1/P2p3p2/3sp5/3Pn5/10/4Sp4/p6P2/1R3K2R1 w KQkq - 0 1',
    '3wsk1h2/1dD2l3d/2o4u2/m3c2f2/2F2C3M/3U4O1/D2L3d1D/3H1KSW2 w - - 0 1',
    '3wsk1h2/1dD2l3d/2o4u2/m3c2f2/2F2C3M/3U4O1/D2L3d1D/3H1KSW2 b - - 0 1',
    GALACTIC_FEN,
  ]) {
    const g = new Game(fen);
    for (const mv of g.legalMoves()) {
      assert.ok(g.pos.premoves(squareIndex(mv.from)).includes(squareIndex(mv.to)), moveCode(mv));
      // Looking one premove ahead shows the same board as the move itself.
      if (mv.enPassant || (mv.promotion && mv.promotion !== SUPERNOVA)) continue;
      const ahead = g.pos.ahead([{ from: squareIndex(mv.from), to: squareIndex(mv.to) }], g.turn).placement();
      g.move(mv);
      assert.equal(ahead, g.fen().split(' ')[0], moveCode(mv));
      g.undo();
    }
    assert.equal(g.fen(), fen);
  }
});

test('a premove can aim at a piece of ones own, to take back there', () => {
  const onto = (fen, from, to) => new Game(fen).pos.premoves(squareIndex(from)).includes(squareIndex(to));
  const wide = '5k4/10/10/3O6/2D1D5/1W1L1M1F2/2D1D3D1/3K6 b - - 0 1';
  assert.ok(onto(wide, 'c4', 'd5') && onto(wide, 'e4', 'd5'), 'Drones guard the Orbiter');
  assert.ok(onto(wide, 'd3', 'd5') && onto(wide, 'd3', 'f3'), 'the Laser would shoot there');
  assert.ok(!onto(wide, 'd3', 'c2') && !onto(wide, 'd3', 'e4'), 'but not aslant');
  assert.ok(!onto(wide, 'h3', 'i2'), 'a Frost moon takes nothing');
  assert.ok(onto(wide, 'b3', 'd1'), 'a Wormhole swaps with its king');
  assert.ok(!onto(wide, 'd3', 'd1') && !onto(wide, 'f3', 'd1'), 'nobody else can aim at the king');
  const classic = '4k3/8/8/8/3Q4/2P1P3/2P5/R3KBNR b KQ - 0 1';
  assert.ok(onto(classic, 'c3', 'd4') && onto(classic, 'e3', 'd4'));
  assert.ok(!onto(classic, 'c2', 'c3'), 'a pawn takes nothing straight ahead');
  assert.ok(onto(classic, 'h1', 'g1') && onto(classic, 'e1', 'f1'));
  assert.ok(!onto(classic, 'e1', 'g1') && onto(classic, 'e1', 'c1'), 'no castling onto a piece');
  assert.ok(!onto(classic, 'a1', 'e1'));
  // The Laser stays where it is when it takes back.
  const shot = new Game(wide).pos.ahead([{ from: squareIndex('d3'), to: squareIndex('d5') }], WHITE);
  assert.equal(shot.placement(), '5k4/10/10/10/2D1D5/1W1L1M1F2/2D1D3D1/3K6');
});

test('whatever is taken, every way to take back could have been premoved', () => {
  let backs = 0;
  for (const fen of [
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R b KQkq - 0 1',
    'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 b - - 0 10',
    '3wsk1h2/1dD2l3d/2o4u2/m3c2f2/2F2C3M/3U4O1/D2L3d1D/3H1KSW2 b - - 0 1',
    '2msk1o3/dd1u1l2dd/2c1d1f3/3dD1d3/2DUd1D3/1L2D1CO2/DD3DF1DD/2MSK1H3 b - - 0 1',
  ]) {
    const g = new Game(fen);
    const before = new Map(g.pos.pieces().filter((p) => p.color === WHITE)
      .map((p) => [p.sq, g.pos.premoves(p.sq).map(squareName)]));
    for (const taking of g.legalMoves().filter((m) => m.captured)) {
      g.move(taking);
      for (const reply of g.legalMoves().filter((m) => m.to === taking.to && m.captured)) {
        assert.ok(before.get(squareIndex(reply.from)).includes(reply.to), `${moveCode(taking)} ${moveCode(reply)}`);
        backs += 1;
      }
      g.undo();
    }
  }
  assert.ok(backs > 25, `${backs} ways`);
});

test('any number of premoves can be planned, each from where the last one ended', () => {
  const plan = (g, text, color) => g.pos.ahead(
    text.split(' ').map((c) => ({ from: squareIndex(c.slice(0, 2)), to: squareIndex(c.slice(2, 4)) })), color,
  );
  const g = play(new Game(), 'e2e4');
  assert.equal(plan(g, 'e7e5 g8f6 f8c5 e8g8 f6e4 e4d2 d2f1', BLACK).placement(), 'rnbq1rk1/pppp1ppp/8/2b1p3/8/8/PPP2PPP/RNBQKnNR');
  assert.equal(g.fen(), 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 'the game itself is untouched');
  // Taking back on a square of one's own, and stopping at a premove without a piece.
  assert.equal(plan(g, 'd7d5 d8d5', BLACK).placement(), 'rnb1kbnr/ppp1pppp/8/3q4/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(plan(g, 'd7d5 d7d6 a7a6', BLACK).placement(), 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR');
  const h = new Game('5k4/10/3m6/10/10/3L6/W9/5K4 b - - 0 1');
  assert.equal(plan(h, 'd3d6 a2f2 f2f1', WHITE).placement(), '5k4/10/10/10/10/3L6/5K4/5W4');
});

test('every example in the rules list can be played, and the Galactic ones do what they say', () => {
  const rules = RULES.flatMap((group) => group.items).filter((rule) => rule.fen);
  for (const rule of rules) {
    const g = new Game(rule.fen);
    assert.equal(g.result, null, rule.name);
    if (rule.moves) play(g, rule.moves.trim());
  }
  const example = (name) => new Game(rules.find((rule) => rule.name === name).fen);
  const can = (name, from, to, check) => assert.ok(example(name).legalMoves(from).some((m) => m.to === to && check(m)), `${name}: ${from}${to}`);
  assert.equal(example('The board').fen(), GALACTIC_FEN);
  can('Drone', 'e3', 'f4', (m) => m.captured);
  for (const to of ['a7', 'g7']) can('Supernova', 'd4', to, (m) => m.blasted.length);
  can('Mothership', 'd3', 'd7', (m) => m.leaves === DRONE);
  for (const to of ['c6', 'e6']) can('Orbiter', 'e4', to, (m) => m.captured);
  for (const to of ['c3', 'e6']) can('Laser', 'e3', to, (m) => m.shot);
  can('UFO', 'd4', 'c7', (m) => m.leaves === MOTHERSHIP);
  can('Black hole', 'e7', 'e5', (m) => m.swallowed);
  can('Comet', 'j2', 'd6', (m) => m.captured);
  can('Wormhole', 'h7', 'h1', (m) => m.swap === SUPERNOVA);
  can('Promoting a Drone', 'a7', 'b8', (m) => m.promotion);
  const frost = example('Frost moon');
  assert.equal(goes(frost, 'd6'), '');
  assert.ok(goes(frost, 'e5'));
  assert.equal(rules.filter((rule) => rule.type).length, 10, 'every Galactic piece has its example');
});

test('the PGN says which mode it was', () => {
  const g = play(new Game(STARTS.galactic), 'b1a3 b8a6');
  assert.match(g.pgn(), /\[Variant "Galactic"\]/);
  assert.match(g.pgn(), /1\. Sa3 Sa6/);
  assert.doesNotMatch(new Game().pgn(), /Variant/);
});

test('an online Galactic game stays equal on both sides, whatever the pieces do', () => {
  const start = '3wsk1h2/1dD2l3d/2o4u2/m3c2f2/2F2C3M/3U4O1/D2L3d1D/3H1KSW2 w - - 0 1';
  const seats = [WHITE, BLACK].map((me) => ({
    game: new Game(start), settings: { clock: null }, clocks: null, online: newOnline({ gid: 'g', peer: { id: 'x', name: 'X' }, me }),
  }));
  let odd = 0;
  for (let i = 0; i < 40 && !seats[0].game.result; i += 1) {
    const [mover, other] = i % 2 ? [seats[1], seats[0]] : seats;
    const moves = mover.game.legalMoves();
    const special = moves.filter((m) => m.promotion || m.swap || m.shot || m.leaves || m.swallowed || m.blasted.length);
    const mv = special.length ? special[(i * 7) % special.length] : moves[(i * 7) % moves.length];
    odd += special.length > 0;
    mover.game.move(mv);
    assert.ok(merge(other, JSON.parse(JSON.stringify(snapshot(mover)))).move, moveCode(mv));
    assert.equal(other.game.fen(), mover.game.fen());
  }
  assert.ok(odd > 8, `${odd} special moves`);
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
  // A Mothership for a Black hole would be a bad trade, and an abducted Supernova is a gift.
  assert.notEqual(best('k9/10/10/3h6/10/3M6/D9/K9 w - - 0 1', 'medium'), 'd3d5');
  assert.equal(best('k9/2s6/10/10/3U6/10/D9/7K2 w - - 0 1'.replace('2s6', '2s7'), 'medium'), 'd4c7');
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
