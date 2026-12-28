// Node runs this file before the program. It leads what the program sends to Discord and to the model gateway to the
// stand-ins of the test, whose ports are in this file's own address, and refuses everything else.
import { writeSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { z } from 'zod';

const HERE = '127.0.0.1';
/** Where GET /gateway/bot of the stand-in says that Discord's gateway is. */
const DISCORD_GATEWAY = 'gateway.discord.gg';
/** The pipe to the test, which has a line for each connection that was refused. */
const TEST = 3;

const { searchParams } = new URL(import.meta.url);
const ports = z
  .object({ discord: z.coerce.number().int().positive(), model: z.coerce.number().int().positive() })
  .parse(Object.fromEntries(searchParams));

const SERVERS: ReadonlyMap<string, number> = new Map([
  ['https://discord.com', ports.discord],
  ['https://cdn.discordapp.com', ports.discord],
  ['https://ai-gateway.vercel.sh', ports.model],
]);

/** Tells the test what was refused, and gives the error for the program. */
function refused(what: string): Error {
  writeSync(TEST, `${what}\n`);
  return new Error(`A test does not let the program reach the network: ${what}`);
}

const fetchAnywhere = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const address = new URL(input instanceof Request ? input.url : input);
  const port = SERVERS.get(address.origin);
  if (port === undefined) throw refused(`fetch ${address.href}`);
  address.protocol = 'http:';
  address.host = `${HERE}:${port}`;
  return fetchAnywhere(input instanceof Request ? new Request(address, input) : address, init);
};

// Seyfert opens its connection to Discord's gateway with this one, and gives it nothing but options.
const request = (options: https.RequestOptions | string | URL): http.ClientRequest => {
  if (typeof options === 'string' || options instanceof URL || options.hostname !== DISCORD_GATEWAY) {
    throw refused(`https.request ${typeof options === 'object' && 'hostname' in options ? options.hostname : options}`);
  }
  const asked = http.request({ ...options, hostname: HERE, port: ports.discord });
  // Seyfert loses what comes in one piece with the handshake, as seyfertSocket.test.ts shows, and then waits 40 seconds
  // before it connects anew. On one machine that happens every few starts, so it is put back for Seyfert to read.
  asked.on('upgrade', (_response: http.IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (head.length) socket.unshift(head);
  });
  return asked;
};
Object.assign(https, { request });

const targetSchema = z.looseObject({
  host: z.string().nullish(),
  port: z.coerce.number().optional(),
  path: z.string().nullish(),
});

/** Where a socket is to connect to. Node's own functions hand the options over in a list. */
function targetOf([first, second]: readonly unknown[]): z.infer<typeof targetSchema> {
  if (typeof first === 'number') return { port: first, host: typeof second === 'string' ? second : undefined };
  if (typeof first === 'string') return { path: first };
  return targetSchema.parse(Array.isArray(first) ? first[0] : first);
}

// Every connection goes through here, whoever opens it: also one that uses neither of the two above.
const connectAnywhere = net.Socket.prototype.connect;
Object.assign(net.Socket.prototype, {
  connect(this: net.Socket, ...args: unknown[]): net.Socket {
    const { host, port, path } = targetOf(args);
    const isOurs = host === HERE && (port === ports.discord || port === ports.model);
    if (!isOurs) throw refused(`a connection to ${path ?? `${host ?? 'localhost'}:${port}`}`);
    Reflect.apply(connectAnywhere, this, args);
    return this;
  },
});

// The other end closes when the test is gone, however it ended. The program must not outlive it.
const test = new net.Socket({ fd: TEST });
test.on('close', (): never => process.exit(1));
test.resume();
test.unref();
