// The page: draws the board, takes input, runs the clocks, and connects the board to the
// computer player (ai.js) or to somebody online (net.js, online.js).
// Every question about the rules goes to the Game object in chess.js.

import {
  Game, Position, START_FEN, STARTS, WHITE, BLACK,
  KNIGHT, BISHOP, ROOK, QUEEN, KING, SUPERNOVA, COMET, UFO, MOTHERSHIP, WORMHOLE,
  squareName, squareIndex, typeOf, colorOf, moveFrom, moveTo, movePromo, reasonText,
} from './chess.js';
import { INFO, nameOf, pieceSvg, tintOf } from './pieces.js';
import { RULES } from './rules.js';
import { playSound, setSound, soundOn, wakeSound } from './sound.js';
import { Net, cleanName, createIdentity } from './net.js';
import {
  Challenges, conclude, merge, moveCode, newOnline, offerStands, parseMove, snapshot, speedOf,
} from './online.js';

const $ = (id) => document.getElementById(id);
const SIDE = ['White', 'Black'];
const GALACTIC_TEXT = 'Ten files, and ten new pieces: only the king is left from normal chess. Motherships, UFOs, Lasers, Black holes and more. Click a piece during the game to read what it does.';
const STORE = 'chess.game.v1';
const NAME_STORE = 'chess.name';
// Kept per tab, so that a reload continues the game and a second tab is a second player.
const ONLINE_STORE = 'chess.online.v1';
const KEY_STORE = 'chess.key.v1';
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
  settings, // { mode: two | ai | online, level, human, clock: { base, inc } | null, touch }
  clocks: settings.clock ? [settings.clock.base * 1000, settings.clock.base * 1000] : null,
  clockLog: [], // clocks before each move, so that a take-back restores them
  offer: null, // colour that has offered a draw
  offeredAt: -1, // move count when the last offer was made
  note: '', // short message under the headline
  score: null, // the computer's own view of its last move
  online: null, // see newOnline() in online.js
  goneSince: null, // when the online opponent disappeared
  flagAt: null, // when the online opponent's clock reached zero here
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
let queue = []; // premoves, { from, to, back }, played one by one; `back` if it takes back on a square of ours
let asked = null; // { type, color } of the Galactic piece that is being explained
let drag = null;
let focusSquare = 'e2';
let lastTick = performance.now();

let myName = '';

const humanTurn = () =>
  !table.game.result && (table.settings.mode === 'two' || table.game.turn === table.settings.human);
const canPremove = () =>
  viewing === null && !table.game.result && table.settings.mode !== 'two' && table.game.turn !== table.settings.human;
/** The colour whose pieces may be touched now. */
const myColor = () => (table.settings.mode === 'two' ? table.game.turn : table.settings.human);
const onlineActive = () => Boolean(table.online && !table.game.result);

// ---- Board ---------------------------------------------------------------

const squares = new Map();
const boardFiles = () => table.game.pos.files;

/** Where a square is on the screen, counted from the top left. */
function placeOf(name) {
  const sq = squareIndex(name);
  const [file, rank] = [sq & 15, sq >> 4];
  return flipped ? { col: boardFiles() - 1 - file, row: rank } : { col: file, row: 7 - rank };
}

/** Lays out the squares, and gives the page the look of the mode that is being played. */
function layBoard() {
  const { variant, pos: { files } } = table.game;
  const board = $('board');
  document.documentElement.dataset.variant = variant;
  $('mode-title').textContent = variant === 'galactic' ? 'Galactic' : 'Chess';
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor;
  $('effects').replaceChildren();
  board.replaceChildren();
  for (const name of squares.keys()) if ((squareIndex(name) & 15) >= files) squares.delete(name);
  if (!squares.has(focusSquare)) focusSquare = 'e2';
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < files; col += 1) {
      const file = flipped ? files - 1 - col : col;
      const rank = flipped ? row : 7 - row;
      const name = squareName(rank * 16 + file);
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

/** The current position, with the waiting premoves already made. New premoves start from here. */
const planned = () => table.game.pos.ahead(
  queue.map(({ from, to }) => ({ from: squareIndex(from), to: squareIndex(to) })), myColor(),
);

function drawBoard() {
  const { game } = table;
  const pos = canPremove() ? planned() : positionShown();
  const live = viewing === null;
  // The piece in hand may just have been taken, or may be somewhere else without its premoves.
  const held = picked && pos.board[squareIndex(picked)];
  if (picked && live && !(held && colorOf(held) === myColor())) unpick();
  const plies = live ? game.history.length : viewing;
  const last = game.history[plies - 1];
  const early = canPremove();
  let targets = new Map();
  if (picked && early) targets = new Map(pos.premoves(squareIndex(picked)).map((sq) => [squareName(sq), {}]));
  else if (picked) targets = new Map(game.legalMoves(picked).map((m) => [m.to, m]));
  const real = live ? game.pos : pos;
  const checked = real.inCheck() ? squareName(real.kings[real.turn]) : null;
  const order = new Map(); // which premoves go to a square, counted from 1
  queue.forEach(({ to }, i) => order.set(to, [...(order.get(to) ?? []), i + 1]));
  const starts = new Set(queue.map((p) => p.from));
  const backs = new Set(queue.filter((p) => p.back).map((p) => p.to));

  for (const [name, sq] of squares) {
    const code = pos.board[squareIndex(name)];
    if (sq.shown !== code) {
      sq.querySelector('.piece')?.remove();
      if (code) sq.insertAdjacentHTML('beforeend', pieceSvg(typeOf(code), colorOf(code)));
      sq.shown = code;
    }
    const target = targets.get(name);
    const takes = target && (early ? Boolean(code) : Boolean(target.captured));
    const mine = live && (early || humanTurn()) && code && colorOf(code) === myColor();
    const cold = code && game.variant === 'galactic' && pos.frozen(squareIndex(name));
    const turns = order.get(name)?.join(' ') ?? '';
    if ((sq.dataset.turns ?? '') !== turns) sq.dataset.turns = turns;
    const shade = (name.charCodeAt(0) + name.charCodeAt(1)) % 2 ? '' : ' dark';
    sq.className = `sq${shade}`
      + (mine ? ' mine' : '')
      + (last && (last.from === name || last.to === name) ? ' last' : '')
      + (picked === name ? ' picked' : '')
      + (turns || starts.has(name) ? ' queued' : '')
      + (turns && queue.length > 1 ? ' counted' : '')
      + (backs.has(name) ? ' back' : '')
      + (cold ? ' cold' : '')
      + (drag?.piece && drag.name === name ? ' lifting' : '')
      + (target ? ' target' : '')
      + (target && early ? ' early' : '')
      + (takes ? ' takes' : '')
      + (checked === name ? ' check' : '');
    sq.tabIndex = name === focusSquare ? 0 : -1;
    sq.ariaPressed = picked === name ? 'true' : null;
    sq.ariaLabel = name
      + (code ? `, ${SIDE[colorOf(code)].toLowerCase()} ${nameOf(typeOf(code))}` : ', empty')
      + (cold ? ', frozen' : '')
      + (checked === name ? ', in check' : '')
      + (turns ? `, premove ${turns} to here` : starts.has(name) ? ', premove from here' : '')
      + (backs.has(name) ? ', to take back' : '')
      + (target ? (early ? (mine ? ', can take back here' : ', can premove here') : takes ? ', can take here' : ', can move here') : '');
  }
  // If the board was redrawn under a piece that is being dragged, go on with its new drawing.
  if (drag?.piece && !drag.piece.isConnected) {
    drag.piece = squares.get(drag.name).querySelector('.piece') ?? drag.piece;
    drag.piece.classList.add('dragging');
    drag.piece.style.transform = drag.at;
  }
}

/** Slides a piece that has just been drawn on `to` in from `from`. */
function slide(from, to, options = {}) {
  const piece = squares.get(to).querySelector('.piece');
  if (!piece || calmMotion.matches) return;
  const a = squares.get(from).getBoundingClientRect();
  const b = squares.get(to).getBoundingClientRect();
  squares.get(to).style.zIndex = 5;
  piece.animate(
    [{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }],
    { duration: 170, easing: 'cubic-bezier(.3,.1,.2,1)', fill: 'backwards', ...options },
  ).onfinish = () => { squares.get(to).style.zIndex = ''; };
}

function slideMove(mv, { backwards = false, skipMain = false } = {}) {
  const go = (from, to) => (backwards ? slide(to, from) : slide(from, to));
  if (mv.swap) go(mv.to, mv.from);
  if (!skipMain && !mv.shot && !mv.swallowed) {
    if (wentRound(mv) && !backwards) flyRound(mv);
    else go(mv.from, mv.to);
  }
  if (mv.castle) {
    const row = mv.from[1];
    const [from, to] = boardFiles() === 10
      ? { king: ['i', 'g'], queen: ['b', 'e'] }[mv.castle]
      : { king: ['h', 'f'], queen: ['a', 'd'] }[mv.castle];
    go(from + row, to + row);
  }
  if (!backwards && !calmMotion.matches) showEffects(mv);
}

// What happens on the board besides a piece sliding: only Galactic pieces do any of this.

/** Puts something over the board, `cells` squares wide around `place`, and removes it after its animation. */
function effect(className, { col, row }, cells, frames, options, html = '') {
  const width = 100 / boardFiles();
  const node = el('div', { className, innerHTML: html });
  Object.assign(node.style, {
    left: `${(col - (cells - 1) / 2) * width}%`,
    top: `${(row - (cells - 1) / 2) * 12.5}%`,
    width: `${cells * width}%`,
    height: `${cells * 12.5}%`,
  });
  $('effects').append(node);
  node.animate(frames, { fill: 'both', ...options }).onfinish = () => node.remove();
  return node;
}

/** Did a Comet take the way over the edge of the board? */
function wentRound(mv) {
  const [a, b] = [placeOf(mv.from), placeOf(mv.to)];
  return mv.piece === COMET && Math.abs(a.col - b.col) !== Math.abs(a.row - b.row);
}

/** The Comet leaves over one edge, and comes in over the other. */
function flyRound(mv) {
  if (calmMotion.matches) return;
  const [a, b] = [placeOf(mv.from), placeOf(mv.to)];
  const rows = b.row - a.row;
  const cols = Math.abs(rows) * (b.col > a.col ? -1 : 1);
  const [x, y] = [cols * 100, rows * 100];
  const options = { duration: 300, easing: 'linear' };
  effect('ghost', a, 1, [
    { opacity: 1, transform: 'none' },
    { opacity: 0, transform: `translate(${x / 2}%, ${y / 2}%)`, offset: 0.55 },
    { opacity: 0, transform: `translate(${x}%, ${y}%)` },
  ], options, pieceSvg(mv.piece, mv.color));
  squares.get(mv.to).querySelector('.piece')?.animate([
    { opacity: 0, transform: `translate(${-x * 1.11}%, ${-y * 1.11}%)` },
    { opacity: 0, transform: `translate(${-x * 0.55}%, ${-y * 0.55}%)`, offset: 0.45 },
    { opacity: 1, transform: 'none' },
  ], options);
}

function showEffects(mv) {
  const [start, goal] = [placeOf(mv.from), placeOf(mv.to)];
  const [across, down] = [goal.col - start.col, goal.row - start.row];
  const tint = tintOf(mv.piece);
  const victim = mv.captured ? pieceSvg(mv.captured, mv.color ^ 1) : '';

  if (mv.blasted.length) {
    for (const { square, type } of mv.blasted) {
      const place = placeOf(square);
      const [dx, dy] = [place.col - goal.col, place.row - goal.row];
      effect('ghost', place, 1, [
        { opacity: 1, transform: 'none' },
        { opacity: 0.9, offset: 0.5 },
        { opacity: 0, transform: `translate(${dx * 85}%, ${dy * 85}%) rotate(${(dx || dy) * 70}deg) scale(0.35)` },
      ], { delay: 150, duration: 560, easing: 'cubic-bezier(.2,.5,.6,1)' }, pieceSvg(type, mv.color ^ 1));
    }
    effect('flash', goal, 3.6, [
      { opacity: 0, transform: 'scale(0.1)' },
      { opacity: 1, transform: 'scale(0.55)', offset: 0.25 },
      { opacity: 0, transform: 'scale(1)' },
    ], { delay: 130, duration: 560, easing: 'ease-out' });
  }
  if (mv.shot) {
    const beam = effect('beam-shot', start, 1, [
      { opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.5 }, { opacity: 0 },
    ], { duration: 330 });
    beam.style.setProperty('--tint', tint);
    beam.style.setProperty('--reach', Math.abs(across) + Math.abs(down));
    beam.style.rotate = `${across ? (across > 0 ? 90 : -90) : down > 0 ? 180 : 0}deg`;
    effect('ghost', goal, 1, [
      { opacity: 1, transform: 'none', filter: 'none' },
      { opacity: 1, transform: 'scale(1.08)', filter: 'brightness(3)', offset: 0.35 },
      { opacity: 0, transform: 'scale(0.2) rotate(40deg)', filter: 'brightness(3)' },
    ], { duration: 420, easing: 'ease-in' }, victim);
  }
  if (mv.swallowed) {
    effect('ghost', goal, 1, [
      { opacity: 1, transform: `translate(${-across * 100}%, ${-down * 100}%)` },
      { opacity: 1, transform: 'none', offset: 0.3 },
      { opacity: 0, transform: 'rotate(420deg) scale(0)' },
    ], { duration: 720, easing: 'ease-in' }, pieceSvg(mv.piece, mv.color));
    effect('hole', goal, 1.7, [
      { opacity: 1, transform: 'scale(0.6)' },
      { opacity: 1, transform: 'scale(1) rotate(-140deg)', offset: 0.6 },
      { opacity: 0, transform: 'scale(0) rotate(-300deg)' },
    ], { duration: 860, easing: 'ease-in-out' });
  }
  if (mv.leaves && mv.piece === UFO) {
    slide(mv.to, mv.from, { duration: 380, delay: 90 });
    for (const place of [goal, start]) {
      effect('ring', place, 1.5, [{ opacity: 1, transform: 'scale(0.4)' }, { opacity: 0, transform: 'scale(1.15)' }],
        { duration: 480, delay: place === start ? 330 : 0, easing: 'ease-out' }).style.setProperty('--tint', tint);
    }
  }
  if (mv.leaves && mv.piece === MOTHERSHIP) {
    squares.get(mv.from).querySelector('.piece')?.animate(
      [{ transform: 'scale(0)' }, { transform: 'scale(1.2)', offset: 0.7 }, { transform: 'none' }],
      { duration: 260, delay: 140, fill: 'backwards', easing: 'ease-out' },
    );
  }
  if (mv.swap) {
    for (const place of [goal, start]) {
      effect('ring', place, 1.6, [{ opacity: 0.95, transform: 'scale(1.1)' }, { opacity: 0, transform: 'scale(0.2) rotate(120deg)' }],
        { duration: 420, easing: 'ease-in' }).style.setProperty('--tint', tint);
    }
  }
}

/** The sound that says best what a move did. */
function soundOf(mv) {
  if (mv.blasted.length) return 'blast';
  if (mv.swallowed) return 'swallow';
  if (mv.shot) return 'laser';
  if (mv.swap) return 'warp';
  if (mv.leaves) return mv.piece === UFO ? 'abduct' : 'launch';
  return mv.captured ? 'capture' : 'move';
}

/** The same in words, for the line under the headline. */
function storyOf(mv) {
  const lost = mv.blasted.length;
  if (lost) return `Blast: ${lost} more ${lost === 1 ? 'piece' : 'pieces'} destroyed.`;
  if (mv.swallowed) return `The Black hole took the ${nameOf(mv.piece)} with it.`;
  if (mv.leaves && mv.piece === UFO) return `Abducted: the ${nameOf(mv.captured)} has changed sides.`;
  if (mv.leaves) return 'The Mothership left a new Drone behind.';
  if (mv.swap) return `The Wormhole swapped places with the ${nameOf(mv.swap)}.`;
  return '';
}

/** In Galactic mode: what the piece does that was clicked last. */
function drawAbout() {
  const box = $('about');
  box.hidden = table.game.variant !== 'galactic';
  if (box.hidden) return;
  if (!asked || !INFO[asked.type].text) {
    box.replaceChildren(el('p', { textContent: 'Click any piece, also one of your opponent, to read what it does.' }));
    return;
  }
  const { name } = INFO[asked.type];
  const text = asked.cold ? 'Frozen by the Frost moon next to it. It cannot move or give check until the moon is gone.' : INFO[asked.type].text;
  const p = el('p', {}, el('strong', { textContent: `${name[0].toUpperCase()}${name.slice(1)}. ` }), text);
  const picture = el('span');
  picture.innerHTML = pieceSvg(asked.type, asked.color);
  box.replaceChildren(picture, p);
}

// ---- Everything around the board -----------------------------------------

function drawPlayers() {
  const { game, settings } = table;
  const plies = viewing ?? game.history.length;
  const taken = [[], []];
  for (const mv of game.history.slice(0, plies)) {
    if (mv.captured) taken[mv.color].push(mv.captured, ...mv.blasted.map((b) => b.type));
    if (mv.swallowed) taken[mv.color ^ 1].push(mv.piece);
  }
  const worth = [0, 0];
  for (const p of positionShown().pieces()) worth[p.color] += INFO[p.type].value;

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
  if (color === settings.human) return myName;
  return table.online ? table.online.peer.name : `Computer (${settings.level})`;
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
  abandoned: 'because the other player left',
  'resignation-no-mate': 'A player resigned, but the other has no way to checkmate.',
  'timeout-no-mate': 'Time ran out, but the other player has no way to checkmate.',
};

function drawStatus() {
  const { game, settings, online, note } = table;
  const { result } = game;
  const sub = $('subline');
  let headline;
  let line = note;
  if (result) {
    if (result.winner === null) headline = 'Draw';
    else if (settings.mode === 'two') headline = `${SIDE[result.winner]} wins`;
    else if (result.winner === settings.human) headline = 'You win';
    else headline = `${online ? online.peer.name : 'Computer'} wins`;
    line = ENDINGS[result.reason];
  } else {
    if (settings.mode === 'two') headline = `${SIDE[game.turn]} to move`;
    else if (humanTurn()) headline = 'Your move';
    else headline = online ? `${online.peer.name} to move` : 'Computer is thinking';
    if (game.pos.inCheck()) line = `${SIDE[game.turn]} is in check. ${note}`;
  }
  $('headline').textContent = headline;
  sub.textContent = line;
  sub.classList.toggle('alert', !result && game.pos.inCheck());
  drawTitle();
}

function drawTitle() {
  const caller = challenges?.incoming;
  if (caller) document.title = `${caller.player.name} challenges you`;
  else if (table.game.result) document.title = `${$('headline').textContent} - Chess`;
  else document.title = table.online && humanTurn() ? 'Your move - Chess' : 'Chess';
}

function drawPrompts() {
  const { game, settings, offer, online } = table;
  const rows = [];
  const button = (text, onclick, quiet) =>
    el('button', { type: 'button', className: `btn${quiet ? ' quiet' : ''}`, textContent: text, onclick });
  const row = (text, ...buttons) =>
    rows.push(el('div', { className: 'row' }, ...(text ? [el('p', { textContent: text })] : []), ...buttons));

  if (queue.length && viewing === null) {
    row('', button(queue.length === 1 ? 'Cancel premove' : `Cancel ${queue.length} premoves`,
      () => { queue = []; unpick(); render(); }, true));
  }
  if (viewing !== null) {
    row('You are looking at an earlier position.', button('Go to current position', () => show(null), true));
  }
  if (!game.result && offer !== null) {
    row(`${SIDE[offer]} offers a draw. ${SIDE[offer ^ 1]} decides:`,
      button('Accept draw', () => { game.agreeDraw(); finish(); }),
      button('Decline', () => { table.offer = null; table.note = `${SIDE[offer ^ 1]} declined the draw.`; render(); }, true));
  }
  if (onlineActive()) {
    const { peer, me } = online;
    if (offerStands(table, me ^ 1)) {
      row(`${peer.name} offers a draw.`,
        button('Accept draw', () => endOnline('agree')), button('Decline', declineOnlineDraw, true));
    }
    if (!net?.up) row('Connection lost. Trying again.');
    else if (table.goneSince !== null) {
      const patient = Date.now() - table.goneSince < PATIENCE;
      row(`${peer.name} is not connected.${patient ? ' You can claim the win if it stays that way.' : ''}`,
        ...(patient ? [] : [button('Claim win', () => endOnline('left'))]));
    }
  }
  if (!game.result && humanTurn()) {
    const [claim] = game.claims();
    if (claim) {
      let text = `Claim draw: ${reasonText(claim)}`;
      if (claim.move && claim.reason === 'threefold') text = `Claim draw with ${claim.move.san}: threefold repetition`;
      if (claim.move && claim.reason === 'fifty-move') text = 'Claim draw: your next move completes 50 moves';
      row('', button(text, () => {
        if (online) endOnline('claim');
        else if (game.claimDraw()) finish();
      }));
    }
  }
  if (game.result && !practice) {
    if (online) {
      const here = net?.players.get(online.peer.id);
      row(here ? '' : `${online.peer.name} has left.`,
        ...(here ? [button('Rematch', rematch)] : []), button('Close game', leaveOnline, Boolean(here)));
    } else row('', button('Play again', () => start(STARTS[game.variant], settings)));
  }
  $('prompts').replaceChildren(...rows);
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
    if (game.variant === 'galactic' && !mv.castle && /^[A-Z]/.test(mv.san)) {
      // Ten new letters would be hard to read, so the piece itself stands in front.
      button.innerHTML = pieceSvg(mv.piece, WHITE);
      button.append(mv.san.slice(1));
      button.ariaLabel = mv.san;
      button.title = nameOf(mv.piece);
    }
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
  const { game, settings, offer, offeredAt, online } = table;
  const plies = game.history.length;
  const at = viewing ?? plies;
  const first = settings.mode === 'ai' && startsWith() !== settings.human ? 1 : 0;
  $('undo').disabled = plies <= first || Boolean(online);
  const offered = online ? offerStands(table, WHITE) || offerStands(table, BLACK) : offer !== null || !humanTurn();
  $('offer').disabled = !game.canAgreeDraw() || offered || offeredAt === plies;
  // An online game has to be finished before the board is used for something else.
  $('open-new').disabled = onlineActive();
  $('open-new').title = onlineActive() ? 'Finish your online game first' : '';
  $('lobby').hidden = onlineActive();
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
  drawMoves();
  drawTools();
  drawAbout();
}

// ---- Playing -------------------------------------------------------------

function unpick() {
  picked = null;
  committed = false;
  closePromotion();
}

/** Explains the piece on a square, if there is one. */
function ask(name) {
  const code = squares.get(name).shown;
  if (code) asked = { type: typeOf(code), color: colorOf(code), cold: squares.get(name).classList.contains('cold') };
}

function pick(name) {
  ask(name);
  picked = name;
  committed = table.settings.touch && table.game.legalMoves(name).length > 0;
}

/** Tries to play from the picked square; opens the promotion picker when one is needed. */
function attempt(to, dropped = false) {
  if (canPremove()) {
    const pos = planned();
    if (!pos.premoves(squareIndex(picked)).includes(squareIndex(to))) return false;
    const there = pos.board[squareIndex(to)];
    const swaps = typeOf(pos.board[squareIndex(picked)]) === WORMHOLE;
    queue.push({ from: picked, to, back: Boolean(there) && colorOf(there) === myColor() && !swaps });
    unpick();
    render();
    return true;
  }
  const options = table.game.legalMoves(picked).filter((m) => m.to === to);
  if (!options.length) return false;
  if (options[0].promotion) {
    openPromotion(picked, to);
    return true;
  }
  play({ from: picked, to, promotion: 0 }, { dropped });
  return true;
}

/** `options` are those of moved(). */
function play(request, options = {}) {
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
  if (table.online) sendView();
  moved(mv, options);
}

/**
 * Shows a move that has just been played, by whoever.
 *   dropped  the piece was dragged, so it is there already
 *   answers  the opponent's move that this premove answers; both are shown together
 */
function moved(mv, { dropped = false, answers = null } = {}) {
  const { game, settings } = table;
  const theirs = settings.mode !== 'two' && mv.color !== settings.human;
  table.note = storyOf(mv) || (answers ? storyOf(answers) : '');
  table.flagAt = null;
  viewing = null;
  if (theirs && !game.result && queue.length) {
    const { to, back } = queue[0];
    const next = nextPremove();
    if (next) {
      play(next, { answers: mv });
      return;
    }
    const there = game.pos.board[squareIndex(to)];
    table.note = back && there && colorOf(there) === settings.human
      ? `Nothing was taken on ${to}, so your premoves were cancelled.`
      : 'Your premove was not possible any more, so all premoves were cancelled.';
  }
  // A piece already picked up for a premove stays in hand, unless it has just been taken.
  if (game.result || (!theirs && !answers) || (theirs && mv.to === picked)) unpick();
  if (game.result) queue = [];
  render();
  if (answers) {
    // The premoved piece has been standing there all along, so it only moves if it takes back.
    const back = answers.to === mv.to;
    slideMove(answers, { skipMain: back });
    slideMove(mv, { skipMain: !back });
    playSound(soundOf(answers));
    setTimeout(() => playSound(soundOf(mv)), 110);
  } else {
    slideMove(mv, { skipMain: dropped });
    playSound(soundOf(mv));
  }
  save();
  if (game.result) {
    announce(950);
    drawLobby();
  } else letComputerPlay();
}

/** Takes the next premove from the queue. If it is not legal, it and all others are dropped. */
function nextPremove() {
  const { from, to } = queue.shift();
  const [best] = table.game.legalMoves(from).filter((m) => m.to === to); // the best promotion comes first
  if (!best) queue = [];
  return best && { from, to, promotion: best.promotion };
}

/** The game ended without a move: by agreement, a claim, resigning or the clock. */
function finish() {
  cancelThinking();
  unpick();
  queue = [];
  viewing = null;
  table.offer = null;
  render();
  announce(150);
  save();
  drawLobby();
}

function takeBack() {
  const { game, settings } = table;
  if (table.online) return;
  cancelThinking();
  hideResult();
  unpick();
  queue = [];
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
  hideResult();
  unpick();
  viewing = to >= total ? null : Math.max(0, to);
  render();
  if (to === from + 1) slideMove(table.game.history[to - 1]);
  if (to === from - 1) slideMove(table.game.history[to], { backwards: true });
}

function start(fen, settings) {
  cancelThinking();
  hideResult();
  unpick();
  queue = [];
  asked = null;
  forgetOnline();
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

// ---- The end of a game ----------------------------------------------------

let announcing = 0;

/** Shows how the game ended, after `delay` milliseconds in which the last move can be seen. */
function announce(delay) {
  hideResult();
  if (practice) {
    playSound('draw');
    return;
  }
  announcing = setTimeout(() => {
    drawResult();
    $('result').hidden = false;
    const { mood } = $('result').dataset;
    if (mood === 'win') celebrate();
    $('result-again').focus({ focusVisible: false, preventScroll: true });
    playSound(mood);
  }, delay);
}

function hideResult() {
  clearTimeout(announcing);
  $('result').hidden = true;
}

function drawResult() {
  const { game: { result }, settings, online } = table;
  if (!result) return;
  const { winner, reason } = result;
  const two = settings.mode === 'two';
  const won = two || winner === settings.human;
  const loser = winner === null ? '' : two ? SIDE[winner ^ 1] : won ? playerName(winner ^ 1) : 'You';
  const ways = {
    checkmate: 'Checkmate.',
    resignation: `${loser} resigned.`,
    timeout: `${loser} ran out of time.`,
    abandoned: `${loser} left the game.`,
  };
  const box = $('result');
  box.dataset.mood = winner === null ? 'draw' : won ? 'win' : 'loss';
  $('result-title').textContent = winner === null ? 'Draw' : two ? `${SIDE[winner]} wins` : won ? 'You won!' : 'You lost';
  $('result-text').textContent = winner === null ? ENDINGS[reason] : ways[reason];
  // The winner's king stands, the loser's has fallen. After a draw both stand.
  const kings = winner === null ? [WHITE, BLACK] : [two || won ? winner : winner ^ 1];
  $('result-kings').innerHTML = kings.map((color) => pieceSvg(KING, color)).join('');
  const again = $('result-again');
  again.disabled = Boolean(online && !net?.players.has(online.peer.id));
  again.textContent = again.disabled ? `${online.peer.name} has left` : online ? 'Rematch' : 'Play again';
}

/** A handful of stars for the winner. */
function celebrate() {
  if (calmMotion.matches) return;
  const box = $('result');
  for (let i = 0; i < 26; i += 1) {
    const star = el('i', { className: 'star' });
    star.style.setProperty('--tint', ['#f5a80f', '#ffd76a', '#4b86f5', '#e34fcf', '#36c768'][i % 5]);
    box.append(star);
    const angle = (i / 26) * 2 * Math.PI;
    const far = 150 + Math.random() * 170;
    star.animate([
      { opacity: 1, transform: 'translate(-50%, -50%) scale(0.3)' },
      { opacity: 1, offset: 0.5 },
      { opacity: 0, transform: `translate(calc(-50% + ${Math.cos(angle) * far}px), calc(-50% + ${Math.sin(angle) * far + 60}px)) scale(1) rotate(${angle * 200}deg)` },
    ], { duration: 1100 + Math.random() * 500, easing: 'cubic-bezier(.1,.7,.4,1)', fill: 'both' }).onfinish = () => star.remove();
  }
}

$('result-again').onclick = () => {
  hideResult();
  if (table.online) rematch();
  else start(STARTS[table.game.variant], table.settings);
};
$('result-new').onclick = () => $('open-new').click();
$('result-close').onclick = hideResult;
$('result').addEventListener('click', (event) => { if (event.target === $('result')) hideResult(); });

// ---- Trying out a rule ---------------------------------------------------

function tryRule(rule) {
  if (onlineActive()) return;
  settleClock();
  save();
  cancelThinking();
  hideResult();
  unpick();
  queue = [];
  if (!practice) parked = { table, flipped };
  practice = rule;
  table = newTable(rule.fen, DEFAULTS);
  for (const w of (rule.moves ?? '').split(' ').filter(Boolean)) {
    table.game.move({ from: w.slice(0, 2), to: w.slice(2, 4) });
    table.clockLog.push(null);
  }
  viewing = null;
  asked = rule.type ? { type: rule.type, color: table.game.turn } : null;
  setFlip(false);
  render();
}

function leavePractice() {
  unpick();
  asked = null;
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
  if (clocks[game.turn] > 0) {
    table.flagAt = null;
    return;
  }
  clocks[game.turn] = 0;
  if (!table.online) {
    game.timeout(game.turn);
    finish();
  } else if (game.turn === table.online.me) endOnline('timeout');
  else {
    // Their own clock decides, so give the news a moment to arrive.
    table.flagAt ??= now;
    if (now - table.flagAt > 4000) endOnline('flagged');
  }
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
  if (table.online) {
    table.online.offers[table.online.me] = game.history.length;
    table.note = 'You offered a draw.';
    sendView();
    render();
    save();
    return;
  }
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
  const { col, row } = placeOf(to);
  const atTop = row === 0;
  box.style.left = `${(col * 100) / boardFiles()}%`;
  box.style.top = atTop ? '0' : 'auto';
  box.style.bottom = atTop ? 'auto' : '0';
  const choices = table.game.legalMoves(from).filter((m) => m.to === to).map((m) => m.promotion);
  const order = [SUPERNOVA, QUEEN, KNIGHT, ROOK, BISHOP].filter((type) => choices.includes(type));
  order.push(...choices.filter((type) => !order.includes(type)));
  if (!atTop) order.reverse();
  box.replaceChildren(...order.map((type) => {
    const button = el('button', { type: 'button', ariaLabel: nameOf(type), title: nameOf(type) });
    button.innerHTML = pieceSvg(type, color);
    button.onclick = () => {
      const target = promoting;
      closePromotion();
      play({ ...target, promotion: type });
    };
    return button;
  }));
  box.hidden = false;
  box[atTop ? 'firstChild' : 'lastChild'].focus({ focusVisible: false }); // the best one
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
  const code = squares.get(name).shown;
  if (!humanTurn() && !canPremove()) {
    ask(name);
    drawAbout();
    return;
  }
  if (picked && picked !== name && attempt(name)) return;
  if (committed) return;
  if (picked !== name && code && colorOf(code) === myColor()) pick(name);
  else {
    if (!picked && !code) queue = [];
    unpick();
    ask(name);
  }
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
  drag.at = `translate(${dx}px, ${dy}px)`;
  drag.piece.style.transform = drag.at;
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
  // The other side may have moved meanwhile, and even have taken the piece in hand.
  const code = squares.get(name).shown;
  picked = code && colorOf(code) === myColor() ? name : null;
  if (picked && (humanTurn() || canPremove()) && to && to !== name && attempt(to, true)) return;
  if (!committed) unpick();
  render();
}
window.addEventListener('pointerup', (event) => endDrag(event, false));
window.addEventListener('pointercancel', (event) => endDrag(event, true));

board.addEventListener('contextmenu', (event) => {
  if (!queue.length && !(picked && canPremove())) return;
  event.preventDefault();
  queue = [];
  unpick();
  render();
});

board.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  const turn = flipped ? -1 : 1;
  const file = focusSquare.charCodeAt(0) - 97 + step[0] * turn;
  const rank = Number(focusSquare[1]) - 1 + step[1] * turn;
  if (file < 0 || file >= boardFiles() || rank < 0 || rank > 7) return;
  squares.get(focusSquare).tabIndex = -1;
  focusSquare = squareName(rank * 16 + file);
  squares.get(focusSquare).tabIndex = 0;
  squares.get(focusSquare).focus();
});

document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || event.target.closest?.('input, select')) return;
  const at = viewing ?? table.game.history.length;
  if (event.key === 'Escape') {
    if (!$('result').hidden) {
      hideResult();
      return;
    }
    queue = [];
    if (promoting) closePromotion();
    else if (!committed) unpick();
    render();
  } else if (event.target.closest?.('#result')) {
    // The arrow keys belong to the board, not to the window over it.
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
  const two = settings.mode === 'two';
  const color = two ? game.turn : settings.human;
  const title = two ? `${SIDE[color]} resigns?` : 'Resign this game?';
  if (!(await confirmFirst(title, 'This ends the game.', 'Resign'))) return;
  if (table.game !== game || game.result) return;
  if (table.online) {
    endOnline('resign');
    return;
  }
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
for (const node of document.querySelectorAll('.galactic-text')) node.textContent = GALACTIC_TEXT;
form.addEventListener('change', showAiFields);
$('open-new').onclick = () => {
  hideResult();
  form.elements.fen.value = '';
  $('fen-error').textContent = '';
  showAiFields();
  $('new-dialog').showModal();
};
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const fen = data.get('fen').trim() || STARTS[data.get('variant')];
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
    const row = el('div', { className: `rule${rule.type ? ' pictured' : ''}` },
      el('h4', { textContent: rule.name }), el('p', { textContent: rule.text }));
    if (rule.type) row.insertAdjacentHTML('afterbegin', pieceSvg(rule.type, WHITE));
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
$('open-rules').onclick = () => {
  const busy = onlineActive();
  $('rules-lead').textContent = busy
    ? 'You can try these on the board once your online game is over.'
    : 'Try a rule on the board. Your current game is kept, and you can go back to it.';
  for (const button of $('rules-list').querySelectorAll('button')) button.disabled = busy;
  $('rules-dialog').showModal();
};

// ---- Keeping the game across visits ----------------------------------------

function save() {
  if (practice) return;
  if (table.online) {
    saveOnline();
    return;
  }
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
window.addEventListener('pagehide', () => { if (table.clocks || table.online) save(); });

// ---- Sound -----------------------------------------------------------------

for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, wakeSound, { capture: true });
const drawSound = () => {
  $('sound').ariaPressed = String(soundOn());
  $('sound').title = soundOn() ? 'Turn sound off' : 'Turn sound on';
};
$('sound').onclick = () => {
  setSound(!soundOn());
  drawSound();
  playSound('move');
};

// ---- Playing online --------------------------------------------------------

const PATIENCE = 45000; // how long an opponent may be gone before the win can be claimed

let net = null;
let challenges = null;
let onlineProblem = '';

async function goOnline() {
  if (net) return;
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY_STORE));
    const identity = await createIdentity(kept).catch(() => createIdentity());
    sessionStorage.setItem(KEY_STORE, JSON.stringify(identity.saved));
    net = new Net({
      identity,
      name: myName,
      onPlayers: playersChanged,
      onMessage: received,
      onConnection: () => {
        table.goneSince = null;
        if (onlineActive()) sendView();
        playersChanged();
      },
    });
    net.busy = onlineActive();
    challenges = new Challenges({
      myId: identity.id,
      send: (id, body) => net.send(id, body),
      isBusy: onlineActive,
      onChange: drawChallenges,
      onStart: startOnline,
    });
    await net.start();
  } catch (error) {
    console.error(error);
    net = null;
    onlineProblem = 'Online play does not work in this browser.';
  }
  drawLobby();
}

function playersChanged() {
  watchOpponent();
  drawPrompts();
  if (!$('result').hidden) drawResult();
  drawLobby();
}

/** Notes when the opponent disappears from the list, and when they are back. */
function watchOpponent() {
  if (!onlineActive() || !net?.up) return;
  const player = net.players.get(table.online.peer.id);
  if (!player) table.goneSince ??= Date.now();
  else table.goneSince = null;
}

function sendView() {
  net?.send(table.online.peer.id, snapshot(table));
}

function received(from, body) {
  if (challenges.receive(from, body)) return;
  if (typeof body.gid !== 'string') return;
  const mine = [table, parked?.table].find((t) => t?.online?.gid === body.gid && t.online.peer.id === from.id);
  if (!mine) {
    // They are still in a game that this tab has left, so let them claim it.
    if (body.t === 'game' && !body.done) net.send(from.id, { t: 'nogame', gid: body.gid });
    return;
  }
  if (mine !== table) return;
  const { online, game } = table;
  if (body.t === 'nogame' && !game.result) {
    table.goneSince = 0;
    drawPrompts();
  } else if (body.t === 'nodraw' && online.offers[online.me] === body.ply) {
    online.offers[online.me] = null;
    table.note = `${from.name} declined the draw.`;
    render();
  } else if (body.t === 'game') {
    settleClock();
    table.goneSince = null;
    const before = table.clocks && [...table.clocks];
    const news = merge(table, body);
    if (news.answer) sendView();
    if (news.move) {
      table.clockLog.push(before);
      moved(news.move);
    } else if (news.ended) finish();
    else {
      drawPrompts();
      drawTools();
      drawClocks();
    }
    if (news.offered) playSound('notify');
  }
}

/** Ends the online game by this player's decision, if the rules allow it. */
function endOnline(how) {
  if (!conclude(table, table.online.me, how)) return;
  sendView();
  finish();
}

function declineOnlineDraw() {
  const { online } = table;
  const them = online.me ^ 1;
  online.refused = online.offers[them];
  online.offers[them] = null;
  net?.send(online.peer.id, { t: 'nodraw', gid: online.gid, ply: online.refused });
  render();
  save();
}

function startOnline({ gid, peer, variant, clock, me }) {
  if (practice) {
    practice = null;
    table = parked.table;
    parked = null;
  }
  if (!table.online) save(); // the local game waits until this one is closed
  cancelThinking();
  hideResult();
  unpick();
  queue = [];
  asked = null;
  viewing = null;
  table = newTable(STARTS[variant], {
    ...DEFAULTS, mode: 'online', human: me, clock: clock && { base: clock[0], inc: clock[1] },
  });
  table.online = newOnline({ gid, peer: { id: peer.id, name: peer.name }, me });
  lastTick = performance.now();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  setFlip(me === BLACK);
  render();
  save();
  drawLobby();
  playSound('notify');
  sendView();
}

function rematch() {
  const { game, online, settings: { clock } } = table;
  $('challenge-dialog').dataset.id = online.peer.id;
  challenges.challenge(online.peer, {
    variant: game.variant, clock: clock && [clock.base, clock.inc], me: online.me ^ 1,
  });
}

function forgetOnline() {
  try {
    sessionStorage.removeItem(ONLINE_STORE);
  } catch { /* nothing was kept */ }
}

/** Closes a finished online game and brings back the local one. */
function leaveOnline() {
  forgetOnline();
  hideResult();
  unpick();
  asked = null;
  viewing = null;
  table = newTable(START_FEN, DEFAULTS);
  flipped = false;
  restore();
  lastTick = performance.now();
  layBoard();
  render();
  drawLobby();
  letComputerPlay();
}

function saveOnline() {
  const { game, settings, clocks, online } = table;
  try {
    sessionStorage.setItem(ONLINE_STORE, JSON.stringify({
      variant: game.variant, moves: game.history.map(moveCode), result: game.result,
      settings, clocks, online, savedAt: Date.now(),
    }));
  } catch { /* it just is not kept across a reload */ }
}

function restoreOnline() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ONLINE_STORE));
    if (!saved) return false;
    const next = newTable(STARTS[saved.variant], saved.settings);
    for (const code of saved.moves) if (!next.game.move(parseMove(code))) throw new Error('unplayable');
    next.game.result ??= saved.result;
    next.online = saved.online;
    next.clocks = saved.clocks;
    next.clockLog = saved.moves.map(() => null);
    // The clock went on while the page was reloading.
    if (next.clocks && !next.game.result) next.clocks[next.game.turn] -= Date.now() - saved.savedAt;
    table = next;
    flipped = saved.settings.human === BLACK;
    return true;
  } catch {
    forgetOnline();
    return false;
  }
}

// Repeating our view now and then makes up for anything that got lost on the way.
setInterval(() => { if (onlineActive() && net?.up) sendView(); }, 8000);
setInterval(() => {
  if (!onlineActive()) return;
  watchOpponent();
  if (table.goneSince !== null) drawPrompts();
}, 3000);
window.addEventListener('online', () => net?.hurry());
document.addEventListener('visibilitychange', () => { if (!document.hidden) net?.hurry(); });

// ---- Players and challenges ------------------------------------------------

function drawLobby() {
  net?.setBusy(onlineActive());
  const others = net ? [...net.players.values()].sort((a, b) => a.busy - b.busy || a.name.localeCompare(b.name)) : [];
  let note = '';
  if (onlineProblem) note = onlineProblem;
  else if (!net?.up) note = 'Connecting to other players.';
  else if (!others.length) note = 'Nobody else is here right now. Send a friend the link.';
  $('lobby-note').textContent = note;
  $('player-count').textContent = net?.up ? others.length + 1 : '';

  const rows = net?.up ? others.map((p) => {
    const row = el('li', {}, el('span', { className: 'who', textContent: p.name }));
    if (p.busy) row.append(el('span', { className: 'playing', textContent: 'playing' }));
    else {
      row.append(el('button', {
        type: 'button', className: 'btn', textContent: 'Challenge', ariaLabel: `Challenge ${p.name}`,
        onclick: () => openChallenge(p),
      }));
    }
    return row;
  }) : [];
  if (myName) {
    rows.unshift(el('li', {},
      el('span', { className: 'who' }, myName, el('small', { textContent: ' (you)' })),
      el('button', { type: 'button', className: 'btn quiet', textContent: 'Change name', onclick: askName })));
  }
  $('players').replaceChildren(...rows);
}

const clockName = (clock) => (clock ? `${speedOf(clock)} ${clock[0] / 60}+${clock[1]}` : 'No clock');

const challengeForm = $('challenge-form');
function openChallenge(player) {
  const dialog = $('challenge-dialog');
  dialog.dataset.id = player.id;
  $('challenge-title').textContent = `Challenge ${player.name}`;
  drawChallenges();
  dialog.showModal();
}
challengeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const player = net?.players.get($('challenge-dialog').dataset.id);
  if (!player) {
    $('challenge-dialog').close();
    return;
  }
  const data = new FormData(challengeForm);
  const [minutes, inc] = data.get('clock').split('+').map(Number);
  const side = data.get('side');
  const me = side === 'random' ? Math.round(Math.random()) : side === 'black' ? BLACK : WHITE;
  challenges.challenge({ id: player.id, name: player.name }, {
    variant: data.get('variant'), clock: minutes ? [minutes * 60, inc] : null, me,
  });
});

const OUTCOMES = {
  waiting: (name) => [`Waiting for ${name}`, 'They have one minute to answer.', 'Cancel challenge'],
  declined: (name) => [`${name} declined`, 'Maybe another time.', 'Close'],
  busy: (name) => [`${name} is busy`, 'They are in a game or answering someone else. Try again in a while.', 'Close'],
  expired: (name) => [`No answer from ${name}`, 'The challenge has been withdrawn.', 'Close'],
};

/** Brings both challenge windows in line with the state of the challenges. */
function drawChallenges() {
  const { outgoing, incoming } = challenges;
  const mine = $('challenge-dialog');
  challengeForm.hidden = Boolean(outgoing);
  $('challenge-wait').hidden = !outgoing;
  if (outgoing) {
    const [title, text, button] = OUTCOMES[outgoing.state](outgoing.player.name);
    $('wait-title').textContent = title;
    $('wait-text').textContent = text;
    $('wait-close').textContent = button;
    if (!mine.open) mine.showModal();
  }

  const theirs = $('incoming-dialog');
  if (incoming) {
    $('incoming-title').textContent = `${incoming.player.name} challenges you`;
    $('incoming-text').textContent = incoming.accepted
      ? 'Starting the game.'
      : `${incoming.variant === 'galactic' ? 'Galactic mode, ' : ''}${clockName(incoming.clock)}. You play ${SIDE[incoming.me]}.`;
    $('incoming-galactic').hidden = incoming.accepted || incoming.variant !== 'galactic';
    $('incoming-actions').hidden = incoming.accepted;
    if (!theirs.open) {
      theirs.showModal();
      playSound('notify');
    }
  } else if (theirs.open) theirs.close();
  drawTitle();
}

function closeChallenge() {
  if (challenges.outgoing) challenges.cancel();
  $('challenge-dialog').close();
}
$('wait-close').onclick = closeChallenge;
$('challenge-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
  closeChallenge();
});
$('incoming-accept').onclick = () => challenges.accept();
$('incoming-decline').onclick = () => challenges.decline();
$('incoming-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!challenges.incoming?.accepted) challenges.decline();
});
$('invite').onclick = (event) => copy(event.currentTarget, location.origin + location.pathname);

// ---- Name ------------------------------------------------------------------

try {
  myName = cleanName(localStorage.getItem(NAME_STORE));
} catch { /* no storage: ask every time */ }

const nameForm = $('name-form');
function askName() {
  nameForm.elements.player.value = myName;
  $('name-error').textContent = '';
  $('name-cancel').hidden = !myName;
  $('name-dialog').showModal();
}
nameForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = cleanName(nameForm.elements.player.value);
  if (!name) {
    $('name-error').textContent = 'Please enter a name.';
    return;
  }
  myName = name;
  try {
    localStorage.setItem(NAME_STORE, name);
  } catch { /* asked again next time */ }
  $('name-dialog').close();
  if (net) net.setName(name);
  else goOnline();
  drawPlayers();
  drawLobby();
});
// Nobody plays without a name, so Escape does not get past the first question.
$('name-dialog').addEventListener('cancel', (event) => { if (!myName) event.preventDefault(); });
$('name-dialog').addEventListener('close', () => { if (!myName) $('name-dialog').showModal(); });

drawSound();
if (!restoreOnline()) restore();
layBoard();
render();
drawLobby();
if (myName) goOnline();
else askName();
letComputerPlay();
