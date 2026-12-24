// Chess rules engine. No dependencies, no DOM: it runs in the page, in a
// worker, and under `node --test`.
//
// Position  - a board plus make/unmake and move generation (fast, low level)
// Game      - a whole game: history, repetition, claims, results, PGN

export const WHITE = 0;
export const BLACK = 1;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Pieces are (colour << 3 | type). The board is 0x88: rank * 16 + file.
const LETTERS = ' pnbrqk';
export const typeOf = (p) => p & 7;
export const colorOf = (p) => p >> 3;
export const letterOf = (type) => LETTERS[type];

export const squareName = (sq) => 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);
export const squareIndex = (name) => (name.charCodeAt(1) - 49) * 16 + (name.charCodeAt(0) - 97);

// Moves are packed into one integer: from | to | promotion | kind.
export const NORMAL = 0;
export const DOUBLE_PUSH = 1;
export const EN_PASSANT = 2;
export const CASTLE_KING = 3;
export const CASTLE_QUEEN = 4;
const pack = (from, to, promo = 0, kind = NORMAL) => from | (to << 7) | (promo << 14) | (kind << 17);
export const moveFrom = (m) => m & 127;
export const moveTo = (m) => (m >> 7) & 127;
export const movePromo = (m) => (m >> 14) & 7;
export const moveKind = (m) => (m >> 17) & 7;

// Castling rights bits: 1 = K, 2 = Q, 4 = k, 8 = q.
const RIGHTS = 'KQkq';
const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[0x04] = 12; // e1
CASTLE_MASK[0x07] = 14; // h1
CASTLE_MASK[0x00] = 13; // a1
CASTLE_MASK[0x74] = 3; // e8
CASTLE_MASK[0x77] = 11; // h8
CASTLE_MASK[0x70] = 7; // a8

const KNIGHT_STEPS = [33, 31, 18, 14, -33, -31, -18, -14];
const KING_STEPS = [1, -1, 16, -16, 17, 15, -17, -15];
const DIAGONALS = [17, 15, -17, -15];
const STRAIGHTS = [1, -1, 16, -16];
const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT];

// Zobrist keys, from a fixed seed so that every run agrees.
let seed = 0x9e3779b9;
const random32 = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) | 0;
};
const table = (n) => Int32Array.from({ length: n }, random32);
const Z1 = table(16 * 128);
const Z2 = table(16 * 128);
const ZC1 = table(16);
const ZC2 = table(16);
const ZE1 = table(8);
const ZE2 = table(8);
const [ZS1, ZS2] = table(2);

export class Position {
  constructor(fen = START_FEN) {
    this.board = new Uint8Array(128);
    this.kings = [0, 0];
    this.stack = [];
    this.load(fen);
  }

  /** Reads a FEN string. Throws an Error with a readable message if it is not a legal set-up. */
  load(fen) {
    const parts = String(fen).trim().split(/\s+/);
    const [placement, turn = 'w', castling = '-', ep = '-', half = '0', full = '1'] = parts;
    const rows = placement.split('/');
    if (rows.length !== 8) throw new Error('The position needs 8 rows separated by "/".');

    const board = new Uint8Array(128);
    const kings = [[], []];
    rows.forEach((row, i) => {
      const rank = 7 - i;
      let file = 0;
      for (const ch of row) {
        if (/[1-8]/.test(ch)) {
          file += Number(ch);
          continue;
        }
        const type = LETTERS.indexOf(ch.toLowerCase());
        if (type < 1) throw new Error(`"${ch}" is not a chess piece.`);
        if (file > 7) throw new Error(`Row ${rank + 1} has more than 8 squares.`);
        const color = ch === ch.toLowerCase() ? BLACK : WHITE;
        if (type === PAWN && (rank === 0 || rank === 7)) {
          throw new Error('Pawns cannot stand on the first or last row.');
        }
        const sq = rank * 16 + file;
        board[sq] = (color << 3) | type;
        if (type === KING) kings[color].push(sq);
        file += 1;
      }
      if (file !== 8) throw new Error(`Row ${rank + 1} does not add up to 8 squares.`);
    });
    if (kings[0].length !== 1 || kings[1].length !== 1) {
      throw new Error('Each side needs exactly one king.');
    }
    if (turn !== 'w' && turn !== 'b') throw new Error('The side to move must be "w" or "b".');
    if (!/^(-|K?Q?k?q?)$/.test(castling)) throw new Error('The castling field is not valid.');
    if (!/^\d+$/.test(half) || !/^\d+$/.test(full)) throw new Error('The move counters must be numbers.');

    this.board = board;
    this.kings = [kings[0][0], kings[1][0]];
    this.turn = turn === 'w' ? WHITE : BLACK;
    this.half = Number(half);
    this.full = Math.max(1, Number(full));
    this.stack = [];

    // Keep only the castling rights that the pieces on the board allow.
    this.castling = 0;
    const home = [
      [0x04, 0x07, WHITE],
      [0x04, 0x00, WHITE],
      [0x74, 0x77, BLACK],
      [0x74, 0x70, BLACK],
    ];
    home.forEach(([king, rook, color], i) => {
      const present = board[king] === ((color << 3) | KING) && board[rook] === ((color << 3) | ROOK);
      if (castling.includes(RIGHTS[i]) && present) this.castling |= 1 << i;
    });

    this.ep = -1;
    if (ep !== '-') {
      if (!/^[a-h][36]$/.test(ep)) throw new Error('The en passant square is not valid.');
      const sq = squareIndex(ep);
      const back = this.turn === WHITE ? -16 : 16;
      const rankOk = sq >> 4 === (this.turn === WHITE ? 5 : 2);
      const pawnThere = board[sq + back] === (((this.turn ^ 1) << 3) | PAWN);
      if (rankOk && pawnThere && !board[sq] && !board[sq - back]) this.ep = sq;
    }

    if (this.attacked(this.kings[this.turn ^ 1], this.turn)) {
      throw new Error('The side that just moved has left its king in check.');
    }
    this.rehash();
  }

  rehash() {
    let a = this.turn ? ZS1 : 0;
    let b = this.turn ? ZS2 : 0;
    for (let sq = 0; sq < 120; sq += 1) {
      if (sq & 0x88 || !this.board[sq]) continue;
      a ^= Z1[this.board[sq] * 128 + sq];
      b ^= Z2[this.board[sq] * 128 + sq];
    }
    a ^= ZC1[this.castling];
    b ^= ZC2[this.castling];
    if (this.ep >= 0) {
      a ^= ZE1[this.ep & 7];
      b ^= ZE2[this.ep & 7];
    }
    this.h1 = a;
    this.h2 = b;
  }

  placement() {
    const rows = [];
    for (let rank = 7; rank >= 0; rank -= 1) {
      let row = '';
      let gap = 0;
      for (let file = 0; file < 8; file += 1) {
        const p = this.board[rank * 16 + file];
        if (!p) {
          gap += 1;
          continue;
        }
        if (gap) row += gap;
        gap = 0;
        row += p >> 3 ? LETTERS[p & 7] : LETTERS[p & 7].toUpperCase();
      }
      rows.push(gap ? row + gap : row);
    }
    return rows.join('/');
  }

  rights() {
    return [...RIGHTS].filter((_, i) => this.castling & (1 << i)).join('') || '-';
  }

  fen() {
    const ep = this.ep >= 0 ? squareName(this.ep) : '-';
    return `${this.placement()} ${this.turn ? 'b' : 'w'} ${this.rights()} ${ep} ${this.half} ${this.full}`;
  }

  /**
   * Identity of a position for the repetition rules (FIDE 9.2.3): same pieces on the same
   * squares, same side to move, same possible moves. An en passant square only counts when
   * the capture can really be played.
   */
  repetitionKey() {
    const ep = this.enPassantAvailable() ? squareName(this.ep) : '-';
    return `${this.placement()} ${this.turn} ${this.rights()} ${ep}`;
  }

  enPassantAvailable() {
    return this.ep >= 0 && this.legalMoves().some((m) => moveKind(m) === EN_PASSANT);
  }

  /** Is `sq` attacked by any piece of colour `by`? */
  attacked(sq, by) {
    const b = this.board;
    const c = by << 3;
    const pawnRow = by === WHITE ? -16 : 16;
    for (const side of [-1, 1]) {
      const s = sq + pawnRow + side;
      if (!(s & 0x88) && b[s] === (c | PAWN)) return true;
    }
    for (let i = 0; i < 8; i += 1) {
      const n = sq + KNIGHT_STEPS[i];
      if (!(n & 0x88) && b[n] === (c | KNIGHT)) return true;
      const k = sq + KING_STEPS[i];
      if (!(k & 0x88) && b[k] === (c | KING)) return true;
    }
    for (let i = 0; i < 4; i += 1) {
      let d = DIAGONALS[i];
      for (let s = sq + d; !(s & 0x88); s += d) {
        if (!b[s]) continue;
        if (b[s] === (c | BISHOP) || b[s] === (c | QUEEN)) return true;
        break;
      }
      d = STRAIGHTS[i];
      for (let s = sq + d; !(s & 0x88); s += d) {
        if (!b[s]) continue;
        if (b[s] === (c | ROOK) || b[s] === (c | QUEEN)) return true;
        break;
      }
    }
    return false;
  }

  inCheck(color = this.turn) {
    return this.attacked(this.kings[color], color ^ 1);
  }

  /** Moves that follow how the pieces move, but may still leave the own king in check. */
  pseudoMoves(capturesOnly = false) {
    const out = [];
    const b = this.board;
    const us = this.turn;
    const forward = us === WHITE ? 16 : -16;
    const startRank = us === WHITE ? 1 : 6;
    const lastRank = us === WHITE ? 7 : 0;

    for (let from = 0; from < 120; from += 1) {
      if (from & 0x88) {
        from += 7;
        continue;
      }
      const p = b[from];
      if (!p || p >> 3 !== us) continue;
      const type = p & 7;

      if (type === PAWN) {
        const one = from + forward;
        if (!b[one]) {
          if (one >> 4 === lastRank) {
            for (const promo of PROMOTIONS) out.push(pack(from, one, promo));
          } else if (!capturesOnly) {
            out.push(pack(from, one));
            const two = one + forward;
            if (from >> 4 === startRank && !b[two]) out.push(pack(from, two, 0, DOUBLE_PUSH));
          }
        }
        for (const side of [-1, 1]) {
          const to = one + side;
          if (to & 0x88) continue;
          if (b[to] && b[to] >> 3 !== us) {
            if (to >> 4 === lastRank) for (const promo of PROMOTIONS) out.push(pack(from, to, promo));
            else out.push(pack(from, to));
          } else if (to === this.ep) {
            out.push(pack(from, to, 0, EN_PASSANT));
          }
        }
        continue;
      }

      if (type === KNIGHT || type === KING) {
        const steps = type === KNIGHT ? KNIGHT_STEPS : KING_STEPS;
        for (let i = 0; i < 8; i += 1) {
          const to = from + steps[i];
          if (to & 0x88) continue;
          if (b[to] ? b[to] >> 3 !== us : !capturesOnly) out.push(pack(from, to));
        }
        if (type === KING && !capturesOnly) this.castlingMoves(out, from);
        continue;
      }

      const first = type === ROOK ? STRAIGHTS : DIAGONALS;
      for (let set = 0; set < (type === QUEEN ? 2 : 1); set += 1) {
        const steps = set ? STRAIGHTS : first;
        for (let i = 0; i < 4; i += 1) {
          for (let to = from + steps[i]; !(to & 0x88); to += steps[i]) {
            if (!b[to]) {
              if (!capturesOnly) out.push(pack(from, to));
              continue;
            }
            if (b[to] >> 3 !== us) out.push(pack(from, to));
            break;
          }
        }
      }
    }
    return out;
  }

  /**
   * Castling (FIDE 3.8): king and rook unmoved, nothing between them, and the king neither
   * in check, passing over an attacked square, nor landing on one. The rook may be attacked.
   */
  castlingMoves(out, king) {
    const us = this.turn;
    const them = us ^ 1;
    const kingside = us === WHITE ? 1 : 4;
    const queenside = us === WHITE ? 2 : 8;
    if (!(this.castling & (kingside | queenside)) || this.attacked(king, them)) return;
    const b = this.board;
    if (
      this.castling & kingside &&
      !b[king + 1] && !b[king + 2] &&
      !this.attacked(king + 1, them) && !this.attacked(king + 2, them)
    ) {
      out.push(pack(king, king + 2, 0, CASTLE_KING));
    }
    if (
      this.castling & queenside &&
      !b[king - 1] && !b[king - 2] && !b[king - 3] &&
      !this.attacked(king - 1, them) && !this.attacked(king - 2, them)
    ) {
      out.push(pack(king, king - 2, 0, CASTLE_QUEEN));
    }
  }

  legalMoves() {
    return this.pseudoMoves().filter((m) => {
      const ok = this.make(m);
      this.unmake();
      return ok;
    });
  }

  put(p, sq) {
    this.board[sq] = p;
    this.h1 ^= Z1[p * 128 + sq];
    this.h2 ^= Z2[p * 128 + sq];
  }

  lift(sq) {
    const p = this.board[sq];
    this.board[sq] = 0;
    this.h1 ^= Z1[p * 128 + sq];
    this.h2 ^= Z2[p * 128 + sq];
    return p;
  }

  /** Plays a move. Returns false if it leaves the mover's king in check (still call unmake). */
  make(m) {
    const from = moveFrom(m);
    const to = moveTo(m);
    const promo = movePromo(m);
    const kind = moveKind(m);
    const us = this.turn;
    const back = us === WHITE ? -16 : 16;
    const capSq = kind === EN_PASSANT ? to + back : to;
    const captured = this.board[capSq];

    this.stack.push({
      m, captured, capSq,
      castling: this.castling, ep: this.ep, half: this.half, full: this.full,
      h1: this.h1, h2: this.h2,
    });

    if (captured) this.lift(capSq);
    const p = this.lift(from);
    this.put(promo ? (us << 3) | promo : p, to);
    if ((p & 7) === KING) this.kings[us] = to;
    if (kind === CASTLE_KING) this.put(this.lift(to + 1), to - 1);
    if (kind === CASTLE_QUEEN) this.put(this.lift(to - 2), to + 1);

    this.h1 ^= ZC1[this.castling];
    this.h2 ^= ZC2[this.castling];
    this.castling &= CASTLE_MASK[from] & CASTLE_MASK[to];
    this.h1 ^= ZC1[this.castling];
    this.h2 ^= ZC2[this.castling];

    if (this.ep >= 0) {
      this.h1 ^= ZE1[this.ep & 7];
      this.h2 ^= ZE2[this.ep & 7];
    }
    this.ep = kind === DOUBLE_PUSH ? to + back : -1;
    if (this.ep >= 0) {
      this.h1 ^= ZE1[this.ep & 7];
      this.h2 ^= ZE2[this.ep & 7];
    }

    this.half = captured || (p & 7) === PAWN ? 0 : this.half + 1;
    if (us === BLACK) this.full += 1;
    this.turn = us ^ 1;
    this.h1 ^= ZS1;
    this.h2 ^= ZS2;
    return !this.attacked(this.kings[us], us ^ 1);
  }

  unmake() {
    const u = this.stack.pop();
    const b = this.board;
    const from = moveFrom(u.m);
    const to = moveTo(u.m);
    const kind = moveKind(u.m);
    const us = this.turn ^ 1;
    this.turn = us;
    const p = b[to];
    b[to] = 0;
    b[from] = movePromo(u.m) ? (us << 3) | PAWN : p;
    if (u.captured) b[u.capSq] = u.captured;
    if ((p & 7) === KING) this.kings[us] = from;
    if (kind === CASTLE_KING) {
      b[to + 1] = b[to - 1];
      b[to - 1] = 0;
    }
    if (kind === CASTLE_QUEEN) {
      b[to - 2] = b[to + 1];
      b[to + 1] = 0;
    }
    this.castling = u.castling;
    this.ep = u.ep;
    this.half = u.half;
    this.full = u.full;
    this.h1 = u.h1;
    this.h2 = u.h2;
  }

  /**
   * Squares a piece could go to if the board changed in its favour: its pattern of movement,
   * whatever stands in the way. These are the choices for a premove, which is checked as an
   * ordinary move once the other side has played.
   */
  premoves(from) {
    const p = this.board[from];
    const type = p & 7;
    const us = p >> 3;
    const out = [];
    const step = (to) => {
      if (!(to & 0x88)) out.push(to);
      return !(to & 0x88);
    };
    if (type === PAWN) {
      const forward = us === WHITE ? 16 : -16;
      step(from + forward);
      if (from >> 4 === (us === WHITE ? 1 : 6)) step(from + 2 * forward);
      step(from + forward - 1);
      step(from + forward + 1);
    } else if (type === KNIGHT) KNIGHT_STEPS.forEach((d) => step(from + d));
    else if (type === KING) {
      KING_STEPS.forEach((d) => step(from + d));
      if (this.castling & (us === WHITE ? 1 : 4)) step(from + 2);
      if (this.castling & (us === WHITE ? 2 : 8)) step(from - 2);
    } else if (type) {
      const lines = [...(type === ROOK ? [] : DIAGONALS), ...(type === BISHOP ? [] : STRAIGHTS)];
      for (const d of lines) for (let to = from + d; step(to); to += d);
    }
    return out;
  }

  /** Every piece on the board as { sq, type, color }. */
  pieces() {
    const list = [];
    for (let sq = 0; sq < 120; sq += 1) {
      if (!(sq & 0x88) && this.board[sq]) {
        list.push({ sq, type: this.board[sq] & 7, color: this.board[sq] >> 3 });
      }
    }
    return list;
  }

  /**
   * True if `color` could deliver checkmate by some series of legal moves, however unlikely.
   * Judged on material, which is what decides a flag fall or a resignation.
   */
  canEverMate(color) {
    const all = this.pieces().filter((p) => p.type !== KING);
    const own = all.filter((p) => p.color === color);
    const other = all.filter((p) => p.color !== color);
    if (own.length === 0) return false;
    if (own.some((p) => p.type === PAWN || p.type === ROOK || p.type === QUEEN)) return true;
    if (own.some((p) => p.type === KNIGHT)) {
      // A lone knight mates only if the other side has something to block its own king with.
      return own.length > 1 || other.some((p) => p.type !== QUEEN);
    }
    // Only bishops: mate needs a bishop of the other shade, or a pawn or knight to help.
    const shade = (p) => ((p.sq >> 4) + p.sq) & 1;
    const bishops = all.filter((p) => p.type === BISHOP);
    const oneShade = bishops.every((p) => shade(p) === shade(bishops[0]));
    return !oneShade || all.some((p) => p.type === PAWN || p.type === KNIGHT);
  }

  insufficientMaterial() {
    return !this.canEverMate(WHITE) && !this.canEverMate(BLACK);
  }

  /**
   * Dead position by blockade: only kings and pawns, every pawn permanently stuck, and
   * neither king able to reach a pawn it could take. Nothing can ever change, so no
   * checkmate is possible (FIDE 5.2.2).
   */
  lockedPosition() {
    const b = this.board;
    const pawns = [];
    for (const p of this.pieces()) {
      if (p.type === PAWN) pawns.push(p);
      else if (p.type !== KING) return false;
    }
    if (!pawns.length || this.enPassantAvailable()) return false;

    const guarded = [new Set(), new Set()]; // squares each side's pawns attack
    for (const { sq, color } of pawns) {
      const forward = color === WHITE ? 16 : -16;
      if ((b[sq + forward] & 7) !== PAWN) return false;
      for (const side of [-1, 1]) {
        const target = sq + forward + side;
        if (target & 0x88) continue;
        if ((b[target] & 7) === PAWN && b[target] >> 3 !== color) return false;
        guarded[color].add(target);
      }
    }
    for (const color of [WHITE, BLACK]) {
      const seen = new Set([this.kings[color]]);
      const queue = [this.kings[color]];
      while (queue.length) {
        const sq = queue.pop();
        for (const step of KING_STEPS) {
          const to = sq + step;
          if (to & 0x88 || seen.has(to) || guarded[color ^ 1].has(to)) continue;
          if ((b[to] & 7) === PAWN) {
            if (b[to] >> 3 !== color) return false;
            continue;
          }
          seen.add(to);
          queue.push(to);
        }
      }
    }
    return true;
  }
}

/** Counts positions reachable in `depth` plies: the standard check of a move generator. */
export function perft(pos, depth) {
  if (depth === 0) return 1;
  let nodes = 0;
  for (const m of pos.pseudoMoves()) {
    if (pos.make(m)) nodes += perft(pos, depth - 1);
    pos.unmake();
  }
  return nodes;
}

const REASONS = {
  checkmate: 'checkmate',
  resignation: 'resignation',
  timeout: 'time',
  stalemate: 'stalemate',
  'insufficient-material': 'insufficient material',
  'locked-position': 'dead position',
  fivefold: 'fivefold repetition',
  'seventy-five-move': 'the 75-move rule',
  threefold: 'threefold repetition',
  'fifty-move': 'the 50-move rule',
  agreement: 'agreement',
  'resignation-no-mate': 'resignation, but the opponent cannot checkmate',
  'timeout-no-mate': 'time ran out, but the opponent cannot checkmate',
  abandoned: 'the opponent leaving',
};
export const reasonText = (result) => REASONS[result.reason];

export class Game {
  constructor(fen = START_FEN) {
    this.pos = new Position(fen);
    this.startFen = this.pos.fen();
    this.history = []; // { move, san, key }
    this.keys = [this.pos.repetitionKey()];
    this.result = null; // { winner: WHITE | BLACK | null, reason }
    this.settle();
  }

  get turn() {
    return this.pos.turn;
  }

  fen() {
    return this.pos.fen();
  }

  /** Legal moves as plain objects, optionally only those starting on one square ("e2"). */
  legalMoves(from) {
    if (this.result) return [];
    this.cache ??= this.pos.legalMoves().map((m) => this.describe(m));
    return from ? this.cache.filter((m) => m.from === from) : this.cache;
  }

  describe(m) {
    const kind = moveKind(m);
    const b = this.pos.board;
    const captured = kind === EN_PASSANT ? PAWN : typeOf(b[moveTo(m)]);
    return {
      code: m,
      from: squareName(moveFrom(m)),
      to: squareName(moveTo(m)),
      piece: typeOf(b[moveFrom(m)]),
      color: this.pos.turn,
      captured,
      promotion: movePromo(m),
      enPassant: kind === EN_PASSANT,
      castle: kind === CASTLE_KING ? 'king' : kind === CASTLE_QUEEN ? 'queen' : null,
    };
  }

  find({ from, to, promotion = 0 }) {
    const matches = this.legalMoves(from).filter((m) => m.to === to);
    return matches.find((m) => m.promotion === promotion);
  }

  /** Plays a legal move. Returns its record, or null if the move is not legal. */
  move(request) {
    const mv = this.find(request);
    if (!mv) return null;
    const san = this.san(mv);
    this.pos.make(mv.code);
    this.cache = null;
    this.keys.push(this.pos.repetitionKey());
    this.history.push({ ...mv, san });
    this.settle();
    return this.history.at(-1);
  }

  undo() {
    if (!this.history.length) return null;
    const last = this.history.pop();
    this.pos.unmake();
    this.keys.pop();
    this.cache = null;
    this.result = null;
    return last;
  }

  /** Applies the results that end a game on their own. Checkmate comes before the 75-move rule. */
  settle() {
    const draw = (reason) => { this.result = { winner: null, reason }; };
    if (!this.legalMoves().length) {
      if (this.pos.inCheck()) this.result = { winner: this.turn ^ 1, reason: 'checkmate' };
      else draw('stalemate');
    } else if (this.pos.insufficientMaterial()) draw('insufficient-material');
    else if (this.pos.lockedPosition()) draw('locked-position');
    else if (this.repetitions() >= 5) draw('fivefold');
    else if (this.pos.half >= 150) draw('seventy-five-move');
  }

  /** How many times the current position has occurred, this time included. */
  repetitions(key = this.keys.at(-1)) {
    return this.keys.reduce((n, k) => n + (k === key), 0);
  }

  /**
   * Draws the player to move may claim: on the current position, or by naming a move that
   * would bring the position about (FIDE 9.2 and 9.3).
   */
  claims() {
    if (this.result) return [];
    const now = [];
    if (this.repetitions() >= 3) now.push({ reason: 'threefold', move: null });
    if (this.pos.half >= 100) now.push({ reason: 'fifty-move', move: null });
    if (now.length) return now;

    const later = [];
    for (const mv of this.legalMoves()) {
      this.pos.make(mv.code);
      const fifty = this.pos.half >= 100;
      const seen = this.pos.half >= 4 ? this.repetitions(this.pos.repetitionKey()) + 1 : 1;
      this.pos.unmake();
      if (seen >= 3) later.push({ reason: 'threefold', move: { ...mv, san: this.san(mv) } });
      else if (fifty) later.push({ reason: 'fifty-move', move: { ...mv, san: this.san(mv) } });
    }
    return later;
  }

  claimDraw() {
    const [claim] = this.claims();
    if (!claim) return false;
    this.result = { winner: null, reason: claim.reason };
    return true;
  }

  /** Draw by agreement needs at least one move from each player (FIDE 5.2.3). */
  canAgreeDraw() {
    return !this.result && this.history.length >= 2;
  }

  agreeDraw() {
    if (!this.canAgreeDraw()) return false;
    this.result = { winner: null, reason: 'agreement' };
    return true;
  }

  resign(color) {
    this.concede(color, 'resignation');
  }

  timeout(color) {
    this.concede(color, 'timeout');
  }

  /** The player of `color` has gone away and the other one claims the game. */
  abandon(color) {
    if (!this.result) this.result = { winner: color ^ 1, reason: 'abandoned' };
  }

  // Resigning or running out of time only loses if the opponent could still checkmate.
  concede(color, reason) {
    if (this.result) return;
    const winner = color ^ 1;
    this.result = this.pos.canEverMate(winner)
      ? { winner, reason }
      : { winner: null, reason: `${reason}-no-mate` };
  }

  /** Standard algebraic notation for a legal move in the current position. */
  san(mv) {
    let text;
    if (mv.castle) {
      text = mv.castle === 'king' ? 'O-O' : 'O-O-O';
    } else if (mv.piece === PAWN) {
      text = (mv.captured ? `${mv.from[0]}x` : '') + mv.to;
      if (mv.promotion) text += `=${letterOf(mv.promotion).toUpperCase()}`;
    } else {
      const rivals = this.legalMoves().filter(
        (m) => m.piece === mv.piece && m.to === mv.to && m.from !== mv.from,
      );
      let which = '';
      if (rivals.length) {
        if (!rivals.some((m) => m.from[0] === mv.from[0])) which = mv.from[0];
        else if (!rivals.some((m) => m.from[1] === mv.from[1])) which = mv.from[1];
        else which = mv.from;
      }
      text = letterOf(mv.piece).toUpperCase() + which + (mv.captured ? 'x' : '') + mv.to;
    }
    this.pos.make(mv.code);
    if (this.pos.inCheck()) text += this.pos.legalMoves().length ? '+' : '#';
    this.pos.unmake();
    return text;
  }

  resultCode() {
    if (!this.result) return '*';
    if (this.result.winner === null) return '1/2-1/2';
    return this.result.winner === WHITE ? '1-0' : '0-1';
  }

  pgn({ white = '?', black = '?', date = new Date(), timeControl } = {}) {
    const pad = (n) => String(n).padStart(2, '0');
    const tags = [
      ['Event', 'Casual game'],
      ['Site', '?'],
      ['Date', `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`],
      ['Round', '-'],
      ['White', white],
      ['Black', black],
      ['Result', this.resultCode()],
    ];
    if (timeControl) tags.push(['TimeControl', timeControl]);
    if (this.startFen !== START_FEN) tags.push(['SetUp', '1'], ['FEN', this.startFen]);

    const [, side, , , , full] = this.startFen.split(' ');
    let number = Number(full);
    let blackToMove = side === 'b';
    const words = [];
    this.history.forEach(({ san }, i) => {
      if (!blackToMove) words.push(`${number}.`);
      else if (i === 0) words.push(`${number}...`);
      words.push(san);
      if (blackToMove) number += 1;
      blackToMove = !blackToMove;
    });
    if (this.result) words.push(`{${reasonText(this.result).replace(/^./, (c) => c.toUpperCase())}}`);
    words.push(this.resultCode());

    const lines = [''];
    for (const word of words) {
      if (lines.at(-1).length + word.length > 78) lines.push('');
      lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + word;
    }
    const quoted = (v) => String(v).replace(/[\\"]/g, '\\$&');
    return `${tags.map(([k, v]) => `[${k} "${quoted(v)}"]`).join('\n')}\n\n${lines.join('\n')}\n`;
  }
}
