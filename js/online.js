// Online games without any page or network code: challenges, and keeping both boards equal.
//
// Each player sends their whole view of the game (all moves, their own clock, offers, how it
// ended). A lost message therefore does no harm: the next one repeats it. Everything that
// arrives is checked against the rules here before it counts.

import { WHITE, STARTS, letterOf, QUEEN, ROOK, BISHOP, KNIGHT, SUPERNOVA } from './chess.js';

const PROMOTION = { q: QUEEN, r: ROOK, b: BISHOP, n: KNIGHT, s: SUPERNOVA };
const ANSWER_TIME = 60000;
const REPEAT = 3000; // messages can get lost, so what waits for an answer is said again

export const moveCode = (mv) => mv.from + mv.to + (mv.promotion ? letterOf(mv.promotion) : '');
export const parseMove = (code) => ({
  from: code.slice(0, 2), to: code.slice(2, 4), promotion: PROMOTION[code[4]] ?? 0,
});

/** The online half of a table: who plays, draw offers by colour, and how a player ended it. */
export const newOnline = ({ gid, peer, me }) => ({
  gid, peer, me,
  offers: [null, null], // move count at which each colour offered a draw
  refused: null, // offer of the other player that was turned down here
  over: null, // { by, how } when a player, not the board, ended the game
});

/** A draw offer stands until the other player answers or moves. */
export function offerStands({ game, online }, color) {
  const ply = online.offers[color];
  return ply !== null && !game.result && !game.history.slice(ply).some((mv) => mv.color !== color);
}

/** Ends the game by a player's decision. Returns false if the rules do not allow it. */
export function conclude(table, by, how) {
  const { game, online } = table;
  if (game.result) return false;
  if (how === 'resign') game.resign(by);
  else if (how === 'timeout') game.timeout(by);
  else if (how === 'flagged') game.timeout(by ^ 1);
  else if (how === 'agree' && offerStands(table, by ^ 1)) game.agreeDraw();
  else if (how === 'claim' && game.turn === by) game.claimDraw();
  else if (how === 'left') game.abandon(by ^ 1);
  if (!game.result) return false;
  online.over = { by, how };
  return true;
}

export function snapshot({ game, clocks, online }) {
  const { me, over, gid } = online;
  return {
    t: 'game',
    gid,
    moves: game.history.map(moveCode).join(' '),
    clock: clocks ? Math.round(clocks[me]) : null,
    offer: offerStands({ game, online }, me) ? online.offers[me] : null,
    end: over?.by === me ? over.how : null,
    done: Boolean(game.result),
  };
}

/**
 * Takes in the other player's view. Returns
 *   move    the move that was played, if there was a new one
 *   ended   the game ended because of this message
 *   offered a new draw offer arrived
 *   answer  the other side is missing something, so send them our view
 */
export function merge(table, view) {
  const { game, clocks, online, settings } = table;
  const { me } = online;
  const them = me ^ 1;
  const out = { move: null, ended: false, offered: false, answer: false };
  const theirs = typeof view.moves === 'string' ? view.moves.split(' ').filter(Boolean) : [];
  const ours = game.history.map(moveCode);
  const shared = Math.min(theirs.length, ours.length);
  if (ours.slice(0, shared).some((code, i) => code !== theirs[i])) return out;

  const upToDate = theirs.length >= ours.length;
  if (theirs.length === ours.length + 1 && game.turn === them) {
    out.move = game.move(parseMove(theirs.at(-1)));
    if (out.move) out.ended = Boolean(game.result);
  }
  if (clocks && upToDate && Number.isFinite(view.clock)) {
    const most = (settings.clock.base + settings.clock.inc * game.history.length) * 1000;
    clocks[them] = Math.min(Math.max(view.clock, 0), most);
  }

  if (typeof view.end === 'string') {
    if (online.over?.by === me) {
      // Both ended it at the same moment. White's version counts, on both sides.
      if (them === WHITE) {
        game.result = null;
        online.over = null;
        out.ended = conclude(table, them, view.end);
      } else out.answer = true;
    } else out.ended ||= conclude(table, them, view.end);
  }

  const { offer } = view;
  if (Number.isInteger(offer) && offer >= 0 && offer <= game.history.length && offer !== online.refused) {
    const had = online.offers[them];
    online.offers[them] = offer;
    out.offered = had !== offer && offerStands(table, them);
  }
  out.answer ||= game.history.length > theirs.length || Boolean(game.result && !view.done);
  return out;
}

const validClock = (c) =>
  c === null || (Array.isArray(c) && c.length === 2 && c.every(Number.isInteger)
    && c[0] >= 10 && c[0] <= 10800 && c[1] >= 0 && c[1] <= 180);

/** What a clock of [seconds, added seconds] is called, going by the length of a 40-move game. */
export function speedOf([base, inc]) {
  const seconds = base + 40 * inc;
  if (seconds < 180) return 'Bullet';
  if (seconds < 480) return 'Blitz';
  return seconds < 1500 ? 'Rapid' : 'Classical';
}

/** One challenge out and one in at a time. */
export class Challenges {
  constructor({ myId, send, isBusy, onChange, onStart }) {
    Object.assign(this, { myId, send, isBusy, onChange, onStart });
    this.outgoing = null; // { cid, player, variant, clock, me, state: waiting | declined | busy | expired }
    this.incoming = null; // { cid, player, variant, clock, me, accepted }
    this.started = null; // cid of the game that began last
    this.refused = new Set(); // cids turned down here
  }

  /** Sends a message now, and again and again for as long as `open` says that it needs an answer. */
  insist(id, body, open) {
    this.send(id, body);
    const timer = setInterval(() => {
      if (open()) this.send(id, body);
      else clearInterval(timer);
    }, REPEAT);
    timer.unref?.();
  }

  /** `me` is the colour this player gets; `clock` is [seconds, added seconds] or null. */
  challenge(player, { variant, clock, me }) {
    this.cancel();
    const cid = crypto.randomUUID();
    this.outgoing = { cid, player, variant, clock, me, state: 'waiting' };
    this.insist(player.id, { t: 'challenge', cid, variant, clock, color: me ^ 1 },
      () => this.outgoing?.cid === cid && this.outgoing.state === 'waiting');
    this.expire('outgoing', cid, ANSWER_TIME);
    this.onChange();
  }

  expire(which, cid, ms) {
    const timer = setTimeout(() => {
      const c = this[which];
      if (c?.cid !== cid || (c.state && c.state !== 'waiting')) return;
      if (which === 'outgoing') {
        this.send(c.player.id, { t: 'cancel', cid });
        c.state = 'expired';
      } else this.incoming = null;
      this.onChange();
    }, ms);
    timer.unref?.();
  }

  cancel() {
    if (this.outgoing?.state === 'waiting') {
      this.send(this.outgoing.player.id, { t: 'cancel', cid: this.outgoing.cid });
    }
    this.outgoing = null;
    this.onChange();
  }

  accept() {
    if (!this.incoming || this.incoming.accepted) return;
    if (this.outgoing) this.cancel();
    const { cid, player } = this.incoming;
    this.incoming.accepted = true;
    this.insist(player.id, { t: 'accept', cid }, () => this.incoming?.cid === cid);
    this.expire('incoming', cid, 4 * REPEAT + 2000);
    this.onChange();
  }

  decline() {
    if (!this.incoming) return;
    this.send(this.incoming.player.id, { t: 'decline', cid: this.incoming.cid });
    this.refused.add(this.incoming.cid);
    this.incoming = null;
    this.onChange();
  }

  begin(which) {
    const { cid, player, variant, clock, me } = this[which];
    if (which === 'outgoing' && this.incoming) {
      this.send(this.incoming.player.id, { t: 'decline', cid: this.incoming.cid, busy: true });
    }
    this.outgoing = null;
    this.incoming = null;
    this.started = cid;
    this.onChange();
    this.onStart({ gid: cid, peer: player, variant, clock, me });
  }

  /** Returns true if the message was about a challenge. */
  receive(player, body) {
    const { cid } = body;
    if (typeof cid !== 'string' && typeof body.gid !== 'string') return false;
    const out = this.outgoing?.player.id === player.id && this.outgoing.cid === cid ? this.outgoing : null;
    const inc = this.incoming?.player.id === player.id
      && [cid, body.gid].includes(this.incoming.cid) ? this.incoming : null;

    if (body.t === 'challenge') {
      if (typeof cid !== 'string' || cid.length > 40 || !validClock(body.clock) || ![0, 1].includes(body.color)
        || !Object.keys(STARTS).includes(body.variant)) return true;
      if (inc || cid === this.started) return true; // said again, and already known here
      if (this.refused.has(cid)) {
        this.send(player.id, { t: 'decline', cid });
        return true;
      }
      const crossed = this.outgoing?.state === 'waiting' && this.outgoing.player.id === player.id;
      if (this.isBusy() || (this.incoming && this.incoming.player.id !== player.id) || this.incoming?.accepted) {
        this.send(player.id, { t: 'decline', cid, busy: true });
      } else if (crossed && this.myId < player.id) {
        // Both challenged each other: the one with the lower id is the one that counts.
      } else {
        if (crossed) this.outgoing = null;
        this.incoming = {
          cid, player, variant: body.variant, clock: body.clock, me: body.color, accepted: false,
        };
        this.expire('incoming', cid, ANSWER_TIME + 5000);
        if (crossed) this.accept();
        else this.onChange();
      }
    } else if (body.t === 'accept') {
      if (out?.state === 'waiting' && !this.isBusy()) {
        this.send(player.id, { t: 'start', cid });
        this.begin('outgoing');
      } else this.send(player.id, { t: cid === this.started ? 'start' : 'cancel', cid });
    } else if (body.t === 'decline') {
      if (out?.state === 'waiting') {
        out.state = body.busy ? 'busy' : 'declined';
        this.onChange();
      }
    } else if (body.t === 'cancel') {
      if (inc) {
        this.incoming = null;
        this.onChange();
      }
    } else if (body.t === 'start' || body.t === 'game') {
      // A game message for an accepted challenge means that its "start" got lost.
      if (inc?.accepted) this.begin('incoming');
      return body.t === 'start';
    } else return false;
    return true;
  }
}
