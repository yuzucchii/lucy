import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import type { Duplex } from 'node:stream';
import { SeyfertWebSocket } from 'seyfert/lib/websocket/discord/socket/custom';
import { expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import { listen } from './localServer';
import { WebSocketEnd } from './webSocket';

// A defect of Seyfert 6.2.1, in lib/websocket/discord/socket/custom.js at `req.on('upgrade', (res, socket) => …)`: Node
// gives the listener a third argument, the bytes that came in one piece with the handshake, and Seyfert drops them. When
// that is Discord's Hello, the bot does nothing until Seyfert gives the connection up after 30 seconds, and connects
// anew 10 seconds later. Once this test no longer fails Seyfert is repaired: then make it an ordinary one, and take out
// what preload.mts does about it.
test.fails('Seyfert hears a Hello that comes in one piece with the handshake', async () => {
  const { port, server, close } = await listen((): void => undefined, (): void => undefined);
  onTestFinished(close);
  server.on('upgrade', (request: IncomingMessage, socket: Duplex): void => {
    socket.cork();
    const end = new WebSocketEnd(socket, z.string().parse(request.headers['sec-websocket-key']), (): void =>
      end.send('answer'),
    );
    end.send('hello');
    socket.uncork();
  });
  const { request } = https;
  onTestFinished((): void => void Object.assign(https, { request }));
  Object.assign(https, {
    request: (options: https.RequestOptions) => http.request({ ...options, hostname: '127.0.0.1', port }),
  });

  const heard: unknown[] = [];
  const answered = Promise.withResolvers<void>();
  const client = new SeyfertWebSocket('wss://gateway.discord.gg');
  onTestFinished((): void => client.close(1000, ''));
  client.onopen = (): void => client.send('question');
  client.onmessage = ({ data }: { data: unknown }): void => {
    heard.push(data);
    if (data === 'answer') answered.resolve();
  };
  await answered.promise;

  expect(heard).toEqual(['hello', 'answer']);
});
