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
// Galactic mode only. What they do is described at GALACTIC_FEN.
export const SUPERNOVA = 7;
export const DRONE = 8;
export const BLACK_HOLE = 9;
export const WORMHOLE = 10;
export const LASER = 11;
export const UFO = 12;
export const MOTHERSHIP = 13;
export const COMET = 14;
export const ORBITER = 15;
export const FROST = 16;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/**
 * Galactic mode: ten files, and only the king is left of the usual pieces.
 *
 *   D Drone       one step forward, straight or diagonally, and takes the same way; two steps
 *                 straight ahead from its first row; promotes on the last row
 *   S Supernova   like a queen or a knight; its capture destroys all enemies next to that square
 *   M Mothership  any distance in straight lines; leaves a new Drone behind when it captures
 *   O Orbiter     jumps to any square exactly two away
 *   U UFO         jumps three squares straight and one aside; what it captures changes sides and
 *                 appears where the UFO came from
 *   L Laser       one step to any side without taking; takes up to three squares away in a
 *                 straight line without leaving its square
 *   C Comet       any distance diagonally, and out over one side of the board to come back in on
 *                 the other
 *   H Black hole  up to two squares in any direction; whatever lands on it vanishes with it, so a
 *                 king cannot take it
 *   F Frost moon  up to two squares in any direction, cannot take; enemies next to it cannot move
 *   W Wormhole    any distance in any direction, cannot take; swaps places with a piece of its
 *                 own side that it meets on the way
 *
 * Kings are never destroyed, frozen or captured by any of this. The usual pieces still work on
 * the wide board, for positions that are set up by hand.
 */
export const GALACTIC_FEN = 'csoulkhfwm/dddddddddd/10/10/10/10/DDDDDDDDDD/CSOULKHFWM w - - 0 1';
export const STARTS = { classic: START_FEN, galactic: GALACTIC_FEN };

// Pieces are (colour << 5 | type). A square is rank * 16 + file. The files beyond the edge of
// the board stay empty, so that a step over either side lands on one of them.
const LETTERS = ' pnbrqksdhwlumcof';
export const typeOf = (p) => p & 31;
export const colorOf = (p) => p >> 5;
export const letterOf = (type) => LETTERS[type];
/** The type for a letter, or 0. */
export const typeOfLetter = (letter) => Math.max(0, LETTERS.indexOf(letter || ' '));

export const squareName = (sq) => 'abcdefghij'[sq & 15] + ((sq >> 4) + 1);
export const squareIndex = (name) => (name.charCodeAt(1) - 49) * 16 + (name.charCodeAt(0) - 97);

// Moves are packed into one integer: from | to | promotion | kind.
export const NORMAL = 0;
export const DOUBLE_PUSH = 1;
export const EN_PASSANT = 2;
export const CASTLE_KING = 3;
export const CASTLE_QUEEN = 4;
export const SWAP = 5; // a Wormhole and a piece of its own side change places
export const SHOT = 6; // a Laser takes from where it stands
const pack = (from, to, promo = 0, kind = NORMAL) => from | (to << 7) | (promo << 14) | (kind << 19);
export const moveFrom = (m) => m & 127;
export const moveTo = (m) => (m >> 7) & 127;
export const movePromo = (m) => (m >> 14) & 31;
export const moveKind = (m) => (m >> 19) & 7;

// Castling rights bits: 1 = K, 2 = Q, 4 = k, 8 = q.
const RIGHTS = 'KQkq';

/** What depends on the width of the board. The files are those of the king and rooks at the start. */
function layout(files, king, queenRook, kingRook) {
  const squares = [];
  for (let rank = 0; rank < 8; rank += 1) for (let file = 0; file < files; file += 1) squares.push(rank * 16 + file);
  const on = new Uint8Array(256); // look up with "& 255", which also covers negative numbers
  for (const sq of squares) on[sq] = 1;
  const home = [ // king, rook, colour, in the order of RIGHTS
    [king, kingRook, WHITE],
    [king, queenRook, WHITE],
    [0x70 + king, 0x70 + kingRook, BLACK],
    [0x70 + king, 0x70 + queenRook, BLACK],
  ];
  const castleMask = new Uint8Array(128).fill(15); // rights left after something moves from or to a square
  home.forEach((pair, i) => pair.slice(0, 2).forEach((sq) => { castleMask[sq] &= ~(1 << i); }));
  return { files, squares, on, home, castleMask };
}
const LAYOUTS = { 8: layout(8, 4, 0, 7), 10: layout(10, 5, 1, 8) };

const KNIGHT_STEPS = [33, 31, 18, 14, -33, -31, -18, -14];
const KING_STEPS = [1, -1, 16, -16, 17, 15, -17, -15];
const DIAGONALS = [17, 15, -17, -15];
const STRAIGHTS = [1, -1, 16, -16];
const LONG_JUMPS = [49, 47, 19, 13, -49, -47, -19, -13]; // three squares and one
const RING = [...KNIGHT_STEPS, 2, -2, 32, -32, 34, 30, -34, -30]; // exactly two squares away
const LASER_RANGE = 3;
const DRIFT = 2; // how far a Black hole or a Frost moon goes
const PROMOTIONS = { 8: [QUEEN, ROOK, BISHOP, KNIGHT], 10: [SUPERNOVA, QUEEN, ROOK, BISHOP, KNIGHT] }; // best first
const DRONE_PROMOTIONS = [SUPERNOVA, MOTHERSHIP, ORBITER, UFO];
const LONE_LOSERS = [KNIGHT, BISHOP, UFO, COMET]; // cannot mate a bare king with only their own king to help
const NONE = [];

/** The next square on a Comet's way: over the left or right edge it goes on at the other side. */
const COMET_NEXT = new Map(DIAGONALS.map((d) => {
  const next = new Int16Array(128).fill(-1);
  const side = d === 17 || d === -15 ? 1 : 9;
  for (const sq of LAYOUTS[10].squares) {
    const rank = (sq >> 4) + (d > 0 ? 1 : -1);
    if (rank >= 0 && rank < 8) next[sq] = rank * 16 + (((sq & 15) + side) % 10);
  }
  return [d, next];
}));

/** A Drone or pawn cannot be put on a row where it could never stand. */
const homeless = (type, sq, color) => (type === DRONE && sq >> 4 === (color === WHITE ? 7 : 0))
  || (type === PAWN && (sq >> 4 === 0 || sq >> 4 === 7));

// Zobrist keys, from a fixed seed so that every run agrees.
let seed = 0x9e3779b9;
const random32 = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) | 0;
};
const table = (n) => Int32Array.from({ length: n }, random32);
const Z1 = table(64 * 128);
const Z2 = table(64 * 128);
const ZC1 = table(16);
const ZC2 = table(16);
const ZE1 = table(16);
const ZE2 = table(16);
const [ZS1, ZS2] = table(2);

export class Position {
  constructor(fen = START_FEN) {
    this.board = new Uint8Array(128);
    this.kings = [0, 0];
    this.stack = [];
    this.load(fen);
  }

  /**
   * Reads a FEN string. Throws an Error with a readable message if it is not a legal set-up.
   * Rows of ten squares make it a Galactic board.
   */
  load(fen) {
    const parts = String(fen).trim().split(/\s+/);
    const [placement, turn = 'w', castling = '-', ep = '-', half = '0', full = '1'] = parts;
    const rows = placement.split('/');
    if (rows.length !== 8) throw new Error('The position needs 8 rows separated by "/".');

    const width = (row) => row.match(/10|./g)?.reduce((n, ch) => n + (Number(ch) || 1), 0);
    const { files, squares, on, home, castleMask } = LAYOUTS[width(rows[0]) === 10 ? 10 : 8];

    const board = new Uint8Array(128);
    const kings = [[], []];
    rows.forEach((row, i) => {
      const rank = 7 - i;
      let file = 0;
      for (const ch of row.match(files === 10 ? /10|./g : /./g) ?? []) {
        if (Number(ch) > 0 && Number(ch) <= files) {
          file += Number(ch);
          continue;
        }
        const type = LETTERS.indexOf(ch.toLowerCase());
        if (type < 1 || (type > KING && files === 8)) throw new Error(`"${ch}" is not a chess piece.`);
        if (file >= files) throw new Error(`Row ${rank + 1} has more than ${files} squares.`);
        const color = ch === ch.toLowerCase() ? BLACK : WHITE;
        if (type === PAWN && (rank === 0 || rank === 7)) {
          throw new Error('Pawns cannot stand on the first or last row.');
        }
        const sq = rank * 16 + file;
        if (homeless(type, sq, color)) throw new Error('A Drone cannot stand on its last row.');
        board[sq] = (color << 5) | type;
        if (type === KING) kings[color].push(sq);
        file += 1;
      }
      if (file !== files) throw new Error(`Row ${rank + 1} does not add up to ${files} squares.`);
    });
    if (kings[0].length !== 1 || kings[1].length !== 1) {
      throw new Error('Each side needs exactly one king.');
    }
    if (turn !== 'w' && turn !== 'b') throw new Error('The side to move must be "w" or "b".');
    if (!/^(-|K?Q?k?q?)$/.test(castling)) throw new Error('The castling field is not valid.');
    if (!/^\d+$/.test(half) || !/^\d+$/.test(full)) throw new Error('The move counters must be numbers.');

    Object.assign(this, { files, squares, on, castleMask, board });
    this.kings = [kings[0][0], kings[1][0]];
    this.turn = turn === 'w' ? WHITE : BLACK;
    this.half = Number(half);
    this.full = Math.max(1, Number(full));
    this.stack = [];

    // Keep only the castling rights that the pieces on the board allow.
    this.castling = 0;
    home.forEach(([king, rook, color], i) => {
      const present = board[king] === ((color << 5) | KING) && board[rook] === ((color << 5) | ROOK);
      if (castling.includes(RIGHTS[i]) && present) this.castling |= 1 << i;
    });

    this.ep = -1;
    if (ep !== '-') {
      const sq = /^[a-j][36]$/.test(ep) ? squareIndex(ep) : -1;
      if (!on[sq & 255]) throw new Error('The en passant square is not valid.');
      const back = this.turn === WHITE ? -16 : 16;
      const rankOk = sq >> 4 === (this.turn === WHITE ? 5 : 2);
      const pawnThere = board[sq + back] === (((this.turn ^ 1) << 5) | PAWN);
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
    for (const sq of this.squares) {
      if (!this.board[sq]) continue;
      a ^= Z1[this.board[sq] * 128 + sq];
      b ^= Z2[this.board[sq] * 128 + sq];
    }
    a ^= ZC1[this.castling];
    b ^= ZC2[this.castling];
    if (this.ep >= 0) {
      a ^= ZE1[this.ep & 15];
      b ^= ZE2[this.ep & 15];
    }
    this.h1 = a;
    this.h2 = b;
  }

  placement() {
    const rows = [];
    for (let rank = 7; rank >= 0; rank -= 1) {
      let row = '';
      let gap = 0;
      for (let file = 0; file < this.files; file += 1) {
        const p = this.board[rank * 16 + file];
        if (!p) {
          gap += 1;
          continue;
        }
        if (gap) row += gap;
        gap = 0;
        row += p >> 5 ? LETTERS[p & 31] : LETTERS[p & 31].toUpperCase();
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
    if (this.files === 10) return this.attackedWide(sq, by);
    const { board: b, on } = this;
    const c = by << 5;
    const queen = c | QUEEN;
    const pawnRow = by === WHITE ? -16 : 16;
    for (let side = -1; side <= 1; side += 2) {
      const s = sq + pawnRow + side;
      if (on[s & 255] && b[s] === (c | PAWN)) return true;
    }
    for (let i = 0; i < 8; i += 1) {
      const n = sq + KNIGHT_STEPS[i];
      if (on[n & 255] && b[n] === (c | KNIGHT)) return true;
      const k = sq + KING_STEPS[i];
      if (on[k & 255] && b[k] === (c | KING)) return true;
    }
    for (let i = 0; i < 4; i += 1) {
      let d = DIAGONALS[i];
      for (let s = sq + d; on[s & 255]; s += d) {
        const p = b[s];
        if (!p) continue;
        if (p === (c | BISHOP) || p === queen) return true;
        break;
      }
      d = STRAIGHTS[i];
      for (let s = sq + d; on[s & 255]; s += d) {
        const p = b[s];
        if (!p) continue;
        if (p === (c | ROOK) || p === queen) return true;
        break;
      }
    }
    return false;
  }

  /** The same for the wide board, with all its pieces. A frozen piece attacks nothing. */
  attackedWide(sq, by) {
    const { board: b, on } = this;
    const ahead = by === WHITE ? 16 : -16;
    for (let i = 0; i < 8; i += 1) {
      const step = KING_STEPS[i];
      const straight = i < 4;
      for (let s = sq + step, n = 1; on[s & 255]; s += step, n += 1) {
        const p = b[s];
        if (!p) continue;
        if (p >> 5 !== by) break;
        const type = p & 31;
        let hits = false;
        if (type === SUPERNOVA || type === QUEEN) hits = true;
        else if (type === MOTHERSHIP || type === ROOK) hits = straight;
        else if (type === BISHOP) hits = !straight;
        else if (type === LASER) hits = straight && n <= LASER_RANGE;
        else if (type === BLACK_HOLE) hits = n <= DRIFT;
        else if (type === KING) hits = n === 1;
        else if (type === DRONE) hits = n === 1 && step !== 1 && step !== -1 && (step > 0) !== (ahead > 0);
        else if (type === PAWN) hits = n === 1 && !straight && (step > 0) !== (ahead > 0);
        if (hits && !this.frozen(s)) return true;
        break;
      }
    }
    for (let i = 0; i < 16; i += 1) {
      const s = sq + RING[i];
      if (!on[s & 255] || !b[s] || b[s] >> 5 !== by) continue;
      const type = b[s] & 31;
      if ((type === ORBITER || (i < 8 && (type === KNIGHT || type === SUPERNOVA))) && !this.frozen(s)) return true;
    }
    for (let i = 0; i < 8; i += 1) {
      const s = sq + LONG_JUMPS[i];
      if (on[s & 255] && b[s] === ((by << 5) | UFO) && !this.frozen(s)) return true;
    }
    for (const next of COMET_NEXT.values()) {
      for (let s = next[sq]; s >= 0; s = next[s]) {
        if (!b[s]) continue;
        if (b[s] === ((by << 5) | COMET) && !this.frozen(s)) return true;
        break;
      }
    }
    return false;
  }

  /** Is the piece on `sq` held by an enemy Frost moon next to it? Kings never are. */
  frozen(sq) {
    const { board: b, on } = this;
    const p = b[sq];
    if ((p & 31) === KING) return false;
    const moon = ((p >> 5 ^ 1) << 5) | FROST;
    for (let i = 0; i < 8; i += 1) {
      const s = sq + KING_STEPS[i];
      if (on[s & 255] && b[s] === moon) return true;
    }
    return false;
  }

  inCheck(color = this.turn) {
    return this.attacked(this.kings[color], color ^ 1);
  }

  /** Moves that follow how the pieces move, but may still leave the own king in check. */
  pseudoMoves(capturesOnly = false) {
    const out = [];
    const { board: b, on, squares } = this;
    const promotions = PROMOTIONS[this.files];
    const us = this.turn;
    const forward = us === WHITE ? 16 : -16;
    const startRank = us === WHITE ? 1 : 6;
    const lastRank = us === WHITE ? 7 : 0;
    const cold = this.files === 10 && b.includes(((us ^ 1) << 5) | FROST);

    for (let at = 0; at < squares.length; at += 1) {
      const from = squares[at];
      const p = b[from];
      if (!p || p >> 5 !== us) continue;
      const type = p & 31;
      if (cold && this.frozen(from)) continue;
      if (type > SUPERNOVA) {
        this.galacticMoves(out, from, type, capturesOnly);
        continue;
      }

      if (type === PAWN) {
        const one = from + forward;
        if (!b[one]) {
          if (one >> 4 === lastRank) {
            for (const promo of promotions) out.push(pack(from, one, promo));
          } else if (!capturesOnly) {
            out.push(pack(from, one));
            const two = one + forward;
            if (from >> 4 === startRank && !b[two]) out.push(pack(from, two, 0, DOUBLE_PUSH));
          }
        }
        for (const side of [-1, 1]) {
          const to = one + side;
          if (!on[to & 255]) continue;
          if (b[to] && b[to] >> 5 !== us) {
            if (to >> 4 === lastRank && (b[to] & 31) !== BLACK_HOLE) for (const promo of promotions) out.push(pack(from, to, promo));
            else out.push(pack(from, to));
          } else if (to === this.ep) {
            out.push(pack(from, to, 0, EN_PASSANT));
          }
        }
        continue;
      }

      if (type === KNIGHT || type === KING || type === SUPERNOVA) {
        const steps = type === KING ? KING_STEPS : KNIGHT_STEPS;
        for (let i = 0; i < 8; i += 1) {
          const to = from + steps[i];
          if (!on[to & 255]) continue;
          if (type === KING && (b[to] & 31) === BLACK_HOLE) continue; // it would vanish as well
          if (b[to] ? b[to] >> 5 !== us : !capturesOnly) out.push(pack(from, to));
        }
        if (type === KING && !capturesOnly) this.castlingMoves(out, from);
        if (type !== SUPERNOVA) continue;
      }

      const first = type === ROOK ? STRAIGHTS : DIAGONALS;
      for (let set = 0; set < (type === QUEEN || type === SUPERNOVA ? 2 : 1); set += 1) {
        const steps = set ? STRAIGHTS : first;
        for (let i = 0; i < 4; i += 1) {
          for (let to = from + steps[i]; on[to & 255]; to += steps[i]) {
            if (!b[to]) {
              if (!capturesOnly) out.push(pack(from, to));
              continue;
            }
            if (b[to] >> 5 !== us) out.push(pack(from, to));
            break;
          }
        }
      }
    }
    return out;
  }

  /** The moves of one of the pieces that only Galactic mode has, apart from the Supernova. */
  galacticMoves(out, from, type, capturesOnly) {
    const { board: b, on } = this;
    const us = this.turn;
    /** Goes along a line. `takes` and `moves` say what the piece may do there. */
    const glide = (step, range, takes, moves) => {
      for (let to = from + step, n = 1; n <= range && on[to & 255]; to += step, n += 1) {
        if (b[to]) return takes && b[to] >> 5 !== us ? to : -1;
        if (moves && !capturesOnly) out.push(pack(from, to));
      }
      return -1;
    };
    const jump = (steps) => {
      for (let i = 0; i < steps.length; i += 1) {
        const to = from + steps[i];
        if (on[to & 255] && (b[to] ? b[to] >> 5 !== us : !capturesOnly)) out.push(pack(from, to));
      }
    };

    if (type === DRONE) {
      const forward = us === WHITE ? 16 : -16;
      for (let side = -1; side <= 1; side += 1) {
        const to = from + forward + side;
        if (!on[to & 255] || (b[to] && b[to] >> 5 === us)) continue;
        if (to >> 4 === (us === WHITE ? 7 : 0) && (b[to] & 31) !== BLACK_HOLE) {
          for (const promo of DRONE_PROMOTIONS) out.push(pack(from, to, promo));
        } else if (b[to] || !capturesOnly) out.push(pack(from, to));
      }
      const two = from + 2 * forward;
      const first = from >> 4 === (us === WHITE ? 1 : 6);
      if (first && !capturesOnly && !b[from + forward] && !b[two]) out.push(pack(from, two));
    } else if (type === ORBITER) jump(RING);
    else if (type === UFO) jump(LONG_JUMPS);
    else if (type === MOTHERSHIP) {
      for (const step of STRAIGHTS) {
        const hit = glide(step, 9, true, true);
        if (hit >= 0) out.push(pack(from, hit));
      }
    } else if (type === BLACK_HOLE || type === FROST) {
      for (const step of KING_STEPS) {
        const hit = glide(step, DRIFT, type === BLACK_HOLE, true);
        if (hit >= 0) out.push(pack(from, hit));
      }
    } else if (type === LASER) {
      for (const step of KING_STEPS) glide(step, 1, false, true);
      for (const step of STRAIGHTS) {
        const hit = glide(step, LASER_RANGE, true, false);
        if (hit >= 0) out.push(pack(from, hit, 0, SHOT));
      }
    } else if (type === WORMHOLE) {
      if (capturesOnly) return;
      for (const step of KING_STEPS) {
        let to = from + step;
        for (; on[to & 255] && !b[to]; to += step) out.push(pack(from, to));
        if (on[to & 255] && b[to] >> 5 === us && !homeless(b[to] & 31, from, us)) out.push(pack(from, to, 0, SWAP));
      }
    } else if (type === COMET) {
      const start = out.length;
      for (const next of COMET_NEXT.values()) {
        for (let to = next[from]; to >= 0; to = next[to]) {
          // Five rows away, the two ways round meet on the same square.
          const move = pack(from, to);
          const known = out.indexOf(move, start) >= 0;
          if (b[to]) {
            if (b[to] >> 5 !== us && !known) out.push(move);
            break;
          }
          if (!capturesOnly && !known) out.push(move);
        }
      }
    }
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

  /** The squares whose pieces a move destroys besides the one it captures: a Supernova's blast. */
  blast(m) {
    const { board: b, on } = this;
    const p = b[moveFrom(m)];
    const to = moveTo(m);
    if ((p & 31) !== SUPERNOVA || !b[to]) return NONE;
    const out = [];
    for (let i = 0; i < 8; i += 1) {
      const sq = to + KING_STEPS[i];
      if (on[sq & 255] && b[sq] && b[sq] >> 5 !== p >> 5 && (b[sq] & 31) !== KING) out.push(sq);
    }
    return out;
  }

  /** The type of the piece that a capture brings onto the square the capturing piece came from, or 0. */
  leaves(m) {
    const { board: b } = this;
    const from = moveFrom(m);
    const captured = b[moveTo(m)] & 31;
    if (!captured || moveKind(m) === SWAP) return 0;
    const type = b[from] & 31;
    const left = type === MOTHERSHIP ? DRONE : type === UFO && captured !== BLACK_HOLE ? captured : 0;
    return left && !homeless(left, from, b[from] >> 5) ? left : 0;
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
    const captured = kind === SWAP ? 0 : this.board[capSq];
    const p = this.board[from];
    const type = p & 31;
    const hits = type === SUPERNOVA ? this.blast(m) : NONE;
    const blasted = hits.length ? hits.map((sq) => [sq, this.board[sq]]) : NONE;
    const left = type === MOTHERSHIP || type === UFO ? this.leaves(m) : 0;

    this.stack.push({
      m, p, there: this.board[to], captured, capSq, blasted,
      castling: this.castling, ep: this.ep, half: this.half, full: this.full,
      h1: this.h1, h2: this.h2,
    });

    if (captured) this.lift(capSq);
    if (kind === SWAP) {
      const other = this.lift(to);
      this.lift(from);
      this.put(p, to);
      this.put(other, from);
      if ((other & 31) === KING) this.kings[us] = from;
    } else if (kind !== SHOT) {
      this.lift(from);
      // Whatever lands on a Black hole vanishes with it.
      if ((captured & 31) !== BLACK_HOLE) this.put(promo ? (us << 5) | promo : p, to);
      if (left) this.put((us << 5) | left, from);
      if (type === KING) this.kings[us] = to;
    }
    if (kind === CASTLE_KING) this.put(this.lift(to + 1), to - 1);
    if (kind === CASTLE_QUEEN) this.put(this.lift(to - 2), to + 1);

    this.h1 ^= ZC1[this.castling];
    this.h2 ^= ZC2[this.castling];
    this.castling &= this.castleMask[from] & this.castleMask[to];
    for (let i = 0; i < hits.length; i += 1) {
      this.lift(hits[i]);
      this.castling &= this.castleMask[hits[i]];
    }
    this.h1 ^= ZC1[this.castling];
    this.h2 ^= ZC2[this.castling];

    if (this.ep >= 0) {
      this.h1 ^= ZE1[this.ep & 15];
      this.h2 ^= ZE2[this.ep & 15];
    }
    this.ep = kind === DOUBLE_PUSH ? to + back : -1;
    if (this.ep >= 0) {
      this.h1 ^= ZE1[this.ep & 15];
      this.h2 ^= ZE2[this.ep & 15];
    }

    this.half = captured || type === PAWN || type === DRONE ? 0 : this.half + 1;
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
    b[to] = u.there;
    b[from] = u.p;
    if (u.capSq !== to) b[u.capSq] = u.captured;
    for (let i = 0; i < u.blasted.length; i += 1) b[u.blasted[i][0]] = u.blasted[i][1];
    if ((u.p & 31) === KING) this.kings[us] = from;
    else if (kind === SWAP && (u.there & 31) === KING) this.kings[us] = to;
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
    const type = p & 31;
    const us = p >> 5;
    const out = [];
    const step = (to) => {
      if (this.on[to & 255]) out.push(to);
      return this.on[to & 255] === 1;
    };
    const glide = (steps, range) => {
      for (const d of steps) for (let to = from + d, n = 1; n <= range && step(to); to += d) n += 1;
    };
    if (type === PAWN || type === DRONE) {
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
    } else if (type === ORBITER) RING.forEach((d) => step(from + d));
    else if (type === UFO) LONG_JUMPS.forEach((d) => step(from + d));
    else if (type === BLACK_HOLE || type === FROST) glide(KING_STEPS, DRIFT);
    else if (type === LASER) {
      glide(STRAIGHTS, LASER_RANGE);
      glide(DIAGONALS, 1);
    } else if (type === COMET) {
      const reached = new Set();
      for (const next of COMET_NEXT.values()) for (let to = next[from]; to >= 0; to = next[to]) reached.add(to);
      out.push(...reached);
    } else if (type === ROOK || type === MOTHERSHIP) glide(STRAIGHTS, 9);
    else if (type === BISHOP) glide(DIAGONALS, 9);
    else if (type) {
      if (type === SUPERNOVA) KNIGHT_STEPS.forEach((d) => step(from + d));
      glide(KING_STEPS, 9);
    }
    // A square with a piece of one's own can be aimed at to take back there, should that piece be taken.
    return out.filter((to) => {
      const there = this.board[to];
      if (!there || there >> 5 !== us || type === WORMHOLE) return true;
      if ((there & 31) === KING || type === FROST) return false;
      const straight = (to & 15) === (from & 15) || to >> 4 === from >> 4;
      if (type === PAWN) return !straight;
      if (type === LASER) return straight;
      return type !== KING || Math.abs(to - from) !== 2;
    });
  }

  /**
   * The position as it would be if `color` made these moves in a row without an answer. That is
   * what a player sees who has several premoves waiting. Each is { from, to } with square numbers.
   */
  ahead(moves, color) {
    const pos = Object.create(Position.prototype);
    Object.assign(pos, this, { board: this.board.slice(), kings: [...this.kings], stack: [], ep: -1 });
    for (const { from, to } of moves) {
      const p = pos.board[from];
      const type = p & 31;
      if (!p || p >> 5 !== color) break;
      const there = pos.board[to];
      let kind = NORMAL;
      if (type === KING && Math.abs(to - from) === 2) kind = to > from ? CASTLE_KING : CASTLE_QUEEN;
      else if (type === WORMHOLE && there >> 5 === color && there) kind = SWAP;
      else if (type === LASER) {
        const near = KING_STEPS.includes(to - from);
        if (!near || there) kind = SHOT;
      }
      // Aiming at a square of one's own means taking back there, so by then that piece is gone.
      if (there && there >> 5 === color && kind !== SWAP) pos.lift(to);
      const last = to >> 4 === (color === WHITE ? 7 : 0);
      const promo = last && type === PAWN ? PROMOTIONS[pos.files][0] : last && type === DRONE ? SUPERNOVA : 0;
      pos.turn = color;
      pos.make(pack(from, to, promo, kind));
    }
    pos.turn = this.turn;
    return pos;
  }

  /** Every piece on the board as { sq, type, color }. */
  pieces() {
    const list = [];
    for (const sq of this.squares) {
      if (this.board[sq]) list.push({ sq, type: this.board[sq] & 31, color: this.board[sq] >> 5 });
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
    if (own.some((p) => p.type > KING)) return this.canMateWide(own, other);
    if (own.some((p) => [PAWN, ROOK, QUEEN].includes(p.type))) return true;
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

  /** The same with Galactic pieces: only some of them can mate on their own, and two cannot even give check. */
  canMateWide(own, other) {
    const armed = own.filter((p) => p.type !== WORMHOLE && p.type !== FROST);
    if (!armed.length) return false;
    return own.length > 1 || other.length > 0 || !LONE_LOSERS.includes(armed[0].type);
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
    const { board: b, on } = this;
    const pawns = [];
    for (const p of this.pieces()) {
      if (p.type === PAWN) pawns.push(p);
      else if (p.type !== KING) return false;
    }
    if (!pawns.length || this.enPassantAvailable()) return false;

    const guarded = [new Set(), new Set()]; // squares each side's pawns attack
    for (const { sq, color } of pawns) {
      const forward = color === WHITE ? 16 : -16;
      if ((b[sq + forward] & 31) !== PAWN) return false;
      for (const side of [-1, 1]) {
        const target = sq + forward + side;
        if (!on[target & 255]) continue;
        if ((b[target] & 31) === PAWN && b[target] >> 5 !== color) return false;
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
          if (!on[to & 255] || seen.has(to) || guarded[color ^ 1].has(to)) continue;
          if ((b[to] & 31) === PAWN) {
            if (b[to] >> 5 !== color) return false;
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

  /** 'classic' or 'galactic' */
  get variant() {
    return this.pos.files === 10 ? 'galactic' : 'classic';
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
    const there = typeOf(b[moveTo(m)]);
    const captured = kind === EN_PASSANT ? PAWN : kind === SWAP ? 0 : there;
    return {
      code: m,
      from: squareName(moveFrom(m)),
      to: squareName(moveTo(m)),
      piece: typeOf(b[moveFrom(m)]),
      color: this.pos.turn,
      captured,
      blasted: this.pos.blast(m).map((sq) => ({ square: squareName(sq), type: typeOf(b[sq]) })),
      promotion: movePromo(m),
      enPassant: kind === EN_PASSANT,
      castle: kind === CASTLE_KING ? 'king' : kind === CASTLE_QUEEN ? 'queen' : null,
      swap: kind === SWAP ? there : 0, // the piece a Wormhole changes places with
      shot: kind === SHOT, // taken from afar
      swallowed: captured === BLACK_HOLE && kind !== SHOT, // the capturing piece is gone too
      leaves: this.pos.leaves(m), // the piece that appears where the capturing one came from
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
        (m) => m.piece === mv.piece && m.to === mv.to && m.from !== mv.from && m.promotion === mv.promotion,
      );
      let which = '';
      if (rivals.length) {
        if (!rivals.some((m) => m.from[0] === mv.from[0])) which = mv.from[0];
        else if (!rivals.some((m) => m.from[1] === mv.from[1])) which = mv.from[1];
        else which = mv.from;
      }
      text = letterOf(mv.piece).toUpperCase() + which + (mv.captured ? 'x' : mv.swap ? '~' : '') + mv.to;
      if (mv.promotion) text += `=${letterOf(mv.promotion).toUpperCase()}`;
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
    if (this.variant === 'galactic') tags.push(['Variant', 'Galactic']);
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
