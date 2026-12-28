import { type ApiUser, type DispatchResult, Routes } from '@slipher/testing';
import { randomUUID } from 'node:crypto';
import { MessageFlags, PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { AccessChange } from '../src/access';
import { retryButton, stopButton } from '../src/discord/answerButtons';
import { NO_MENTIONS } from '../src/discord/reply';
import { GatewayError } from '../src/llm/gateway';
import type { Malachite } from '../src/malachite/client';
import { THINK_TOOL } from '../src/tools/think';
import { ALICE, BOB, DEEP_MODEL, OWNER, setup, type SetupOptions, type ShownMessage, type TestWorld } from './fakeDiscord';
import { fakeMalachite } from './fakeMalachite';
import { fakeAgent } from './fakeReplyAgent';

/** The time between two writes of an answer that grows. */
const EVERY_MS = 1_100;
const MINUTE = 60_000;
const NOT_ALLOWED = { status: 403, code: 50013, message: 'Missing Permissions' };
const LIGHTHOUSE = 'The lighthouse was built in 1883 and has been empty since 1974.';
/** An answer of a bit over two messages. */
const LONG = Array.from({ length: 90 }, (_: unknown, i: number): string => `${i + 1}. ${'word '.repeat(9)}end`).join('\n');

let world: TestWorld;

/** A Malachite with one tool, which has to be confirmed. No program is started for it: that would have a clock of its own. */
function malachite(): Malachite {
  const { client } = fakeMalachite();
  vi.spyOn(client, 'tools').mockResolvedValue([
    { name: 'post_message', description: 'Posts a message.', inputSchema: { type: 'object' } },
  ]);
  vi.spyOn(client, 'run').mockResolvedValue({ text: 'Posted.', isError: false });
  return client;
}

/** What the model calls when it wants a message posted. */
const POST = { name: 'post_message', args: { text: 'go on' } };

/** Starts a world on a clock that moves only when the test says so. */
async function begin(options: SetupOptions = {}): Promise<void> {
  world = await setup(options);
  world.model.state.answer = LIGHTHOUSE;
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'],
  });
});

/** Lets time pass, and everything happen that can by then. */
const pass = async (ms: number = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 30; i++) await new Promise<void>((done: () => void): void => void setImmediate(done));
};
/** Lets time pass until something that waits for it is over. */
const over = async <T>(work: Promise<T>): Promise<T> => {
  let isOver = false;
  const end = (): void => void (isOver = true);
  work.then(end, end);
  while (!isOver) await pass(100);
  return work;
};

afterEach(async () => {
  await over(world.close());
  vi.useRealTimers();
});

const general = (): ShownMessage[] => world.shown(world.general.id);
const texts = (messages: readonly ShownMessage[] = general()): string[] => messages.map(({ content }) => content);
const labels = (messages: readonly ShownMessage[] = general()): string[][] =>
  messages.map(({ buttons }) => buttons.map(({ label }) => label));
const change = (user: ApiUser, how: AccessChange): Promise<unknown> =>
  world.services.access.save(OWNER.id, { kind: 'user', id: user.id }, how);
const block = (user: ApiUser): Promise<unknown> => change(user, { level: 'blocked' });
/** What a press told whoever pressed, and nobody else. */
const told = ({ followups }: DispatchResult): (string | undefined)[] => followups.map(({ content }) => content);
const flagsSchema = z.object({ flags: z.number().optional() });
const flagsOf = (body: unknown): number => flagsSchema.parse(body).flags ?? 0;

/** Has Alice ask in the general channel, and waits until the model has written `until`, which stands there then. */
const askUntil = async (
  until: string,
  question = 'tell me about the lighthouse',
): Promise<{ asked: Promise<string>; release: () => void }> => {
  const held = world.model.hold(until);
  const asked = world.post(question, { mention: true });
  await held.reached;
  // The first words, and then the button under them.
  await pass(400);
  await pass(EVERY_MS);
  return { asked, release: held.release };
};

/** Has the model fail with an error that may be over later, and Alice ask. */
const askInVain = async (question = 'tell me about the lighthouse'): Promise<string> => {
  world.model.state.turns = [new GatewayError('Too many requests.', 429)];
  return over(world.post(question, { mention: true }));
};

/** Starts a world with a lucy channel, and gives that channel. */
const beginWithLucy = async (): Promise<string> => {
  const { SendMessages, ManageChannels, ManageRoles } = PermissionFlagsBits;
  await begin({ botPermissions: SendMessages | ManageChannels | ManageRoles });
  return (await over(world.services.lucy.init(OWNER.id, world.guild.id))).channelId;
};

describe('an answer to a message', () => {
  test('grows as it is written, over a tool that is used in between, and ends without a button', async () => {
    await begin();
    world.model.state.turns = [{ text: 'Let me think about that lighthouse first.', calls: [{ name: THINK_TOOL }] }];
    const steps = [world.model.hold('Let me think about that'), world.model.hold('The lighthouse was built')];

    const asked = world.post('tell me about the lighthouse', { mention: true });
    await steps[0]?.reached;
    await pass(400);
    expect(texts()).toEqual(['Let me think about that']);
    expect(labels()).toEqual([[]]);
    await pass(EVERY_MS);
    expect(labels()).toEqual([['Stop']]);

    steps[0]?.release();
    // The next turn waits before its first word.
    const silent = world.model.hold();
    await silent.reached;
    await pass(EVERY_MS);
    expect(texts()).toEqual(['Let me think about that lighthouse first.\n-# thinking it through']);

    silent.release();
    await steps[1]?.reached;
    await pass(EVERY_MS);
    expect(texts()).toEqual(['The lighthouse was built']);
    expect(labels()).toEqual([['Stop']]);

    steps[1]?.release();
    const id = await over(asked);
    expect(texts()).toEqual([LIGHTHOUSE]);
    expect(labels()).toEqual([[]]);
    expect(general()[0]?.replyTo).toBe(id);
  });

  test('notifies whoever asked with its first message, and keeps that mention in every edit', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');
    release();
    await over(asked);

    const [first, ...more] = world.bot.restCalls(Routes.createMessage);
    expect(more).toEqual([]);
    expect(first?.body).toMatchObject({ allowed_mentions: { parse: [], replied_user: true } });
    expect(flagsOf(first?.body)).toBe(0);
    const edits = world.bot.restCalls(Routes.editMessage);
    expect(edits.length).toBeGreaterThan(1);
    for (const { body } of edits) expect(body).toMatchObject({ allowed_mentions: { parse: [], replied_user: true } });
  });

  test('is one message and one request when it comes at once', async () => {
    await begin();
    await over(world.post('tell me', { mention: true }));

    expect(texts()).toEqual([LIGHTHOUSE]);
    expect(world.bot.restCalls(Routes.createMessage)).toHaveLength(1);
    expect(world.bot.restCalls(Routes.editMessage)).toEqual([]);
  });

  test('shows that the bot is typing at once and every 8 seconds, until the first words stand there', async () => {
    await begin();
    const typed = (): number => world.bot.restCalls(Routes.triggerTyping).length;
    const [silent, words] = [world.model.hold(), world.model.hold('The lighthouse was built in')];
    const asked = world.post('tell me', { mention: true });
    await silent.reached;
    expect(typed()).toBe(1);
    await pass(7_999);
    expect(typed()).toBe(1);
    await pass(8_001);
    expect(typed()).toBe(3);

    // While Discord refuses the words, they do not stand there.
    const accept = world.bot.rest.fail(Routes.createMessage, NOT_ALLOWED);
    silent.release();
    await words.reached;
    await pass(8_000);
    expect(typed()).toBe(4);
    accept();
    await pass(30_000);
    expect(texts()).toEqual(['The lighthouse was built in']);
    const before = typed();
    await pass(30_000);
    expect(typed()).toBe(before);

    words.release();
    await over(asked);
    await pass(30_000);
    expect(typed()).toBe(before);
  });

  test('that takes three messages has them in order, and only the first makes a sound', async () => {
    await begin();
    world.model.state.answer = `@everyone\n${LONG}`;
    const held = world.model.hold('60. word');
    const asked = world.post('count', { mention: true });
    await held.reached;
    await pass(5 * EVERY_MS);
    expect(general().length).toBeGreaterThan(1);
    expect(labels().map((buttons) => buttons.length)).toEqual([...general().slice(1).map(() => 0), 1]);

    held.release();
    await over(asked);

    expect(general()).toHaveLength(3);
    expect(texts().join('\n')).toBe(world.model.state.answer);
    expect(labels()).toEqual([[], [], []]);
    const posts = world.bot.restCalls(Routes.createMessage);
    expect(posts.map(({ body }) => flagsOf(body))).toEqual([
      0,
      MessageFlags.SuppressNotifications,
      MessageFlags.SuppressNotifications,
    ]);
    for (const { allowed_mentions: mentions } of world.sent().slice(1)) expect(mentions).toEqual({ parse: [] });
  });

  test('keeps nobody waiting for the answer to somebody else', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');
    const second = world.model.hold('The lighthouse was');
    const bobs = world.post('and me?', { author: BOB, mention: true });
    await second.reached;
    await pass(2 * EVERY_MS);
    expect(texts()).toEqual(['The lighthouse was built in', 'The lighthouse was']);

    // Each has a button of their own.
    const [mine, his] = general();
    await over(world.as(BOB).press('Stop', { messageId: his?.id }));
    await over(bobs);
    expect(texts()).toEqual(['The lighthouse was built in', 'The lighthouse was\n-# Stopped.']);
    expect(labels()).toEqual([['Stop'], []]);

    release();
    await over(asked);
    expect(general()[0]).toMatchObject({ id: mine?.id, content: LIGHTHOUSE, buttons: [] });
  });

  test('comes also when the question is deleted while it is answered', async () => {
    await begin();
    const held = world.model.hold();
    const asked = world.post('tell me', { mention: true, id: '1400000000000000001' });
    await held.reached;
    await world.bot.emit('MESSAGE_DELETE', {
      id: '1400000000000000001',
      channel_id: world.general.id,
      guild_id: world.guild.id,
    });
    held.release();
    await over(asked);

    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('is posted anew when somebody deletes it while it is written', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');
    const [message] = general();
    await world.bot.emit('MESSAGE_DELETE', {
      id: message?.id ?? '',
      channel_id: world.general.id,
      guild_id: world.guild.id,
    });
    release();
    await over(asked);

    expect(texts()).toEqual([LIGHTHOUSE]);
    expect(labels()).toEqual([[]]);
  });

  test('takes the files of the question along, and then those of the message it replies to', async () => {
    await begin();
    const read = vi.spyOn(world.services.files, 'read');
    const [mine, theirs] = [
      world.file({ name: 'mine.png', data: 'PNG', contentType: 'image/png', width: 3, height: 4 }),
      world.file({ name: 'theirs.txt', data: 'text', contentType: 'text/plain' }),
    ];
    const first = await world.post('look', { author: BOB, attachments: [theirs] });

    await over(world.post('what is this?', { mention: true, replyTo: first, attachments: [mine] }));

    expect(read.mock.calls[0]?.[0]).toEqual([
      { name: 'mine.png', url: mine.url, size: 3, contentType: 'image/png', width: 3, height: 4 },
      { name: 'theirs.txt', url: theirs.url, size: 4, contentType: 'text/plain' },
    ]);
  });
});

describe('the Stop button', () => {
  const STOPPED = 'The lighthouse was built in\n-# Stopped.';

  test.each([
    ['whoever asked', ALICE],
    ['the owner', OWNER],
  ])('ends the answer for %s, which keeps what was written', async (_, user) => {
    await begin();
    const { asked } = await askUntil('The lighthouse was built in');

    const pressed = await over(world.as(user).press('Stop'));
    await over(asked);

    expect(pressed.deferredUpdate).toBe(true);
    expect(told(pressed)).toEqual([]);
    expect(texts()).toEqual([STOPPED]);
    expect(labels()).toEqual([[]]);
  });

  test('does nothing for anybody else, who alone is told so', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');

    const pressed = await over(world.as(BOB).press('Stop'));

    expect(told(pressed)).toEqual(['That answer is for someone else, so only they can stop it.']);
    expect(flagsOf(pressed.followups[0])).toBe(MessageFlags.Ephemeral);
    expect(texts()).toEqual(['The lighthouse was built in']);
    expect(labels()).toEqual([['Stop']]);
    release();
    await over(asked);
    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('works before the first word, while only what the bot does is shown', async () => {
    await begin();
    world.model.state.turns = [[{ name: THINK_TOOL }]];
    const first = world.model.hold();
    const asked = world.post('tell me', { mention: true });
    await first.reached;
    first.release();
    const second = world.model.hold();
    await second.reached;
    await pass(700);
    expect(texts()).toEqual(['-# thinking it through']);
    await pass(EVERY_MS);

    await over(world.as(ALICE).press('Stop'));
    await over(asked);

    expect(texts()).toEqual(['-# Stopped.']);
    expect(labels()).toEqual([[]]);
  });

  test('is no failure of what it breaks off, such as looking at a file', async () => {
    await begin();
    const failures = vi.spyOn(world.client.logger, 'error');
    const reading = vi.spyOn(world.services.files, 'read').mockImplementation(async (_files, signal) => {
      await new Promise<void>((stop: () => void): void => signal?.addEventListener('abort', stop));
      throw new Error('The connection was closed.');
    });
    const attachments = [world.file({ name: 'plan.pdf', data: '%PDF' })];
    const asked = world.post('what is this?', { mention: true, attachments });
    await vi.waitFor(() => expect(reading).toHaveBeenCalled());

    await over(world.services.running.stopAll());
    await over(asked);

    expect(texts()).toEqual(['-# Stopped.']);
    expect(failures).not.toHaveBeenCalled();
  });

  test('may be pressed twice', async () => {
    await begin();
    const { asked } = await askUntil('The lighthouse was built in');

    const alice = world.as(ALICE);
    const presses = await over(Promise.all([alice.press('Stop'), alice.press('Stop')]));
    await over(asked);

    expect(presses.flatMap(told)).toEqual([]);
    expect(texts()).toEqual([STOPPED]);
    expect(labels()).toEqual([[]]);
  });

  /** Has someone press Stop, and the bot hear of it only when the test lets it. */
  const pressAhead = async (user: ApiUser): Promise<{ arrive: () => Promise<DispatchResult> }> => {
    const { hit, release } = world.bot.rest.gateNext(Routes.interactionCallback);
    const pressed = world.as(user).press('Stop');
    await hit;
    return {
      arrive: (): Promise<DispatchResult> => {
        release();
        return over(pressed);
      },
    };
  };

  test('changes nothing when the press comes just after the end', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');
    const press = await pressAhead(ALICE);
    release();
    await over(asked);

    expect(told(await press.arrive())).toEqual([]);

    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('leaves the buttons of a card that has just taken its place', async () => {
    await begin({ malachite: malachite() });
    world.model.state.turns = [[{ name: THINK_TOOL }], [POST]];
    const first = world.model.hold();
    const asked = world.post('tell them', { author: OWNER, mention: true });
    await first.reached;
    first.release();
    const second = world.model.hold();
    await second.reached;
    await pass(700);
    await pass(EVERY_MS);
    const [status] = general();
    const press = await pressAhead(OWNER);
    second.release();
    await over(asked);
    expect(general()).toMatchObject([{ id: status?.id }]);
    expect(labels()).toEqual([['Run', 'Cancel']]);

    await press.arrive();

    expect(labels()).toEqual([['Run', 'Cancel']]);
  });

  test('tells nothing to somebody else who has lost their access by the time it is dealt with', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');
    const press = await pressAhead(BOB);
    await block(BOB);

    expect(told(await press.arrive())).toEqual([]);
    release();
    await over(asked);
  });

  test('is taken away by a press when nothing is written any more, such as after a crash', async () => {
    await begin();
    const components = stopButton(randomUUID());
    await world.client.messages.write(world.general.id, { content: 'Half of', components, allowed_mentions: NO_MENTIONS });

    await over(world.as(BOB).press('Stop'));

    expect(texts()).toEqual(['Half of']);
    expect(labels()).toEqual([[]]);
  });

  test('is gone after a restart, and what was written by then stands there as stopped', async () => {
    await begin();
    const { asked } = await askUntil('The lighthouse was built in');

    await over(world.restart());
    await asked;

    expect(texts()).toEqual([STOPPED]);
    expect(labels()).toEqual([[]]);
  });

  test('never comes for what waits in the lucy channel when the bot ends, which counts as no question either', async () => {
    const lucy = await beginWithLucy();
    const held = world.model.hold('The lighthouse was built in');
    const first = world.post('tell me', { channelId: lucy });
    await held.reached;
    const second = world.post('and the harbour?', { channelId: lucy });
    await pass(2 * EVERY_MS);

    await over(world.restart());
    await first;

    expect(texts(world.shown(lucy))).toEqual([STOPPED, '-# Stopped.']);
    expect(labels(world.shown(lucy))).toEqual([[], []]);
    expect(world.shown(lucy)[1]?.replyTo).toBe(await second);
    // The bot has waited for the mark to go as well.
    expect(world.reactions(await second)).toEqual([]);
    expect(world.model.requests).toHaveLength(1);
    expect((await world.services.usage.today({ id: ALICE.id, roleIds: [] })).questions).toBe(1);
  });
});

describe('the Try again button', () => {
  const FAILED = 'My model is too busy or out of reach right now. Give it a minute, then try again.';

  test('answers the message again for whoever wrote it, over the failure', async () => {
    await begin();
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const asked = await askInVain();
    const [failure] = general();
    expect(failure).toMatchObject({ content: FAILED, replyTo: asked });
    expect(labels()).toEqual([['Try again']]);
    expect(logged).toHaveBeenCalledExactlyOnceWith(`Could not answer message ${asked}:`, expect.any(GatewayError));
    const held = world.model.hold();

    const pressed = world.as(ALICE).press('Try again');
    await held.reached;
    await pass();
    // At once, so that nobody presses twice.
    expect(general()).toMatchObject([{ id: failure?.id, content: '-# Trying again…', buttons: [] }]);
    held.release();
    expect(told(await over(pressed))).toEqual([]);

    expect(general()).toMatchObject([{ id: failure?.id, content: LIGHTHOUSE, buttons: [] }]);
    expect(world.model.prompts.at(-1)).toContain('tell me about the lighthouse');
  });

  test('asks with the message as it is by then', async () => {
    await begin();
    const id = await askInVain('tell me about the lighthose');
    world.server.message(id).content = world.server.message(id).content.replace('lighthose', 'windmill');

    await over(world.as(ALICE).press('Try again'));

    expect(world.model.prompts.at(-1)).toMatch(/tell me about the windmill\s*$/);
  });

  test('does nothing for anybody else, not for the owner either, who alone are told so', async () => {
    await begin();
    await askInVain();

    for (const user of [BOB, OWNER]) {
      const pressed = await over(world.as(user).press('Try again'));
      expect(told(pressed)).toEqual(['Only whoever asked can have me try again.']);
      expect(flagsOf(pressed.followups[0])).toBe(MessageFlags.Ephemeral);
    }

    expect(texts()).toEqual([FAILED]);
    expect(labels()).toEqual([['Try again']]);
    expect(world.model.requests).toHaveLength(1);
  });

  test('gets no response for someone who has lost their access since', async () => {
    await begin();
    await askInVain();
    await block(ALICE);

    const pressed = await over(world.as(ALICE).press('Try again'));

    expect(pressed.deferredUpdate).toBe(false);
    expect(pressed.messages).toEqual([]);
    expect(texts()).toEqual([FAILED]);
    expect(world.model.requests).toHaveLength(1);
  });

  test('says so when the message is gone, and goes', async () => {
    await begin();
    const id = await askInVain();
    await world.bot.emit('MESSAGE_DELETE', { id, channel_id: world.general.id, guild_id: world.guild.id });

    const pressed = await over(world.as(ALICE).press('Try again'));

    expect(told(pressed)).toEqual(['The message that asked is gone, so I cannot try again. Ask me once more.']);
    expect(texts()).toEqual([FAILED]);
    expect(labels()).toEqual([[]]);
  });

  test('says so when the message does not ask the bot any more, and goes', async () => {
    await begin();
    const id = await askInVain();
    Object.assign(world.server.message(id), { content: 'never mind', mentions: [] });

    const pressed = await over(world.as(ALICE).press('Try again'));

    expect(told(pressed)).toEqual(['That message does not ask me anything any more, so there is nothing to try again.']);
    expect(labels()).toEqual([[]]);
    expect(world.model.requests).toHaveLength(1);
  });

  test('asks once when it is pressed twice, also when the second press comes late', async () => {
    await begin();
    await askInVain();
    const customId = general()[0]?.buttons[0]?.customId ?? expect.fail('There is no button.');

    const alice = world.as(ALICE);
    await over(Promise.all([alice.press('Try again'), alice.press('Try again')]));
    expect(world.model.requests).toHaveLength(2);
    const late = await over(alice.press(customId, { messageId: general()[0]?.id, forged: true }));

    expect(told(late)).toEqual([]);
    expect(world.model.requests).toHaveLength(2);
    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('works for whoever asked although somebody else has pressed it right before', async () => {
    await begin();
    await askInVain();
    const held = Promise.withResolvers<void>();
    const fetchMessage = world.client.messages.fetch.bind(world.client.messages);
    vi.spyOn(world.client.messages, 'fetch').mockImplementationOnce(async (...asked) => {
      await held.promise;
      return fetchMessage(...asked);
    });

    const bobs = world.as(BOB).press('Try again');
    await pass();
    const alices = world.as(ALICE).press('Try again');
    await pass();
    held.resolve();
    const [byBob, byAlice] = await over(Promise.all([bobs, alices]));

    expect(told(byBob)).toEqual(['Only whoever asked can have me try again.']);
    expect(told(byAlice)).toEqual([]);
    expect(texts()).toEqual([LIGHTHOUSE]);
    expect(world.model.requests).toHaveLength(2);
  });

  test('stands under other words for the owner, who can do something about the failure', async () => {
    await begin();
    const busy = new GatewayError('Too many requests.', 429);
    world.model.state.turns = [busy, busy];

    for (const author of [OWNER, ALICE]) await over(world.post('tell me', { author, mention: true }));

    expect(texts()).toEqual([expect.stringContaining('name more models in MODEL_FALLBACKS'), FAILED]);
    expect(labels()).toEqual([['Try again'], ['Try again']]);
  });

  test('stands there again when it fails again, and works then', async () => {
    await begin();
    await askInVain();
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];

    await over(world.as(ALICE).press('Try again'));
    expect(texts()).toEqual([FAILED]);
    expect(labels()).toEqual([['Try again']]);

    await over(world.as(ALICE).press('Try again'));
    expect(texts()).toEqual([LIGHTHOUSE]);
    expect(labels()).toEqual([[]]);
  });

  test('is not there when asking the same again cannot help', async () => {
    await begin();
    world.model.state.turns = [new GatewayError('Pay first.', 402)];

    await over(world.post('tell me', { mention: true }));

    expect(texts()[0]).toContain('the credit for my model is used up');
    expect(labels()).toEqual([[]]);
  });

  test('of a forged kind asks nothing for a message in another channel', async () => {
    await begin();
    const secret = await world.post('a secret', { author: ALICE, channelId: world.staff.id });
    const components = retryButton(secret);
    await world.client.messages.write(world.general.id, { content: 'No.', components, allowed_mentions: NO_MENTIONS });

    const pressed = await over(world.as(ALICE).press('Try again'));

    expect(told(pressed)).toEqual([expect.stringContaining('is gone')]);
    expect(world.model.requests).toEqual([]);
  });

  test('takes what was written away when the answer broke off, and says only what went wrong', async () => {
    await begin();
    const { complete } = world.services.model;
    world.services.model.complete = async (_, options) => {
      options?.onText?.('The lighthouse was built in');
      await new Promise<void>((resolve: () => void): void => void setTimeout(resolve, 3_000));
      throw new GatewayError('The stream broke off.', 503);
    };
    const asked = world.post('tell me', { mention: true });
    await pass();
    await pass(500);
    expect(texts()).toEqual(['The lighthouse was built in']);
    await over(asked);

    expect(texts()).toEqual([FAILED]);
    world.services.model.complete = complete;
    await over(world.as(ALICE).press('Try again'));
    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('waits for its turn in the lucy channel, as the message did', async () => {
    const lucy = await beginWithLucy();
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    await over(world.post('tell me', { channelId: lucy }));
    const held = world.model.hold('The lighthouse was built in');
    const meanwhile = world.post('and the harbour?', { channelId: lucy });
    await held.reached;

    const pressed = world.as(ALICE, { channelId: lucy }).press('Try again');
    await pass(2 * EVERY_MS);
    expect(texts(world.shown(lucy))).toEqual(['-# Trying again…', 'The lighthouse was built in']);
    expect(world.model.requests).toHaveLength(2);
    held.release();
    await over(Promise.all([pressed, meanwhile]));

    expect(texts(world.shown(lucy))).toEqual([LIGHTHOUSE, LIGHTHOUSE]);
  });
});

describe('a reaction that says it all', () => {
  /** Has Alice ask for a tool to be used first, so that something stands there before the reaction. */
  const askSlowly = async (): Promise<string> => {
    world.model.state.answer = '[react 👍]';
    world.model.state.turns = [[{ name: THINK_TOOL }]];
    const first = world.model.hold();
    const asked = world.post('good night', { mention: true });
    await first.reached;
    first.release();
    const second = world.model.hold();
    await second.reached;
    await pass(700);
    expect(texts()).toEqual(['-# thinking it through']);
    second.release();
    return over(asked);
  };

  test('is put on the message, and nothing else is left', async () => {
    await begin({ botPermissions: PermissionFlagsBits.AddReactions });

    const id = await askSlowly();

    expect(world.reactions(id)).toEqual(['👍']);
    expect(general()).toEqual([]);
  });

  test('is said when the bot may not react', async () => {
    await begin();
    world.bot.rest.fail(Routes.addReaction, NOT_ALLOWED);

    const id = await askSlowly();

    expect(world.reactions(id)).toEqual([]);
    expect(texts()).toEqual(['👍']);
  });
});

describe('someone who loses their access', () => {
  const PLACES = ['a mention', '/ask', 'a card'] as const;
  const MOMENTS = [
    ['before the first word', ''],
    ['in the middle', 'The lighthouse was built in'],
    ['at the end', LIGHTHOUSE],
  ] as const;

  test.each(PLACES.flatMap((place) => MOMENTS.map(([moment, until]) => [moment, place, until] as const)))(
    '%s of the answer to %s gets no more of it, and what stands there is taken away',
    async (_, place, until) => {
      await begin({ malachite: malachite(), allowed: [[BOB, 'admin']] });
      const bob = world.as(BOB);
      if (place === 'a card') {
        world.model.state.turns = [[POST]];
        await over(bob.run('ask', { question: 'start one' }));
      }
      const before = general().length;
      const held = world.model.hold(until);
      const asking =
        place === 'a mention'
          ? world.post('tell me', { author: BOB, mention: true })
          : place === '/ask'
            ? bob.run('ask', { question: 'tell me' })
            : bob.press('Run');
      await held.reached;
      await pass(400);
      await pass(EVERY_MS);
      // Before the first word, all that stands there is that Discord says the bot thinks.
      expect(texts().at(-1)?.startsWith('The lighthouse') ?? false).toBe(until !== '');

      await block(BOB);
      const writes = (): number =>
        [Routes.createMessage, Routes.editMessage, Routes.followup].flatMap((route) => world.bot.restCalls(route)).length;
      const written = writes();
      held.release();
      await over<unknown>(asking);

      expect(writes()).toBe(written);
      // Of the card only the buttons go.
      expect(general()).toHaveLength(place === 'a card' ? before : 0);
      expect(labels().flat()).toEqual([]);
      if (place === 'a card') expect(texts()[0]).toContain('`post_message` ran.');
    },
  );

  test('before the bot begins has nothing done for them', async () => {
    await begin();
    const counted = vi.spyOn(world.services.usage, 'begin');
    await block(ALICE);

    await over(world.post('tell me', { mention: true }));

    expect(counted).not.toHaveBeenCalled();
    expect(world.model.requests).toEqual([]);
    expect(world.bot.restCalls(Routes.triggerTyping)).toEqual([]);
    expect(general()).toEqual([]);
  });

  test('has the model write no further once there would be more to show', async () => {
    await begin();
    const { asked, release } = await askUntil('The lighthouse was built in');
    const more = world.model.hold('has been empty');
    await block(ALICE);
    release();
    await more.reached;

    // Nobody lets the model go on from there: that it is stopped is what ends the answer.
    await over(asked);

    expect(general()).toEqual([]);
  });

  /** Starts a world in which Alice's access runs out right after a request to Discord that a test picks. */
  const beginOnTheClock = async (options: SetupOptions = {}): Promise<{ runOut: () => boolean }> => {
    let now = Date.now();
    await begin({ ...options, now: () => now });
    await change(ALICE, { level: 'member', expiresAt: now + MINUTE });
    return {
      runOut: (): boolean => {
        now += MINUTE;
        return false;
      },
    };
  };

  test('between two messages of the final answer keeps none of them', async () => {
    const { runOut } = await beginOnTheClock();
    world.model.state.answer = LONG;
    let posts = 0;
    world.bot.rest.fail(Routes.createMessage, NOT_ALLOWED, { when: (): boolean => ++posts === 2 && runOut() });

    await over(world.post('count', { mention: true }));

    expect(posts).toBe(2);
    expect(general()).toEqual([]);
  });

  test('right after the last word gets no reaction', async () => {
    const { runOut } = await beginOnTheClock({ botPermissions: PermissionFlagsBits.AddReactions });
    world.model.state.answer = '[react 🎉] Well done.';
    world.bot.rest.fail(Routes.createMessage, NOT_ALLOWED, { when: runOut });

    const id = await over(world.post('I did it', { mention: true }));

    expect(texts()).toEqual(['Well done.']);
    expect(world.reactions(id)).toEqual([]);
  });

  test.each([
    ['whoever asked', ALICE],
    ['somebody else', BOB],
  ])('while the bot looks for the message to try again is told nothing: %s', async (_, user) => {
    const { runOut } = await beginOnTheClock();
    await change(BOB, { level: 'member', expiresAt: Date.now() + MINUTE });
    await askInVain();
    world.bot.rest.fail(Routes.fetchMessage, NOT_ALLOWED, { when: runOut });

    const pressed = await over(world.as(user).press('Try again'));

    expect(pressed.deferredUpdate).toBe(true);
    expect(told(pressed)).toEqual([]);
    expect(labels()).toEqual([['Try again']]);
    expect(world.model.requests).toHaveLength(1);
  });

  test('sees no typing any more, and the model is stopped before its first word', async () => {
    await begin();
    const held = world.model.hold();
    const asked = world.post('tell me', { mention: true });
    await held.reached;
    await block(ALICE);

    // Nobody lets the model go on. The bot looks again when it would show that it is typing.
    await over(asked);

    expect(world.bot.restCalls(Routes.triggerTyping)).toHaveLength(1);
    expect(general()).toEqual([]);
  });
});

describe('when Discord refuses', () => {
  test('every write in between, the answer comes all the same', async () => {
    await begin();
    const warned = vi.spyOn(world.client.logger, 'warn').mockReturnValue(undefined);
    const accept = world.bot.rest.fail(Routes.createMessage, NOT_ALLOWED);
    const { asked, release } = await askUntil('The lighthouse was built in');
    expect(general()).toEqual([]);
    expect(warned).toHaveBeenCalled();
    accept();

    release();
    await over(asked);

    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('also the first try of the final write, it is tried again', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'warn').mockReturnValue(undefined);
    const { asked, release } = await askUntil('The lighthouse was built in');
    world.bot.rest.fail(Routes.editMessage, { status: 500, code: 0, message: 'Oops' }, { times: 1 });

    release();
    await over(asked);

    expect(texts()).toEqual([LIGHTHOUSE]);
    expect(labels()).toEqual([[]]);
  });

  test('the last of three messages at first, none of them is lost or there twice', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'warn').mockReturnValue(undefined);
    world.model.state.answer = LONG;
    let posts = 0;
    world.bot.rest.fail(
      Routes.createMessage,
      { status: 500, code: 0, message: 'Oops' },
      { when: (): boolean => ++posts === 3 },
    );

    await over(world.post('count', { mention: true }));

    expect(general()).toHaveLength(3);
    expect(texts().join('\n')).toBe(LONG);
  });

  test('everything, the log says that there was an answer, and the bot can still end', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'warn').mockReturnValue(undefined);
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.bot.rest.fail(Routes.createMessage, NOT_ALLOWED);

    const id = await over(world.post('tell me', { mention: true }));

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      `The answer to message ${id} is there, but Discord does not take it:`,
      expect.anything(),
    );
    expect(world.bot.restCalls(Routes.createMessage)).toHaveLength(3);
    await over(world.services.running.stopAll());
  });
});

describe('/ask', () => {
  const alicesRun = (options: Record<string, unknown>): Promise<DispatchResult> =>
    world.as(ALICE).run('ask', { question: 'tell me', ...options });

  test('grows in its response and can be stopped there', async () => {
    await begin();
    const held = world.model.hold('The lighthouse was built in');
    const asking = alicesRun({});
    await held.reached;
    await pass(400);
    expect(texts()).toEqual(['The lighthouse was built in']);
    await pass(EVERY_MS);
    await over(world.as(ALICE).press('Stop'));

    await over(asking);

    expect(texts()).toEqual(['The lighthouse was built in\n-# Stopped.']);
    expect(labels()).toEqual([[]]);
    // Discord says by itself that the bot thinks.
    expect(world.bot.restCalls(Routes.triggerTyping)).toEqual([]);
  });

  test('has what does not fit in messages below, which make no sound', async () => {
    await begin();
    world.model.state.answer = LONG;

    await over(alicesRun({}));

    expect(texts().join('\n')).toBe(LONG);
    expect(world.bot.restCalls(Routes.followup).map(({ body }) => flagsOf(body))).toEqual([
      MessageFlags.SuppressNotifications,
      MessageFlags.SuppressNotifications,
    ]);
  });

  test('private shows nobody else anything, at no time', async () => {
    await begin();
    world.model.state.answer = LONG;
    const held = world.model.hold('60. word');
    const asking = alicesRun({ private: true });
    await held.reached;
    await pass(5 * EVERY_MS);
    expect(world.as(ALICE).sees().length).toBeGreaterThan(1);
    expect(world.as(BOB).sees().filter(({ content }) => content.includes('word word'))).toEqual([]);
    held.release();
    await over(asking);

    expect(texts(world.as(ALICE).sees().slice(-3)).join('\n')).toBe(LONG);
    expect(general()).toEqual([]);
    expect(world.as(BOB).sees().filter(({ content }) => content.includes('word word'))).toEqual([]);
    for (const { body } of world.bot.restCalls(Routes.followup)) expect(flagsOf(body)).toBe(MessageFlags.Ephemeral);
    expect(world.bot.restCalls(Routes.triggerTyping)).toEqual([]);
  });

  test('takes a file along', async () => {
    await begin();
    const read = vi.spyOn(world.services.files, 'read');
    const file = world.file({ name: 'plan.pdf', data: '%PDF', contentType: 'application/pdf' });

    await over(alicesRun({ file }));

    expect(read.mock.calls[0]?.[0]).toEqual([
      { name: 'plan.pdf', url: file.url, size: 4, contentType: 'application/pdf' },
    ]);
    expect(texts()).toEqual([LIGHTHOUSE]);
  });

  test('has the question thought through when that is wanted, and only then', async () => {
    await begin();

    await over(alicesRun({ think: true }));
    await over(alicesRun({}));

    expect(world.model.requests.map(({ options }) => options?.model)).toEqual([DEEP_MODEL, undefined]);
  });

  test('is answered by the model, live, for an owner who wants it quick and is answered by an agent otherwise', async () => {
    await begin({ replyAgent: fakeAgent().options, malachite: malachite() });
    const agent = world.services.replyAgent ?? expect.fail('There is no agent.');
    const ask = vi.spyOn(agent, 'ask').mockResolvedValue('Fixed it.');
    const owner = world.as(OWNER);

    await over(owner.run('ask', { question: 'how is it going?' }));
    expect(texts()).toEqual(['Fixed it.']);
    expect(ask).toHaveBeenCalledOnce();

    const held = world.model.hold('The lighthouse was built in');
    const asking = owner.run('ask', { question: 'how is it going?', quick: true });
    await held.reached;
    await pass(400);
    await pass(EVERY_MS);
    expect(general().at(-1)).toMatchObject({ content: 'The lighthouse was built in', buttons: [{ label: 'Stop' }] });
    held.release();
    await over(asking);

    expect(texts()).toEqual(['Fixed it.', LIGHTHOUSE]);
    expect(ask).toHaveBeenCalledOnce();
    expect(world.malachiteTools()).toEqual([]);
  });

  test('is answered without Malachite when it is to be quick, also where the model answers everyone', async () => {
    await begin({ malachite: malachite() });

    await over(world.as(OWNER).run('ask', { question: 'how is it going?' }));
    expect(world.malachiteTools()).toEqual(['post_message']);
    await over(world.as(OWNER).run('ask', { question: 'how is it going?', quick: true }));

    expect(world.malachiteTools()).toEqual([]);
    expect(texts()).toEqual([LIGHTHOUSE, LIGHTHOUSE]);
  });

  test('says what went wrong without a button, because there is no message to ask again', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];

    await over(alicesRun({}));

    expect(texts()[0]).toContain('My model is too busy');
    expect(labels()).toEqual([[]]);
  });

  test('ends an answer that is not done before Discord stops taking it, and says why', async () => {
    await begin();
    const held = world.model.hold('The lighthouse was built in');
    const asking = alicesRun({});
    await held.reached;
    await pass(13 * MINUTE);
    expect(texts()).toEqual(['The lighthouse was built in']);
    await pass(MINUTE);
    await over(asking);

    expect(texts()).toEqual([
      'The lighthouse was built in\n-# Stopped.',
      expect.stringContaining('Discord takes an answer here for 15 minutes only'),
    ]);
    expect(labels()).toEqual([[], []]);
  });

  test('is answered in a message below when somebody deletes the response meanwhile', async () => {
    await begin();
    const held = world.model.hold('The lighthouse was built in');
    const asking = alicesRun({});
    await held.reached;
    await pass(400);
    const id = general()[0]?.id ?? expect.fail('There is no response.');
    await world.bot.emit('MESSAGE_DELETE', { id, channel_id: world.general.id, guild_id: world.guild.id });
    held.release();
    await over(asking);

    expect(texts()).toEqual([LIGHTHOUSE]);
  });
});

describe('what follows Run on a card', () => {
  /** Has the owner ask for something that takes a confirmation. */
  const propose = async (options: Record<string, unknown> = {}): Promise<void> => {
    await begin({ malachite: malachite() });
    world.model.state.turns = [[POST]];
    await over(world.as(OWNER).run('ask', { question: 'start one', ...options }));
    world.model.state.answer = LONG;
  };

  test('grows below the card, over as many messages as it takes', async () => {
    await propose();
    const held = world.model.hold('60. word');
    const pressed = world.as(OWNER).press('Run');
    await held.reached;
    await pass(5 * EVERY_MS);
    const [card, ...answer] = general();
    expect(card?.content).toContain('`post_message` ran.');
    expect(card?.buttons).toEqual([]);
    expect(answer.length).toBeGreaterThan(1);
    expect(labels(answer).at(-1)).toEqual(['Stop']);
    // Discord does not say by itself that the bot goes on.
    expect(world.bot.restCalls(Routes.triggerTyping)).not.toEqual([]);

    held.release();
    await over(pressed);

    expect(texts().slice(1).join('\n')).toBe(LONG);
    expect(labels()).toEqual([[], [], [], []]);
  });

  test('is as private as the card, and nobody sees the bot type', async () => {
    await propose({ private: true });

    await over(world.as(OWNER).press('Run'));

    expect(general()).toEqual([]);
    expect(texts(world.as(OWNER).sees().slice(-3)).join('\n')).toBe(LONG);
    expect(world.bot.restCalls(Routes.triggerTyping)).toEqual([]);
  });

  test('can be stopped too', async () => {
    await propose();
    const held = world.model.hold('5. word word');
    const pressed = world.as(OWNER).press('Run');
    await held.reached;
    await pass(400);
    await pass(EVERY_MS);

    await over(world.as(OWNER).press('Stop'));
    await over(pressed);

    expect(texts().at(-1)).toMatch(/5\. word word\n-# Stopped\. Used by then: `post_message`\.$/);
    expect(labels().flat()).toEqual([]);
  });
});

describe('an answer of the owner\'s Malachite agent', () => {
  test('is waited for no longer than the bot runs, and says where it will be', async () => {
    await begin({ replyAgent: fakeAgent({ firstStatusMs: 3_000 }).options });
    const ask = vi
      .spyOn(world.services.replyAgent ?? expect.fail('There is no agent.'), 'ask')
      .mockImplementation((_user, _message, { onProgress } = {}) => {
        onProgress?.({ kind: 'step', count: 3, tool: 'Bash' });
        return Promise.withResolvers<string>().promise;
      });
    const asked = world.post('build everything', { author: OWNER, mention: true });
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    await pass(10_000);
    expect(texts()).toEqual(['-# ⚙ Step 3: `Bash`']);
    expect(labels()).toEqual([[]]);

    await over(world.restart());
    await asked;

    expect(texts()).toEqual(['-# ⚙ 3 steps', expect.stringContaining('its answer will be in its room in Malachite')]);
  });

  test('is a new message that notifies when it is tried again, and the failure goes', async () => {
    await begin({ replyAgent: fakeAgent().options });
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const ask = vi.spyOn(world.services.replyAgent ?? expect.fail('There is no agent.'), 'ask');
    ask.mockRejectedValueOnce(new Error('The pipe broke.')).mockResolvedValueOnce('Done.');
    await over(world.post('build everything', { author: OWNER, mention: true }));
    const [failure] = general();
    expect(labels()).toEqual([['Try again']]);

    await over(world.as(OWNER).press('Try again'));

    expect(texts()).toEqual(['Done.']);
    expect(general()[0]?.id).not.toBe(failure?.id);
    expect(world.sent().at(-1)?.allowed_mentions).toEqual({ parse: [], replied_user: true });
  });
});
