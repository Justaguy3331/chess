# Chess

Chess in the browser: online against friends, for two players on one screen, or against the computer. Plain HTML, CSS and JavaScript, with nothing to install or build.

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

## Galactic mode

Pick **Galactic** under New game or when challenging somebody. The board gets two more files, one on each side of the usual line-up, and each of them holds a pawn and a new piece, the **Supernova** (letter S).

- It moves like a queen or a knight.
- When it captures, every enemy piece next to that square is destroyed as well, other Supernovas included. Kings survive, and its own side is safe.
- A pawn that reaches the last row can become a Supernova too.
- Everything else is normal chess. In castling the king moves two squares as always, starting from the f-file.

The starting position as FEN: `srnbqkbnrs/pppppppppp/10/10/10/10/PPPPPPPPPP/SRNBQKBNRS w KQkq - 0 1`

## Playing online

Enter a name, and everyone who has the page open shows up under **Players online**. **Challenge** asks somebody to a game of normal chess or Galactic, as Bullet (1+0, 2+1), Blitz (3+2, 5+0), Rapid (10+0, 15+10), Classical (30+0) or without a clock. 3+2 means 3 minutes each, plus 2 seconds for every move. Draw offers, resigning, rematches and reloading the page in the middle of a game all work. If an opponent disappears, the win can be claimed after 45 seconds.

GitHub Pages only serves files, so names, challenges and moves travel through two free public MQTT servers, `broker.emqx.io` and `broker.hivemq.com`. What that means:

- Anyone can read what passes through them, so a name should not be anything private.
- They come without any guarantee. The page uses both at once and carries on if one fails; if both are down, only online play stops.
- Every message is signed with a key made in the player's browser, so others cannot move for a player. Both browsers check every move against the rules.
- There are no accounts: names are not reserved, and two players can use the same one.
- Each player's own browser keeps that player's clock. That is fine among friends, but it is no protection against a modified page.

## Also included

- Premoves against the computer and online: make your next move while the other side is thinking
- Sounds for moves, captures, challenges and the end of a game, made in the browser and easy to turn off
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

The move generator is checked against published move counts for six standard positions, and each rule has its own tests. For Galactic mode, a second and much simpler set of rules plays along through random games, and both have to agree on every move. Online games are tested over a simulated connection that loses half of the messages.

## Files

- `js/chess.js` - the rules
- `js/ai.js`, `js/ai-worker.js` - the computer opponent
- `js/online.js` - challenges, and keeping both boards of an online game equal
- `js/net.js`, `js/mqtt.js` - players online, signed messages, and the connection
- `js/sound.js` - the sounds
- `js/app.js`, `js/pieces.js`, `js/rules.js` - the page
- `tests/` - the tests
