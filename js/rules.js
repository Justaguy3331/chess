// The rules list. Entries with `fen` can be tried on the board; `moves` are played first.

import {
  GALACTIC_FEN, DRONE, SUPERNOVA, MOTHERSHIP, ORBITER, LASER, UFO, BLACK_HOLE, COMET, FROST, WORMHOLE,
} from './chess.js';
import { INFO } from './pieces.js';

const SHUFFLE = 'g1f3 g8f6 f3g1 f6g8 ';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** A piece of Galactic mode, explained as everywhere else, with a position to try it. */
const piece = (type, fen, hint) => ({ name: INFO[type].name, text: INFO[type].text, type, fen, hint });

export const RULES = [
  {
    group: 'Playing here',
    items: [
      {
        name: 'Premoves',
        text: 'While the other side is thinking you can already make your next moves, as many as you like. They are played one by one, each as soon as it is your turn. You can also premove onto one of your own pieces: if it gets taken there, you take back at once. If one of them is not legal by then, it and all the following ones are cancelled. Press Escape, right-click or click an empty square to cancel them yourself. A premoved promotion becomes a queen, or a Supernova in Galactic mode.',
      },
    ],
  },
  {
    group: 'Galactic mode',
    items: [
      {
        name: 'The board',
        text: 'Ten files, and only the king is left of the usual pieces. Check, checkmate and all kinds of draws work as in normal chess. There is no castling and no en passant. Click a piece during a game to read what it does.',
        fen: GALACTIC_FEN,
        hint: 'This is how a Galactic game starts.',
      },
      piece(DRONE, '5k4/2d7/10/6d3/5d4/4D5/8D1/5K4 w - - 0 1', 'The Drone on e3 can take the one on f4, or go to d4 or e4.'),
      piece(SUPERNOVA, '3o1k1f1m/dd2dddudd/7dd1/10/3S6/10/DD3DDD2/3O1K2M1 w - - 0 1', 'Take on a7 or g7 with the Supernova on d4 and watch what stands next to it.'),
      piece(MOTHERSHIP, '5k4/3d6/10/7o2/10/3M6/7D2/5K4 w - - 0 1', 'Take on d7 with the Mothership. A Drone stays behind on d3.'),
      piece(ORBITER, '5k4/10/2d1u5/3dd5/4O5/3DD5/10/5K4 w - - 0 1', 'Pick up the Orbiter on e4. It can jump over the Drones and take on c6 or e6.'),
      piece(LASER, '5k4/10/4o5/10/10/2u1L5/3DD5/5K4 w - - 0 1', 'Take on e6 or c3 with the Laser on e3. It stays where it is.'),
      piece(UFO, '5k4/2m1d5/10/10/3U6/10/5D4/5K4 w - - 0 1', 'Take the Mothership on c7 with the UFO on d4. It is yours then, on d4.'),
      piece(BLACK_HOLE, '5k4/4o5/10/4H5/10/10/3L6/5K4 b - - 0 1', 'Black to move: take the Black hole on e5 with the Orbiter, and both are gone.'),
      piece(COMET, '7k2/10/3o6/10/10/10/9C/5K4 w - - 0 1', 'Take the Orbiter on d6 with the Comet on j2: out over the right edge, and back in on the left.'),
      piece(FROST, '5k4/10/3m6/2F1u5/10/10/3L6/5K4 b - - 0 1', 'Black to move: the Mothership next to the Frost moon is frozen. The UFO is not.'),
      piece(WORMHOLE, '5k4/7W2/2m7/10/10/10/9m/5K1S2 w - - 0 1', 'Move the Wormhole from h7 onto the Supernova on h1, and they swap places.'),
      {
        name: 'Promoting a Drone',
        text: 'A Drone that reaches the last row becomes a Supernova, Mothership, Orbiter or UFO. You choose.',
        fen: '5k4/D9/10/10/10/10/9D/5K4 w - - 0 1',
        hint: 'Push the Drone to a8 or b8.',
      },
    ],
  },
  {
    group: 'Special moves',
    items: [
      {
        name: 'Castling',
        text: 'The king moves two squares towards a rook, and the rook jumps to its other side. Neither may have moved, and nothing may stand between them.',
        fen: 'r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 9',
        hint: 'Move the white king two squares to either side.',
      },
      {
        name: 'When castling is not allowed',
        text: 'Not while in check, and not if the king would cross or land on an attacked square. The rook may be attacked.',
        fen: '4k3/8/8/8/8/5r2/8/R3K2R w KQ - 0 1',
        hint: 'The black rook covers f1, so White can only castle on the left.',
      },
      {
        name: 'En passant',
        text: 'When a pawn steps two squares and lands beside an enemy pawn, that pawn may take it as if it had moved one. Only on the very next move.',
        fen: 'rnbqkbnr/pppppppp/8/4P3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2',
        moves: 'd7d5',
        hint: 'Take the d5 pawn by moving e5 to d6.',
      },
      {
        name: 'Promotion',
        text: 'A pawn that reaches the last row becomes a queen, rook, bishop or knight. You choose, even if you still have that piece.',
        fen: '1n6/P5kp/8/8/8/8/6KP/8 w - - 0 1',
        hint: 'Push the pawn to a8, or take on b8.',
      },
    ],
  },
  {
    group: 'Check and the end of the game',
    items: [
      {
        name: 'Check and pins',
        text: 'You must get out of check, and no move may leave your own king in check. A piece that shields its king may not step away.',
        fen: '4r1k1/8/8/8/8/8/4N3/R3K3 w Q - 0 1',
        hint: 'The knight on e2 is pinned and has no moves.',
      },
      {
        name: 'Checkmate',
        text: 'The king is in check and no legal move gets it out. The game is won.',
        fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
        hint: 'Move the rook to d8.',
      },
      {
        name: 'Stalemate',
        text: 'The player to move is not in check but has no legal move. The game is a draw.',
        fen: '7k/8/5K2/6Q1/8/8/8/8 w - - 0 1',
        hint: 'Queen to g6 throws away the win.',
      },
      {
        name: 'Resigning',
        text: 'A player may give up at any time and loses, unless the opponent has nothing left that could ever checkmate. Then it is a draw.',
      },
      {
        name: 'Running out of time',
        text: 'With a clock, the player whose time runs out loses. If the opponent could never checkmate, it is a draw.',
      },
    ],
  },
  {
    group: 'Draws',
    items: [
      {
        name: 'Threefold repetition',
        text: 'When the same position comes up for the third time, the player to move may claim a draw. It counts as the same only if the same moves are possible, including castling and en passant.',
        fen: START,
        moves: SHUFFLE + 'g1f3 g8f6 f3g1',
        hint: 'Black can claim now with Ng8, or play it and let White claim.',
      },
      {
        name: 'Fivefold repetition',
        text: 'The fifth time ends the game without a claim.',
        fen: START,
        moves: SHUFFLE.repeat(3) + 'g1f3 g8f6 f3g1',
        hint: 'Knight back to g8 is the fifth time.',
      },
      {
        name: '50-move rule',
        text: 'After 50 moves by each side with no capture and no pawn move, the player to move may claim a draw.',
        fen: '8/8/4k3/8/8/3RK3/4P3/8 w - - 98 90',
        hint: 'One move each completes 50. A pawn move starts the count again.',
      },
      {
        name: '75-move rule',
        text: 'After 75 such moves the game ends without a claim, unless the last move is checkmate.',
        fen: '8/8/4k3/8/8/3RK3/4P3/8 w - - 149 115',
        hint: 'Any king or rook move ends the game. A pawn move does not.',
      },
      {
        name: 'Not enough material',
        text: 'If neither side could ever checkmate with the pieces left, the game is over at once: king against king, a lone bishop or knight, or bishops that all stand on one colour.',
        fen: '7k/8/8/8/8/8/r7/K7 w - - 0 1',
        hint: 'Take the rook with the king.',
      },
      {
        name: 'Dead position',
        text: 'If the pawns are locked for good and neither king can get past, no checkmate is possible and the game is drawn.',
        fen: '4k3/8/1p1p1p1p/pPpPpPpP/P1P1P3/6P1/8/4K3 w - - 0 1',
        hint: 'Push the pawn from g3 to g4 to close the wall.',
      },
      {
        name: 'Agreement',
        text: 'Once each side has made a move, a player may offer a draw. Playing a move turns the offer down.',
      },
    ],
  },
];
