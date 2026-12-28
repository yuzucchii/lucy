import { apiUser, type DispatchResult, mockId, Routes } from '@slipher/testing';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MessageFlags, MessageType } from 'seyfert';
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { type Answer, type AnswerHooks } from '../src/answer';
import { answerQuestion, type Invocation } from '../src/chat';
import { NO_MENTIONS } from '../src/discord/reply';
import { StoppedError } from '../src/llm/gateway';
import { readableChannelIds } from '../src/discord/channels';
import { THINK_TOOL } from '../src/tools/think';
import { type HandlerFolders, handlersIn } from './botHandlers';
import { ALICE, BOB, BOT, DEEP_MODEL, OWNER, setup, type SetupOptions, STRANGER, type TestWorld } from './fakeDiscord';
import { fakeMalachite } from './fakeMalachite';

const HANDLERS: Pick<HandlerFolders, 'commands' | 'components'> = {
  commands: resolve(__dirname, 'fakeHandlers', 'commands'),
  components: resolve(__dirname, 'fakeHandlers', 'components'),
};

let world: TestWorld;

/** Starts a world that is closed after the test. */
async function begin(options: SetupOptions = {}): Promise<TestWorld> {
  world = await setup(options);
  return world;
}

afterEach(async () => {
  await world.close();
});

/** Asks the bot as Alice, by hand, for what no command does yet. */
const askWith = (question: string, more: Partial<Invocation> = {}): Promise<Answer> =>
  answerQuestion(world.client, world.services, {
    guildId: world.guild.id,
    channelId: world.general.id,
    asker: { id: ALICE.id, roleIds: [], name: 'alice' },
    question,
    ...more,
  });

/** A folder of its own inside the project, where a file can import what the project does. */
function temporaryFolder(): string {
  const scratch = resolve(__dirname, '..', '.scratch');
  mkdirSync(scratch, { recursive: true });
  const folder = mkdtempSync(join(scratch, 'handlers-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  return folder;
}

const DROPPED = `
import { Command, Declare, Middlewares } from 'seyfert';

@Declare({ name: 'dropped', description: 'Was dropped into the folder' })
@Middlewares(['needsChat'])
export default class Dropped extends Command {
  async run(ctx) {
    await ctx.write({ content: 'Found.' });
  }
}
`;

describe('the handlers of the bot', () => {
  test('are found in their folder, without any list that names them', async () => {
    const commands = temporaryFolder();
    writeFileSync(join(commands, 'dropped.ts'), DROPPED);
    await begin({ handlers: { commands } });

    expect((await world.as(ALICE).run('dropped')).content).toBe('Found.');
    expect(world.client.commands.values.map(({ name }) => name)).toEqual(['dropped']);
  });

  test('are otherwise those of the project, each file of them', async () => {
    await begin();

    const { commands, components, events } = world.client;
    expect(commands.values).toHaveLength((await handlersIn('commands')).length);
    expect(components.commands).toHaveLength((await handlersIn('components')).length);
    expect(Object.keys(events.values)).toHaveLength((await handlersIn('events')).length);
  });

  test.each([
    ['is not a command', 'export default { name: "dropped" };', 'is not a command or a menu'],
    [
      'is one, but not by default',
      DROPPED.replace('export default class', 'export class'),
      'not as its default export',
    ],
  ])('are refused when what a file exports %s', async (_, content, told) => {
    await begin();
    const commands = temporaryFolder();
    writeFileSync(join(commands, 'dropped.ts'), content);

    await expect(setup({ handlers: { commands } })).rejects.toThrow(told);
  });
});

describe('a person', () => {
  /** Has Alice bring up the panel. */
  const panel = async (options: Record<string, string> = {}): Promise<DispatchResult> =>
    world.as(ALICE).run('panel', options);
  const text = (): string | undefined => world.shown(world.general.id).at(-1)?.content;

  test('runs a command, and only they see what is for them alone', async () => {
    await begin({ handlers: HANDLERS });

    expect((await panel({ colour: 'red' })).content).toBe('There it is.');

    expect(world.as(ALICE).sees().at(-1)?.content).toBe('There it is.');
    expect(world.as(BOB).sees().at(-1)?.content).toBe('Panel in red');
    expect(world.shown(world.general.id).map(({ content }) => content)).toEqual(['Panel in red']);
  });

  test('runs a part of a command', async () => {
    await begin();

    const { content } = await world.as(OWNER).run('access add', { who: STRANGER, level: 'member' });

    expect(content).toContain(`<@${STRANGER.id}>`);
    expect(world.services.access.can({ id: STRANGER.id, roleIds: [] }, 'chat')).toBe(true);
  });

  test('gives a command a file', async () => {
    await begin({ handlers: HANDLERS });

    const file = world.file({ name: 'plan.pdf', data: '%PDF' });

    expect((await world.as(ALICE).run('panel', { file })).content).toBe('With plan.pdf.');
  });

  test('is offered values while typing', async () => {
    await begin({ handlers: HANDLERS });

    expect(await world.as(ALICE).complete('panel', 'colour', 'gr')).toEqual([
      { name: 'green', value: 'green' },
      { name: 'grey', value: 'grey' },
    ]);
  });

  test('presses a button by what is written on it or by its custom id', async () => {
    await begin({ handlers: HANDLERS });
    await panel();

    await world.as(BOB).press('Count');
    expect(text()).toBe('bob pressed panel:count.');
    await world.as(ALICE).press('panel:count');
    expect(text()).toBe('alice pressed panel:count.');
  });

  test('presses a button on the message they mean', async () => {
    await begin({ handlers: HANDLERS });
    await panel({ colour: 'red' });
    await panel({ colour: 'grey' });
    const [first] = world.shown(world.general.id);

    await world.as(ALICE).press('Count', { messageId: first?.id });

    expect(world.shown(world.general.id).map(({ content }) => content)).toEqual([
      'alice pressed panel:count.',
      'Panel in grey',
    ]);
  });

  test('presses no button they do not see or that is switched off, unless it is forged', async () => {
    await begin({ handlers: HANDLERS, botPermissions: 1n << 10n });
    await panel();

    await expect(world.as(ALICE).press('Nothing')).rejects.toThrow('alice sees nothing called "Nothing"');
    await expect(world.as(ALICE, { channelId: world.staff.id }).press('Count')).rejects.toThrow('sees nothing');
    await expect(world.as(ALICE).press('Off')).rejects.toThrow('disabled');

    await world.as(ALICE).press('Off', { forged: true });
    expect(text()).toBe('alice pressed panel:off.');
    await world.as(ALICE, { channelId: world.staff.id }).press('panel:count', { forged: true });
  });

  test('chooses in a select menu', async () => {
    await begin({ handlers: HANDLERS });
    await panel();
    expect(world.shown(world.general.id)[0]?.selects[0]?.options).toContainEqual({ label: 'grey', value: 'grey' });

    await world.as(ALICE).choose('Choose a colour', 'grey');

    expect(text()).toBe('Panel in grey');
    expect(world.shown(world.general.id)[0]?.selects).toEqual([]);
  });

  test('chooses people and roles by their ids', async () => {
    await begin({ handlers: HANDLERS });
    await panel();

    await world.as(ALICE).choose('panel:who', [BOB.id, world.staffRole.id]);

    expect(text()).toBe('Panel for bob and staff');
  });

  test('sends a form the bot has opened for them, and no other unless it is forged', async () => {
    await begin({ handlers: HANDLERS });
    await panel();
    await expect(world.as(BOB).send('panel:form', { text: 'hi' })).rejects.toThrow();

    expect((await world.as(ALICE).press('Write')).modal?.customId).toBe('panel:form');
    expect((await world.as(ALICE).send('panel:form', { text: 'hello' })).content).toBe('alice wrote: hello');
    expect((await world.as(BOB).send('panel:form', { text: 'hi' }, { forged: true })).content).toBe('bob wrote: hi');
  });

  test('uses the menu of a message and that of a person', async () => {
    await begin({ handlers: HANDLERS });
    const id = await world.post('lunch at noon', { author: BOB });

    expect((await world.as(ALICE).use('Quote This', id)).content).toBe('bob wrote: lunch at noon');
    expect((await world.as(ALICE).use('Who Is This', BOB)).content).toBe('This is bob.');
  });

  test('uses the menu of a message only when they can see it, unless it is forged', async () => {
    await begin({ handlers: HANDLERS });
    const id = await world.post('a secret', { author: BOB, channelId: world.staff.id });
    const elsewhere = await world.post('lunch at noon', { author: BOB });
    const alice = world.as(ALICE, { channelId: world.staff.id });

    await expect(alice.use('Quote This', id)).rejects.toThrow('alice sees no message');
    await expect(alice.use('Quote This', elsewhere)).rejects.toThrow('alice sees no message');
    await expect(world.as(ALICE).use('Quote This', '1')).rejects.toThrow('alice sees no message');

    expect((await alice.use('Quote This', id, { forged: true })).content).toBe('bob wrote: a secret');
    expect((await world.as(BOB, { channelId: world.staff.id }).use('Quote This', id)).content).toBe('bob wrote: a secret');
  });

  test('uses the menu of someone who has left, whom Discord does not call a member then', async () => {
    await begin({ handlers: HANDLERS });
    world.server.leave(BOB);

    expect((await world.as(ALICE).use('Who Is This', BOB)).content).toBe('This is bob, who is not here.');
  });

  test('has the roles they have in the server, or those a test gives them', async () => {
    await begin({ allowed: [] });
    const role = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
    await world.services.access.save(OWNER.id, role, { level: 'member' });
    world.model.state.answer = 'Hello.';
    const ask = async (roles?: string[]): Promise<string | undefined> =>
      (await world.as(BOB, { roles }).run('ask', { question: 'hi' })).content;

    expect(await ask()).toBe('Hello.');
    expect(await ask([])).toBeUndefined();
    world.server.setRoles(BOB, []);
    expect(await ask()).toBeUndefined();
    expect(await ask([world.staffRole.id])).toBe('Hello.');
  });

  test('can do something else while the bot is still busy with what they did before', async () => {
    await begin();
    world.model.state.answer = 'At last.';
    const held = world.model.hold();
    const first = world.as(ALICE).run('ask', { question: 'one' });
    await held.reached;

    expect((await world.as(ALICE).run('agents')).content).toContain('Only the owner');

    held.release();
    expect((await first).content).toBe('At last.');
  });

  test('can use a command in a direct message, where nobody has roles', async () => {
    await begin({ handlers: HANDLERS });
    const channelId = world.server.directChannel(BOB.id);

    await world.as(BOB, { channelId }).run('panel');

    expect(world.direct(BOB.id).map(({ content }) => content)).toEqual(['Panel in no colour']);
    await world.as(BOB, { channelId }).press('Count');
    expect(world.direct(BOB.id)[0]?.content).toBe('bob pressed panel:count.');
  });
});

describe('a message', () => {
  test('comes with files, which the bot can fetch', async () => {
    await begin();
    const seen = vi.spyOn(world.services.store, 'upsert');
    const picture = world.file({ name: 'cat photo.png', data: 'PNG', contentType: 'image/png', width: 640, height: 480 });
    const voice = world.file({ name: 'voice-message.ogg', data: new Uint8Array(3), seconds: 4.2, contentType: 'audio/ogg' });

    await world.post('look', { attachments: [picture, voice], flags: MessageFlags.IsVoiceMessage });

    expect(seen.mock.calls[0]?.[0][0]?.attachments.map(({ name }) => name)).toEqual(['cat photo.png', 'voice-message.ogg']);
    expect(picture).toMatchObject({ content_type: 'image/png', size: 3, width: 640, height: 480 });
    expect(voice).toMatchObject({ duration_secs: 4.2, size: 3 });
    expect(await (await world.fetch(picture.url)).text()).toBe('PNG');
  });

  test('is the same when Discord is asked for it later: its files, flags, type, time and what it replies to', async () => {
    await begin();
    const voice = world.file({ name: 'voice-message.ogg', data: 'OGG', contentType: 'audio/ogg', seconds: 4.2 });
    const first = await world.post('one');
    const second = await world.post('two', { author: BOB, replyTo: first });
    const at = Date.UTC(2026, 3, 1, 9);
    const flags = MessageFlags.IsVoiceMessage;

    const third = await world.post('', { attachments: [voice], flags, replyTo: second, at });

    const { messages } = world.client;
    const fetched = await messages.fetch(third, world.general.id);
    expect(fetched).toMatchObject({ flags, type: MessageType.Reply, attachments: [{ durationSecs: 4.2, size: 3 }] });
    expect(fetched.createdTimestamp).toBe(at);
    expect(fetched.referencedMessage).toMatchObject({ id: second, content: 'two', author: { id: BOB.id } });
    // Discord goes no further back: the first message has to be asked for.
    expect(fetched.referencedMessage?.referencedMessage).toBeUndefined();
    expect(fetched.referencedMessage).toMatchObject({ messageReference: { messageId: first } });
    const listed = await messages.list(world.general.id, { limit: 1 });
    expect(listed[0]?.attachments[0]?.durationSecs).toBe(4.2);
  });

  test('replies to another, but to none that is gone', async () => {
    await begin();
    world.model.state.answer = 'Yes.';
    const first = await world.post('is it done?', { mention: true });
    const [answer] = world.shown(world.general.id);

    // A reply to the bot addresses it without a mention.
    await world.post('and now?', { replyTo: answer?.id });
    expect(world.shown(world.general.id)).toHaveLength(2);

    await world.bot.emit('MESSAGE_DELETE', { id: first, channel_id: world.general.id, guild_id: world.guild.id });
    await expect(world.post('never mind', { replyTo: first })).rejects.toThrow('has no message');
  });

  test('has an id a test can choose, and otherwise one above all that came before', async () => {
    await begin();
    const id = mockId();
    world.model.state.answer = 'Done.';

    expect(await world.post('one', { id, mention: true })).toBe(id);
    const [answer] = world.shown(world.general.id);
    const next = await world.post('two');

    expect(BigInt(answer?.id ?? 0)).toBeGreaterThan(BigInt(id));
    expect(BigInt(next)).toBeGreaterThan(BigInt(answer?.id ?? 0));
  });

  test('is written at the time a test wants', async () => {
    await begin();
    const at = Date.UTC(2025, 10, 5, 14, 30);

    const id = await world.post('the old plan', { at });

    expect((await world.services.store.get(id))?.createdAt).toBe(at);
  });

  test('of the bot reaches the bot once a test passes it on, as Discord does', async () => {
    await begin();
    world.model.state.answer = 'The meeting is at four.';
    await world.post('when is the meeting?', { mention: true });
    const [answer] = world.shown(world.general.id);
    if (!answer) throw new Error('There is no answer.');
    expect(await world.services.store.get(answer.id)).toBeUndefined();

    await world.echo(answer.id);

    expect(await world.services.store.get(answer.id)).toMatchObject({ authorId: BOT, content: 'The meeting is at four.' });
    expect(world.shown(world.general.id)).toHaveLength(1);
  });
});

describe('what the bot has sent', () => {
  const write = async (channelId: string, content: string): Promise<string> =>
    (await world.client.messages.write(channelId, { content, allowed_mentions: NO_MENTIONS })).id;

  test('is shown as it stands after edits and removals, with its buttons', async () => {
    await begin({ handlers: HANDLERS });
    const general = world.general.id;
    const [kept, removed] = [await write(general, 'first'), await write(general, 'second')];
    await world.as(ALICE).run('panel');

    await world.client.messages.edit(kept, general, { content: 'changed' });
    await world.client.messages.delete(removed, general);

    const [first, second, ...more] = world.shown(general);
    expect(more).toEqual([]);
    expect(first).toMatchObject({ id: kept, content: 'changed', edited: true, buttons: [] });
    expect(second?.buttons.map(({ label, customId, url, disabled }) => [label, customId ?? url, disabled])).toEqual([
      ['Count', 'panel:count', false],
      ['Write', 'panel:write', false],
      ['Off', 'panel:off', true],
      ['Help', 'https://example.com/help', false],
    ]);
  });

  test('is told as the bot said it last, with its pings, and without what it took away or Discord refused', async () => {
    await begin();
    const { messages } = world.client;
    const general = world.general.id;
    const [kept, removed] = [await write(general, 'first'), await write(general, 'second')];
    await messages.edit(kept, general, { content: 'changed', allowed_mentions: { parse: [], users: [ALICE.id] } });
    await messages.delete(removed, general);
    world.bot.rest.fail(Routes.editMessage, { status: 403, code: 50013, message: 'Missing Permissions' });
    await expect(messages.edit(kept, general, { content: 'never shown' })).rejects.toThrow();
    world.bot.rest.fail(Routes.createMessage, { status: 403, code: 50013, message: 'Missing Permissions' });
    await expect(write(general, 'refused')).rejects.toThrow();

    expect(world.sent()).toEqual([{ content: 'changed', allowed_mentions: { parse: [], users: [ALICE.id] } }]);
  });

  test('is gone when somebody else removes it', async () => {
    await begin();
    const id = await write(world.general.id, 'here');

    await world.bot.emit('MESSAGE_DELETE', { id, channel_id: world.general.id, guild_id: world.guild.id });

    expect(world.shown(world.general.id)).toEqual([]);
  });

  test('is told apart from what others wrote', async () => {
    await begin();
    await world.post('mine');

    expect(world.shown(world.general.id)).toEqual([]);
    expect(world.as(ALICE).sees().map(({ content }) => content)).toContain('mine');
  });

  test('to one person directly is always in the same channel', async () => {
    await begin();
    for (const content of ['one', 'two']) await world.client.users.write(ALICE.id, { content });

    expect(world.direct(ALICE.id).map(({ content }) => content)).toEqual(['one', 'two']);
    expect(world.direct(BOB.id)).toEqual([]);
    expect(world.shown(world.general.id)).toEqual([]);
  });

  test('is refused by someone who takes no direct messages', async () => {
    await begin();
    world.server.closeDirect(ALICE);

    await expect(world.client.users.write(ALICE.id, { content: 'hi' })).rejects.toMatchObject({
      metadata: { status: 403 },
    });
    await world.client.users.write(BOB.id, { content: 'hi' });
    expect(world.direct(ALICE.id)).toEqual([]);
  });

  test('has reactions, of which only those of the bot are told', async () => {
    await begin();
    const id = await world.post('well done');
    await world.client.reactions.add(id, world.general.id, '🎉');
    await world.client.reactions.add(id, world.general.id, '👀');
    const reaction = { message_id: id, channel_id: world.general.id, guild_id: world.guild.id };
    await world.bot.emit(
      'MESSAGE_REACTION_ADD',
      { ...reaction, user_id: ALICE.id, emoji: { id: null, name: '👍' } },
      { allowNoHandler: true },
    );

    expect(world.reactions(id)).toEqual(['🎉', '👀']);
    await world.client.reactions.delete(id, world.general.id, '👀');
    expect(world.reactions(id)).toEqual(['🎉']);
  });
});

describe('the fake model', () => {
  /** Hooks that write down what they are told. */
  const listen = (): { texts: string[]; hooks: AnswerHooks } => {
    const texts: string[] = [];
    return { texts, hooks: { onText: (text: string): void => void texts.push(text) } };
  };

  test('writes its answer in pieces, each with the whole text so far', async () => {
    await begin();
    world.model.state.answer = 'One two three four five.';
    const { texts, hooks } = listen();

    const { replies } = await askWith('count', hooks);

    expect(texts).toEqual(['One', 'One two', 'One two three', 'One two three four', 'One two three four five.']);
    expect(replies.map(({ content }) => content)).toEqual(['One two three four five.']);
  });

  test('is held in the middle of its answer until the test lets it go on', async () => {
    await begin();
    world.model.state.answer = 'Once upon a time there was a bot.';
    const { texts, hooks } = listen();
    const held = world.model.hold('upon a');
    let finished = false;

    const answering = askWith('tell me a story', hooks).then((answer: Answer): Answer => {
      finished = true;
      return answer;
    });
    await held.reached;
    expect(texts.at(-1)).toBe('Once upon a');
    // Everything else that can happen has happened.
    await new Promise<void>((done: () => void): void => void setImmediate(done));
    expect(finished).toBe(false);

    held.release();
    await answering;
    expect(texts.at(-1)).toBe('Once upon a time there was a bot.');
  });

  test('stops when it is told to, also while it is held', async () => {
    await begin();
    world.model.state.answer = 'A very long answer.';
    const stop = new AbortController();
    const held = world.model.hold('very');

    const answering = askWith('go on', { ...listen().hooks, signal: stop.signal });
    await held.reached;
    stop.abort();

    expect((await answering).replies.map(({ content }) => content)).toEqual(['A very\n-# Stopped.']);
    const alone = world.model.complete([{ role: 'user', content: 'go on' }], { signal: AbortSignal.abort() });
    await expect(alone).rejects.toBeInstanceOf(StoppedError);
  });

  test('says what an answer took, which is booked to whoever asked', async () => {
    await begin();
    world.model.state.usage = { prompt: 1200, completion: 34 };

    await world.post('hello', { mention: true });

    await vi.waitFor(async () =>
      expect(await world.services.usage.today({ id: ALICE.id, roleIds: [] })).toMatchObject({
        promptTokens: 1200,
        completionTokens: 34,
      }),
    );
  });

  test('says something while it calls a tool, thinks with the deep model, and fails when it is told to', async () => {
    await begin();
    const failure = new Error('The gateway is down.');
    world.model.state.turns = [{ text: 'Let me think.', calls: [{ name: THINK_TOOL }] }, failure];
    const { texts, hooks } = listen();

    await expect(askWith('why?', hooks)).rejects.toBe(failure);

    expect(texts.at(-1)).toBe('Let me think.');
    expect(world.model.requests.map(({ options }) => options?.model)).toEqual([undefined, DEEP_MODEL]);
  });

  test('keeps the pictures and the tools of the gateway it was given', async () => {
    await begin();
    const picture = { url: 'data:image/png;base64,AAAA' };
    vi.spyOn(world.services.files, 'read').mockResolvedValue({ pictures: [picture], texts: [], notes: [] });

    await askWith('what is this?', { files: [{ name: 'a.png', url: 'https://example.com/a.png', size: 3 }] });
    expect(world.model.requests[0]?.pictures).toEqual([picture]);
    expect(world.model.requests[0]?.serverTools).toEqual([]);

    world.model.state.webAnswer = 'It rains in Berlin.';
    const search = { type: 'vercel:web_search' } as const;
    const { content } = await world.services.model.complete([{ role: 'user', content: 'weather' }], {
      serverTools: [search],
    });
    expect(content).toBe('It rains in Berlin.');
    expect(world.model.requests.at(-1)?.serverTools).toEqual([search]);
  });
});

describe('the tools of Malachite', () => {
  test('are told apart from the bot\'s own in what the model was offered', async () => {
    await begin({ malachite: fakeMalachite().client });
    expect(() => world.malachiteTools()).toThrow('The model was not asked');

    await world.post('hello', { author: OWNER, mention: true });
    await world.post('hello', { author: ALICE, mention: true });

    expect(world.malachiteTools(world.model.requests[0])).toContain('list_channels');
    expect(world.malachiteTools(world.model.requests[0])).not.toContain(THINK_TOOL);
    expect(world.malachiteTools()).toEqual([]);
  });
});

describe('the start of the bot', () => {
  test('meets nothing it has to complain of', async () => {
    await begin();
    const complaints = vi.spyOn(world.client.logger, 'error');

    await world.start();

    expect(complaints).not.toHaveBeenCalled();
  });
});

describe('what a test sets', () => {
  test('is the clock, the time zone and what the host switched on', async () => {
    const transcribe = (): Promise<string> => Promise.resolve('hello');
    await begin({
      now: () => Date.UTC(2026, 5, 1, 12),
      timeZone: 'Asia/Tokyo',
      transcribe,
      webSearch: true,
      statusText: 'Here to help',
      presetsPath: '/nowhere/souls',
    });

    await world.post('hello', { mention: true });

    expect(world.model.prompts[0]).toContain('2026-06-01');
    expect(await world.services.people.timeZoneOf(ALICE.id)).toEqual({ zone: 'Asia/Tokyo', own: false });
    expect(world.services.voice).toBeDefined();
    expect(world.services.statusText).toBe('Here to help');
    expect(world.soulFiles.presetsPath).toBe('/nowhere/souls');
  });

  test('is what the bot fetches files with; otherwise only the files of the test can be fetched', async () => {
    await begin();
    const file = world.file({ name: 'notes ü.txt', data: 'buy milk', contentType: 'text/plain' });
    const found = await world.fetch(file.url);

    expect(await found.text()).toBe('buy milk');
    expect(found.headers.get('content-type')).toBe('text/plain');
    expect((await world.fetch('https://example.com')).status).toBe(404);

    await world.close();
    const broken: typeof fetch = () => Promise.reject(new Error('The network is down.'));
    await begin({ fetch: broken });
    await expect(world.fetch(world.file({ name: 'a.txt' }).url)).rejects.toThrow('The network is down.');
  });
});

describe('people', () => {
  /** What Discord answers when it is asked for someone's membership. */
  const roles = async (user: typeof ALICE): Promise<string[] | undefined> => {
    try {
      return (await world.client.proxy.guilds(world.guild.id).members(user.id).get()).roles;
    } catch {
      return undefined;
    }
  };

  test('leave, and Discord no longer knows them as members nor takes direct messages for them', async () => {
    await begin();
    world.server.leave(BOB);

    expect(await roles(BOB)).toBeUndefined();
    await expect(world.client.users.write(BOB.id, { content: 'still there?' })).rejects.toMatchObject({
      metadata: { status: 403 },
    });
    // The bot is not told, as it does not ask Discord for that: what it remembers is as before.
    expect((await world.client.cache.members?.raw(BOB.id, world.guild.id))?.roles).toEqual([world.staffRole.id]);

    world.server.join(BOB);
    expect(await roles(BOB)).toEqual([]);
    await world.client.users.write(BOB.id, { content: 'welcome back' });
    expect(world.direct(BOB.id)).toHaveLength(1);
  });

  test('who leave are out of private threads too', async () => {
    await begin();
    const readable = (): Promise<string[]> =>
      readableChannelIds(world.client, world.services.store, world.guild.id, { id: BOB.id, roleIds: [] });
    await world.post('a secret', { author: BOB, channelId: world.privateThread.id });
    expect(await readable()).toContain(world.privateThread.id);

    world.server.leave(BOB);

    expect(await readable()).not.toContain(world.privateThread.id);
  });

  test('get other roles while the bot runs', async () => {
    await begin();
    world.server.setRoles(BOB, []);
    world.server.setRoles(ALICE, [world.staffRole.id]);

    expect(await roles(BOB)).toEqual([]);
    expect(await roles(ALICE)).toEqual([world.staffRole.id]);
  });

  test('lose a role that is deleted, and with it what it let them see', async () => {
    await begin();
    const { id: guildId } = world.guild;
    const { id: roleId } = world.staffRole;
    const rolesThere = async (): Promise<string[]> =>
      (await world.client.proxy.guilds(guildId).roles.get()).map(({ id }) => id);
    world.server.setRoles(ALICE, [roleId]);
    expect(await rolesThere()).toContain(roleId);

    await world.server.deleteRole(world.staffRole);

    expect(await rolesThere()).not.toContain(roleId);
    expect([await roles(ALICE), await roles(BOB)]).toEqual([[], []]);
    expect(world.server.channel(world.staff.id).permission_overwrites?.map(({ id }) => id)).toEqual([guildId]);
    expect(await world.client.cache.roles?.raw(roleId)).toBeFalsy();
  });

  test('lose a role also while the bot is stopped, which is told nothing of it', async () => {
    await begin();
    const { id: roleId } = world.staffRole;

    await world.restart(() => world.server.deleteRole(world.staffRole));

    expect(await roles(BOB)).toEqual([]);
    expect(await world.client.cache.roles?.raw(roleId)).toBeFalsy();
  });

  test('is named to the bot with what it has', async () => {
    await begin();
    const error = vi.spyOn(world.client.logger, 'error');

    await world.server.announce();

    expect(error).not.toHaveBeenCalled();
    const registered = await world.client.proxy.applications(BOT).guilds(world.guild.id).commands.get();
    expect(registered.map(({ name }) => name)).toContain('ask');
  });

  test('can be new to the server', async () => {
    await begin();
    const carol = apiUser({ id: '800000000000000009', username: 'carol' });
    world.server.join(carol, [world.staffRole.id]);

    expect(await roles(carol)).toEqual([world.staffRole.id]);
    await world.client.users.write(carol.id, { content: 'hello' });
    expect(world.direct(carol.id)).toHaveLength(1);
  });
});

describe('a restart', () => {
  test('keeps the server and the database: channels, messages, buttons, reactions and direct messages', async () => {
    await begin({ handlers: HANDLERS, botPermissions: 1n << 4n });
    await world.start();
    const before = world.bot;
    const asked = await world.post('remember this', { mention: true });
    await world.as(ALICE).run('panel', { colour: 'red' });
    await world.client.reactions.add(asked, world.general.id, '🎉');
    await world.client.users.write(ALICE.id, { content: 'hello' });
    const made = await world.client.guilds.channels.create(world.guild.id, { name: 'made', type: 0 });
    const [shown, direct] = [world.shown(world.general.id), world.direct(ALICE.id)];

    await world.restart();

    expect(world.bot).not.toBe(before);
    expect(world.bot.client).toBe(world.client);
    expect(shown.length).toBeGreaterThan(0);
    expect(world.shown(world.general.id)).toEqual(shown);
    expect(world.direct(ALICE.id)).toEqual(direct);
    expect(world.reactions(asked)).toEqual(['🎉']);
    expect((await world.client.channels.fetch(made.id)).id).toBe(made.id);
    expect((await world.services.store.get(asked))?.content).toContain('remember this');
    // What was on the screen still works, and what is new comes after it.
    await world.as(BOB).press('Count');
    await world.client.users.write(ALICE.id, { content: 'again' });
    expect(world.shown(world.general.id).map(({ id }) => id)).toEqual(shown.map(({ id }) => id));
    expect(world.direct(ALICE.id).map(({ content }) => content)).toEqual(['hello', 'again']);
  });

  test('finds what changed while the bot was stopped', async () => {
    let now = Date.UTC(2026, 0, 2);
    await begin({ now: () => now });
    const { services } = world;

    await world.restart(() => {
      now += 60_000;
      world.server.leave(BOB);
    });

    expect(world.services).not.toBe(services);
    expect(world.services.now()).toBe(Date.UTC(2026, 0, 2, 0, 1));
    expect(world.server.rolesOf(BOB.id)).toEqual([]);
    // Who was allowed stays so without being allowed again.
    expect(world.services.access.can({ id: ALICE.id, roleIds: [] }, 'chat')).toBe(true);
  });

  test('finds what was written while the bot was stopped, which nobody told it, once it asks Discord', async () => {
    await begin();
    await world.start();
    const before = await world.post('before');
    let between = '';

    await world.restart(async () => {
      between = await world.post('in between', { author: BOB, replyTo: before });
    });

    expect(await world.services.store.get(between)).toBeUndefined();
    expect(world.as(ALICE).sees().map(({ content }) => content)).toEqual(expect.arrayContaining(['before', 'in between']));
    const fetched = await world.client.messages.fetch(between, world.general.id);
    expect(fetched).toMatchObject({ content: 'in between', author: { id: BOB.id }, referencedMessage: { id: before } });
    // What is written now comes after it.
    await world.post('after');
    const listed = await world.client.messages.list(world.general.id, { limit: 3 });
    expect(listed.map(({ content }) => content)).toEqual(['after', 'in between', 'before']);
  });

  test('leaves nobody anything to use while the bot is stopped', async () => {
    await begin();
    const mine = await world.post('hello');

    await world.restart(async () => {
      await expect(world.as(ALICE).run('agents')).rejects.toThrow('The bot is stopped');
      await expect(world.echo(mine)).rejects.toThrow('The bot is stopped');
    });

    expect((await world.as(ALICE).run('agents')).content).toContain('Only the owner');
  });

  test('comes only when the bot is done with what people have begun', async () => {
    await begin();
    world.model.state.answer = 'At last.';
    const held = world.model.hold();
    const [written, asked] = [world.post('one', { mention: true }), world.as(BOB).run('ask', { question: 'two' })];
    await held.reached;

    // Nobody lets the model go on: the bot stops the answers, and says so in them before it ends.
    await world.restart();

    expect((await asked).content).toBe('-# Stopped.');
    await written;
    expect(world.shown(world.general.id).map(({ content }) => content)).toEqual(['-# Stopped.', '-# Stopped.']);
  });

  test('is refused with a database that would be gone', async () => {
    await begin({ databasePath: ':memory:' });

    await expect(world.restart()).rejects.toThrow('A database in memory is gone');
  });

  test('is not needed to end while the bot is busy', async () => {
    await begin();
    world.model.state.answer = 'At last.';
    const held = world.model.hold();
    const written = world.post('one', { mention: true });
    await held.reached;

    const closing = world.close();
    held.release();
    await closing;

    await written;
    await begin();
  });

  test('works together with Malachite, whose agents keep their channels', async () => {
    const malachite = fakeMalachite();
    await begin({ malachite: malachite.client });

    await world.restart();

    expect(world.services.gate.isSetUp()).toBe(true);
  });
});
