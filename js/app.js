// The page: draws the board, takes input, runs the clocks, and talks to the computer player.
// Every question about the rules goes to the Game object in chess.js.

import {
  Game, Position, START_FEN, WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
  squareName, moveFrom, moveTo, movePromo, reasonText,
} from './chess.js';
import { pieceSvg } from './pieces.js';
import { RULES } from './rules.js';

const $ = (id) => document.getElementById(id);
const SIDE = ['White', 'Black'];
const PIECE_NAME = { [PAWN]: 'pawn', [KNIGHT]: 'knight', [BISHOP]: 'bishop', [ROOK]: 'rook', [QUEEN]: 'queen', [KING]: 'king' };
const PIECE_VALUE = { [PAWN]: 1, [KNIGHT]: 3, [BISHOP]: 3, [ROOK]: 5, [QUEEN]: 9, [KING]: 0 };
const STORE = 'chess.game.v1';
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// ---- State ---------------------------------------------------------------

/** One game and everything around it. Replaced as a whole while trying out a rule. */
const newTable = (fen, settings) => ({
  game: new Game(fen),
  settings, // { mode, level, human, clock: { base, inc } | null, touch }
  clocks: settings.clock ? [settings.clock.base * 1000, settings.clock.base * 1000] : null,
  clockLog: [], // clocks before each move, so that a take-back restores them
  offer: null, // colour that has offered a draw
  offeredAt: -1, // move count when the last offer was made
  note: '', // short message under the headline
  score: null, // the computer's own view of its last move
});
const DEFAULTS = { mode: 'two', level: 'medium', human: WHITE, clock: null, touch: false };

let table = newTable(START_FEN, DEFAULTS);
let parked = null; // the real game, while a rule is being tried
let practice = null;
let flipped = false;
let picked = null; // selected square, e.g. "e2"
let committed = false; // touch-move: the picked piece has to be moved
let viewing = null; // number of moves shown, or null for the current position
let promoting = null; // { from, to } while the promotion picker is open
let drag = null;
let focusSquare = 'e2';
let lastTick = performance.now();

const humanTurn = () =>
  !table.game.result && (table.settings.mode === 'two' || table.game.turn === table.settings.human);

// ---- Board ---------------------------------------------------------------

const squares = new Map();

function layBoard() {
  const board = $('board');
  board.replaceChildren();
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const file = flipped ? 7 - col : col;
      const rank = flipped ? row : 7 - row;
      const name = 'abcdefgh'[file] + (rank + 1);
      const sq = squares.get(name) ?? el('button', { type: 'button' });
      sq.dataset.sq = name;
      sq.replaceChildren();
      sq.shown = undefined;
      if (col === 0) sq.append(el('span', { className: 'coord rank', textContent: rank + 1, ariaHidden: 'true' }));
      if (row === 7) sq.append(el('span', { className: 'coord file', textContent: name[0], ariaHidden: 'true' }));
      squares.set(name, sq);
      board.append(sq);
    }
  }
}

function positionShown() {
  if (viewing === null) return table.game.pos;
  const pos = new Position(table.game.startFen);
  table.game.history.slice(0, viewing).forEach((mv) => pos.make(mv.code));
  return pos;
}

function drawBoard() {
  const { game } = table;
  const pos = positionShown();
  const live = viewing === null;
  const plies = live ? game.history.length : viewing;
  const last = game.history[plies - 1];
  const targets = new Map(picked ? game.legalMoves(picked).map((m) => [m.to, m]) : []);
  const checked = pos.inCheck() ? squareName(pos.kings[pos.turn]) : null;

  for (const [name, sq] of squares) {
    const code = pos.board[(name.charCodeAt(1) - 49) * 16 + name.charCodeAt(0) - 97];
    if (sq.shown !== code) {
      sq.querySelector('.piece')?.remove();
      if (code) sq.insertAdjacentHTML('beforeend', pieceSvg(code & 7, code >> 3));
      sq.shown = code;
    }
    const target = targets.get(name);
    const mine = live && humanTurn() && code && code >> 3 === game.turn;
    const shade = (name.charCodeAt(0) + name.charCodeAt(1)) % 2 ? '' : ' dark';
    sq.className = `sq${shade}`
      + (mine ? ' mine' : '')
      + (last && (last.from === name || last.to === name) ? ' last' : '')
      + (picked === name ? ' picked' : '')
      + (target ? ' target' : '')
      + (target?.captured ? ' takes' : '')
      + (checked === name ? ' check' : '');
    sq.tabIndex = name === focusSquare ? 0 : -1;
    sq.ariaPressed = picked === name ? 'true' : null;
    sq.ariaLabel = name
      + (code ? `, ${SIDE[code >> 3].toLowerCase()} ${PIECE_NAME[code & 7]}` : ', empty')
      + (checked === name ? ', in check' : '')
      + (target ? (target.captured ? ', can take here' : ', can move here') : '');
  }
}

/** Slides a piece that has just been drawn on `to` in from `from`. */
function slide(from, to) {
  const piece = squares.get(to).querySelector('.piece');
  if (!piece || calmMotion.matches) return;
  const a = squares.get(from).getBoundingClientRect();
  const b = squares.get(to).getBoundingClientRect();
  squares.get(to).style.zIndex = 5;
  piece.animate(
    [{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }],
    { duration: 170, easing: 'cubic-bezier(.3,.1,.2,1)' },
  ).onfinish = () => { squares.get(to).style.zIndex = ''; };
}

function slideMove(mv, { backwards = false, skipMain = false } = {}) {
  const go = (from, to) => (backwards ? slide(to, from) : slide(from, to));
  if (!skipMain) go(mv.from, mv.to);
  if (mv.castle) {
    const row = mv.from[1];
    if (mv.castle === 'king') go(`h${row}`, `f${row}`);
    else go(`a${row}`, `d${row}`);
  }
}

// ---- Everything around the board -----------------------------------------

function drawPlayers() {
  const { game, settings } = table;
  const plies = viewing ?? game.history.length;
  const taken = [[], []];
  for (const mv of game.history.slice(0, plies)) if (mv.captured) taken[mv.color].push(mv.captured);
  const worth = [0, 0];
  for (const p of positionShown().pieces()) worth[p.color] += PIECE_VALUE[p.type];

  for (const [id, color] of [['player-top', flipped ? WHITE : BLACK], ['player-bottom', flipped ? BLACK : WHITE]]) {
    const box = $(id);
    box.className = `player ${SIDE[color].toLowerCase()}`;
    const captured = el('span', { className: 'captured' });
    captured.innerHTML = taken[color].sort((a, b) => a - b).map((t) => pieceSvg(t, color ^ 1)).join('');
    const lead = worth[color] - worth[color ^ 1];
    if (lead > 0) captured.append(el('span', { className: 'lead', textContent: `+${lead}` }));
    box.replaceChildren(el('span', { className: 'name', textContent: playerName(color) }), captured);
    if (table.clocks) {
      const clock = el('span', { className: 'clock', role: 'timer' });
      clock.dataset.color = color;
      box.append(clock);
    }
  }
  drawClocks();
}

function playerName(color) {
  const { settings } = table;
  if (settings.mode === 'two') return SIDE[color];
  return color === settings.human ? `${SIDE[color]} (you)` : `${SIDE[color]} (computer, ${settings.level})`;
}

function clockText(ms) {
  const left = Math.max(0, ms);
  if (left < 20000) return `0:${(Math.floor(left / 100) / 10).toFixed(1).padStart(4, '0')}`;
  const total = Math.ceil(left / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  return h ? `${h}:${pad(m)}:${pad(total % 60)}` : `${m}:${pad(total % 60)}`;
}

function drawClocks() {
  if (!table.clocks) return;
  for (const node of document.querySelectorAll('.clock')) {
    const color = Number(node.dataset.color);
    node.textContent = clockText(table.clocks[color]);
    node.classList.toggle('running', !table.game.result && table.game.turn === color);
    node.classList.toggle('low', table.clocks[color] < 20000);
  }
}

const ENDINGS = {
  checkmate: 'by checkmate',
  resignation: 'by resignation',
  timeout: 'on time',
  stalemate: 'Stalemate: no legal move, and not in check.',
  'insufficient-material': 'Neither side has enough pieces left to checkmate.',
  'locked-position': 'Dead position: the pawns are locked and no checkmate is possible.',
  fivefold: 'The same position came up five times.',
  'seventy-five-move': '75 moves each without a capture or pawn move.',
  threefold: 'Claimed: the same position came up three times.',
  'fifty-move': 'Claimed: 50 moves each without a capture or pawn move.',
  agreement: 'Both players agreed.',
  'resignation-no-mate': 'A player resigned, but the other has no way to checkmate.',
  'timeout-no-mate': 'Time ran out, but the other player has no way to checkmate.',
};

function drawStatus() {
  const { game, settings, note } = table;
  const { result } = game;
  const sub = $('subline');
  let headline;
  let line = note;
  if (result) {
    headline = result.winner === null ? 'Draw' : `${SIDE[result.winner]} wins`;
    line = ENDINGS[result.reason];
  } else {
    const waiting = settings.mode === 'ai' && !humanTurn();
    headline = waiting ? `${SIDE[game.turn]} is thinking` : `${SIDE[game.turn]} to move`;
    if (game.pos.inCheck()) line = `${SIDE[game.turn]} is in check.`;
  }
  $('headline').textContent = headline;
  sub.textContent = line;
  sub.classList.toggle('alert', !result && game.pos.inCheck());
  document.title = result ? `${headline} - Chess` : 'Chess';
}

function drawPrompts() {
  const { game, settings, offer } = table;
  const rows = [];
  const button = (text, onclick, quiet) =>
    el('button', { type: 'button', className: `btn${quiet ? ' quiet' : ''}`, textContent: text, onclick });

  if (viewing !== null) {
    rows.push(el('div', { className: 'row' },
      el('p', { textContent: 'You are looking at an earlier position.' }),
      button('Go to current position', () => show(null), true)));
  }
  if (!game.result && offer !== null) {
    rows.push(el('div', { className: 'row' },
      el('p', { textContent: `${SIDE[offer]} offers a draw. ${SIDE[offer ^ 1]} decides:` }),
      button('Accept draw', () => { game.agreeDraw(); finish(); }),
      button('Decline', () => { table.offer = null; table.note = `${SIDE[offer ^ 1]} declined the draw.`; render(); }, true)));
  }
  if (!game.result && humanTurn()) {
    const [claim] = game.claims();
    if (claim) {
      let text = `Claim draw: ${reasonText(claim)}`;
      if (claim.move && claim.reason === 'threefold') text = `Claim draw with ${claim.move.san}: threefold repetition`;
      if (claim.move && claim.reason === 'fifty-move') text = 'Claim draw: your next move completes 50 moves';
      rows.push(el('div', { className: 'row' }, button(text, () => { game.claimDraw(); finish(); })));
    }
  }
  if (game.result && !practice) {
    rows.push(el('div', { className: 'row' }, button('Play again', () => start(START_FEN, settings))));
  }
  $('prompts').replaceChildren(...rows);
}

function drawWatch() {
  const { game } = table;
  const { half } = game.pos;
  const moves = Math.floor(half / 2);
  const fifty = $('fifty-text');
  fifty.textContent = half >= 100 && !game.result
    ? `${moves} moves. Draw can be claimed, automatic at 75`
    : `${moves} of ${half >= 100 ? 75 : 50} moves`;
  fifty.className = half >= 100 ? 'hot' : '';
  $('fifty-bar').style.width = `${Math.min(100, half)}%`;
  $('fifty-bar').className = half >= 100 ? 'full' : '';

  const times = game.repetitions();
  const rep = $('repetition');
  rep.textContent = times === 1 ? 'New position' : `This position: ${times} times${times >= 3 && !game.result ? ', automatic draw at 5' : ''}`;
  rep.className = times >= 3 ? 'hot' : '';

  $('castling').replaceChildren(...[WHITE, BLACK].map((color) => {
    const box = el('span', { className: 'side-rights' }, `${SIDE[color]} `);
    [['O-O', 'kingside'], ['O-O-O', 'queenside']].forEach(([text, name], i) => {
      const has = game.pos.castling & (1 << (color * 2 + i));
      box.append(el('span', {
        className: `right${has ? '' : ' gone'}`,
        textContent: text,
        title: `${SIDE[color]} ${name}: ${has ? 'still possible' : 'no longer possible'}`,
      }));
    });
    return box;
  }));

  const ep = !game.result && game.pos.enPassantAvailable();
  $('en-passant').textContent = ep ? `Possible now, on ${squareName(game.pos.ep)}` : 'Not possible now';
  $('en-passant').className = ep ? 'hot' : '';
}

function drawMoves() {
  const { game } = table;
  const list = $('moves');
  if (!game.history.length) {
    list.replaceChildren(el('li', { className: 'empty', textContent: 'No moves yet.' }));
    return;
  }
  const [, side, , , , full] = game.startFen.split(' ');
  const offset = side === 'b' ? 1 : 0;
  const current = viewing ?? game.history.length;
  const rows = [];
  game.history.forEach((mv, i) => {
    const cell = (i + offset) % 2;
    if (cell === 0 || i === 0) {
      rows.push(el('li', {}, el('span', { className: 'no', textContent: Number(full) + rows.length })));
      if (cell === 1) rows[0].append(el('span', { textContent: '…' }));
    }
    const button = el('button', { type: 'button', textContent: mv.san, onclick: () => show(i + 1) });
    if (i + 1 === current) button.setAttribute('aria-current', 'true');
    rows.at(-1).append(button);
  });
  list.replaceChildren(...rows);
  const box = list.parentElement;
  const now = list.querySelector('[aria-current]')?.closest('li');
  if (now) {
    const top = now.offsetTop - box.offsetTop;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + now.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = top + now.offsetHeight - box.clientHeight;
    }
  } else box.scrollTop = 0;
}

function drawTools() {
  const { game, settings, offer, offeredAt } = table;
  const plies = game.history.length;
  const at = viewing ?? plies;
  const first = settings.mode === 'ai' && startsWith() !== settings.human ? 1 : 0;
  $('undo').disabled = plies <= first;
  $('offer').disabled = !game.canAgreeDraw() || !humanTurn() || offer !== null || offeredAt === plies;
  $('resign').disabled = Boolean(game.result);
  document.querySelector('[data-nav=first]').disabled = at === 0;
  document.querySelector('[data-nav=back]').disabled = at === 0;
  document.querySelector('[data-nav=next]').disabled = at === plies;
  document.querySelector('[data-nav=last]').disabled = at === plies;
  $('practice').hidden = !practice;
  if (practice) {
    $('practice-title').textContent = `Trying a rule: ${practice.name}.`;
    $('practice-text').textContent = practice.hint;
  }
}

const startsWith = () => (table.game.startFen.split(' ')[1] === 'w' ? WHITE : BLACK);

function render() {
  drawBoard();
  drawPlayers();
  drawStatus();
  drawPrompts();
  drawWatch();
  drawMoves();
  drawTools();
}

// ---- Playing -------------------------------------------------------------

function unpick() {
  picked = null;
  committed = false;
  closePromotion();
}

function pick(name) {
  picked = name;
  committed = table.settings.touch && table.game.legalMoves(name).length > 0;
}

/** Tries to play from the picked square; opens the promotion picker when one is needed. */
function attempt(to, dropped = false) {
  const options = table.game.legalMoves(picked).filter((m) => m.to === to);
  if (!options.length) return false;
  if (options[0].promotion) {
    openPromotion(picked, to);
    return true;
  }
  play({ from: picked, to, promotion: 0 }, dropped);
  return true;
}

function play(request, dropped = false) {
  const { game, settings, clocks } = table;
  settleClock();
  if (game.result) return; // the flag fell first
  const before = clocks && [...clocks];
  const mover = game.turn;
  const mv = game.move(request);
  if (!mv) return;
  table.clockLog.push(before);
  if (clocks) clocks[mover] += settings.clock.inc * 1000;
  // An offer stands until the other player answers it, and playing on turns it down.
  if (table.offer !== null && table.offer !== mover) table.offer = null;
  table.note = '';
  unpick();
  viewing = null;
  render();
  slideMove(mv, { skipMain: dropped });
  save();
  letComputerPlay();
}

function finish() {
  cancelThinking();
  unpick();
  viewing = null;
  table.offer = null;
  render();
  save();
}

function takeBack() {
  const { game, settings } = table;
  cancelThinking();
  unpick();
  viewing = null;
  let undone;
  do {
    undone = game.undo();
    const clocks = table.clockLog.pop();
    if (clocks) table.clocks = [...clocks];
  } while (settings.mode === 'ai' && game.turn !== settings.human && game.history.length);
  table.offer = null;
  table.offeredAt = -1;
  table.note = '';
  lastTick = performance.now();
  render();
  if (undone) slideMove(undone, { backwards: true });
  save();
  letComputerPlay();
}

function show(plies) {
  const total = table.game.history.length;
  const from = viewing ?? total;
  const to = plies ?? total;
  unpick();
  viewing = to >= total ? null : Math.max(0, to);
  render();
  if (to === from + 1) slideMove(table.game.history[to - 1]);
  if (to === from - 1) slideMove(table.game.history[to], { backwards: true });
}

function start(fen, settings) {
  cancelThinking();
  unpick();
  table = newTable(fen, settings);
  viewing = null;
  practice = null;
  parked = null;
  lastTick = performance.now();
  setFlip(settings.mode === 'ai' && settings.human === BLACK);
  render();
  save();
  letComputerPlay();
}

function setFlip(value) {
  flipped = value;
  layBoard();
}

// ---- Trying out a rule ---------------------------------------------------

function tryRule(rule) {
  settleClock();
  save();
  cancelThinking();
  unpick();
  if (!practice) parked = { table, flipped };
  practice = rule;
  table = newTable(rule.fen, DEFAULTS);
  for (const w of (rule.moves ?? '').split(' ').filter(Boolean)) {
    table.game.move({ from: w.slice(0, 2), to: w.slice(2, 4) });
    table.clockLog.push(null);
  }
  viewing = null;
  setFlip(false);
  render();
}

function leavePractice() {
  unpick();
  practice = null;
  viewing = null;
  table = parked.table;
  lastTick = performance.now();
  setFlip(parked.flipped);
  parked = null;
  render();
  letComputerPlay();
}

// ---- Clocks --------------------------------------------------------------

function settleClock() {
  const now = performance.now();
  const passed = now - lastTick;
  lastTick = now;
  const { game, clocks } = table;
  if (!clocks || game.result) return;
  clocks[game.turn] -= passed;
  if (clocks[game.turn] > 0) return;
  clocks[game.turn] = 0;
  game.timeout(game.turn);
  finish();
}

setInterval(() => {
  if (!table.clocks || table.game.result) return;
  settleClock();
  drawClocks();
}, 100);

// ---- Computer player -----------------------------------------------------

let worker = null;
let request = 0;

function cancelThinking() {
  request += 1;
  worker?.terminate();
  worker = null;
}

function letComputerPlay() {
  const { game, settings } = table;
  if (settings.mode !== 'ai' || game.result || game.turn === settings.human) return;
  cancelThinking();
  const id = request;
  const asked = performance.now();
  worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    // A very quick answer is held back for a moment so that the move can be followed.
    setTimeout(() => {
      if (id !== request) return;
      table.score = data.score;
      if (data.score < -50 && game.claimDraw()) {
        finish();
        return;
      }
      play({
        from: squareName(moveFrom(data.move)),
        to: squareName(moveTo(data.move)),
        promotion: movePromo(data.move),
      });
    }, Math.max(0, 450 - (performance.now() - asked)));
  };
  worker.onerror = () => {
    if (id !== request) return;
    table.note = 'The computer player could not start. Reload the page to try again.';
    render();
  };
  worker.postMessage({
    id,
    startFen: game.startFen,
    moves: game.history.map((h) => h.code),
    level: settings.level,
    maxMs: table.clocks ? Math.max(40, table.clocks[game.turn] / 30) : 60000,
  });
}

function offerDraw() {
  const { game, settings } = table;
  table.offeredAt = game.history.length;
  if (settings.mode === 'two') {
    table.offer = game.turn;
    render();
    return;
  }
  // The computer accepts when it stands worse, or when a long game is level.
  const worse = table.score !== null && table.score <= -80;
  const level = table.score !== null && Math.abs(table.score) <= 25 && game.history.length >= 60;
  if ((worse || level) && game.agreeDraw()) {
    finish();
    return;
  }
  table.note = 'The computer declined the draw.';
  render();
}

// ---- Promotion picker ----------------------------------------------------

function openPromotion(from, to) {
  promoting = { from, to };
  const color = table.game.turn;
  const box = $('promotion');
  const col = flipped ? 7 - (to.charCodeAt(0) - 97) : to.charCodeAt(0) - 97;
  const atTop = (to[1] === '8') !== flipped;
  box.style.left = `${col * 12.5}%`;
  box.style.top = atTop ? '0' : 'auto';
  box.style.bottom = atTop ? 'auto' : '0';
  const order = atTop ? [QUEEN, KNIGHT, ROOK, BISHOP] : [BISHOP, ROOK, KNIGHT, QUEEN];
  box.replaceChildren(...order.map((type) => {
    const button = el('button', { type: 'button', ariaLabel: PIECE_NAME[type], title: PIECE_NAME[type] });
    button.innerHTML = pieceSvg(type, color);
    button.onclick = () => {
      const target = promoting;
      closePromotion();
      play({ ...target, promotion: type });
    };
    return button;
  }));
  box.hidden = false;
  box.querySelector('[aria-label=queen]').focus({ focusVisible: false });
}

function closePromotion() {
  promoting = null;
  $('promotion').hidden = true;
}

// ---- Board input ---------------------------------------------------------

function onSquare(name) {
  if (viewing !== null) {
    show(null);
    return;
  }
  if (promoting) {
    closePromotion();
    render();
    return;
  }
  if (!humanTurn()) return;
  if (picked && picked !== name && attempt(name)) return;
  if (committed) return;
  const code = squares.get(name).shown;
  if (picked !== name && code && code >> 3 === table.game.turn) pick(name);
  else unpick();
  render();
}

const board = $('board');
const squareAt = (x, y) => document.elementFromPoint(x, y)?.closest?.('.sq')?.dataset.sq;
let ignoreClick = false;

board.addEventListener('click', (event) => {
  if (ignoreClick) return;
  const name = event.target.closest('.sq')?.dataset.sq;
  if (!name) return;
  focusSquare = name;
  onSquare(name);
});

board.addEventListener('pointerdown', (event) => {
  const name = event.target.closest('.sq')?.dataset.sq;
  if (!name || event.button !== 0 || !squares.get(name).classList.contains('mine')) return;
  if (promoting || (committed && picked !== name)) return;
  drag = { name, id: event.pointerId, x: event.clientX, y: event.clientY, piece: null };
});

window.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.piece) {
    if (Math.hypot(dx, dy) < 5) return;
    pick(drag.name);
    render();
    drag.piece = squares.get(drag.name).querySelector('.piece');
    drag.piece.classList.add('dragging');
    squares.get(drag.name).classList.add('lifting');
  }
  drag.piece.style.transform = `translate(${dx}px, ${dy}px)`;
  const over = squareAt(event.clientX, event.clientY);
  for (const [name, sq] of squares) sq.classList.toggle('over', name === over && sq.classList.contains('target'));
});

function endDrag(event, cancelled) {
  if (!drag || event.pointerId !== drag.id) return;
  const { piece, name } = drag;
  drag = null;
  if (!piece) return;
  piece.style.transform = '';
  piece.classList.remove('dragging');
  ignoreClick = true;
  setTimeout(() => { ignoreClick = false; });
  const to = cancelled ? null : squareAt(event.clientX, event.clientY);
  if (humanTurn() && to && to !== name && attempt(to, true)) return;
  if (!committed) unpick();
  render();
}
window.addEventListener('pointerup', (event) => endDrag(event, false));
window.addEventListener('pointercancel', (event) => endDrag(event, true));

board.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  const turn = flipped ? -1 : 1;
  const file = focusSquare.charCodeAt(0) - 97 + step[0] * turn;
  const rank = Number(focusSquare[1]) - 1 + step[1] * turn;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return;
  squares.get(focusSquare).tabIndex = -1;
  focusSquare = 'abcdefgh'[file] + (rank + 1);
  squares.get(focusSquare).tabIndex = 0;
  squares.get(focusSquare).focus();
});

document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || event.target.closest?.('input, select')) return;
  const at = viewing ?? table.game.history.length;
  if (event.key === 'Escape') {
    if (promoting) closePromotion();
    else if (!committed) unpick();
    render();
  } else if (event.key === 'ArrowLeft' && at > 0) show(at - 1);
  else if (event.key === 'ArrowRight' && at < table.game.history.length) show(at + 1);
});

// ---- Buttons and dialogs -------------------------------------------------

document.querySelector('.nav').addEventListener('click', (event) => {
  const where = event.target.closest('[data-nav]')?.dataset.nav;
  const at = viewing ?? table.game.history.length;
  if (where) show({ first: 0, back: at - 1, next: at + 1, last: null }[where]);
});
$('undo').onclick = takeBack;
$('offer').onclick = offerDraw;
$('practice-back').onclick = leavePractice;
$('flip').onclick = () => {
  closePromotion();
  setFlip(!flipped);
  render();
  save();
};

function confirmFirst(title, text, yes) {
  const dialog = $('confirm-dialog');
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-yes').textContent = yes;
  dialog.returnValue = 'no';
  dialog.showModal();
  return new Promise((done) => {
    dialog.addEventListener('close', () => done(dialog.returnValue === 'yes'), { once: true });
  });
}

$('resign').onclick = async () => {
  const { game, settings } = table;
  const color = settings.mode === 'ai' ? settings.human : game.turn;
  if (!(await confirmFirst(`${SIDE[color]} resigns?`, 'This ends the game.', 'Resign'))) return;
  if (table.game !== game || game.result) return;
  game.resign(color);
  finish();
};

async function copy(button, text) {
  const label = button.dataset.label ?? button.textContent;
  button.dataset.label = label;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Could not copy';
  }
  setTimeout(() => { button.textContent = label; }, 1500);
}
$('copy-pgn').onclick = (event) => {
  const { settings } = table;
  copy(event.currentTarget, table.game.pgn({
    white: playerName(WHITE),
    black: playerName(BLACK),
    timeControl: settings.clock ? `${settings.clock.base}+${settings.clock.inc}` : undefined,
  }));
};
$('copy-fen').onclick = (event) => copy(event.currentTarget, positionShown().fen());

for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => button.closest('dialog').close();
}

const form = $('new-form');
const showAiFields = () => { $('ai-fields').hidden = form.elements.mode.value !== 'ai'; };
form.addEventListener('change', showAiFields);
$('open-new').onclick = () => {
  form.elements.fen.value = '';
  $('fen-error').textContent = '';
  showAiFields();
  $('new-dialog').showModal();
};
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const fen = data.get('fen').trim() || START_FEN;
  try {
    new Position(fen);
  } catch (error) {
    $('fen-error').textContent = error.message;
    return;
  }
  const [minutes, inc] = data.get('clock').split('+').map(Number);
  const side = data.get('side');
  const human = side === 'random' ? Math.round(Math.random()) : side === 'black' ? BLACK : WHITE;
  $('new-dialog').close();
  start(fen, {
    mode: data.get('mode'),
    level: data.get('level'),
    human,
    clock: minutes ? { base: minutes * 60, inc } : null,
    touch: data.has('touch'),
  });
});

$('rules-list').append(...RULES.map(({ group, items }) => el('section', { className: 'rules-group' },
  el('h3', { textContent: group }),
  ...items.map((rule) => {
    const row = el('div', { className: 'rule' },
      el('h4', { textContent: rule.name }), el('p', { textContent: rule.text }));
    if (rule.fen) {
      row.append(el('button', {
        type: 'button',
        className: 'btn quiet',
        textContent: 'Try it',
        ariaLabel: `Try it: ${rule.name}`,
        onclick: () => { $('rules-dialog').close(); tryRule(rule); },
      }));
    }
    return row;
  }))));
$('open-rules').onclick = () => $('rules-dialog').showModal();

// ---- Keeping the game across visits ----------------------------------------

function save() {
  if (practice) return;
  const { game, settings, clocks, clockLog, offer, offeredAt, score } = table;
  try {
    localStorage.setItem(STORE, JSON.stringify({
      startFen: game.startFen,
      moves: game.history.map((m) => [m.from, m.to, m.promotion]),
      result: game.result,
      settings, clocks, clockLog, offer, offeredAt, score, flipped,
    }));
  } catch { /* private mode or full storage: the game just is not kept */ }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    if (!saved) return;
    const next = newTable(saved.startFen, { ...DEFAULTS, ...saved.settings });
    for (const [from, to, promotion] of saved.moves) {
      if (!next.game.move({ from, to, promotion })) throw new Error('unplayable');
    }
    next.game.result ??= saved.result;
    const { clocks, clockLog, offer, offeredAt, score } = saved;
    table = Object.assign(next, { clocks, clockLog, offer, offeredAt, score });
    flipped = Boolean(saved.flipped);
  } catch {
    localStorage.removeItem(STORE);
  }
}
window.addEventListener('pagehide', () => { if (table.clocks) save(); });

restore();
layBoard();
render();
letComputerPlay();
