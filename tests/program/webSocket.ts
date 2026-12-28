import { createHash } from 'node:crypto';
import type { Duplex } from 'node:stream';

/** What RFC 6455 has a server add to the key of a client to show that it speaks the protocol. */
const PROTOCOL_ID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** The kinds of frames Seyfert sends and is sent. */
const TEXT = 0x1;
const CLOSE = 0x8;

/** The bit of a frame that is the last, here the only, one of its message. */
const WHOLE = 0x80;

/** The length that says that the real one follows in two bytes; one more stands for eight bytes, which nobody needs here. */
const LONG = 126;

/** The bytes with which a client masks what it sends. */
const MASK_BYTES = 4;

/** The server's end of a WebSocket: as much of the protocol as Seyfert's own client speaks. */
export class WebSocketEnd {
  /** What has come of a frame that is not whole yet. */
  private unread = Buffer.alloc(0);

  /**
   * Takes a connection over.
   *
   * @param socket The connection.
   * @param key What the client sent as `Sec-WebSocket-Key`.
   * @param onText Told each text the client sends.
   */
  constructor(
    /** The connection. */
    private readonly socket: Duplex,
    key: string,
    /** Told each text the client sends. */
    private readonly onText: (text: string) => void,
  ) {
    const accept = createHash('sha1').update(key + PROTOCOL_ID).digest('base64');
    socket.on('data', (bytes: Buffer): void => this.take(bytes));
    // Node leaves its own side of such a connection open, also when the program is gone.
    socket.on('end', (): void => void socket.end());
    // A program that is killed drops the connection, which is no failure of the test.
    socket.on('error', (): void => void socket.destroy());
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
  }

  /**
   * Sends a text.
   *
   * @param text The text.
   */
  send(text: string): void {
    const payload = Buffer.from(text);
    const isLong = payload.length >= LONG;
    const head = Buffer.alloc(isLong ? 4 : 2);
    head[0] = WHOLE | TEXT;
    head[1] = isLong ? LONG : payload.length;
    // Throws for a text of more than 65,535 bytes: no event of a test is that long.
    if (isLong) head.writeUInt16BE(payload.length, 2);
    this.socket.write(Buffer.concat([head, payload]));
  }

  /** Drops the connection. */
  drop(): void {
    this.socket.destroy();
  }

  private take(bytes: Buffer): void {
    this.unread = Buffer.concat([this.unread, bytes]);
    for (let frame = this.next(); frame; frame = this.next()) {
      if (frame.kind === TEXT) this.onText(frame.payload.toString('utf8'));
      if (frame.kind === CLOSE) this.socket.end();
    }
  }

  /** Takes the next frame out of what has come, once all of it is there. */
  private next(): { kind: number; payload: Buffer } | undefined {
    const { unread } = this;
    if (unread.length < 2) return undefined;
    const short = unread[1] & 0x7f;
    if (short > LONG) throw new Error('The program sent a WebSocket frame of more than 65,535 bytes.');
    const maskAt = short === LONG ? 4 : 2;
    if (unread.length < maskAt) return undefined;
    const length = short === LONG ? unread.readUInt16BE(2) : short;
    const start = maskAt + MASK_BYTES;
    if (unread.length < start + length) return undefined;
    const mask = unread.subarray(maskAt, start);
    const payload = Buffer.from(
      unread.subarray(start, start + length).map((byte: number, i: number): number => byte ^ mask[i % MASK_BYTES]),
    );
    this.unread = unread.subarray(start + length);
    return { kind: unread[0] & 0x0f, payload };
  }
}
