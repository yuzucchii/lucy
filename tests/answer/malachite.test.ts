import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest';
import { z } from 'zod';
import { MALACHITE_WAIT_MS } from '../../src/config';
import { type DiscoveredTool, Malachite } from '../../src/malachite/client';
import { offerMalachite } from '../../src/malachite/offer';
import { Refusal } from '../../src/refusal';
import { BOB, OWNER, setup, type TestWorld } from '../fakeDiscord';
import { type FakeMcpRequest, fakeMcpServer, type FakeMcpServer } from '../fakeMcpServer';
import { PATIENCE_MS } from '../helpers';
import { ask, given } from './asking';
import { pause, settle, TIMERS, timeOf } from './time';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

const LOG = 'Could not load tools of Malachite:';
const MCP_LATE =
  'Malachite did not answer within 5 seconds, so its tools are missing from this answer. The next question may have them.';
const CLI_LATE =
  'The command line of Malachite did not answer within 5 seconds, so its tools are missing from this answer. The next question may have them.';

const tool = (name: string): DiscoveredTool => ({ name, description: '', inputSchema: { type: 'object' } });
/** What never ends. */
const never = <T>(): Promise<T> => new Promise<T>((): void => undefined);

let world: TestWorld;
/** What the bot logs that is trouble. */
let logged: Mock<(...line: unknown[]) => void>;
/** Ends what a test has started besides the bot. */
let ends: (() => Promise<void>)[];

beforeEach(() => {
  ends = [];
});
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
  for (const end of ends) await end();
});

/** Waits for an answer, and gives how long that took by the clock under control. */
const waitFor = (answer: Promise<unknown>): Promise<number> => timeOf(answer, 100);
/** Says that an answer took as long as Malachite is waited for, and hardly longer. */
const expectTheLimit = (took: number): void => {
  expect(took).toBeGreaterThanOrEqual(MALACHITE_WAIT_MS);
  expect(took).toBeLessThan(1.5 * MALACHITE_WAIT_MS);
};

/** Starts the bot, whose command line answers at once, and has time stand still unless a test moves it. */
async function begin(malachite?: Malachite): Promise<void> {
  world = await setup({ malachite, allowed: [[BOB, 'admin']] });
  vi.spyOn(world.services.gate, 'isSetUp').mockReturnValue(true);
  vi.spyOn(world.services.gate, 'commandLineTool').mockResolvedValue(tool('mlc'));
  if (!malachite) vi.spyOn(world.services.gate, 'tools').mockResolvedValue([tool('list_channels')]);
  await world.services.history.sync(world.general.id, world.guild.id);
  logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
  vi.useFakeTimers(TIMERS);
}

/** A server that takes every connection and never says a word. */
async function silentServer(): Promise<string> {
  const open = new Set<Socket>();
  const server: Server = createServer((socket: Socket): void => void open.add(socket.on('error', (): void => undefined)));
  await new Promise<void>((done: () => void): void => void server.listen(0, '127.0.0.1', done));
  ends.push(async () => {
    for (const socket of open) socket.destroy();
    await new Promise<unknown>((done: (value: unknown) => void): void => void server.close(done));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return `http://127.0.0.1:${port}/mcp`;
}

/** A Malachite that holds its list of tools until it is let go. */
async function slowMalachite(): Promise<{ client: Malachite; server: FakeMcpServer; release: () => void }> {
  const held = Promise.withResolvers<void>();
  const server = await fakeMcpServer({ beforeList: () => held.promise });
  let isOpen = true;
  const close = async (): Promise<void> => {
    if (!isOpen) return;
    isOpen = false;
    await server.close();
  };
  ends.push(async () => {
    held.resolve();
    await close();
  });
  return { client: new Malachite({ url: server.url }), server: { ...server, close }, release: held.resolve };
}

describe('a Malachite that does not answer', () => {
  test('holds up nobody for longer than five seconds: what is late is left out, and the model and the log hear of it', async () => {
    await begin(new Malachite({ url: await silentServer() }));

    expectTheLimit(await waitFor(ask(world, 'hello', {}, OWNER)));

    expect(world.malachiteTools()).toEqual(['mlc']);
    expect(given()).toMatchObject({ abilities: 'tools', notes: [MCP_LATE] });
    expect(logged).toHaveBeenCalledExactlyOnceWith(LOG, MCP_LATE);
  });

  test('costs nothing of what the other way to it gives, whichever of them hangs', async () => {
    await begin();
    vi.spyOn(world.services.gate, 'commandLineTool').mockImplementation(never);

    expectTheLimit(await waitFor(ask(world, 'hello', {}, BOB)));

    expect(world.malachiteTools()).toEqual(['list_channels']);
    expect(given()).toMatchObject({ abilities: 'admin-tools', notes: [CLI_LATE] });
    expect(logged).toHaveBeenCalledExactlyOnceWith(LOG, CLI_LATE);
  });

  test('is waited for once when both ways to it hang, and the model knows that it cannot be reached', async () => {
    await begin();
    vi.spyOn(world.services.gate, 'commandLineTool').mockImplementation(never);
    vi.spyOn(world.services.gate, 'tools').mockImplementation(never);

    expectTheLimit(await waitFor(ask(world, 'hello', {}, BOB)));

    expect(world.malachiteTools()).toEqual([]);
    expect(given()).toMatchObject({ abilities: 'unreachable', notes: [CLI_LATE, MCP_LATE] });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('is no trouble when it is only slow, and no timer is left behind', async () => {
    await begin();
    vi.spyOn(world.services.gate, 'tools').mockImplementation(async () => {
      await pause(MALACHITE_WAIT_MS - 1_000);
      return [tool('list_channels')];
    });

    expect(await waitFor(ask(world, 'hello', {}, BOB))).toBeGreaterThanOrEqual(MALACHITE_WAIT_MS - 1_000);

    expect(world.malachiteTools()).toEqual(['mlc', 'list_channels']);
    expect(given().notes).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('goes on being asked, so that the next question has the tools without another session', async () => {
    const { client, server, release } = await slowMalachite();
    await begin(client);
    await waitFor(ask(world, 'hello', {}, OWNER));
    expect(world.malachiteTools()).toEqual(['mlc']);

    release();
    await client.tools();
    await ask(world, 'and now?', {}, OWNER);

    expect(world.malachiteTools()).toEqual(expect.arrayContaining(['mlc', 'list_children']));
    expect(given().notes).toEqual([]);
    expect(server.requests.filter(({ rpc }: FakeMcpRequest): boolean => rpc === 'initialize')).toHaveLength(1);
  });

  test('has another line in the log when it fails after that, in words that hold no address', async () => {
    const { client, server } = await slowMalachite();
    await begin(client);
    await waitFor(ask(world, 'hello', {}, OWNER));
    logged.mockClear();

    await server.close();
    await vi.waitFor((): void => expect(logged).toHaveBeenCalled(), PATIENCE_MS);

    expect(logged).toHaveBeenCalledExactlyOnceWith(LOG, expect.stringMatching(/^Could not reach Malachite\./));
  });
});

describe('a question that is stopped while Malachite is slow', () => {
  test('leaves no timer behind, and nothing is said of it later', async () => {
    await begin();
    vi.spyOn(world.services.gate, 'commandLineTool').mockImplementation(never);
    vi.spyOn(world.services.gate, 'tools').mockImplementation(never);
    const stop = new AbortController();
    const answering = ask(world, 'hello', { signal: stop.signal }, BOB);
    await settle();
    expect(vi.getTimerCount()).toBe(2);

    stop.abort();
    await answering;
    await settle();

    expect(vi.getTimerCount()).toBe(0);
    expect(logged).not.toHaveBeenCalled();
  });

  test('does not hide it from the log when loading the tools fails after that', async () => {
    await begin();
    const slow = Promise.withResolvers<never>();
    vi.spyOn(world.services.gate, 'tools').mockReturnValue(slow.promise);
    const stop = new AbortController();
    const answering = ask(world, 'hello', { signal: stop.signal }, BOB);
    await settle();
    stop.abort();
    await answering;

    slow.reject(new Refusal('Could not reach Malachite.'));
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(LOG, 'Could not reach Malachite.');
  });
});

describe('a question that is stopped when one way to Malachite has failed and the other hangs', () => {
  test('does not hide the failure from the log either', async () => {
    await begin();
    vi.spyOn(world.services.gate, 'commandLineTool').mockRejectedValue(new Refusal('`mlc --help` failed.'));
    vi.spyOn(world.services.gate, 'tools').mockImplementation(never);
    const stop = new AbortController();
    const answering = ask(world, 'hello', { signal: stop.signal }, BOB);
    await settle();
    stop.abort();
    await answering;
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(LOG, '`mlc --help` failed.');
  });

  test('ends the offer with the reason of the stop, not with tools that are said to be missing', async () => {
    await begin();
    const { gate, access } = world.services;
    vi.spyOn(gate, 'tools').mockImplementation(never);
    const stop = new AbortController();
    const offered = offerMalachite(gate, access, { id: BOB.id, roleIds: [] }, { signal: stop.signal, onError: logged });
    stop.abort('enough');

    await expect(offered).rejects.toBe('enough');
    expect(logged).not.toHaveBeenCalled();
  });
});

test('a failure within that time is in the log too, without what caused it, and the model is told', async () => {
  await begin();
  const failure = new Refusal('`mlc --help` failed.', { cause: 'token=abc at /private/place' });
  vi.spyOn(world.services.gate, 'commandLineTool').mockRejectedValue(failure);

  await ask(world, 'hello', {}, BOB);

  expect(logged).toHaveBeenCalledExactlyOnceWith(LOG, '`mlc --help` failed.');
  expect(given().notes).toEqual(['`mlc --help` failed.']);
  expect(world.malachiteTools()).toEqual(['list_channels']);
});
