// The pieces as the player sees them: drawings as inline SVG, names, and what they do.
// Colours come from the stylesheet, apart from the one accent colour of each Galactic piece.

import {
  PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, SUPERNOVA, DRONE, BLACK_HOLE, WORMHOLE, LASER, UFO,
  MOTHERSHIP, COMET, ORBITER, FROST,
} from './chess.js';

const base = '<path d="M27 76h46c4 3 6.500 7 6.500 12h-59c0-5 2.500-9 6.500-12z"/>';
const small = '<path d="M35 77h30c3 3 5 6 5 11H30c0-5 2-8 5-11z"/>';
const SHAPES = {
  [PAWN]: `<path d="M50 21a13.500 13.500 0 0 1 8.300 24.200c3 1 4.700 2.900 4.700 5.300h-6c.6 11 4.600 19 12 25.500H31c7.400-6.500 11.400-14.500 12-25.500h-6c0-2.400 1.700-4.300 4.700-5.300A13.500 13.500 0 0 1 50 21z"/>${base}`,
  [KNIGHT]: `<path d="M34 76c0-13 7-19 13-28-6 3-10 3.500-14 3-3 5-7 8-11.500 7C17 57 15 53 16 49c3-10 9-17 15-25 1-4 1-8 0-13 5 1.500 9 4.500 12 8 17-1 29 8 32.500 24C78 54 77.500 66 76 76z"/>${base}<path class="line" d="M52 27c10 4 15 13 16 27"/><circle class="dot" cx="37" cy="32" r="3"/>`,
  [BISHOP]: `<circle cx="50" cy="15" r="5.500"/><path d="M50 20.500c10.500 8 18 17 18 27.500 0 7-4 11.500-9.500 13.500L63 76H37l4.500-14.500C36 59.500 32 55 32 48c0-10.500 7.500-19.500 18-27.500z"/>${base}<path class="line" d="M50 34v16M42 42h16"/>`,
  [ROOK]: `<path d="M27 19h11v8h7v-8h10v8h7v-8h11v20l-8 7 2.500 30h-35L35 46l-8-7z"/>${base}<path class="line" d="M36 46h28"/>`,
  [QUEEN]: `<path d="M20 31l13 19 2.500-28L46 47l4-29 4 29 10.500-25L67 50l13-19-9 45H29z"/>${base}<circle cx="19" cy="28" r="5"/><circle cx="35" cy="19" r="5"/><circle cx="50" cy="15" r="5"/><circle cx="65" cy="19" r="5"/><circle cx="81" cy="28" r="5"/><path class="line" d="M31 65c12-3.500 26-3.500 38 0"/>`,
  [KING]: `<path d="M46.500 8h7v6.500H60v7h-6.500V31h-7v-9.500H40v-7h6.500z"/><path d="M50 40c4-9 13-13 21-10.500 10 3 14 12.500 10.500 22C79 59 73 67 71 76H29c-2-9-8-17-10.500-24.500C15 42 19 32.500 29 29.500 37 27 46 31 50 40z"/>${base}<path class="line" d="M50 41v22M31 66c12-3.500 26-3.500 38 0"/>`,

  [SUPERNOVA]: `<path d="M41 56h18l7 20H34z"/>${base}<path d="M50 4l6.100 19.200 13-4.300-4.300 13L84 38l-19.200 6.100 4.300 13-13-4.300L50 72l-6.100-19.200-13 4.300 4.300-13L16 38l19.200-6.100-4.300-13 13 4.300z"/><circle class="tint" cx="50" cy="38" r="9"/>`,
  // A little round robot with fins and one eye.
  [DRONE]: `<path d="M44 62h12l4 15H40z"/>${small}<path d="M50 32V22"/><circle class="tint" cx="50" cy="20" r="4"/><path d="M36 42 20 34v26l16-7zM64 42l16-8v26l-16-7z"/><circle cx="50" cy="48" r="18"/><circle class="tint" cx="50" cy="48" r="8"/><circle class="dot" cx="50" cy="48" r="3.200"/>`,
  // A long hull with a bridge on top, lit windows and a hangar.
  [MOTHERSHIP]: `<path d="M41 64h18l5 12H36z"/>${base}<path d="M36 38V25h9v-9h10v9h9v13z"/><path d="M8 50l20-13h44l20 13-16 16H24z"/><path class="glow" d="M24 49h4M36 49h4M48 49h4M60 49h4M72 49h4"/><path class="tint" d="M40 58h20l-4 8H44z"/><path class="line" d="M50 21v10"/>`,
  // A planet with a ring and a moon on it.
  [ORBITER]: `<path d="M43 58h14l6 18H37z"/>${base}<g transform="rotate(-18 50 40)"><ellipse class="glow" cx="50" cy="40" rx="39" ry="11"/></g><circle cx="50" cy="40" r="20"/><g transform="rotate(-18 50 40)"><path class="glow" d="M11 40a39 11 0 0 0 78 0"/></g><circle class="tint" cx="85" cy="24" r="6.500"/>`,
  // A saucer with a glass dome and its beam.
  [UFO]: `<path class="beam" d="M36 54h28l15 35H21z"/><path class="tint" d="M31 40a19 21 0 0 1 38 0z"/><path class="line edge" d="M31 40a19 21 0 0 1 38 0"/><path d="M50 36c22 0 41 5 41 11.500S72 60 50 60 9 54 9 47.500 28 36 50 36z"/><circle class="tint" cx="26" cy="48" r="4"/><circle class="tint" cx="42" cy="51" r="4"/><circle class="tint" cx="58" cy="51" r="4"/><circle class="tint" cx="74" cy="48" r="4"/>`,
  // A gun turret, with a charged tip.
  [LASER]: `<path d="M38 60h24l6 16H32z"/>${base}<path d="M44 38V20h12v18z"/><path d="M30 38h40l5 12-8 12H33l-8-12z"/><path class="line" d="M39 27h22M39 33h22"/><circle class="tint" cx="50" cy="13" r="7.500"/><circle class="tint" cx="50" cy="50" r="5.500"/>`,
  // A burning head with its tail behind it.
  [COMET]: `<path d="M42 60h16l5 16H37z"/>${base}<path d="M26 38C42 26 62 20 91 6 84 28 76 48 58 64z"/><path class="tint" d="M36 38c14-9 28-15 45-23-6 13-14 27-26 38z"/><circle cx="41" cy="49" r="18"/><circle class="dot" cx="35" cy="45" r="3.200"/><circle class="dot" cx="46" cy="54" r="2.600"/><circle class="dot" cx="47" cy="43" r="1.800"/>`,
  // Nothing at all, with light bent around it.
  [BLACK_HOLE]: `<path d="M41 62h18l5 14H36z"/>${base}<circle cx="50" cy="40" r="29"/><circle class="void" cx="50" cy="40" r="17"/><path class="glow" d="M50 18a22 22 0 0 1 22 22M50 62a22 22 0 0 1-22-22"/><g transform="rotate(-14 50 40)"><path class="glow" d="M8 40c10 9 74 9 84 0"/></g>`,
  // A crystal of ice.
  [FROST]: `<path d="M42 64h16l5 12H37z"/>${base}<path d="M50 6l27 16v32L50 70 23 54V22z"/><path class="glow" d="M50 18v40M33 28l34 20M67 28 33 48M44 22l6 5 6-5M44 54l6-5 6 5"/>`,
  // A doorway with a spiral in it.
  [WORMHOLE]: `<path d="M38 66h24l5 10H33z"/>${base}<ellipse cx="50" cy="40" rx="29" ry="34"/><ellipse class="void" cx="50" cy="40" rx="20" ry="25"/><path class="glow" d="M50 41c2-4 8-2 7 4-1 8-13 9-15-1-2-12 9-19 17-13M50 60c6 0 10-3 13-8"/>`,
};
const TINT = {
  [SUPERNOVA]: '#f5a80f', [DRONE]: '#27aeda', [MOTHERSHIP]: '#f0603a', [ORBITER]: '#4b86f5', [UFO]: '#36c768',
  [LASER]: '#ee2f5b', [COMET]: '#ffb52e', [BLACK_HOLE]: '#a659f2', [FROST]: '#56c8ee', [WORMHOLE]: '#e34fcf',
};
export const tintOf = (type) => TINT[type];

const cache = {};
/** SVG markup for a piece; `type` and `color` as in chess.js. */
export function pieceSvg(type, color) {
  return (cache[type * 2 + color] ??=
    `<svg class="piece ${color ? 'black' : 'white'}" viewBox="0 0 100 100" aria-hidden="true"${TINT[type] ? ` style="--tint:${TINT[type]}"` : ''}>${SHAPES[type]}</svg>`);
}

/** Names, what each piece is worth in pawns, and what the Galactic ones do. */
export const INFO = {
  [PAWN]: { name: 'pawn', value: 1 },
  [KNIGHT]: { name: 'knight', value: 3 },
  [BISHOP]: { name: 'bishop', value: 3 },
  [ROOK]: { name: 'rook', value: 5 },
  [QUEEN]: { name: 'queen', value: 9 },
  [KING]: { name: 'king', value: 0, text: 'One step in any direction, as always. It cannot take a Black hole, and it does not castle here. A Wormhole can swap it to safety.' },
  [DRONE]: { name: 'Drone', value: 1, text: 'One step forward, straight or diagonally, and it takes the same way. From its first row it may go two straight ahead. On the last row it is promoted.' },
  [SUPERNOVA]: { name: 'Supernova', value: 15, text: 'Moves like a queen or a knight. When it takes something, every enemy next to that square blows up as well, except the king.' },
  [MOTHERSHIP]: { name: 'Mothership', value: 7, text: 'Any distance in a straight line. Whenever it takes something, it leaves a new Drone on the square it came from.' },
  [ORBITER]: { name: 'Orbiter', value: 5, text: 'Jumps to any square exactly two away, over whatever is in between.' },
  [LASER]: { name: 'Laser', value: 5, text: 'Moves one step. Shoots up to three squares in a straight line, and takes without leaving its square.' },
  [UFO]: { name: 'UFO', value: 4, text: 'Jumps three squares straight and one to the side. What it takes joins your side, on the square the UFO came from.' },
  [BLACK_HOLE]: { name: 'Black hole', value: 4, text: 'Up to two squares in any direction. Whatever lands on it vanishes with it, so a king cannot take it. A Laser can shoot it safely.' },
  [COMET]: { name: 'Comet', value: 4, text: 'Any distance diagonally. It flies out over the left or right edge of the board and comes back in on the other side.' },
  [FROST]: { name: 'Frost moon', value: 3, text: 'Up to two squares in any direction, but it cannot take. Enemies next to it are frozen and cannot move, except the king.' },
  [WORMHOLE]: { name: 'Wormhole', value: 3, text: 'Any distance in any direction, but it cannot take. It swaps places with a piece of yours that it meets, even with the king.' },
};
export const nameOf = (type) => INFO[type].name;
