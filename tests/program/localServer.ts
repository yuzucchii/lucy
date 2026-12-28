import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { z } from 'zod';

/** A request the program sent to a stand-in. */
export interface Asked {
  /** The HTTP method. */
  method: string;
  /** The path, without what follows a question mark. */
  path: string;
  /** What follows the question mark. */
  query: URLSearchParams;
  /** The headers. */
  headers: IncomingHttpHeaders;
  /** What is in the body, read as JSON; undefined when it is empty. */
  body: unknown;
}

/** A server of the test on this machine. */
export interface LocalServer {
  /** The port it listens on. */
  port: number;
  /** The server itself, for whoever takes connections that are not plain requests. */
  server: Server;
  /** Ends it and every request that is still open. */
  close: () => Promise<void>;
}

const addressSchema = z.object({ port: z.number() });

async function read(request: IncomingMessage): Promise<Asked> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of request) chunks.push(z.instanceof(Uint8Array).parse(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://127.0.0.1');
  return {
    method: request.method ?? '',
    path: pathname,
    query: searchParams,
    headers: request.headers,
    body: text ? JSON.parse(text) : undefined,
  };
}

/**
 * Starts a server on a free port of 127.0.0.1.
 *
 * @param answer Answers a request.
 * @param failed Told when a request could not be read or answered. Whoever sent it gets no answer then.
 * @returns The server.
 */
export async function listen(
  answer: (asked: Asked, response: ServerResponse) => void | Promise<void>,
  failed: (what: string) => void,
): Promise<LocalServer> {
  const server = createServer((request: IncomingMessage, response: ServerResponse): void => {
    read(request)
      .then((asked: Asked): void | Promise<void> => answer(asked, response))
      .catch((error: unknown): void => {
        failed(`${request.method} ${request.url} could not be answered: ${String(error)}`);
        response.destroy();
      });
  });
  const listening = Promise.withResolvers<void>();
  server.once('error', listening.reject);
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  return {
    port: addressSchema.parse(server.address()).port,
    server,
    close: async (): Promise<void> => {
      const closed = Promise.withResolvers<void>();
      server.close((): void => closed.resolve());
      server.closeAllConnections();
      await closed.promise;
    },
  };
}
