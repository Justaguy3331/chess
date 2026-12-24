# Chess

Chess in the browser, for two players on one screen or against the computer. Plain HTML, CSS and JavaScript, with nothing to install or build.

## Rules covered

| Rule | How it works here |
| --- | --- |
| Castling | Both sides, with every condition: king and rook unmoved, nothing between them, not out of, through or into check |
| En passant | Only on the very next move, and not if it would expose the king |
| Promotion | Queen, rook, bishop or knight |
| Check, checkmate, stalemate | Illegal moves are never offered; the game ends by itself |
| Threefold repetition | The player to move can claim a draw, also with the move that completes it |
| Fivefold repetition | Automatic draw |
| 50-move rule | The player to move can claim a draw |
| 75-move rule | Automatic draw, unless the last move is checkmate |
| Not enough material | Automatic draw |
| Dead position | Automatic draw when only kings and locked pawns are left and nothing can change |
| Draw by agreement | After each side has moved; playing on declines the offer |
| Resigning, running out of time | A loss, or a draw if the opponent could never checkmate |
| Touch-move | Optional, for pieces of your own |

Repetition follows the official definition: positions are the same only if the same moves are possible, including castling and en passant.

One gap: dead positions that still contain other pieces, such as a locked wall with bishops behind it, are not detected. Players can agree a draw there, or the 50-move rule applies.

The **Rules** button explains each rule and sets up a position to try it.

## Also included

- Computer opponent with three strengths
- Clocks with or without added time per move
- Move list, looking back through the game, take-back
- Copying the game as PGN or the position as FEN, and starting from any FEN
- Mouse, touch and keyboard control
- The game is kept in your browser if you close the page

## Running it locally

With [Node.js](https://nodejs.org) installed:

```
npm start
```

Then open http://localhost:8123.

## Tests

```
npm test
```

The move generator is checked against published move counts for six standard positions, and each rule has its own tests.

## Files

- `js/chess.js` - the rules
- `js/ai.js`, `js/ai-worker.js` - the computer opponent
- `js/app.js`, `js/pieces.js`, `js/rules.js` - the page
- `tests/` - the tests
