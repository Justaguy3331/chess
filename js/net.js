// Who is online, and messages between players.
//
// GitHub Pages cannot pass messages on, so they travel through free public MQTT servers.
// The page uses all of them at once and ignores the copies, so one may fail. Anyone can
// write to those servers, so each player has a key: a player's id is derived from it, and
// messages without the matching signature are thrown away.

import { MqttLink } from './mqtt.js';

const SERVERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
// The number goes up when older pages could not play with this one any more.
const ROOT = 'board-lobby-5e1f9c37a2/3';
const LOBBY = `${ROOT}/all`;
const HEARTBEAT = 20000;
const EXPIRY = 100000; // browsers slow the heartbeat of hidden tabs to once a minute
const MAX_MESSAGE = 16000;
const MAX_PLAYERS = 200;
const SIGNING = { name: 'ECDSA', hash: 'SHA-256' };
const KEY = { name: 'ECDSA', namedCurve: 'P-256' };

const utf8 = (s) => new TextEncoder().encode(s);
const toBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const NAME_LENGTH = 20;
/** A name safe to show: no invisible characters, no long gaps, at most 20 characters. */
export const cleanName = (name) =>
  [...String(name ?? '').replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim()].slice(0, NAME_LENGTH).join('').trim();

async function idOf(publicKey) {
  const hash = await crypto.subtle.digest('SHA-256', utf8(publicKey));
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Makes a new player key, or brings back one saved as `saved`. */
export async function createIdentity(saved) {
  let pair;
  if (saved) {
    pair = {
      privateKey: await crypto.subtle.importKey('jwk', saved.private, KEY, true, ['sign']),
      publicKey: await crypto.subtle.importKey('jwk', saved.public, KEY, true, ['verify']),
    };
  } else pair = await crypto.subtle.generateKey(KEY, true, ['sign', 'verify']);
  const publicKey = toBase64(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    id: await idOf(publicKey),
    publicKey,
    saved: {
      private: await crypto.subtle.exportKey('jwk', pair.privateKey),
      public: await crypto.subtle.exportKey('jwk', pair.publicKey),
    },
    sign: async (s) => toBase64(await crypto.subtle.sign(SIGNING, pair.privateKey, utf8(s))),
  };
}

export async function seal(identity, body) {
  const b = JSON.stringify(body);
  return JSON.stringify({ k: identity.publicKey, b, g: await identity.sign(b) });
}

const knownKeys = new Map();
/** Returns { from, body } if the message is genuine, otherwise null. */
export async function open(message) {
  try {
    if (message.length > MAX_MESSAGE) return null;
    const { k, b, g } = JSON.parse(message);
    if (![k, b, g].every((x) => typeof x === 'string')) return null;
    let known = knownKeys.get(k);
    if (!known) {
      known = {
        id: await idOf(k),
        key: await crypto.subtle.importKey('raw', fromBase64(k), KEY, false, ['verify']),
      };
      if (knownKeys.size > 1000) knownKeys.clear();
      knownKeys.set(k, known);
    }
    if (!(await crypto.subtle.verify(SIGNING, known.key, fromBase64(g), utf8(b)))) return null;
    const body = JSON.parse(b);
    return body && typeof body === 'object' ? { from: known.id, body } : null;
  } catch {
    return null;
  }
}

export class Net {
  /**
   * onPlayers()          the list of players changed
   * onMessage(from, b)   a message for this player; `from` is { id, name }
   * onConnection(up)     connected to at least one server, or to none
   */
  constructor({ identity, name, onPlayers, onMessage, onConnection, servers = SERVERS }) {
    Object.assign(this, { identity, name, onPlayers, onMessage, onConnection, servers });
    this.players = new Map(); // id -> { id, name, busy, seen, via }
    this.latest = new Map(); // id -> stamp of the last message, to skip copies and replays
    this.busy = false;
    this.stamp = 0;
    this.links = [];
    this.inbox = Promise.resolve();
    this.waiting = 0;
    this.up = false;
  }

  async start() {
    const will = { topic: LOBBY, payload: await seal(this.identity, { t: 'gone', to: 'all' }) };
    const topics = [LOBBY, `${ROOT}/to/${this.identity.id}`];
    this.links = this.servers.map((url) => new MqttLink({
      url, topics, will,
      onMessage: (message, link) => this.receive(message, link),
      onChange: (link) => this.linkChanged(link),
    }));
    this.timer = setInterval(() => this.beat(), HEARTBEAT);
  }

  stop() {
    clearInterval(this.timer);
    for (const link of this.links) {
      const { ws } = link;
      link.ws = null;
      link.ready = false;
      clearTimeout(link.timer);
      ws?.close();
    }
  }

  linkChanged(link) {
    const up = this.links.some((l) => l.ready);
    if (link.ready) this.announce(true);
    if (up !== this.up) {
      this.up = up;
      this.onConnection(up);
    }
  }

  beat() {
    const now = Date.now();
    for (const link of this.links) link.check();
    this.announce(false);
    let changed = false;
    for (const [id, p] of this.players) {
      if (now - p.seen > EXPIRY) {
        this.players.delete(id);
        changed = true;
      }
    }
    if (changed) this.onPlayers();
  }

  hurry() {
    for (const link of this.links) link.hurry();
  }

  /** Tells everyone that this player is here; `ask` makes them answer in turn. */
  announce(ask) {
    return this.post(LOBBY, { t: 'here', to: 'all', name: this.name, busy: this.busy, ask });
  }

  setName(name) {
    this.name = name;
    this.announce(false);
  }

  setBusy(busy) {
    if (busy === this.busy) return;
    this.busy = busy;
    this.announce(false);
  }

  send(id, body) {
    return this.post(`${ROOT}/to/${id}`, { ...body, to: id, name: this.name });
  }

  /** Signs and sends. Resolves to false if no server could take the message. */
  post(topic, body) {
    this.stamp = Math.max(Date.now(), this.stamp + 1);
    const stamped = { ...body, s: this.stamp };
    // Sealing takes a moment, so queue it: messages must leave in the order they were made.
    this.outbox = (this.outbox ?? Promise.resolve()).then(async () => {
      const message = await seal(this.identity, stamped);
      return this.links.map((link) => link.publish(topic, message)).some(Boolean);
    });
    return this.outbox;
  }

  receive(message, link) {
    if (this.waiting > 300) return; // someone is flooding the server
    this.waiting += 1;
    this.inbox = this.inbox.then(async () => {
      this.waiting -= 1;
      const opened = await open(message);
      if (opened && opened.from !== this.identity.id) this.handle(opened, link);
    }).catch((error) => console.error(error));
  }

  handle({ from, body }, link) {
    if (body.to !== 'all' && body.to !== this.identity.id) return;
    const player = this.players.get(from);

    if (body.t === 'gone') {
      // Sent by a server when a player drops off it. They may still be on the other one.
      player?.via.delete(link);
      if (player && !player.via.size) {
        this.players.delete(from);
        this.onPlayers();
      }
      return;
    }
    player?.via.add(link);
    if (typeof body.s !== 'number' || body.s <= (this.latest.get(from) ?? 0)) return;
    if (this.latest.size > 5000) this.latest.clear();
    this.latest.set(from, body.s);

    const name = cleanName(body.name);
    if (!name) return;
    if (!player && this.players.size >= MAX_PLAYERS) return;
    const next = player ?? { id: from, via: new Set([link]) };
    const busy = body.t === 'here' ? body.busy === true : Boolean(next.busy);
    const changed = !player || player.name !== name || player.busy !== busy;
    Object.assign(next, { name, busy, seen: Date.now() });
    this.players.set(from, next);
    if (changed) this.onPlayers();

    if (body.t === 'here') {
      if (body.ask) this.answerSoon();
    } else this.onMessage({ id: from, name }, body);
  }

  // Several newcomers at once get a single answer, and not everybody answers together.
  answerSoon() {
    this.answer ??= setTimeout(() => {
      this.answer = null;
      this.announce(false);
    }, 50 + Math.random() * 300);
  }
}
