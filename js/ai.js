// The computer opponent: iterative-deepening alpha-beta over the rules engine.

import {
  Position, WHITE, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
  moveFrom, moveTo, movePromo, moveKind, EN_PASSANT,
} from './chess.js';

export const LEVELS = {
  easy: { depth: 2, ms: 300, noise: 130 },
  medium: { depth: 4, ms: 900, noise: 25 },
  hard: { depth: 30, ms: 2500, noise: 0 },
};

const MATE = 100000;
const VALUE = [0, 100, 320, 330, 500, 900, 0];

// Square bonuses in centipawns from White's side, row 8 first.
const TABLES = {
  [PAWN]: [
    0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
  [KNIGHT]: [
    -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  [BISHOP]: [
    -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  [ROOK]: [
    0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0,
  ],
  [QUEEN]: [
    -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20,
  ],
};
const KING_EARLY = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10,
  20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20,
];
const KING_LATE = [
  -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30,
  -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30,
  -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30,
  -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50,
];

/** Score in centipawns for the side to move. */
export function evaluate(pos) {
  const b = pos.board;
  const score = [0, 0];
  let heavy = 0; // non-pawn material, to blend the king tables
  for (let sq = 0; sq < 120; sq += 1) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = b[sq];
    const type = p & 7;
    if (!p || type === KING) continue;
    const color = p >> 3;
    const row = color === WHITE ? 7 - (sq >> 4) : sq >> 4;
    score[color] += VALUE[type] + TABLES[type][row * 8 + (sq & 7)];
    if (type !== PAWN) heavy += VALUE[type];
  }
  const early = Math.min(1, heavy / 6200);
  for (const color of [0, 1]) {
    const sq = pos.kings[color];
    const i = (color === WHITE ? 7 - (sq >> 4) : sq >> 4) * 8 + (sq & 7);
    score[color] += KING_EARLY[i] * early + KING_LATE[i] * (1 - early);
  }
  // With few pieces left, the stronger side drives the other king to the edge.
  if (heavy < 1500) {
    const lead = score[0] - score[1];
    if (Math.abs(lead) > 300) {
      const strong = lead > 0 ? 0 : 1;
      const [k, w] = [pos.kings[strong], pos.kings[strong ^ 1]];
      const edge = Math.max(3 - (w & 7), (w & 7) - 4) + Math.max(3 - (w >> 4), (w >> 4) - 4);
      const gap = Math.abs((k & 7) - (w & 7)) + Math.abs((k >> 4) - (w >> 4));
      score[strong] += edge * 10 + (14 - gap) * 4;
    }
  }
  return Math.round(score[pos.turn] - score[pos.turn ^ 1]);
}

const TT_BITS = 18;
const TT_MASK = (1 << TT_BITS) - 1;
const EXACT = 1;
const LOWER = 2;
const UPPER = 3;
class Timeout extends Error {}

class Search {
  constructor(pos, ms) {
    this.pos = pos;
    this.deadline = Date.now() + ms;
    this.nodes = 0;
    this.killers = [];
    this.history = new Int32Array(16 * 128);
    this.ttKey1 = new Int32Array(TT_MASK + 1);
    this.ttKey2 = new Int32Array(TT_MASK + 1);
    this.ttMove = new Int32Array(TT_MASK + 1);
    this.ttScore = new Int32Array(TT_MASK + 1);
    this.ttInfo = new Uint16Array(TT_MASK + 1); // depth << 2 | bound
  }

  tick() {
    this.nodes += 1;
    if ((this.nodes & 1023) === 0 && Date.now() > this.deadline) throw new Timeout();
  }

  repeated() {
    const { stack, h1, h2, half } = this.pos;
    for (let i = stack.length - 2, back = 2; i >= 0 && back <= half; i -= 2, back += 2) {
      if (stack[i].h1 === h1 && stack[i].h2 === h2) return true;
    }
    return false;
  }

  order(moves, first, ply) {
    const b = this.pos.board;
    const killers = this.killers[ply] ?? [];
    const rank = (m) => {
      if (m === first) return 1e9;
      const victim = moveKind(m) === EN_PASSANT ? PAWN : b[moveTo(m)] & 7;
      const piece = b[moveFrom(m)];
      let s = movePromo(m) ? VALUE[movePromo(m)] + 1e6 : 0;
      if (victim) s += 1e6 + VALUE[victim] * 10 - VALUE[piece & 7] / 10;
      else if (killers.includes(m)) s += 9e5;
      else s += this.history[piece * 128 + moveTo(m)];
      return s;
    };
    return moves.map((m) => [rank(m), m]).sort((x, y) => y[0] - x[0]).map((x) => x[1]);
  }

  quiet(alpha, beta, ply) {
    this.tick();
    const { pos } = this;
    const checked = pos.inCheck();
    let best = -MATE + ply;
    if (!checked) {
      best = evaluate(pos);
      if (best >= beta || ply > 60) return best;
      alpha = Math.max(alpha, best);
    } else if (ply > 60) return evaluate(pos);
    for (const m of this.order(pos.pseudoMoves(!checked), 0, ply)) {
      if (pos.make(m)) {
        const score = -this.quiet(-beta, -alpha, ply + 1);
        if (score > best) best = score;
      }
      pos.unmake();
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    return best;
  }

  search(depth, alpha, beta, ply) {
    this.tick();
    const { pos } = this;
    if (this.repeated() || pos.insufficientMaterial()) return 0;
    const checked = pos.inCheck();
    if (pos.half >= 100) return checked && !pos.legalMoves().length ? -MATE + ply : 0;
    if (checked) depth += 1;
    if (depth <= 0) return this.quiet(alpha, beta, ply);

    const slot = pos.h1 & TT_MASK;
    const hit = this.ttKey1[slot] === pos.h1 && this.ttKey2[slot] === pos.h2 && this.ttInfo[slot];
    const first = hit ? this.ttMove[slot] : 0;
    if (hit && this.ttInfo[slot] >> 2 >= depth) {
      const score = this.ttScore[slot];
      const bound = this.ttInfo[slot] & 3;
      if (Math.abs(score) < MATE - 1000) {
        if (bound === EXACT || (bound === LOWER && score >= beta) || (bound === UPPER && score <= alpha)) {
          return score;
        }
      }
    }

    const start = alpha;
    let best = -Infinity;
    let bestMove = 0;
    let played = 0;
    for (const m of this.order(pos.pseudoMoves(), first, ply)) {
      const isQuiet = !pos.board[moveTo(m)] && !movePromo(m) && moveKind(m) !== EN_PASSANT;
      const piece = pos.board[moveFrom(m)];
      if (!pos.make(m)) {
        pos.unmake();
        continue;
      }
      let score;
      if (played === 0) score = -this.search(depth - 1, -beta, -alpha, ply + 1);
      else {
        const less = depth >= 3 && played >= 4 && isQuiet && !checked ? 1 : 0;
        score = -this.search(depth - 1 - less, -alpha - 1, -alpha, ply + 1);
        if (score > alpha && (less || score < beta)) {
          score = -this.search(depth - 1, -beta, -alpha, ply + 1);
        }
      }
      pos.unmake();
      played += 1;
      if (score > best) {
        best = score;
        bestMove = m;
      }
      alpha = Math.max(alpha, best);
      if (alpha >= beta) {
        if (isQuiet) {
          this.killers[ply] = [m, (this.killers[ply] ?? [])[0]];
          this.history[piece * 128 + moveTo(m)] += depth * depth;
        }
        break;
      }
    }
    if (!played) return checked ? -MATE + ply : 0;

    this.ttKey1[slot] = pos.h1;
    this.ttKey2[slot] = pos.h2;
    this.ttMove[slot] = bestMove;
    this.ttScore[slot] = best;
    this.ttInfo[slot] = (Math.min(depth, 1000) << 2) | (best >= beta ? LOWER : best > start ? EXACT : UPPER);
    return best;
  }
}

/**
 * Chooses a move. `moves` are the packed moves already played from `startFen`, so that the
 * search knows which positions have occurred before.
 * Returns { move, score } with the score in centipawns for the side to move.
 */
export function think({ startFen, moves = [], level = 'medium', maxMs = Infinity }) {
  const pos = new Position(startFen);
  moves.forEach((m) => pos.make(m));
  const { depth: maxDepth, ms, noise } = LEVELS[level];
  const search = new Search(pos, Math.min(ms, maxMs));
  const base = pos.stack.length;

  let root = search.order(pos.legalMoves(), 0, 0).map((move) => ({ move, score: 0 }));
  if (!root.length) return null;
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const next = [];
    let alpha = -Infinity;
    try {
      for (const { move } of root) {
        pos.make(move);
        // With noise every move needs a true score; without it, a proof that it is worse will do.
        let score = -search.search(depth - 1, -MATE, noise ? MATE : -Math.max(alpha, -MATE), 1);
        pos.unmake();
        if (!noise && score <= alpha) score = -Infinity;
        alpha = Math.max(alpha, score);
        next.push({ move, score });
      }
    } catch (error) {
      if (!(error instanceof Timeout)) throw error;
      while (pos.stack.length > base) pos.unmake();
      // A half-finished pass still helps if it has looked at the previous best move first.
      if (!noise && next.length) {
        const best = next.reduce((x, y) => (y.score > x.score ? y : x));
        root = [best, ...root.filter((r) => r.move !== best.move)];
      }
      break;
    }
    root = next.sort((x, y) => y.score - x.score);
    if (Math.abs(root[0].score) > MATE - 1000) break;
  }

  let pick = root[0];
  if (noise && Math.abs(pick.score) < MATE - 1000) {
    const roll = (r) => r.score + (Math.random() - 0.5) * 2 * noise;
    pick = root.map((r) => ({ r, s: roll(r) })).reduce((x, y) => (y.s > x.s ? y : x)).r;
  }
  return { move: pick.move, score: root[0].score };
}
