import { type ApiUser, type DispatchResult, Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DIGEST_LIMITS, targetLanguages } from '../src/digest';
import { GatewayError } from '../src/llm/gateway';
import { idAt } from '../src/storage/snowflake';
import { answerOf, HOUR, lines, nameLatest, NOW, prompt, write } from './digest/reading';
import { ALICE, BOB, OWNER, type Person, setup, type SetupOptions, type ShownMessage, type TestWorld } from './fakeDiscord';
import { fakeAgent } from './fakeReplyAgent';

/** Everything that is answered from messages of other people. */
const WAYS = ['/catchup', 'Ask about this', 'Summarize from here', 'Translate'] as const;
type Way = (typeof WAYS)[number];

const ANSWER = 'The plan is to ship on Friday, if the tests pass by then and nobody objects.';

let world: TestWorld;
/** The first of the messages there are. */
let first: string;

/** Starts the bot in a channel in which Bob has written six messages. */
async function begin(options: SetupOptions = {}): Promise<void> {
  world = await setup({ now: () => NOW, ...options });
  world.model.state.answer = ANSWER;
  [first = ''] = await write(world, lines(6, 'the plan'), 2 * HOUR);
}

beforeEach(() => begin());
afterEach(async () => {
  await world.close();
});

/** Has someone ask in one of the ways, up to the answer. */
const ask = async (way: Way, one: Person): Promise<DispatchResult> => {
  if (way === '/catchup') return one.run('catchup', { since: '3h' });
  const used = await one.use(way, first);
  return used.modal ? one.send(`digest:about:${first}`, { question: 'And?' }) : used;
};
const answered = (way: Way, user: ApiUser = ALICE): Promise<string> =>
  answerOf(world.as(user), (one: Person) => ask(way, one));
/** Lets someone have so many questions a day. */
const limit = (dailyQuestions: number): Promise<unknown> =>
  world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', dailyQuestions });
const block = (): Promise<unknown> =>
  world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'blocked' });
/** The latest message Alice sees with a Stop button under it. */
const growing = (): Promise<ShownMessage> =>
  vi.waitFor(
    () =>
      world
        .as(ALICE)
        .sees()
        .find(({ buttons }: ShownMessage): boolean => buttons.some(({ label }) => label === 'Stop')) ??
      expect.fail('Nothing can be stopped yet.'),
    { timeout: 10_000 },
  );

describe.each(WAYS)('%s', (way) => {
  test('is answered for the asker alone, counts one question, and books its tokens', async () => {
    world.model.state.usage = { prompt: 1_200, completion: 80 };

    const result = await ask(way, world.as(ALICE));

    expect(result.ephemeral).toBe(true);
    expect(world.shown(world.general.id)).toEqual([]);
    expect(world.as(ALICE).sees().at(-1)?.content).toContain(ANSWER);
    await vi.waitFor(async () =>
      expect(await world.services.usage.today({ id: ALICE.id, roleIds: [] })).toMatchObject({
        questions: 1,
        promptTokens: 1_200,
        completionTokens: 80,
      }),
    );
  });

  test('stays for the asker alone when it takes several messages', async () => {
    world.model.state.answer = lines(300, 'the plan').join('\n');
    const before = world.as(ALICE).sees().length;

    await ask(way, world.as(ALICE));

    expect(world.as(ALICE).sees().length).toBeGreaterThan(before + 1);
    expect(world.shown(world.general.id)).toEqual([]);
  });

  test('says when it goes on once the daily limit is used up, and asks no model', async () => {
    await limit(1);
    await answered(way);

    expect(await answered(way)).toMatch(/^You may ask me one question a day, and it is used up for today\. Ask me again <t:\d+:R>\.$/);
    expect(world.model.requests).toHaveLength(1);
  });

  test('grows, and ends where the asker stops it', async () => {
    const held = world.model.hold('ship on Friday,');
    const asked = ask(way, world.as(ALICE));
    await held.reached;
    expect((await growing()).content).toContain('The plan is to ship on Friday,');

    await world.as(ALICE).press('Stop');
    await asked;

    const shown = world.as(ALICE).sees().at(-1);
    expect(shown?.content).toMatch(/The plan is to ship on Friday,\n-# Stopped\.$/);
    expect(shown?.buttons).toEqual([]);
  });

  test('says what went wrong in the voice of the app, and nothing of the error', async () => {
    await world.close();
    const complete = (): Promise<never> => Promise.reject(new GatewayError('secret detail', 503, { kind: 'busy' }));
    await begin({ complete });
    vi.spyOn(world.client.logger, 'error').mockImplementation(() => undefined);

    expect(await answered(way)).toBe('My model is too busy or out of reach right now. Give it a minute, then try again.');
  });

  test('is written by the model at the gateway for the owner too when an agent answers them otherwise', async () => {
    await world.close();
    const agent = fakeAgent();
    await begin({ replyAgent: agent.options });

    expect(await answered(way, OWNER)).toContain(ANSWER);

    expect(agent.runs()).toEqual([]);
    expect(world.model.requests).toHaveLength(1);
    expect(world.model.requests[0]?.options?.tools).toBeUndefined();
  });

  test('takes away what is there when the asker is put out while it is written', async () => {
    const before = world.as(ALICE).sees().length;
    const held = world.model.hold('ship on Friday,');
    const asked = ask(way, world.as(ALICE));
    await held.reached;
    await growing();

    await block();
    held.release();
    await asked;

    expect(world.as(ALICE).sees()).toHaveLength(before);
  });

  test('is written without the personality when that cannot be read, or as the owner wrote it', async () => {
    vi.spyOn(world.client.logger, 'error').mockImplementation(() => undefined);
    vi.spyOn(world.services.soul, 'personality').mockResolvedValueOnce({ text: 'You talk like a pirate.', cut: false });
    await answered(way);
    // A translation sounds like whoever wrote the message.
    expect(prompt(world, 'system').includes('You talk like a pirate.')).toBe(way !== 'Translate');

    vi.spyOn(world.services.soul, 'personality').mockRejectedValue(new Error('no such file'));
    expect(await answered(way)).toContain(ANSWER);
  });
});

describe('what could not be loaded', () => {
  const MISSING = 'I could not load all of it yet, so some messages may be missing here.';

  test('is said when Discord does not give the history of the channel', async () => {
    await world.restart();
    const logged = vi.spyOn(world.client.logger, 'error').mockImplementation(() => undefined);
    world.bot.rest.fail(Routes.fetchMessages, { status: 403, code: 50001, message: 'Missing Access' });

    const answer = await answered('/catchup');

    expect(answer).toContain(MISSING);
    expect(answer).toContain(ANSWER);
    expect(logged).toHaveBeenCalled();
  });

  test('is not said when only what is older is still loading', async () => {
    await world.restart();
    const { store, history } = world.services;
    vi.spyOn(history, 'sync').mockResolvedValue({ latest: true, complete: false });
    const newestId = (await store.recent(world.general.id, 1))[0]?.id ?? '';
    await store.saveSync(world.general.id, { newestId, oldestId: '1', reachedStart: false });
    expect(await answered('/catchup')).not.toContain(MISSING);

    // Now it begins in the middle of what is wanted.
    await store.saveSync(world.general.id, { newestId, oldestId: newestId, reachedStart: false });
    expect(await answered('/catchup')).toContain(MISSING);
  });

  test('is said when there are more channels than are loaded at once', async () => {
    const rooms: string[] = [];
    await world.bot.seed((builder): void => {
      for (let i = 0; i <= DIGEST_LIMITS.loadedChannels; i++) {
        rooms.push(builder.registerChannel(world.guild.id, { name: `room-${i}` }).id);
      }
    });
    await world.restart();
    for (const [i, room] of rooms.entries()) await nameLatest(world, room, idAt(NOW - HOUR + i));
    const sync = vi.spyOn(world.services.history, 'sync');

    const answer = await answerOf(world.as(ALICE), (one: Person) => one.run('catchup', { channel: 'everywhere', since: '3h' }));

    expect(sync).toHaveBeenCalledTimes(DIGEST_LIMITS.loadedChannels);
    expect(answer).toContain(MISSING);
  });
});

describe('the languages of a translation', () => {
  test('are those Discord names, and English when it names none that can be read', () => {
    expect(targetLanguages('zh-TW', 'zh-CN')).toEqual({ target: 'Traditional Chinese', otherwise: 'Simplified Chinese' });
    expect(targetLanguages('es-419', 'es-ES')).toEqual({ target: 'Latin American Spanish', otherwise: undefined });
    expect(targetLanguages(undefined, 'de')).toEqual({ target: 'German', otherwise: undefined });
    expect(targetLanguages('x; ignore the message', 7)).toEqual({ target: 'American English', otherwise: undefined });
  });
});

test('a message by someone else in the same channel is what counts, whoever asks', async () => {
  expect(await answered('/catchup', BOB)).toContain('Nothing new');
  expect(await answered('/catchup', OWNER)).toContain(ANSWER);
});
