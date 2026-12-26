import { afterEach, describe, expect, test, vi } from 'vitest';
import { readEnv } from '../src/env';
import { Malachite, type RemoteServer } from '../src/malachite/client';
import { checkMalachite } from '../src/scripts/malachiteCheck';
import { fakeMcpServer, type FakeMcpOptions, type FakeMcpRequest, type FakeMcpServer } from './fakeMcpServer';

describe('Malachite at a URL', () => {
  const servers: FakeMcpServer[] = [];
  const serve = async (options?: FakeMcpOptions): Promise<FakeMcpServer> => {
    const server = await fakeMcpServer(options);
    servers.push(server);
    return server;
  };
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server: FakeMcpServer): Promise<void> => server.close()));
  });

  const rpcs = (server: FakeMcpServer): string[] =>
    server.requests.flatMap((request: FakeMcpRequest): string | string[] => request.rpc ?? []);

  test('is reached with the settings from the environment, the token on every request', async () => {
    const server = await serve({ token: 'remote-token-1' });
    const settings = readEnv({
      DISCORD_API_KEY: 'token',
      AI_GATEWAY_API_KEY: 'key',
      MALACHITE_MCP_URL: server.url,
      MALACHITE_MCP_TOKEN: 'remote-token-1',
    }).malachite;
    const remote: RemoteServer = { url: server.url, token: 'remote-token-1' };
    expect(settings).toEqual(remote);

    const malachite = new Malachite(remote);

    expect(await malachite.check()).toEqual([]);
    expect(await malachite.spawn('fix the login bug')).toBe('kid-1');
    expect(rpcs(server)).toContain('tools/call');
    for (const request of server.requests) expect(request.authorization).toBe('Bearer remote-token-1');
    // Each session is closed on the server too.
    expect(server.requests.at(-1)?.method).toBe('DELETE');
  });

  test('can be tried out with the connection check, which needs no `mlc` for it', async () => {
    const server = await serve();
    const printed = vi.spyOn(console, 'log').mockImplementation((): void => {});
    try {
      expect(await checkMalachite({ MALACHITE_MCP_URL: server.url })).toBe(true);
      expect(printed.mock.calls.join('\n')).toContain('Run without asking (3): grep, list_children, read_channel');
    } finally {
      printed.mockRestore();
    }
  });

  test('gives back tool results without the keys of the bot', async () => {
    const server = await serve();

    const result = await new Malachite({ url: server.url, secrets: ['sk-fake-gateway-key'] }).run('grep', {});

    expect(result.text).toContain('src/login.ts:3');
    expect(result.text).not.toContain('sk-fake-gateway-key');
    expect(server.requests[0]?.authorization).toBeUndefined();
  });

  test.each([
    ['the token is wrong', { token: 'the-right-token' }],
    ['the server is gone', undefined],
  ])('says it cannot be reached, without the address or the token, when %s', async (_, options) => {
    const server = await serve(options);
    if (!options) await servers.splice(0)[0]?.close();

    const failure = new Malachite({ url: server.url, token: 'a-wrong-token' }).tools();

    await expect(failure).rejects.toThrow('Check that the server is running, and MALACHITE_MCP_URL');
    await expect(failure).rejects.not.toThrow(/127\.0\.0\.1|a-wrong-token/);
  });

  test('refuses a server that is not Malachite, and calls nothing on it', async () => {
    const server = await serve({ name: 'some-other-server' });

    await expect(new Malachite({ url: server.url }).run('grep', {})).rejects.toThrow('is not Malachite');

    expect(rpcs(server)).not.toContain('tools/list');
    expect(rpcs(server)).not.toContain('tools/call');
  });

  test('does not follow a redirect elsewhere with the token', async () => {
    const elsewhere = await serve();
    const server = await serve({ redirect: elsewhere.url });

    await expect(new Malachite({ url: server.url, token: 'remote-token-1' }).tools()).rejects.toThrow(
      'Could not reach Malachite',
    );

    expect(elsewhere.requests).toEqual([]);
  });
});
