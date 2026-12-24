// A small MQTT 3.1.1 client over WebSocket: just what the lobby needs. It keeps itself
// connected, and leaves a "will" that the server publishes when this page goes away.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_PACKET = 64 * 1024;

const CONNACK = 2;
const PUBLISH = 3;
const SUBACK = 9;

const text = (s) => {
  const bytes = encoder.encode(s);
  return [bytes.length >> 8, bytes.length & 255, ...bytes];
};

export function packet(header, body) {
  const length = [];
  let rest = body.length;
  do {
    const digit = rest % 128;
    rest = Math.floor(rest / 128);
    length.push(rest ? digit | 128 : digit);
  } while (rest);
  return new Uint8Array([header, ...length, ...body]);
}

export const publishPacket = (topic, payload) => packet(0x30, [...text(topic), ...encoder.encode(payload)]);

/** Cuts the byte stream into packets. A WebSocket frame may hold part of one, or several. */
export class PacketReader {
  constructor() {
    this.bytes = new Uint8Array(0);
  }

  push(chunk) {
    const joined = new Uint8Array(this.bytes.length + chunk.length);
    joined.set(this.bytes);
    joined.set(chunk, this.bytes.length);
    this.bytes = joined;
    const out = [];
    for (;;) {
      const next = this.take();
      if (!next) return out;
      out.push(next);
    }
  }

  take() {
    const b = this.bytes;
    let size = 0;
    let at = 1;
    for (let shift = 0; ; shift += 7) {
      if (at >= b.length) return null;
      if (shift > 21) throw new Error('bad packet length');
      size += (b[at] & 127) << shift;
      at += 1;
      if (!(b[at - 1] & 128)) break;
    }
    if (size > MAX_PACKET) throw new Error('packet too large');
    if (b.length < at + size) return null;
    const body = b.slice(at, at + size);
    this.bytes = b.slice(at + size);
    return { type: b[0] >> 4, flags: b[0] & 15, body };
  }
}

export class MqttLink {
  /** `will` is { topic, payload }. `onChange` is called whenever `ready` changes. */
  constructor({ url, topics, will, onMessage, onChange }) {
    Object.assign(this, { url, topics, will, onMessage, onChange });
    this.ready = false;
    this.failures = 0;
    this.connect();
  }

  connect() {
    clearTimeout(this.timer);
    const ws = new WebSocket(this.url, 'mqtt');
    const reader = new PacketReader();
    this.ws = ws;
    this.unanswered = false;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      const id = `c${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
      const flags = 0x02 | 0x04; // fresh session, with a will
      ws.send(packet(0x10, [
        ...text('MQTT'), 4, flags, 0, 90,
        ...text(id), ...text(this.will.topic), ...text(this.will.payload),
      ]));
    };
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return;
      this.unanswered = false;
      try {
        for (const p of reader.push(new Uint8Array(data))) this.receive(ws, p);
      } catch {
        this.drop();
      }
    };
    ws.onclose = () => { if (ws === this.ws) this.drop(); };
    this.timer = setTimeout(() => { if (!this.ready) this.drop(); }, 12000);
  }

  receive(ws, { type, flags, body }) {
    if (type === CONNACK) {
      if (body[1] !== 0) throw new Error('refused');
      ws.send(packet(0x82, [0, 1, ...this.topics.flatMap((t) => [...text(t), 0])]));
    } else if (type === SUBACK) {
      if (body.slice(2).some((code) => code === 0x80)) throw new Error('refused');
      clearTimeout(this.timer);
      this.failures = 0;
      this.ready = true;
      this.onChange(this);
    } else if (type === PUBLISH) {
      const size = body[0] * 256 + body[1];
      const skip = flags & 6 ? 2 : 0;
      if (!(flags & 1)) this.onMessage(decoder.decode(body.slice(2 + size + skip)), this);
    }
  }

  /** Gives up on this connection and tries again a little later. */
  drop() {
    const was = this.ready;
    const { ws } = this;
    this.ready = false;
    this.ws = null;
    clearTimeout(this.timer);
    ws?.close();
    this.failures += 1;
    const wait = Math.min(30000, 1000 * 2 ** Math.min(5, this.failures - 1));
    this.timer = setTimeout(() => this.connect(), wait * (0.7 + Math.random() * 0.6));
    if (was) this.onChange(this);
  }

  /** Called every so often: notices a connection that has silently died. */
  check() {
    if (!this.ready) return;
    if (this.unanswered) {
      this.drop();
      return;
    }
    this.unanswered = true;
    this.ws.send(packet(0xc0, []));
  }

  hurry() {
    if (!this.ready && !this.ws) {
      this.failures = 0;
      this.connect();
    }
  }

  publish(topic, payload) {
    if (!this.ready || this.ws.readyState !== 1) return false;
    this.ws.send(publishPacket(topic, payload));
    return true;
  }
}
