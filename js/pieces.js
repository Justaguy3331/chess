// The piece drawings, as inline SVG. Colours come from the stylesheet.

import { PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, SUPERNOVA } from './chess.js';

const base = '<path d="M27 76h46c4 3 6.500 7 6.500 12h-59c0-5 2.500-9 6.500-12z"/>';
const SHAPES = {
  [PAWN]: `<path d="M50 21a13.500 13.500 0 0 1 8.300 24.200c3 1 4.700 2.900 4.700 5.300h-6c.6 11 4.600 19 12 25.500H31c7.400-6.500 11.400-14.500 12-25.500h-6c0-2.400 1.700-4.300 4.700-5.300A13.500 13.500 0 0 1 50 21z"/>${base}`,
  [KNIGHT]: `<path d="M34 76c0-13 7-19 13-28-6 3-10 3.500-14 3-3 5-7 8-11.500 7C17 57 15 53 16 49c3-10 9-17 15-25 1-4 1-8 0-13 5 1.500 9 4.500 12 8 17-1 29 8 32.500 24C78 54 77.500 66 76 76z"/>${base}<path class="line" d="M52 27c10 4 15 13 16 27"/><circle class="dot" cx="37" cy="32" r="3"/>`,
  [BISHOP]: `<circle cx="50" cy="15" r="5.500"/><path d="M50 20.500c10.500 8 18 17 18 27.500 0 7-4 11.500-9.500 13.500L63 76H37l4.500-14.500C36 59.500 32 55 32 48c0-10.500 7.500-19.500 18-27.500z"/>${base}<path class="line" d="M50 34v16M42 42h16"/>`,
  [ROOK]: `<path d="M27 19h11v8h7v-8h10v8h7v-8h11v20l-8 7 2.500 30h-35L35 46l-8-7z"/>${base}<path class="line" d="M36 46h28"/>`,
  [QUEEN]: `<path d="M20 31l13 19 2.500-28L46 47l4-29 4 29 10.500-25L67 50l13-19-9 45H29z"/>${base}<circle cx="19" cy="28" r="5"/><circle cx="35" cy="19" r="5"/><circle cx="50" cy="15" r="5"/><circle cx="65" cy="19" r="5"/><circle cx="81" cy="28" r="5"/><path class="line" d="M31 65c12-3.500 26-3.500 38 0"/>`,
  [SUPERNOVA]: `<path d="M41 56h18l7 20H34z"/>${base}<path d="M50 4l6.100 19.200 13-4.300-4.300 13L84 38l-19.200 6.100 4.300 13-13-4.300L50 72l-6.100-19.200-13 4.300 4.300-13L16 38l19.200-6.100-4.300-13 13 4.300z"/><circle class="core" cx="50" cy="38" r="9"/>`,
  [KING]: `<path d="M46.500 8h7v6.500H60v7h-6.500V31h-7v-9.500H40v-7h6.500z"/><path d="M50 40c4-9 13-13 21-10.500 10 3 14 12.500 10.500 22C79 59 73 67 71 76H29c-2-9-8-17-10.500-24.500C15 42 19 32.500 29 29.500 37 27 46 31 50 40z"/>${base}<path class="line" d="M50 41v22M31 66c12-3.500 26-3.500 38 0"/>`,
};

const cache = {};
/** SVG markup for a piece; `type` and `color` as in chess.js. */
export function pieceSvg(type, color) {
  return (cache[type * 2 + color] ??=
    `<svg class="piece ${color ? 'black' : 'white'}" viewBox="0 0 100 100" aria-hidden="true">${SHAPES[type]}</svg>`);
}
