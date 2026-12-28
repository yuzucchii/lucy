import { DiscordErrors, Routes } from '@slipher/testing';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { Actor } from '../src/access';
import type { Answer, AnswerHooks } from '../src/answer';
import { answerQuestion, type Invocation } from '../src/chat';
import { LIMITS } from '../src/config';
import { buildContext, type ContextInput } from '../src/context/buildContext';
import type { IncomingFile } from '../src/files';
import { NO_MENTIONS } from '../src/discord/reply';
import type { Confirmed } from '../src/malachite/gate';
import { THINK_TOOL } from '../src/tools/think';
import { defineTool, type OwnTool, type ToolScope } from '../src/tools/tool';
import { ALICE, BOB, BOT, DEEP_MODEL, OWNER, setup, type SetupOptions, type TestWorld } from './fakeDiscord';
import { fakeMalachite } from './fakeMalachite';
import { fakeAgent } from './fakeReplyAgent';

// The real one, but it can be asked what it was given.
vi.mock('../src/context/buildContext', { spy: true });

let world: TestWorld;

async function begin(options: SetupOptions = {}): Promise<void> {
  world = await setup(options);
  // As the program does when it starts. An answer waits five seconds for them, and a busy machine takes longer to start
  // the stand-in for Malachite.
  await options.malachite?.tools();
}

afterEach(async () => {
  await world.close();
});

const ask = (question: string, more: Partial<Invocation> = {}, user = ALICE): Promise<Answer> =>
  answerQuestion(world.client, world.services, {
    guildId: world.guild.id,
    channelId: world.general.id,
    asker: { id: user.id, roleIds: [], name: user.username },
    question,
    ...more,
  });

/** The texts of an answer. */
const textsOf = ({ replies }: Answer): (string | undefined)[] => replies.map(({ content }) => content);
/** Hooks that write down what they are told. */
const listen = (): { texts: string[]; lines: string[]; hooks: AnswerHooks } => {
  const [texts, lines]: [string[], string[]] = [[], []];
  const onText = (text: string): void => void texts.push(text);
  const onStatus = (line: string): void => void lines.push(line);
  return { texts, lines, hooks: { onText, onStatus } };
};
/** What the model was offered in a turn, by its place among all of them. */
const offered = (turn: number = 0): string[] =>
  world.model.requests.at(turn)?.options?.tools?.map(({ name }) => name) ?? [];
/** A tool of the bot that does nothing but write down what it was used with. */
const usedTool = (name: string, used: ToolScope[]): OwnTool =>
  defineTool({
    name,
    description: '',
    input: z.object({}),
    status: (): string => name,
    run: (_: object, scope: ToolScope): Promise<string> => {
      used.push(scope);
      return Promise.resolve('Done.');
    },
  });
/** What the last prompt was built from. */
const contextInput = (): ContextInput | undefined => vi.mocked(buildContext).mock.lastCall?.[0];

describe('what comes back for a question', () => {
  test('are the texts to send, which ping nobody, and the reactions the model wants', async () => {
    await begin();
    world.model.state.answer = '[react 🎉] Well done.';

    expect(await ask('I did it', { messageId: '1' })).toEqual({
      replies: [{ content: 'Well done.', allowed_mentions: NO_MENTIONS }],
      reactions: ['🎉'],
    });
  });

  test('is no text when a reaction says it all, and never nothing at all', async () => {
    await begin();
    world.model.state.answer = '[react 👍]';
    expect(await ask('good night', { messageId: '1' })).toEqual({ replies: [], reactions: ['👍'] });

    world.model.state.answer = '[...]';
    expect(await ask('good night', { messageId: '1' })).toMatchObject({
      replies: [{ content: 'I have nothing to say to that.' }],
      reactions: [],
    });
  });

  test('has no reactions when no message asked, and is the emoji then when there is no text', async () => {
    await begin();
    world.model.state.answer = '[react 🎉] Well done.';
    expect(await ask('I did it')).toMatchObject({ replies: [{ content: 'Well done.' }], reactions: [] });

    world.model.state.answer = '[react 👍]';
    expect(await ask('good night')).toMatchObject({ replies: [{ content: '👍' }], reactions: [] });
  });

  test('is when the next questions are free for someone who has used up theirs, without asking the model', async () => {
    await begin();
    const alice = { kind: 'user', id: ALICE.id } as const;
    await world.services.access.save(OWNER.id, alice, { level: 'member', dailyQuestions: 1 });
    await ask('one');

    const answer = await ask('two');

    expect(answer.reactions).toEqual([]);
    expect(textsOf(answer)).toHaveLength(1);
    expect(world.model.requests).toHaveLength(1);
  });
});

describe('whoever asks', () => {
  test('is told the text as the answer will show it, without marks that are not complete', async () => {
    await begin();
    world.model.state.answer = 'It is over. [react 🎉]';
    const { texts, hooks } = listen();

    const answer = await ask('is it over?', hooks);

    expect(texts.at(-1)).toBe('It is over.');
    expect(texts.join('\n')).not.toContain('[');
    expect(textsOf(answer)).toEqual([texts.at(-1)]);
  });

  test('sees a cited message in the text as in the answer', async () => {
    await begin();
    await world.post('the key is under the mat', { author: BOB });
    world.model.state.wanted = 'mat';
    const { texts, hooks } = listen();

    const answer = await ask('where is the key?', hooks);

    expect(texts.at(-1)).toContain('> the key is under the mat');
    expect(textsOf(answer)).toEqual([texts.at(-1)]);
  });

  test('is told what the bot does, and the text from its start again after that', async () => {
    await begin();
    world.model.state.turns = [{ text: 'Let me see.', calls: [{ name: THINK_TOOL }] }];
    world.model.state.answer = '';
    world.model.state.wanted = 'nothing of the kind';
    const { texts, lines, hooks } = listen();

    await ask('what is 17 times 23?', hooks);

    expect(lines).toEqual(['thinking it through']);
    expect(texts).toContain('Let me see.');
    expect(texts.at(-1)).toMatch(/^The tools say:/);
  });

  /** Asks something and stops the answer once the model has written `until`. */
  const askAndStop = async (until: string, more: Partial<Invocation> = {}): Promise<Answer> => {
    const stop = new AbortController();
    const held = world.model.hold(until);
    const answering = ask('count', { ...more, signal: stop.signal });
    await held.reached;
    stop.abort();
    held.release();
    return answering;
  };

  test('can stop the answer, which is then what was written so far as it was shown', async () => {
    await begin();
    world.model.state.answer = 'One two. [#1] Three [[1]] four [[1';
    const { texts, hooks } = listen();

    const { replies, reactions } = await askAndStop('four [[', { ...hooks, messageId: '1' });

    expect(textsOf({ replies, reactions })).toEqual([`${texts.at(-1)?.trimEnd()}\n-# Stopped.`]);
    expect(texts.at(-1)).toMatch(/> The wifi password for the office is \*correct-horse\*\nfour$/);
    expect(replies[0]?.allowed_mentions).toEqual(NO_MENTIONS);
  });

  test('can stop the answer before its first word, after a mark for a reaction and inside of a code block', async () => {
    await begin();
    world.model.state.answer = '[react 🎉] Like this:\n```sh\necho hello there';

    expect(textsOf(await askAndStop(''))).toEqual(['-# Stopped.']);
    // Nobody who stops an answer waits for a cheer.
    expect(await askAndStop('[react 🎉]', { messageId: '1' })).toMatchObject({
      replies: [{ content: '-# Stopped.' }],
      reactions: [],
    });
    expect(textsOf(await askAndStop('echo hello'))).toEqual(['Like this:\n```sh\necho hello\n```\n-# Stopped.']);
  });

  test('hears, when they stop the answer, which tools had been used by then', async () => {
    await begin({ malachite: fakeMalachite().client });
    world.model.state.turns = [[{ name: THINK_TOOL }], [{ name: 'list_channels' }]];
    world.model.state.answer = 'There are two.';

    const stop = new AbortController();
    const held = world.model.hold('There are');
    const answering = ask('how many channels?', { signal: stop.signal }, OWNER);
    await held.reached;
    stop.abort();

    expect(textsOf(await answering)).toEqual(['There are\n-# Stopped. Used by then: `list_channels`.']);
  });

  test('pays for all that the model did for them', async () => {
    await begin();
    world.model.state.turns = [[{ name: THINK_TOOL }]];
    world.model.state.usage = { prompt: 100, completion: 10 };

    await ask('think');

    await vi.waitFor(async () =>
      expect(await world.services.usage.today({ id: ALICE.id, roleIds: [] })).toMatchObject({
        questions: 1,
        promptTokens: 200,
        completionTokens: 20,
      }),
    );
  });
});

describe('how the model is asked', () => {
  test('is with the tool for thinking for everyone, and with the deep model once it was used', async () => {
    await begin();
    world.model.state.turns = [[{ name: THINK_TOOL }]];

    await ask('plan my week');

    expect(offered()).toContain(THINK_TOOL);
    expect(world.model.requests.map(({ options }) => options?.model)).toEqual([undefined, DEEP_MODEL]);
  });

  test('is with the deep model from the start when the question is to be thought through', async () => {
    await begin();

    await ask('plan my week', { deep: true });

    expect(world.model.requests.map(({ options }) => options?.model)).toEqual([DEEP_MODEL]);
  });

  test('is instead of the agent when the owner wants it quick, and without Malachite\'s tools', async () => {
    const [agent, malachite] = [fakeAgent(), fakeMalachite()];
    await begin({ replyAgent: agent.options, malachite: malachite.client });
    world.model.state.answer = 'From the model.';

    expect(textsOf(await ask('hello', {}, OWNER))).toEqual(['Fixed it.']);
    expect(world.model.requests).toEqual([]);
    const sent = agent.sent().length;

    expect(textsOf(await ask('hello', { quick: true }, OWNER))).toEqual(['From the model.']);
    expect(world.malachiteTools()).toEqual([]);
    expect(contextInput()?.abilities).toBe('quick');
    expect(agent.sent()).toHaveLength(sent);
    expect(malachite.calls()).toEqual([]);

    // For someone who may do nothing with Malachite, a quick answer is like any other.
    await ask('hello', { quick: true }, ALICE);
    expect(contextInput()?.abilities).toBe('chat-only');
  });
});

describe('files with a question', () => {
  const file: IncomingFile = { name: 'cat.png', url: 'https://example.com/cat.png', size: 3 };
  const picture = { url: 'data:image/png;base64,AAAA' };
  const readFiles = () =>
    vi.spyOn(world.services.files, 'read').mockResolvedValue({
      pictures: [picture],
      texts: [{ name: 'notes.txt', text: 'buy milk', cut: false }],
      notes: ['The file "plan.pdf" was not read.'],
    });

  test('are read, and the model sees the pictures with the question and hears of the rest', async () => {
    await begin();
    const read = readFiles();
    const { signal } = new AbortController();

    await ask('what is this?', { files: [file], signal });

    expect(read).toHaveBeenCalledExactlyOnceWith([file], signal);
    const [request] = world.model.requests;
    expect(request?.pictures).toEqual([picture]);
    expect(request?.messages.filter((message) => 'images' in message).map(({ role }) => role)).toEqual(['user']);
    expect(contextInput()?.files).toEqual([{ name: 'notes.txt', text: 'buy milk', cut: false }]);
    expect(contextInput()?.notes).toContain('The file "plan.pdf" was not read.');
  });

  test('are not touched for someone who may not have files looked at, and the model is told so', async () => {
    await begin();
    const read = readFiles();
    const alice = { kind: 'user', id: ALICE.id } as const;
    await world.services.access.save(OWNER.id, alice, { level: 'member', withheld: ['files'] });

    await ask('what is this?', { files: [file] });

    expect(read).not.toHaveBeenCalled();
    expect(world.model.requests[0]?.pictures).toEqual([]);
    expect(contextInput()?.notes).toContain(
      'The question came with files. The asker may not have you look at files.',
    );
  });

  test('are not spoken of when there are none', async () => {
    await begin();
    const read = readFiles();

    await ask('hello');

    expect(read).not.toHaveBeenCalled();
    expect(world.model.requests[0]?.messages.some((message) => 'images' in message)).toBe(false);
    expect(contextInput()?.files).toEqual([]);
  });
});

describe('what the prompt is built from', () => {
  test('are the bot, the time zone of the asker, the server notes, the tools and the message replied to', async () => {
    const noon = Date.UTC(2026, 5, 1, 12);
    await begin({ now: () => noon, timeZone: 'Europe/Berlin' });
    const notes = vi.spyOn(world.services.knowledge, 'forPrompt').mockResolvedValue('The office is on floor 3.');
    await world.services.people.setTimeZone(ALICE.id, 'Tokyo');
    const messageId = await world.post('the office is closed', { author: BOB });

    await ask('why?', { replyToId: messageId, messageId: '1' });

    expect(notes).toHaveBeenCalledExactlyOnceWith(world.guild.id, 'why?', expect.any(Number));
    expect(contextInput()).toMatchObject({
      botId: BOT,
      botName: 'helper',
      timeZone: 'Asia/Tokyo',
      serverNotes: 'The office is on floor 3.',
      canReact: true,
      webAvailable: false,
      replyChain: [{ id: messageId, content: 'the office is closed' }],
      now: new Date(noon),
    });
    expect(contextInput()?.ownTools).toContain(THINK_TOOL);

    // A command has no message to react to, and here it replies to none.
    await ask('and now?', {}, BOB);
    expect(contextInput()).toMatchObject({ timeZone: 'Europe/Berlin', canReact: false, replyChain: undefined });
  });

  test('have as much room when there are tools: what these give comes on top', async () => {
    await begin();
    await ask('hello');
    expect(contextInput()?.tokenBudget).toBe(LIMITS.promptTokens);

    Object.assign(world.services, { ownTools: { messages: [usedTool('look', [])], web: [], reminders: [] } });
    await ask('hello');
    expect(offered(-1)).toContain('look');
    expect(contextInput()?.tokenBudget).toBe(LIMITS.promptTokens);
  });
});

describe('an answer that goes on after a confirmation', () => {
  const owner = (): Actor => ({ id: OWNER.id, roleIds: [] });
  /** Has the owner ask for something that has to be confirmed, and confirms it. */
  const confirm = async (more: Partial<Invocation>): Promise<Extract<Confirmed, { kind: 'ran' }>> => {
    await begin({ malachite: fakeMalachite().client });
    world.model.state.turns = [{ text: 'I will start one.', calls: [{ name: 'spawn_agent', args: { task: 'x' } }] }];
    const { replies } = await ask('start an agent', more, OWNER);
    const id = /malachite:confirm:([\w-]+)/.exec(JSON.stringify(replies))?.[1] ?? '';
    const confirmed = await world.services.gate.confirm(OWNER.id, id);
    if (confirmed.kind !== 'ran') throw new Error('No call was confirmed.');
    return confirmed;
  };

  test('reports to the hooks given with the confirmation, and no longer to those of the question', async () => {
    const [asked, confirmed] = [listen(), listen()];
    const { resume, result } = await confirm({ ...asked.hooks, messageId: '1' });
    const heard = [...asked.texts];
    expect(heard.at(-1)).toBe('I will start one.');
    world.model.state.answer = 'It is on its way. [react 🚀]';

    const answer = await resume(result, owner(), confirmed.hooks);

    expect(confirmed.texts.at(-1)).toBe('It is on its way.');
    expect(asked.texts).toEqual(heard);
    // It answers the card: the message that asked gets no reaction any more.
    expect(answer).toMatchObject({ replies: [{ content: 'It is on its way.' }], reactions: [] });
  });

  test('is stopped by the signal given with the confirmation, and not by that of the question', async () => {
    const [first, second] = [new AbortController(), new AbortController()];
    const { resume, result } = await confirm({ signal: first.signal });
    first.abort();
    world.model.state.answer = 'It is on its way.';
    const held = world.model.hold('It is');

    const going = resume(result, owner(), { signal: second.signal });
    await held.reached;
    second.abort();

    expect(textsOf(await going)).toEqual(['It is\n-# Stopped. Used by then: `spawn_agent`.']);
  });

  test('goes on without hooks too', async () => {
    const { resume, result } = await confirm({});
    world.model.state.answer = 'It is on its way.';

    expect(textsOf(await resume(result, owner()))).toEqual(['It is on its way.']);
  });

  test('may from then on read and use what whoever pressed Run may by then, not what they could when they asked', async () => {
    await begin({ malachite: fakeMalachite().client, allowed: [[BOB, 'admin']] });
    const used: ToolScope[] = [];
    const tool = (name: string): OwnTool => usedTool(name, used);
    Object.assign(world.services, { ownTools: { messages: [tool('look')], web: [tool('surf')], reminders: [] } });
    const roles = [world.staffRole.id];
    await world.post('between us', { author: BOB, channelId: world.staff.id, roles });
    world.model.state.turns = [
      [{ name: 'look' }, { name: 'spawn_agent', args: { task: 'x' } }],
      [{ name: 'look' }, { name: 'surf' }],
    ];
    await world.as(BOB, { roles }).run('ask', { question: 'start an agent' });

    // Meanwhile Bob has lost the role that opens the staff channel, and the permission for the web.
    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin', withheld: ['web'] });
    await world.as(BOB, { roles: [] }).press('Run');

    expect(used.map(({ readable }) => [...readable].sort())).toEqual([
      [world.general.id, world.staff.id].sort(),
      [world.general.id],
    ]);
    // Everyone has the role with the id of the server.
    expect(used.map(({ asker }) => asker)).toEqual([
      { id: BOB.id, name: 'bob', roleIds: [...roles, world.guild.id] },
      { id: BOB.id, name: 'bob', roleIds: [world.guild.id] },
    ]);
    expect(offered(0)).toContain('surf');
    expect(offered(-1)).not.toContain('surf');
    expect(world.model.prompts.at(-1)).toContain('There is no tool called `surf`.');
  });

  test('asks Discord anew who is in a private thread, whatever it said when the question came', async () => {
    await begin({ malachite: fakeMalachite().client, allowed: [[BOB, 'admin']] });
    const used: ToolScope[] = [];
    Object.assign(world.services, { ownTools: { messages: [usedTool('look', used)], web: [], reminders: [] } });
    await world.post('between us', { author: BOB, channelId: world.privateThread.id });
    world.model.state.turns = [[{ name: 'look' }, { name: 'spawn_agent', args: { task: 'x' } }], [{ name: 'look' }]];
    await world.as(BOB).run('ask', { question: 'start an agent' });

    // Bob is put out of the thread within the minute for which that is remembered.
    world.bot.rest.fail(Routes.fetchThreadMember, DiscordErrors.UnknownMember);
    await world.as(BOB).press('Run');

    expect(used.map(({ readable }) => readable.has(world.privateThread.id))).toEqual([true, false]);
  });
});
