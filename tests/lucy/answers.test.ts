import { apiUser, type ApiUser, Routes } from '@slipher/testing';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AccessSubject } from '../../src/access';
import { type Complete, GatewayError } from '../../src/llm/gateway';
import { ALICE, BOB, OWNER, setup, type SetupOptions, type ShownMessage, STRANGER, type TestWorld } from '../fakeDiscord';
import { fakeAgent } from '../fakeReplyAgent';

const { SendMessages, ManageChannels, ManageRoles } = PermissionFlagsBits;

/** Ids to give messages that are looked at before the bot is done with them, in the order they are written. */
const [SECOND, THIRD, FOURTH] = ['1400000000000000002', '1400000000000000003', '1400000000000000004'] as const;

let world: TestWorld;
let lucy: string;
/** The message with which the bot introduced itself in the lucy channel. */
let introduction: string;

/** Starts a world with a lucy channel, in which the bot has introduced itself and said nothing else. */
async function begin(options: SetupOptions = {}): Promise<void> {
  world = await setup({ botPermissions: SendMessages | ManageChannels | ManageRoles, ...options });
  world.model.state.answer = 'Here you go.';
  const { edits } = await world.as(OWNER).run('init');
  lucy = /<#(\d+)>/.exec(edits.at(-1)?.content ?? '')?.[1] ?? expect.fail('/init made no channel.');
  const [first, ...more] = world.shown(lucy);
  expect(first?.content).toContain("Hi, I'm helper.");
  expect(more).toEqual([]);
  introduction = first?.id ?? expect.fail('The bot did not introduce itself.');
}

afterEach(async () => {
  await world.close();
});

type PostOptions = Omit<NonNullable<Parameters<TestWorld['post']>[1]>, 'channelId'>;
const write = (content: string, options: PostOptions = {}): Promise<string> =>
  world.post(content, { ...options, channelId: lucy });
/** What the bot has said there since the introduction, which stays the first message. */
const shown = (): ShownMessage[] => {
  const [first, ...since] = world.shown(lucy);
  expect(first?.id).toBe(introduction);
  return since;
};
/** What the bot said, and to which message. */
const answers = (): [string | undefined, string][] => shown().map(({ replyTo, content }) => [replyTo, content]);
/** The question at the end of each prompt. Its lines after the first are indented there. */
const questions = (): (string | undefined)[] =>
  world.model.prompts.map((prompt) => /asks you: ([^]*)$/.exec(prompt)?.[1]?.replace(/\n +/g, '\n'));
/** Waits until messages stand in line. */
const inLine = (...ids: string[]): Promise<void> =>
  vi.waitFor(() => expect(ids.map((id) => world.reactions(id))).toEqual(ids.map(() => ['⏳'])));
const asked = (times: number): Promise<void> =>
  vi.waitFor(() => expect(world.model.requests).toHaveLength(times));
const unlist = (subject: AccessSubject): Promise<unknown> => world.services.access.remove(OWNER.id, subject);

/** Has Alice ask, with the model held before its first word, and write two more messages that wait. */
async function threeByAlice(second: PostOptions = {}, third: PostOptions = {}): Promise<{
  first: Promise<string>;
  waiting: Promise<string[]>;
  release: () => void;
}> {
  const { reached, release } = world.model.hold();
  const first = write('one');
  await reached;
  const waiting = [write('two', { id: SECOND, ...second })];
  await inLine(SECOND);
  waiting.push(write('three', { id: THIRD, ...third }));
  await inLine(SECOND, THIRD);
  return { first, waiting: Promise.all(waiting), release };
}

describe('in the lucy channel', () => {
  test('two people are answered at the same time, and what one writes meanwhile is answered once, as a reply to the last', async () => {
    await begin();
    const { first, waiting, release } = await threeByAlice();
    const bobs = write('and me?', { author: BOB });
    await asked(2);
    expect(questions()).toEqual(['one', 'and me?']);

    release();
    const [one, , bob] = await Promise.all([first, waiting, bobs]);

    expect(questions()).toEqual(['one', 'and me?', 'two\nthree']);
    expect(answers().toSorted()).toEqual(
      [one, bob, THIRD].map((id) => [id, 'Here you go.']).toSorted(),
    );
    const today = await world.services.usage.today({ id: ALICE.id, roleIds: [] });
    expect(today.questions).toBe(2);
  });

  test('a waiting message has an hourglass until its turn comes, and no other message has one', async () => {
    await begin();
    const { first, waiting, release } = await threeByAlice();
    const last = world.model.hold('Here you go.');
    release();
    await last.reached;
    // The first one is written, and then the others have their turn.
    last.release();
    const one = await first;
    await waiting;

    for (const id of [one, SECOND, THIRD]) expect(world.reactions(id)).toEqual([]);
    const marked = world.bot.restCalls(Routes.addReaction).map(({ params }) => params.messageId);
    const unmarked = world.bot.restCalls(Routes.removeOwnReaction).map(({ params }) => params.messageId);
    expect(marked).toEqual([SECOND, THIRD]);
    expect(unmarked.toSorted()).toEqual([SECOND, THIRD]);
  });

  test('the hourglass goes when the answer is begun, not when it is done', async () => {
    /** What the model waits for before it answers a question, by the end of that. */
    const gates = { one: Promise.withResolvers<void>(), two: Promise.withResolvers<void>() };
    const complete: Complete = async (messages, options) => {
      for (const [end, gate] of Object.entries(gates)) if (messages.at(-1)?.content.endsWith(end)) await gate.promise;
      return world.model.complete(messages, options);
    };
    await begin({ complete });
    const first = write('one');
    await vi.waitFor(() => expect(world.bot.restCalls(Routes.triggerTyping)).toHaveLength(1));
    const second = write('two', { id: SECOND });
    await inLine(SECOND);

    gates.one.resolve();
    await first;
    await vi.waitFor(() => expect(world.reactions(SECOND)).toEqual([]));
    expect(shown()).toHaveLength(1);
    gates.two.resolve();
    await second;

    expect(shown()).toHaveLength(2);
  });

  test('a mark that Discord refuses costs nobody their answer', async () => {
    await begin();
    world.bot.rest.fail(Routes.addReaction, { status: 403, code: 50013, message: 'Missing Permissions' });
    const { reached, release } = world.model.hold();
    const first = write('one');
    await reached;
    const taken = vi.spyOn(world.services.lucy.turns, 'take');
    const second = write('two');
    await vi.waitFor(() => expect(taken).toHaveBeenCalledOnce());
    release();
    const ids = await Promise.all([first, second]);

    expect(answers()).toEqual(ids.map((id) => [id, 'Here you go.']));
  });

  test('a message that is deleted while it waits is left out, also when it is the last one', async () => {
    await begin();
    const remove = async (id: string): Promise<void> => {
      await world.bot.emit('MESSAGE_DELETE', { id, channel_id: lucy, guild_id: world.guild.id });
    };
    const { first, waiting, release } = await threeByAlice();
    const fourth = write('four', { id: FOURTH });
    await inLine(SECOND, THIRD, FOURTH);
    await remove(SECOND);
    await remove(FOURTH);
    release();
    const one = await first;
    await Promise.all([waiting, fourth]);

    expect(questions()).toEqual(['one', 'three']);
    expect(answers()).toEqual([one, THIRD].map((id) => [id, 'Here you go.']));
  });

  test('nothing is said or counted when all that waited is deleted', async () => {
    await begin();
    const { first, waiting, release } = await threeByAlice();
    await world.bot.emit('MESSAGE_DELETE_BULK', { ids: [SECOND, THIRD], channel_id: lucy, guild_id: world.guild.id });
    release();
    const one = await first;
    await waiting;

    expect(answers()).toEqual([[one, 'Here you go.']]);
    expect(world.model.requests).toHaveLength(1);
    expect(world.bot.restCalls(Routes.triggerTyping)).toHaveLength(1);
    expect((await world.services.usage.today({ id: ALICE.id, roleIds: [] })).questions).toBe(1);
  });

  test('the answer to a message that is deleted while it is answered comes all the same', async () => {
    await begin();
    const { reached, release } = world.model.hold();
    const first = write('one', { id: SECOND });
    await reached;
    await world.bot.emit('MESSAGE_DELETE', { id: SECOND, channel_id: lucy, guild_id: world.guild.id });
    release();
    await first;

    expect(shown()).toHaveLength(1);
  });

  test.each<[string, SetupOptions['allowed'], (roles: string) => AccessSubject]>([
    ['their own entry', [[ALICE, 'member'], [BOB, 'member']], () => ({ kind: 'user', id: ALICE.id })],
    ['the entry of their role', [[BOB, 'member']], (id) => ({ kind: 'role', id, guildId: world.guild.id })],
  ])('someone who loses %s while they wait gets nothing, not even a mark that stays', async (_, allowed, subject) => {
    await begin({ allowed });
    const roles = [world.staffRole.id];
    await world.services.access.save(
      OWNER.id,
      { kind: 'role', id: world.staffRole.id, guildId: world.guild.id },
      { level: 'member' },
    );
    if (allowed?.length === 2) await unlist({ kind: 'role', id: world.staffRole.id, guildId: world.guild.id });
    // Bob's answer shows that the others go on.
    const { reached, release } = world.model.hold();
    const first = write('one', { roles });
    await reached;
    const second = write('two', { id: SECOND, roles });
    await inLine(SECOND);
    const bobs = write('and me?', { author: BOB });
    await asked(2);

    await unlist(subject(world.staffRole.id));
    release();
    await Promise.all([first, second, bobs]);

    expect(answers()).toEqual([[await bobs, 'Here you go.']]);
    expect(world.reactions(SECOND)).toEqual([]);
    expect(world.model.requests).toHaveLength(2);
    expect(world.bot.restCalls(Routes.triggerTyping)).toHaveLength(2);
  });

  describe('for somebody who is let in by a role', () => {
    /** Has Alice ask with the staff role, and write another message that waits. */
    const twoByAlice = async (): Promise<{ first: Promise<string>; second: Promise<string>; release: () => void }> => {
      await begin({ allowed: [] });
      const { id } = world.staffRole;
      await world.services.access.save(OWNER.id, { kind: 'role', id, guildId: world.guild.id }, { level: 'member' });
      world.server.setRoles(ALICE, [id]);
      const { reached, release } = world.model.hold();
      const first = write('one', { roles: [id] });
      await reached;
      const second = write('two', { id: SECOND, roles: [id] });
      await inLine(SECOND);
      return { first, second, release };
    };

    test.each<[string, () => void]>([
      ['the role is taken from them', () => world.server.setRoles(ALICE, [])],
      ['they leave the server', () => world.server.leave(ALICE)],
    ])('what waits is not answered any more once %s', async (_, goes) => {
      const { first, second, release } = await twoByAlice();

      goes();
      release();
      await Promise.all([first, second]);

      expect(answers()).toEqual([[await first, 'Here you go.']]);
      expect(world.reactions(SECOND)).toEqual([]);
      expect(world.model.requests).toHaveLength(1);
    });

    test('what waits is answered also when Discord does not say which roles they have by then', async () => {
      const { first, second, release } = await twoByAlice();
      const logged = vi.spyOn(world.client.logger, 'warn').mockReturnValue();
      world.bot.rest.fail(Routes.fetchMember, { status: 500, message: 'Internal Server Error' });

      release();
      await Promise.all([first, second]);

      expect(answers()).toEqual([
        [await first, 'Here you go.'],
        [SECOND, 'Here you go.'],
      ]);
      expect(logged).toHaveBeenCalledWith(expect.stringContaining(ALICE.id), expect.anything());
      logged.mockRestore();
    });
  });

  test('a message of somebody who may not use the bot does not wait and is not marked', async () => {
    await begin();
    const held = world.model.hold();
    const bobs = write('one', { author: BOB });
    await held.reached;
    await unlist({ kind: 'user', id: BOB.id });

    // His first message is still being answered, but the bot is done with this one at once.
    await write('two', { author: BOB });
    await write('hello', { author: STRANGER });

    expect(world.bot.restCalls(Routes.addReaction)).toEqual([]);
    held.release();
    await bobs;
    expect(shown()).toEqual([]);
  });

  test('what waits when the bot ends is told that it was stopped, also when it takes a while to look after it', async () => {
    await begin();
    const { first, waiting } = await threeByAlice();
    const { store } = world.services;
    const get = store.get.bind(store);
    vi.spyOn(store, 'get').mockImplementation(async (id) => {
      await new Promise<void>((done: () => void): void => void setTimeout(done, 50));
      return get(id);
    });
    // Once the database is closed the program ends, and nothing more is said.
    const close = store.close.bind(store);
    let saidByThen: unknown;
    vi.spyOn(store, 'close').mockImplementation(async () => {
      saidByThen = { answers: answers(), marks: [SECOND, THIRD].flatMap((id) => world.reactions(id)) };
      await close();
    });

    await world.restart();
    const one = await first;
    await waiting;

    expect(saidByThen).toEqual({ answers: [one, THIRD].map((id) => [id, '-# Stopped.']), marks: [] });
  });

  test('a failure of the first answer holds up nothing of what waits', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    const { first, waiting, release } = await threeByAlice();
    release();
    const one = await first;
    await waiting;

    expect(answers()).toEqual([
      [one, 'My model is too busy or out of reach right now. Give it a minute, then try again.'],
      [THIRD, 'Here you go.'],
    ]);
  });

  test('ten people are answered at once', async () => {
    const people = Array.from({ length: 10 }, (_: unknown, i: number): ApiUser =>
      apiUser({ id: `80000000000000010${i}`, username: `person ${i}` }),
    );
    await begin({ allowed: people.map((user) => [user, 'member'] as const) });
    for (const user of people) world.server.join(user);
    const { release } = world.model.hold();

    const all = people.map((author, i) => write(`question ${i}`, { author }));
    // Nobody's answer is written yet, and the model has been asked by all of them.
    await asked(10);
    expect(shown()).toEqual([]);
    release();
    const ids = await Promise.all(all);

    expect(world.bot.restCalls(Routes.addReaction)).toEqual([]);
    expect(answers().toSorted()).toEqual(ids.map((id) => [id, 'Here you go.']).toSorted());
    expect(questions().toSorted()).toEqual(people.map((_, i) => `question ${i}`).toSorted());
  });

  test('the files, the people and the message replied to of all that waited belong to the one question', async () => {
    await begin();
    const read = vi.spyOn(world.services.files, 'read');
    const plan = world.file({ name: 'plan.txt', data: 'the plan', contentType: 'text/plain' });
    const [a, b] = [
      world.file({ name: 'a.txt', data: 'file a', contentType: 'text/plain' }),
      world.file({ name: 'b.txt', data: 'file b', contentType: 'text/plain' }),
    ];
    const planned = await world.post('look at this', { author: BOB, channelId: lucy, attachments: [plan] });
    read.mockClear();
    const before = world.model.requests.length;

    // Both reply to the same message, whose file is there once.
    const { first, waiting, release } = await threeByAlice(
      { attachments: [a], replyTo: planned },
      { attachments: [b], replyTo: planned },
    );
    release();
    await Promise.all([first, waiting]);

    expect(world.model.requests).toHaveLength(before + 2);
    expect(read.mock.calls.map(([files]) => files.map(({ name }) => name))).toEqual([['a.txt', 'b.txt', 'plan.txt']]);
    const prompt = world.model.prompts.at(-1);
    for (const text of ['file a', 'file b', 'the plan']) expect(prompt).toContain(text);
    expect(prompt).toContain('The question is a reply to:');
  });

  test('a question of several messages that failed is asked again as a whole', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const { first, waiting, release } = await threeByAlice();
    // The first one was asked already, so this is for the next.
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    release();
    await Promise.all([first, waiting]);
    const failure = shown().at(-1);
    expect(failure?.content).toContain('too busy');

    await world.as(ALICE, { channelId: lucy }).press('Try again');

    expect(questions()).toEqual(['one', 'two\nthree', 'two\nthree']);
    expect(shown().at(-1)).toMatchObject({ id: failure?.id, content: 'Here you go.', replyTo: THIRD });
    // What is asked is not among the messages it could be answered from, neither its last part nor those before.
    for (const prompt of world.model.prompts.slice(-2)) {
      expect(prompt).toMatch(/alice: one$/m);
      expect(prompt).not.toMatch(/alice: (?:two|three)$/m);
    }
  });

  test('what is tried again is answered in its place, and what was written meanwhile below it', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    const failed = await write('zero');
    const { first, waiting, release } = await threeByAlice();
    const pressed = world.as(ALICE, { channelId: lucy }).press('Try again');
    await inLine(failed);
    release();
    const one = await first;
    await Promise.all([waiting, pressed]);

    expect(questions()).toEqual(['zero', 'one', 'two\nthree', 'zero']);
    expect(answers()).toEqual([failed, one, THIRD].map((id) => [id, 'Here you go.']));
    expect(world.reactions(failed)).toEqual([]);
  });

  test('a message that is deleted while it waits to be tried again takes the failure with it', async () => {
    await begin();
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    const failed = await write('zero');
    const { reached, release } = world.model.hold();
    const first = write('one');
    await reached;
    const pressed = world.as(ALICE, { channelId: lucy }).press('Try again');
    await inLine(failed);
    await world.bot.emit('MESSAGE_DELETE', { id: failed, channel_id: lucy, guild_id: world.guild.id });
    release();
    await pressed;

    expect(answers()).toEqual([[await first, 'Here you go.']]);
  });
});

describe('the owner with a Malachite agent, in the lucy channel', () => {
  test('has each message answered by itself and in order, while others are answered by the model', async () => {
    const agent = fakeAgent();
    await begin({ replyAgent: agent.options });
    const ask = vi.spyOn(world.services.replyAgent ?? expect.fail('There is no agent.'), 'ask');
    const held = Promise.withResolvers<string>();
    ask.mockReturnValueOnce(held.promise);
    const owners = (content: string, id: string): Promise<string> => write(content, { author: OWNER, id });

    const first = write('one', { author: OWNER });
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce());
    const waiting = [owners('two', SECOND)];
    await inLine(SECOND);
    waiting.push(owners('three', THIRD));
    await inLine(SECOND, THIRD);
    const alices = await write('and me?');
    expect(answers()).toEqual([[alices, 'Here you go.']]);
    expect(ask).toHaveBeenCalledOnce();

    held.resolve('Built.');
    const one = await first;
    await Promise.all(waiting);

    const [, second, third] = ask.mock.calls.map(([, message]) => message);
    expect(second).toMatch(/Their message:\ntwo$/);
    expect(third).toMatch(/Their message:\nthree$/);
    expect(answers().slice(1)).toEqual([[one, 'Built.'], [SECOND, 'Fixed it.'], [THIRD, 'Fixed it.']]);
    for (const id of [SECOND, THIRD]) expect(world.reactions(id)).toEqual([]);
  });

  test('has a message marked for as long as the agent is busy with one from elsewhere', async () => {
    await begin({ replyAgent: fakeAgent().options });
    const agent = world.services.replyAgent ?? expect.fail('There is no agent.');
    vi.spyOn(agent, 'busy', 'get').mockReturnValue(true);
    const held = Promise.withResolvers<string>();
    const ask = vi.spyOn(agent, 'ask').mockReturnValueOnce(held.promise);

    const asking = write('one', { author: OWNER, id: SECOND });
    // Nothing is before it in this channel, so it has its turn here.
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce());
    await inLine(SECOND);
    expect(world.bot.restCalls(Routes.removeOwnReaction)).toEqual([]);
    held.resolve('Built.');
    await asking;

    expect(world.reactions(SECOND)).toEqual([]);
  });

  test('has a message that is deleted while it waits not passed on', async () => {
    await begin({ replyAgent: fakeAgent().options });
    const ask = vi.spyOn(world.services.replyAgent ?? expect.fail('There is no agent.'), 'ask');
    const held = Promise.withResolvers<string>();
    ask.mockReturnValueOnce(held.promise);
    const first = write('one', { author: OWNER });
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce());
    const second = write('delete everything', { author: OWNER, id: SECOND });
    await inLine(SECOND);
    await world.bot.emit('MESSAGE_DELETE', { id: SECOND, channel_id: lucy, guild_id: world.guild.id });
    held.resolve('Built.');
    await Promise.all([first, second]);

    expect(ask).toHaveBeenCalledOnce();
    expect(answers()).toEqual([[await first, 'Built.']]);
  });
});
