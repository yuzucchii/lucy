import { Routes } from '@slipher/testing';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, type Mock, onTestFinished, test, vi } from 'vitest';
import type { PrivateRooms } from '../src/discord/privateChannels';
import { type ExpiryFollower, followExpiry } from '../src/followExpiry';
import type { AccessEntry } from '../src/models/accessEntry';
import { makeAccessEntry } from './factories/accessEntry';
import { ALICE, OWNER, setup } from './fakeDiscord';

const MINUTE = 60_000;
const DOWN = new Error('Discord does not answer.');

/** Something that keeps private channels, as the test wants it to go. */
interface Room extends PrivateRooms {
  secure: Mock<() => Promise<string[]>>;
}

describe('when access runs out', () => {
  let runOut: (...entries: AccessEntry[]) => void;
  let forget: Mock<(userId: string) => void>;
  let logger: Record<'error' | 'info' | 'warn', Mock<(...message: unknown[]) => void>>;
  let lucy: Room;
  let agents: Room;
  let expiry: ExpiryFollower;

  const room = (): Room => ({ secure: vi.fn<() => Promise<string[]>>(() => Promise.resolve([])) });
  const user = (subjectId: string): AccessEntry => makeAccessEntry({ subjectKind: 'user', subjectId });
  const calls = (): number[] => [lucy, agents].map(({ secure }) => secure.mock.calls.length);
  /** Lets some time pass, and everything that comes of it happen. */
  const pass = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    [lucy, agents] = [room(), room()];
    forget = vi.fn<(userId: string) => void>();
    logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    expiry = followExpiry({
      access: {
        onExpired: (listener: (ended: readonly AccessEntry[]) => void): void => {
          runOut = (...entries: AccessEntry[]): void => listener(entries);
        },
      },
      gate: { forget },
      rooms: [lucy, agents],
      logger,
    });
  });
  afterEach(async () => {
    await expiry.stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  test('the buttons that wait for someone are dropped and the private channels follow, all at once', async () => {
    runOut(user('1'), makeAccessEntry({ subjectKind: 'role', subjectId: '2' }), user('3'));
    await pass(0);

    expect(forget.mock.calls).toEqual([['1'], ['3']]);
    expect(calls()).toEqual([1, 1]);
    await pass(10 * MINUTE);
    expect(calls()).toEqual([1, 1]);
    for (const log of Object.values(logger)) expect(log).not.toHaveBeenCalled();
  });

  test('channels that cannot follow are tried again every minute until they could, and only those', async () => {
    agents.secure.mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN);

    runOut(user('1'));
    await pass(MINUTE - 1);
    expect(calls()).toEqual([1, 1]);
    await pass(1);
    expect(calls()).toEqual([1, 2]);
    await pass(MINUTE);
    expect(calls()).toEqual([1, 3]);
    expect(logger.info).not.toHaveBeenCalled();
    await pass(MINUTE);
    expect(calls()).toEqual([1, 4]);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith('The private channels could follow now.');

    await pass(10 * MINUTE);
    expect(calls()).toEqual([1, 4]);
  });

  test('the log says so once however often it is tried, and the buttons are dropped only once', async () => {
    lucy.secure.mockRejectedValue(DOWN);

    runOut(user('1'));
    await pass(5 * MINUTE);

    expect(calls()).toEqual([6, 1]);
    expect(forget).toHaveBeenCalledExactlyOnceWith('1');
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Trying again every minute'), DOWN);
  });

  test('a channel that follows is not held up by one that does not', async () => {
    lucy.secure.mockReturnValueOnce(new Promise<never>(() => undefined));

    runOut(user('1'));
    await pass(0);

    expect(calls()).toEqual([1, 1]);
    // What never ends would hold up the end of the test too.
    expiry = { stop: (): Promise<void> => Promise.resolve() };
  });

  test('channels the bot may not change are named, and not tried again', async () => {
    lucy.secure.mockResolvedValue(['5', '6']);

    runOut(user('1'));
    await pass(10 * MINUTE);

    expect(calls()).toEqual([1, 1]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/channels 5, 6 .*Manage Roles/));
  });

  test('more access that runs out meanwhile takes the place of the next try', async () => {
    lucy.secure.mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN);

    runOut(user('1'));
    await pass(MINUTE / 2);
    runOut(user('2'));
    await pass(MINUTE / 2);
    expect(calls()).toEqual([2, 2]);
    await pass(MINUTE / 2);
    expect(calls()).toEqual([3, 2]);

    await pass(10 * MINUTE);
    expect(calls()).toEqual([3, 2]);
    expect(forget.mock.calls).toEqual([['1'], ['2']]);
  });

  test('a try that fails after a later one has begun is not repeated by itself', async () => {
    const slow = Promise.withResolvers<string[]>();
    lucy.secure.mockReturnValueOnce(slow.promise);

    runOut(user('1'));
    runOut(user('2'));
    slow.reject(DOWN);
    await pass(10 * MINUTE);

    expect(calls()).toEqual([2, 2]);
  });

  test('nothing is tried again once the bot stops', async () => {
    lucy.secure.mockRejectedValue(DOWN);
    runOut(user('1'));
    await pass(MINUTE);

    await expiry.stop();
    expect(vi.getTimerCount()).toBe(0);
    runOut(user('2'));
    await pass(10 * MINUTE);

    expect(calls()).toEqual([2, 1]);
  });

  test('stopping waits for every try that is under way, and none follows it', async () => {
    const slow = [Promise.withResolvers<string[]>(), Promise.withResolvers<string[]>()];
    for (const { promise } of slow) lucy.secure.mockReturnValueOnce(promise);
    let stopped = false;

    runOut(user('1'));
    runOut(user('2'));
    const stopping = expiry.stop().then((): void => {
      stopped = true;
    });
    slow[1]?.reject(DOWN);
    await pass(0);
    expect(stopped).toBe(false);
    slow[0]?.reject(DOWN);
    await stopping;

    await pass(10 * MINUTE);
    expect(calls()).toEqual([2, 2]);
  });

  test('waiting for the next try keeps no program running', async () => {
    vi.useRealTimers();
    const keepingAwake = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout').length;
    const before = keepingAwake();
    lucy.secure.mockRejectedValue(DOWN);

    runOut(user('1'));
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalled(), { interval: 1 });
    await new Promise<void>((done: () => void): void => void setImmediate(done));

    expect(keepingAwake()).toBe(before);
    await expiry.stop();
    vi.useFakeTimers();
  });
});

test('who loses access while Discord does not answer no longer sees the lucy channel once it does again', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const { ManageChannels, ManageRoles, SendMessages } = PermissionFlagsBits;
  const world = await setup({ botPermissions: ManageChannels | ManageRoles | SendMessages });
  onTestFinished(async () => {
    await world.close();
    vi.useRealTimers();
  });
  const error = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
  const alice = { kind: 'user', id: ALICE.id } as const;
  await world.services.access.save(OWNER.id, alice, { level: 'member', expiresAt: Date.now() + MINUTE });
  const { channelId } = await world.services.lucy.init(OWNER.id, world.guild.id);
  await world.start();
  const isLetIn = (): boolean =>
    world.server.channel(channelId).permission_overwrites.some(({ id }) => id === ALICE.id);
  expect(isLetIn()).toBe(true);

  const answersAgain = world.bot.rest.fail(Routes.fetchChannels, { status: 503, message: 'Service Unavailable' });
  await vi.advanceTimersByTimeAsync(MINUTE);
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Trying again every minute'), expect.anything()),
  );
  expect(isLetIn()).toBe(true);
  answersAgain();
  await vi.advanceTimersByTimeAsync(MINUTE);

  await vi.waitFor(() => expect(isLetIn()).toBe(false));
});
