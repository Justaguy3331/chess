import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, Position, START_FEN, GALACTIC_FEN, WHITE, BLACK, squareIndex, squareName } from '../js/chess.js';
import { Challenges, conclude, merge, moveCode, newOnline, offerStands, parseMove, snapshot, speedOf } from '../js/online.js';
import { cleanName, createIdentity, open, seal } from '../js/net.js';
import { PacketReader, packet, publishPacket } from '../js/mqtt.js';

const table = (me, clock = null, fen = START_FEN) => ({
  game: new Game(fen),
  settings: { clock },
  clocks: clock ? [clock.base * 1000, clock.base * 1000] : null,
  online: newOnline({ gid: 'g', peer: { id: 'x', name: 'X' }, me }),
});
const pair = (...args) => [table(WHITE, ...args), table(BLACK, ...args)];
const play = (t, ...codes) => codes.forEach((c) => assert.ok(t.game.move(parseMove(c)), c));
const wire = (t) => JSON.parse(JSON.stringify(snapshot(t)));

// ---- Keeping both boards equal ---------------------------------------------

test('a move reaches the other board', () => {
  const [w, b] = pair();
  play(w, 'e2e4');
  const got = merge(b, wire(w));
  assert.equal(moveCode(got.move), 'e2e4');
  assert.equal(b.game.fen(), w.game.fen());
  assert.equal(got.answer, false);
});

test('a lost move is asked for again', () => {
  const [w, b] = pair();
  play(w, 'e2e4'); // never arrives
  assert.equal(merge(w, wire(b)).answer, true, 'the other side is behind');
  assert.ok(merge(b, wire(w)).move);
  assert.equal(merge(b, wire(w)).move, null, 'a repeat changes nothing');
});

test('illegal, out-of-turn and rewritten moves are ignored', () => {
  const [w, b] = pair();
  for (const moves of ['e2e5', 'e7e5', 'e2e4 e7e5', 'zz', '__proto__', 'e2e4 '.repeat(500)]) {
    merge(b, { ...wire(w), moves });
    assert.equal(b.game.history.length, 0, moves.slice(0, 20));
  }
  play(w, 'e2e4');
  merge(b, wire(w));
  play(b, 'e7e5');
  merge(b, { ...wire(w), moves: 'd2d4 e7e5 g1f3' });
  assert.deepEqual(b.game.history.map(moveCode), ['e2e4', 'e7e5']);
  // White may not move for Black.
  merge(b, { ...wire(w), moves: 'e2e4 e7e5 g1f3 b8c6' });
  assert.equal(b.game.history.length, 2);
  for (const junk of [{}, { moves: 5 }, { moves: null, clock: 'x', end: 4, offer: 'y' }]) merge(b, junk);
  assert.equal(b.game.history.length, 2);
});

test('each player is the judge of their own clock only', () => {
  const [w, b] = pair({ base: 60, inc: 2 });
  play(w, 'e2e4');
  w.clocks[WHITE] = 51000;
  merge(b, wire(w));
  assert.deepEqual(b.clocks, [51000, 60000]);
  merge(b, { ...wire(w), clock: 1e9 });
  assert.equal(b.clocks[WHITE], 62000, 'no more than is possible');
});

test('resigning, flags and claims reach the same result on both sides', () => {
  const cases = [
    [BLACK, 'resign', { winner: WHITE, reason: 'resignation' }],
    [WHITE, 'timeout', { winner: BLACK, reason: 'timeout' }],
    [WHITE, 'flagged', { winner: WHITE, reason: 'timeout' }],
    [BLACK, 'left', { winner: BLACK, reason: 'abandoned' }],
  ];
  for (const [by, how, result] of cases) {
    const both = pair();
    assert.ok(conclude(both[by], by, how));
    assert.ok(merge(both[by ^ 1], wire(both[by])).ended);
    assert.deepEqual(both[0].game.result, result);
    assert.deepEqual(both[1].game.result, result);
  }
});

test('nobody can end the game in a way the rules do not allow', () => {
  const [w, b] = pair();
  play(w, 'e2e4');
  play(b, 'e2e4');
  for (const end of ['agree', 'claim', 'checkmate', 'win', '']) {
    merge(w, { ...wire(b), end, done: true });
    assert.equal(w.game.result, null, end);
  }
});

test('draw offers: accepted, refused, and turned down by moving', () => {
  const [w, b] = pair();
  play(w, 'e2e4', 'e7e5');
  play(b, 'e2e4', 'e7e5');
  w.online.offers[WHITE] = 2;
  assert.ok(merge(b, wire(w)).offered);
  assert.equal(merge(b, wire(w)).offered, false, 'announced once');
  play(w, 'g1f3');
  merge(b, wire(w));
  assert.ok(offerStands(b, WHITE), 'still stands after the offering side moves');
  assert.ok(conclude(b, BLACK, 'agree'));
  assert.ok(merge(w, wire(b)).ended);
  assert.equal(w.game.result.reason, 'agreement');

  const [w2, b2] = pair();
  play(w2, 'e2e4', 'e7e5');
  play(b2, 'e2e4', 'e7e5');
  w2.online.offers[WHITE] = 2;
  merge(b2, wire(w2));
  b2.online.refused = 2;
  b2.online.offers[WHITE] = null;
  assert.equal(merge(b2, wire(w2)).offered, false, 'a refused offer does not come back');
  assert.equal(conclude(b2, BLACK, 'agree'), false);
});

test('both ending at once settles on one result', () => {
  const [w, b] = pair();
  conclude(w, WHITE, 'resign');
  conclude(b, BLACK, 'resign');
  const [fromW, fromB] = [wire(w), wire(b)];
  merge(w, fromB);
  merge(b, fromW);
  assert.deepEqual(w.game.result, b.game.result);
  assert.equal(w.game.result.winner, BLACK);
});

test('random games over a connection that loses half the messages', () => {
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let n = 0; n < 40; n += 1) {
    const both = pair({ base: 300, inc: 1 }, n % 2 ? GALACTIC_FEN : START_FEN);
    const send = (from) => {
      if (random() < 0.5) return;
      if (merge(both[from ^ 1], wire(both[from])).answer && random() < 0.5) merge(both[from], wire(both[from ^ 1]));
    };
    for (let i = 0; i < 400 && !(both[0].game.result && both[1].game.result); i += 1) {
      for (const color of [WHITE, BLACK]) {
        const { game } = both[color];
        if (!game.result && game.turn === color) {
          const moves = game.legalMoves();
          game.move(moves[Math.floor(random() * moves.length)]);
          if (random() < 0.01) conclude(both[color], color, 'resign');
        }
        send(color);
      }
    }
    for (let i = 0; i < 3; i += 1) for (const c of [WHITE, BLACK]) merge(both[c ^ 1], wire(both[c]));
    assert.equal(both[0].game.fen(), both[1].game.fen());
    assert.deepEqual(both[0].game.result, both[1].game.result);
  }
});

// ---- Challenges ------------------------------------------------------------

/** Two players whose messages are delivered in order by `deliver`. */
function room() {
  const wireQueue = [];
  const started = {};
  const busy = { a: false, b: false };
  const make = (myId) => new Challenges({
    myId,
    send: (to, body) => wireQueue.push([myId, to, JSON.parse(JSON.stringify(body))]),
    isBusy: () => busy[myId],
    onChange: () => {},
    onStart: (g) => { started[myId] = g; busy[myId] = true; },
  });
  const people = { a: make('a'), b: make('b') };
  const deliver = (drop = () => false) => {
    while (wireQueue.length) {
      const [from, to, body] = wireQueue.shift();
      if (!drop(body)) people[to].receive({ id: from, name: from.toUpperCase() }, body);
    }
  };
  return { ...people, deliver, started, busy };
}
const terms = { variant: 'galactic', clock: [300, 2], me: BLACK };

test('challenge, accept, and both start the same game', () => {
  const r = room();
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.deliver();
  const { player, me, variant, clock } = r.b.incoming;
  assert.deepEqual([player.name, me, variant, clock], ['A', WHITE, 'galactic', [300, 2]]);
  r.b.accept();
  r.deliver();
  assert.equal(r.started.a.gid, r.started.b.gid);
  assert.deepEqual([r.started.a.me, r.started.b.me], [BLACK, WHITE]);
  assert.deepEqual([r.started.a.variant, r.started.b.variant], ['galactic', 'galactic']);
});

test('declining, cancelling and being busy', () => {
  const r = room();
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.deliver();
  r.b.decline();
  r.deliver();
  assert.equal(r.a.outgoing.state, 'declined');
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.deliver();
  r.a.cancel();
  r.b.accept();
  r.deliver();
  assert.deepEqual([r.b.incoming, r.started], [null, {}], 'an accept that crosses a cancel starts nothing');
  r.busy.b = true;
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.deliver();
  assert.equal(r.a.outgoing.state, 'busy');
});

test('two players challenging each other get one game', () => {
  const r = room();
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.b.challenge({ id: 'a', name: 'A' }, terms);
  r.deliver();
  assert.equal(r.started.a.gid, r.started.b.gid);
  assert.notEqual(r.started.a.me, r.started.b.me);
});

test('a lost "start" is made up for by the first game message', () => {
  const r = room();
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.deliver();
  r.b.accept();
  r.deliver((body) => body.t === 'start');
  assert.equal(r.started.b, undefined);
  r.b.receive({ id: 'a', name: 'A' }, { t: 'game', gid: r.started.a.gid, moves: '' });
  assert.equal(r.started.b.gid, r.started.a.gid);
});

test('challenges get through although many messages are lost', (t) => {
  let seed = 3;
  const lost = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff < 0.4;
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const until = (r, done, what) => {
    for (let i = 0; i < 18 && !done(); i += 1) {
      t.mock.timers.tick(3000);
      r.deliver(lost);
    }
    assert.ok(done(), what);
  };
  for (let n = 0; n < 60; n += 1) {
    const r = room();
    r.a.challenge({ id: 'b', name: 'B' }, terms);
    until(r, () => r.b.incoming, 'the challenge arrives');
    const shown = r.b.incoming;
    r.deliver();
    t.mock.timers.tick(3000);
    r.deliver();
    assert.equal(r.b.incoming, shown, 'a repeat changes nothing');
    if (n % 2) {
      r.b.decline();
      until(r, () => r.a.outgoing.state === 'declined', 'the refusal arrives');
      assert.equal(r.b.incoming, null, 'and the challenge is not shown again');
      assert.deepEqual(r.started, {});
    } else {
      // If every repeat of the answer is lost, the challenge comes back and is accepted again.
      until(r, () => {
        if (!r.started.a) r.b.accept();
        return r.started.a;
      }, 'the answer arrives');
      const { gid } = r.started.a;
      // Either "start" is repeated on asking, or the first game message does the same.
      if (!r.started.b) r.b.receive({ id: 'a', name: 'A' }, { t: 'game', gid, moves: '' });
      assert.equal(r.started.b.gid, gid);
      t.mock.timers.tick(9000);
      r.deliver();
      assert.equal(r.started.a.gid, gid);
      assert.deepEqual([r.a.incoming, r.b.incoming, r.a.outgoing], [null, null, null]);
    }
  }
});

test('a lost "start" is repeated when the other side accepts again', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const r = room();
  r.a.challenge({ id: 'b', name: 'B' }, terms);
  r.deliver();
  r.b.accept();
  r.deliver((body) => body.t === 'start');
  assert.equal(r.started.b, undefined);
  t.mock.timers.tick(3000);
  r.deliver();
  assert.equal(r.started.b.gid, r.started.a.gid);
});

test('nonsense challenges are ignored', () => {
  const r = room();
  const from = { id: 'b', name: 'B' };
  for (const bad of [{ clock: [1, 0] }, { clock: 'x' }, { color: 7 }, { variant: 'toString' }, { variant: undefined }]) {
    r.a.receive(from, { t: 'challenge', cid: 'c', variant: 'classic', clock: null, color: 0, ...bad });
    assert.equal(r.a.incoming, null);
  }
  r.a.receive(from, { t: 'start', cid: 'never offered' });
  assert.deepEqual(r.started, {});
});

test('time controls are named by their length', () => {
  const names = { Bullet: ['1+0', '2+1'], Blitz: ['3+2', '5+0'], Rapid: ['10+0', '15+10'], Classical: ['30+0', '90+30'] };
  for (const [name, clocks] of Object.entries(names)) {
    for (const [minutes, inc] of clocks.map((c) => c.split('+').map(Number))) assert.equal(speedOf([minutes * 60, inc]), name);
  }
});

// ---- Messages --------------------------------------------------------------

test('messages are signed, and tampering is noticed', async () => {
  const me = await createIdentity();
  const sealed = await seal(me, { t: 'here', name: 'Ann' });
  assert.deepEqual(await open(sealed), { from: me.id, body: { t: 'here', name: 'Ann' } });
  assert.equal(await open(sealed.replace('Ann', 'Bob')), null);
  const other = await createIdentity();
  assert.equal(await open(JSON.stringify({ ...JSON.parse(sealed), k: other.publicKey })), null);
  for (const junk of ['', '{}', 'null', '[]', '{"k":1}']) assert.equal(await open(junk), null);
  assert.equal((await createIdentity(JSON.parse(JSON.stringify(me.saved)))).id, me.id, 'kept across a reload');
});

test('names are tidied', () => {
  assert.equal(cleanName('  Ann \n  Lee '), 'Ann Lee');
  assert.equal(cleanName('x'.repeat(50)).length, 20);
  assert.equal(cleanName('a\u202Eb\u0000c'), 'abc');
  assert.equal(cleanName('   '), '');
  assert.equal(cleanName(undefined), '');
});

test('packets are found however the stream is cut', () => {
  const stream = [...publishPacket('t', 'x'.repeat(300)), ...packet(0xd0, []), ...publishPacket('u', 'é')];
  for (const size of [1, 2, 7, 1000]) {
    const reader = new PacketReader();
    const found = [];
    for (let i = 0; i < stream.length; i += size) found.push(...reader.push(Uint8Array.from(stream.slice(i, i + size))));
    assert.deepEqual(found.map((p) => [p.type, p.body.length]), [[3, 303], [13, 0], [3, 5]]);
  }
});

// ---- Premoves --------------------------------------------------------------

test('premoves follow the pattern of the piece, whatever is in the way', () => {
  const pos = new Position();
  const from = (name) => pos.premoves(squareIndex(name)).map(squareName).sort().join(' ');
  assert.equal(from('e2'), 'd3 e3 e4 f3');
  assert.equal(from('g1'), 'e2 f3 h3');
  assert.equal(from('e7'), 'd6 e5 e6 f6');
  assert.equal(from('a1'), 'a2 a3 a4 a5 a6 a7 a8 b1 c1 d1 f1 g1 h1', 'all but the square of the own king');
  assert.equal(from('e1'), 'd1 d2 e2 f1 f2', 'castling needs its square to be empty');
  const open = new Position('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq - 0 1');
  assert.equal(open.premoves(squareIndex('e1')).map(squareName).sort().join(' '), 'c1 d1 d2 e2 f1 f2 g1');
  assert.equal(from('e4'), '');
});

test('every legal move is also a possible premove', () => {
  for (const fen of ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1']) {
    const game = new Game(fen);
    for (const mv of game.legalMoves()) {
      assert.ok(game.pos.premoves(squareIndex(mv.from)).includes(squareIndex(mv.to)), `${mv.from}${mv.to}`);
    }
  }
});
