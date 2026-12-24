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

Pick **Galactic** under New game or when challenging somebody. The board has ten files, and only the king is left of the usual pieces. Clicking a piece during a game shows what it does.

| Piece | Letter | What it does |
| --- | --- | --- |
| Drone | D | One step forward, straight or diagonally, and takes the same way. Two straight ahead from its first row. Promoted on the last row |
| Supernova | S | Moves like a queen or a knight. When it takes, every enemy next to that square is destroyed as well, except the king |
| Mothership | M | Any distance in a straight line. When it takes, it leaves a new Drone on the square it came from |
| Orbiter | O | Jumps to any square exactly two away |
| Laser | L | Moves one step without taking. Shoots up to three squares in a straight line and stays where it is |
| UFO | U | Jumps three squares straight and one to the side. What it takes changes sides and appears where the UFO came from |
| Black hole | H | Up to two squares in any direction. Whatever lands on it vanishes with it, so a king cannot take it. A Laser can shoot it safely |
| Comet | C | Any distance diagonally, out over the left or right edge and back in on the other side |
| Frost moon | F | Up to two squares, cannot take. Enemies next to it are frozen: they cannot move or give check. Kings are not affected |
| Wormhole | W | Any distance in any direction, cannot take. Swaps places with a piece of its own side that it meets, also with the king |

- A Drone is promoted to a Supernova, Mothership, Orbiter or UFO.
- There is no castling and no en passant. Check, checkmate and all kinds of draws work as in normal chess.
- The line-up was chosen by letting the computer play itself from many different ones and keeping one that is close to even.

The starting position as FEN: `csoulkhfwm/dddddddddd/10/10/10/10/DDDDDDDDDD/CSOULKHFWM w - - 0 1`

## Playing online

Enter a name, and everyone who has the page open shows up under **Players online**. **Challenge** asks somebody to a game of normal chess or Galactic, as Bullet (1+0, 2+1), Blitz (3+2, 5+0), Rapid (10+0, 15+10), Classical (30+0) or without a clock. 3+2 means 3 minutes each, plus 2 seconds for every move. Draw offers, resigning, rematches and reloading the page in the middle of a game all work. If an opponent disappears, the win can be claimed after 45 seconds.

GitHub Pages only serves files, so names, challenges and moves travel through two free public MQTT servers, `broker.emqx.io` and `broker.hivemq.com`. What that means:

- Anyone can read what passes through them, so a name should not be anything private.
- They come without any guarantee. The page uses both at once and carries on if one fails; if both are down, only online play stops.
- Every message is signed with a key made in the player's browser, so others cannot move for a player. Both browsers check every move against the rules.
- There are no accounts: names are not reserved, and two players can use the same one.
- Each player's own browser keeps that player's clock. That is fine among friends, but it is no protection against a modified page.

## Also included

- Premoves against the computer and online: plan as many moves ahead as you like while the other side is thinking, also onto one of your own pieces to take back at once if it gets taken. If one of them turns out to be impossible, it is not played and the rest are cancelled
- A result screen when a game ends: won, lost or drawn, and why
- Sounds for moves, captures, every special Galactic move and the end of a game, computed in the browser and easy to turn off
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

The move generator is checked against published move counts for six standard positions, and each rule has its own tests. For Galactic mode, a second and much simpler set of rules plays along through random games, and both have to agree on every move. Premoves are checked to cover every legal move. Online games are tested over a simulated connection that loses half of the messages.

## Files

- `js/chess.js` - the rules
- `js/ai.js`, `js/ai-worker.js` - the computer opponent
- `js/online.js` - challenges, and keeping both boards of an online game equal
- `js/net.js`, `js/mqtt.js` - players online, signed messages, and the connection
- `js/sound.js` - the sounds
- `js/app.js`, `js/pieces.js`, `js/rules.js` - the page
- `tests/` - the tests
