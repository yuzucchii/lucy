import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { z } from 'zod';

/** How the fake server is to behave. */
export interface FakeMcpOptions {
  /** The bearer token it asks for. */
  token?: string;
  /** What it calls itself in the handshake. */
  name?: string;
  /** When set, every request is answered with a redirect there. */
  redirect?: string;
  /** What it leaves out of its answer when a session is ended: everything, or the end of the body. */
  goodbyeWithout?: 'answer' | 'end';
  /** Waited for before a list of tools is sent, which is by then made up. */
  beforeList?: () => Promise<void>;
}

/** One HTTP request the fake server got. */
export interface FakeMcpRequest {
  /** The HTTP method. */
  method: string;
  /** The `Authorization` header. */
  authorization: string | undefined;
  /** The JSON-RPC method, for a message. */
  rpc: string | undefined;
}

/** An MCP server over Streamable HTTP on this machine. */
export interface FakeMcpServer {
  /** Where it listens. */
  url: string;
  /** Every request, in order. */
  requests: FakeMcpRequest[];
  /** Says which of its tools it lists from now on; all of them before. */
  offers: (tools: readonly string[]) => void;
  /** Stops it. */
  close: () => Promise<void>;
}

const messageSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.object({ name: z.string().optional(), protocolVersion: z.string().optional() }).optional(),
});
const addressSchema = z.object({ port: z.number() });

/** The answer of each tool the fake offers. */
const TOOLS: Record<string, string> = {
  spawn_agent: 'Spawned @kid-1, a thread in the `spawned` forum of your project.',
  list_children: 'You have not spawned any agents.',
  read_channel: '--- #mcp-test: last 0 message(s) ---',
  grep: 'src/login.ts:3: const secret = "sk-fake-gateway-key";',
};

/**
 * Starts a fake MCP server on a free port of this machine.
 *
 * @param options The token, the name, and what it does otherwise than a server should.
 * @returns The server.
 */
export async function fakeMcpServer({
  token,
  name = 'malachite',
  redirect,
  goodbyeWithout,
  beforeList,
}: FakeMcpOptions = {}): Promise<FakeMcpServer> {
  const requests: FakeMcpRequest[] = [];
  let offered: readonly string[] = Object.keys(TOOLS);

  const reply = (response: ServerResponse, id: string | number, result: object): void => {
    response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'session-1' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id, ...result }));
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const message = body ? messageSchema.parse(JSON.parse(body)) : undefined;
    requests.push({
      method: request.method ?? '',
      authorization: request.headers.authorization,
      rpc: message?.method,
    });

    if (redirect) {
      response.writeHead(307, { location: redirect }).end();
    } else if (token && request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
    } else if (request.method === 'DELETE') {
      if (goodbyeWithout === 'answer') return;
      response.writeHead(200);
      if (goodbyeWithout === 'end') response.write('one moment');
      else response.end();
    } else if (!message) {
      // No stream from the server to the client.
      response.writeHead(405).end();
    } else if (message.id === undefined) {
      response.writeHead(202).end();
    } else if (message.method === 'initialize') {
      reply(response, message.id, {
        result: {
          protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name, version: '0' },
        },
      });
    } else if (message.method === 'tools/list') {
      const tools = offered.map((tool: string) => ({
        name: tool,
        description: `Does ${tool}.`,
        inputSchema: { type: 'object' },
      }));
      await beforeList?.();
      reply(response, message.id, { result: { tools } });
    } else if (message.method === 'tools/call') {
      const text = TOOLS[message.params?.name ?? ''] ?? '';
      reply(response, message.id, { result: { content: [{ type: 'text', text }] } });
    } else {
      reply(response, message.id, { error: { code: -32601, message: `method not found: ${message.method}` } });
    }
  };

  const server: Server = createServer((request: IncomingMessage, response: ServerResponse): void => {
    handle(request, response).catch((error: unknown): void => {
      console.error(error);
      response.writeHead(500).end();
    });
  });
  await new Promise<void>((resolve: () => void): void => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = addressSchema.parse(server.address());

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    requests,
    offers: (tools: readonly string[]): void => {
      offered = tools;
    },
    close: (): Promise<void> =>
      new Promise<void>((resolve: () => void, reject: (error: Error) => void): void => {
        server.closeAllConnections();
        server.close((error?: Error): void => (error ? reject(error) : resolve()));
      }),
  };
}
