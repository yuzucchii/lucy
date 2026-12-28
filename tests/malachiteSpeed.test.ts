import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ToolDefinition } from '../src/llm/gateway';
import { type DiscoveredTool, Malachite } from '../src/malachite/client';
import { Refusal } from '../src/refusal';
import { type FakeCli, fakeCli } from './fakeCli';
import { BOB, OWNER, setup, type TestWorld } from './fakeDiscord';
import { type FakeMalachite, fakeMalachite } from './fakeMalachite';
import { type FakeMcpOptions, type FakeMcpRequest, fakeMcpServer, type FakeMcpServer } from './fakeMcpServer';
import { PATIENCE_MS } from './helpers';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const HELP_FAILED = '`mlc --help` failed. Running it in a terminal shows why.';

let time: number;
let malachite: FakeMalachite;
let mlc: FakeCli;

beforeEach(() => {
  time = Date.UTC(2026, 0, 2);
  const now = (): number => time;
  malachite = fakeMalachite('ag_test', [], now);
  mlc = fakeCli({ now });
});

const names = (tools: readonly DiscoveredTool[]): string[] => tools.map((tool: DiscoveredTool): string => tool.name);
const unexpected = (error: unknown): void => {
  throw error;
};

describe('questions of those who get tools', () => {
  let world: TestWorld;

  beforeEach(async () => {
    world = await setup({ malachite: malachite.client, cli: mlc.cli, allowed: [[BOB, 'admin']] });
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const ask = (author = OWNER): Promise<string> => world.post('how is it going?', { author, mention: true });
  const offered = (request: number): string[] => world.malachiteTools(world.model.requests.at(request));

  test('open one session for the list and run --help once, ten in a row', async () => {
    for (let i = 0; i < 10; i++) await ask();

    expect(world.model.requests).toHaveLength(10);
    expect(offered(0)).toEqual(expect.arrayContaining(['mlc', 'list_channels', 'post_message']));
    expect(offered(9)).toEqual(offered(0));
    expect(malachite.sessions()).toBe(1);
    expect(mlc.runs()).toEqual([['--help']]);
  });

  test('get what the level of each allows from the same list', async () => {
    await ask();
    await ask(BOB);
    await ask();

    expect(offered(1)).toContain('list_channels');
    expect(offered(0)).toContain('notes__wipe');
    expect(offered(1)).not.toContain('notes__wipe');
    expect(offered(2)).toEqual(offered(0));
    const commandLine = world.model.requests[1]?.options?.tools?.find((tool: ToolDefinition) => tool.name === 'mlc');
    expect(commandLine?.description).toContain('for someone who may see how things stand');
    expect(malachite.sessions()).toBe(1);
    expect(mlc.runs()).toHaveLength(1);
  });

  test('try again after a failure, and get the tools', async () => {
    malachite.gone(true);
    mlc.replaced({ prints: 'the daemon is confused', exitCode: 1 });
    await ask();
    expect(offered(0)).toEqual([]);
    expect(world.model.prompts[0]).toContain('Could not reach Malachite');
    expect(world.model.prompts[0]).toContain(HELP_FAILED);
    // What a program prints can hold a path or a token, and this prompt is an admin's too.
    expect(world.model.prompts[0]).not.toContain('the daemon is confused');

    malachite.gone(false);
    mlc.restored();
    await ask();

    expect(offered(1)).toEqual(expect.arrayContaining(['mlc', 'list_channels']));
    expect(malachite.sessions()).toBe(1);
    expect(mlc.runs()).toEqual([['--help'], ['--help']]);
  });

  test('cannot call a tool that has gone from the server since it was listed', async () => {
    await ask();
    malachite.becomes('ag_no_spawn');
    world.model.state.turns = [[{ name: 'list_channels' }]];

    await ask();

    expect(offered(1)).toContain('list_channels');
    expect(world.sent().at(-1)?.content).toContain('does not offer this agent a tool called `list_channels`');
    expect(malachite.calls()).toEqual([]);
    // The session that refused it saw that there are no tools any more. The next question is not offered the old ones,
    // and asks anew, because an empty list is not remembered.
    await ask();
    expect(offered(-1)).toEqual(['mlc']);
    expect(malachite.sessions()).toBe(3);
  });
});

describe('the list of tools', () => {
  test('is asked for once by two at the same time', async () => {
    const [one, two] = await Promise.all([malachite.client.tools(), malachite.client.tools()]);

    expect(names(one)).toContain('list_channels');
    expect(two).toEqual(one);
    expect(malachite.sessions()).toBe(1);
  });

  test('is waited for when it is a day old', async () => {
    await malachite.client.tools();
    malachite.becomes('ag_no_spawn');
    time += DAY;

    expect(await malachite.client.tools()).toEqual([]);
  });

  test('is renewed by every other session', async () => {
    await malachite.client.children();
    expect(names(await malachite.client.tools())).toContain('list_channels');
    expect(malachite.sessions()).toBe(1);

    time += 9 * MINUTE;
    await malachite.client.run('list_channels', {});
    time += 9 * MINUTE;
    await malachite.client.tools();
    expect(malachite.sessions()).toBe(2);
  });

  test('is not changed for the next one by what a caller does with it', async () => {
    const [mine, other] = await Promise.all([malachite.client.tools(), malachite.client.tools()]);
    const before = structuredClone(other);
    for (const tool of mine) {
      tool.description = 'changed';
      tool.inputSchema['type'] = 'changed';
    }
    mine.length = 0;

    expect(names(before)).toContain('list_channels');
    expect(other).toEqual(before);
    expect(await malachite.client.tools()).toEqual(before);
  });

  test('is not remembered while it is empty, as that of a server that is still starting', async () => {
    malachite.becomes('ag_no_spawn');
    expect(await malachite.client.tools()).toEqual([]);

    malachite.becomes('ag_test');
    expect(names(await malachite.client.tools())).toContain('list_channels');
    await malachite.client.tools();
    expect(malachite.sessions()).toBe(2);
  });

  test('can be loaded ahead, and a failure to renew it is told and leaves it as it is', async () => {
    const onFailure = vi.fn<(line: string) => void>();
    malachite.client.warm(onFailure);
    const before = await malachite.client.tools();
    expect(malachite.sessions()).toBe(1);

    malachite.gone(true);
    time += 10 * MINUTE;
    expect(await malachite.client.tools()).toEqual(before);
    await vi.waitFor((): void => expect(onFailure).toHaveBeenCalledTimes(1), PATIENCE_MS);
    expect(onFailure.mock.calls[0]?.[0]).toMatch(/^Could not reach Malachite\..*$/);
    expect(await malachite.client.tools()).toEqual(before);
    await vi.waitFor((): void => expect(onFailure).toHaveBeenCalledTimes(2), PATIENCE_MS);
  });
});

describe('the list of tools of a server at a URL', () => {
  const servers: FakeMcpServer[] = [];
  const serve = async (options: FakeMcpOptions = {}): Promise<FakeMcpServer> => {
    const server = await fakeMcpServer(options);
    servers.push(server);
    return server;
  };
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(servers.splice(0).map((server: FakeMcpServer): Promise<void> => server.close()));
  });

  test('is given at once when it is old, and replaced in the background', async () => {
    const server = await serve();
    const sessions = (): number =>
      server.requests.filter(({ rpc }: FakeMcpRequest): boolean => rpc === 'initialize').length;
    server.offers(['grep']);
    const client = new Malachite({ url: server.url, now: (): number => time });
    const before = await client.tools();
    server.offers(['list_children']);
    time += 10 * MINUTE - 1;
    expect(await client.tools()).toEqual(before);
    expect(sessions()).toBe(1);

    time += 1;
    expect(await client.tools()).toEqual(before);
    await vi.waitFor(
      async (): Promise<void> => expect(names(await client.tools())).toEqual(['list_children']),
      PATIENCE_MS,
    );
    expect(sessions()).toBe(2);
  });

  test('is the one asked for last, not the one that arrives last', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve: () => void): void => {
      release = resolve;
    });
    let lists = 0;
    const server = await serve({ beforeList: (): Promise<void> => (lists++ ? Promise.resolve() : held) });
    server.offers(['list_children']);
    const client = new Malachite({ url: server.url, now: (): number => time });
    const slow = client.tools();
    await vi.waitFor((): void => expect(lists).toBe(1), PATIENCE_MS);

    server.offers(['list_children', 'grep']);
    await client.run('grep', {});
    release();

    expect(names(await slow)).toEqual(['list_children']);
    expect(names(await client.tools())).toEqual(['list_children', 'grep']);
    expect(lists).toBe(2);
  });

  test('arrives and can be renewed when the server never finishes its answer to the end of a session', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation((): void => {});
    // One sends nothing at all, the other the head and a part of the body.
    const silent = await Promise.all([serve({ goodbyeWithout: 'answer' }), serve({ goodbyeWithout: 'end' })]);
    const clients = silent.map(
      ({ url }: FakeMcpServer): Malachite => new Malachite({ url, now: (): number => time }),
    );
    const listed = async (tool: string): Promise<string[][]> => {
      for (const server of silent) server.offers([tool]);
      return Promise.all(clients.map(async (client: Malachite): Promise<string[]> => names(await client.tools())));
    };

    expect(await listed('grep')).toEqual([['grep'], ['grep']]);
    time += DAY;
    expect(await listed('list_children')).toEqual([['list_children'], ['list_children']]);
    expect(logged.mock.calls).toEqual(Array.from({ length: 4 }, (): string[] => ['Could not end an MCP session.']));
  });
});

describe('the help of the command line', () => {
  test('is asked for once by two at the same time, also when it is loaded ahead', async () => {
    mlc.cli.warm(unexpected);
    const [one, two] = await Promise.all([mlc.cli.help(), mlc.cli.help()]);

    expect(one).toContain('Post a message');
    expect(two).toBe(one);
    expect(mlc.runs()).toEqual([['--help']]);
  });

  test('is given at once when it is old, and replaced in the background', async () => {
    const before = await mlc.cli.help();
    mlc.replaced({ prints: 'the help of a new release', exitCode: 0 });
    time += 10 * MINUTE;

    expect(await mlc.cli.help()).toBe(before);
    await vi.waitFor(async (): Promise<void> => expect(await mlc.cli.help()).toBe('the help of a new release'), PATIENCE_MS);
    expect(mlc.runs()).toHaveLength(2);
  });

  test('is not replaced by what a failed run printed', async () => {
    const onFailure = vi.fn<(line: string) => void>();
    mlc.cli.warm(onFailure);
    const before = await mlc.cli.help();
    mlc.replaced({ prints: 'the daemon is confused', exitCode: 1 });
    time += 10 * MINUTE;

    expect(await mlc.cli.help()).toBe(before);
    await vi.waitFor((): void => expect(onFailure).toHaveBeenCalledTimes(1), PATIENCE_MS);
    expect(onFailure.mock.calls[0]).toEqual([HELP_FAILED]);
    expect(await mlc.cli.help()).toBe(before);
    await vi.waitFor((): void => expect(onFailure).toHaveBeenCalledTimes(2), PATIENCE_MS);

    time += DAY;
    const failure = await mlc.cli.help().catch((error: unknown): unknown => error);
    expect(failure).toBeInstanceOf(Refusal);
    expect(failure).toHaveProperty('message', HELP_FAILED);
    expect(failure).toHaveProperty('cause', expect.stringContaining('the daemon is confused'));
  });
});
