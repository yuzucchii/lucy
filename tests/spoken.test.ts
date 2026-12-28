import { Routes } from '@slipher/testing';
import { MessageFlags, PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest';
import { answerQuestion, type Invocation } from '../src/chat';
import type { IncomingFile } from '../src/files';
import { GatewayError } from '../src/llm/gateway';
import type { Transcribe } from '../src/llm/transcribe';
import { THINK_TOOL } from '../src/tools/think';
import {
  ALICE,
  BOB,
  type FakeFile,
  OWNER,
  type PostOptions,
  setup,
  type SetupOptions,
  type ShownMessage,
  type TestWorld,
} from './fakeDiscord';
import { fakeAgent } from './fakeReplyAgent';

const { SendMessages, ManageChannels, ManageRoles } = PermissionFlagsBits;
/** The flag of a message that is spoken. */
const SPOKEN = 1 << 13;
const WORDS = 'When is the lighthouse open?';
const HEARD = `-# 🎙 “${WORDS}”`;
const ANSWER = 'It opens at nine.';
/** The start of a recording, which is no text. */
const RECORDING = new Uint8Array([79, 103, 103, 83, 0, 2, 0, 0, 255, 254, 0, 1]);

let world: TestWorld;
let transcribe: Mock<Transcribe>;

/** Starts a world whose bot understands {@link WORDS} in every recording. */
async function begin(options: SetupOptions = {}): Promise<void> {
  transcribe = vi.fn<Transcribe>().mockResolvedValue(WORDS);
  world = await setup({ botPermissions: SendMessages | ManageChannels | ManageRoles, transcribe, ...options });
  world.model.state.answer = ANSWER;
}

afterEach(async () => {
  await world.close();
  vi.useRealTimers();
});

/** Makes the lucy channel, and gives it. */
const makeLucy = async (): Promise<string> => (await world.services.lucy.init(OWNER.id, world.guild.id)).channelId;
/** Has somebody send a voice message. */
const speak = (options: PostOptions = {}, file: Partial<FakeFile> = {}): Promise<string> => {
  const recording = { name: 'voice-message.ogg', data: RECORDING, contentType: 'audio/ogg', seconds: 4.2, ...file };
  return world.post('', { flags: SPOKEN, attachments: [world.file(recording)], ...options });
};
const texts = (channelId: string = world.general.id): string[] =>
  world.shown(channelId).map(({ content }: ShownMessage): string => content);
/** The question at the end of the latest prompt. */
const question = (): string | undefined => /asks you: ([^]*)$/.exec(world.model.prompts.at(-1) ?? '')?.[1];
const quiet = (): void => void vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
const askedToday = async (id: string): Promise<number> =>
  (await world.services.usage.today({ id, roleIds: [] })).questions;

/** A recording that is heard when the test says so, or not at all once that is not wanted any more. */
const holdHearing = (): { reached: Promise<void>; release: (words: string) => void } => {
  const reached = Promise.withResolvers<void>();
  const words = Promise.withResolvers<string>();
  transcribe.mockImplementationOnce(() => {
    reached.resolve();
    return words.promise;
  });
  return { reached: reached.promise, release: words.resolve };
};

/** Asks with the hooks a test wants to look at. */
const askWith = (more: Partial<Invocation>): ReturnType<typeof answerQuestion> =>
  answerQuestion(world.client, world.services, {
    guildId: world.guild.id,
    channelId: world.general.id,
    asker: { id: ALICE.id, roleIds: [], name: ALICE.username },
    question: '',
    ...more,
  });
const recordingOf = (): IncomingFile => {
  const { filename, url, size } = world.file({ name: 'voice-message.ogg', data: RECORDING });
  return { name: filename, url, size, contentType: 'audio/ogg', seconds: 4.2 };
};

describe('a voice message to the bot', () => {
  test('is answered in the lucy channel like a typed question, with what was understood above the answer', async () => {
    await begin();
    const lucy = await makeLucy();

    const asked = await speak({ channelId: lucy });

    expect(question()).toBe(WORDS);
    expect(texts(lucy)).toEqual([`${HEARD}\n${ANSWER}`]);
    expect(world.shown(lucy)[0]?.replyTo).toBe(asked);
    // It is no file that the model could not read.
    expect(world.model.prompts[0]).not.toContain('was not read');
    expect(transcribe).toHaveBeenCalledOnce();
    expect(await askedToday(ALICE.id)).toBe(1);
  });

  test('is answered as a reply to one of the bot\'s messages, in any channel', async () => {
    await begin();
    await world.post('hello', { mention: true });
    const [first] = world.shown(world.general.id);

    await speak({ replyTo: first?.id });

    expect(question()).toBe(WORDS);
    expect(texts()).toEqual([ANSWER, `${HEARD}\n${ANSWER}`]);
  });

  test('is never fetched when it does not address the bot', async () => {
    await begin();
    const download = vi.spyOn(world.services.voice ?? expect.fail('There is no voice.'), 'hear');
    const hers = await speak({ author: BOB });
    await speak({ replyTo: hers });

    expect(download).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    expect(texts()).toEqual([]);
  });

  test('is not turned into text when somebody asks about that of somebody else', async () => {
    await begin();
    const his = await speak({ author: BOB });

    await world.post('what does he say?', { mention: true, replyTo: his });

    expect(transcribe).not.toHaveBeenCalled();
    expect(texts()).toEqual([ANSWER]);
  });

  test('is a file like any other when it does not say how long it is', async () => {
    await begin();
    const lucy = await makeLucy();

    await speak({ channelId: lucy }, { name: 'song.ogg', seconds: undefined });

    expect(transcribe).not.toHaveBeenCalled();
    expect(world.model.prompts[0]).toContain('"song.ogg" was not read');
    expect(texts(lucy)).toEqual([ANSWER]);
  });

  test('goes to the owner\'s Malachite agent in words, and never as a recording', async () => {
    const agent = fakeAgent();
    await begin({ replyAgent: agent.options });
    const lucy = await makeLucy();

    await speak({ channelId: lucy, author: OWNER });
    const [first] = world.shown(lucy);
    await speak({ author: OWNER, channelId: lucy, replyTo: first?.id });

    expect(agent.sent()).toHaveLength(2);
    for (const message of agent.sent()) {
      expect(message).toMatch(new RegExp(`Their message:\\n${RegExp.escape(WORDS)}$`));
      expect(message).not.toMatch(/voice-message|cdn\.discordapp\.com/);
    }
    expect(texts(lucy)).toEqual([`${HEARD}\nFixed it.`, `${HEARD}\nFixed it.`]);
    expect(world.model.requests).toEqual([]);
  });

  test('is waited for by what the owner writes to the agent after it, which is marked meanwhile', async () => {
    const agent = fakeAgent();
    await begin({ replyAgent: agent.options });
    const lucy = await makeLucy();
    const { reached, release } = holdHearing();
    const spoken = speak({ channelId: lucy, author: OWNER });
    await reached;
    const id = '1400000000000000002';
    const typed = world.post('and then deploy it', { channelId: lucy, author: OWNER, id });
    await vi.waitFor(() => expect(world.reactions(id)).toEqual(['⏳']));

    release('Build it.');
    await Promise.all([spoken, typed]);

    expect(agent.sent().map((message) => message.split('\n').at(-1))).toEqual(['Build it.', 'and then deploy it']);
    expect(world.reactions(id)).toEqual([]);
  });

  test('is one question with what else waits in the lucy channel, in the order it came', async () => {
    await begin();
    const lucy = await makeLucy();
    const [second, third, fourth] = ['1400000000000000002', '1400000000000000003', '1400000000000000004'];
    const { reached, release } = world.model.hold();
    const first = world.post('one', { channelId: lucy });
    await reached;
    const waiting = [];
    for (const [id, write] of [
      [second, () => world.post('Two things.', { channelId: lucy, id: second })],
      [third, () => speak({ channelId: lucy, id: third })],
      [fourth, () => world.post('And who has the key?', { channelId: lucy, id: fourth })],
    ] as const) {
      waiting.push(write());
      await vi.waitFor(() => expect(world.reactions(id ?? '')).toEqual(['⏳']));
    }
    // Nothing is listened to before its turn: it can still be deleted.
    expect(transcribe).not.toHaveBeenCalled();
    release();
    await Promise.all([first, ...waiting]);

    expect(question()?.split(/\n +/)).toEqual(['Two things.', WORDS, 'And who has the key?']);
    expect(texts(lucy)).toEqual([ANSWER, `${HEARD}\n${ANSWER}`]);
  });

  test('is heard anew when the answer failed and is tried again', async () => {
    await begin();
    quiet();
    const lucy = await makeLucy();
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    await speak({ channelId: lucy });
    expect(texts(lucy)).toEqual([expect.stringContaining('too busy')]);

    await world.as(ALICE, { channelId: lucy }).press('Try again');

    expect(question()).toBe(WORDS);
    expect(texts(lucy)).toEqual([`${HEARD}\n${ANSWER}`]);
  });
});

describe('what was understood', () => {
  test('stands above the answer while that grows, but not above nothing', async () => {
    await begin();
    world.model.state.turns = [{ text: 'Let me think.', calls: [{ name: THINK_TOOL }] }];
    // While only the mark is written, there is nothing to be shown.
    world.model.state.answer = `[react 👍] ${ANSWER}`;
    const told: string[] = [];
    const statuses: string[] = [];

    const { replies } = await askWith({
      spoken: [recordingOf()],
      onText: (text) => void told.push(text),
      onStatus: (line) => void statuses.push(line),
    });

    expect(statuses[0]).toBe('listening');
    expect(statuses[1]).toBe(HEARD.replace('-# ', ''));
    expect(told).toContain(`${HEARD}\nLet me think.`);
    expect(told).toContain('');
    for (const text of told.filter(Boolean)) expect(text).toMatch(/^-# 🎙 “When is the lighthouse open\?”\n./);
    expect(told.at(-1)).toBe(`${HEARD}\n${ANSWER}`);
    expect(replies.map(({ content }) => content)).toEqual([`${HEARD}\n${ANSWER}`]);
  });

  test('takes a message of its own when the first one of the answer has no room', async () => {
    await begin();
    const room = 2000 - HEARD.length - 1;
    world.model.state.answer = 'a'.repeat(room);
    const fitting = await askWith({ spoken: [recordingOf()] });
    world.model.state.answer = 'a'.repeat(room + 1);
    const full = await askWith({ spoken: [recordingOf()] });

    expect(fitting.replies.map(({ content }) => content)).toEqual([`${HEARD}\n${'a'.repeat(room)}`]);
    expect(full.replies.map(({ content }) => content)).toEqual([HEARD, 'a'.repeat(room + 1)]);
    for (const { allowed_mentions: mentions } of full.replies) expect(mentions).toEqual({ parse: [] });
  });

  test('is cut after 200 characters, on one line, and is nothing that Discord reads as more than words', async () => {
    await begin();
    transcribe.mockResolvedValueOnce(`So.\n\n${'word '.repeat(100)}`);
    const long = await askWith({ spoken: [recordingOf()] });
    transcribe.mockResolvedValueOnce('Is a*b*c the same as ```a_b``` for <@800000000000000003>?');
    const marked = await askWith({ spoken: [recordingOf()] });

    const [line = ''] = long.replies[0]?.content.split('\n') ?? [];
    expect(line).toMatch(/^-# 🎙 “So\. word .*…”$/);
    expect(line.length).toBeLessThanOrEqual(200);
    expect(line.length).toBeGreaterThan(190);
    // The model is given all of it.
    expect(world.model.prompts[0]?.match(/\bword\b/g)).toHaveLength(100);
    expect(marked.replies[0]?.content).toBe(
      `-# 🎙 “Is a\\*b\\*c the same as \\\`\\\`\\\`a\\_b\\\`\\\`\\\` for \\<@800000000000000003\\>?”\n${ANSWER}`,
    );
  });

  test('needs no message when a reaction says it all', async () => {
    await begin();
    const lucy = await makeLucy();
    world.model.state.answer = '[react 👍]';

    const asked = await speak({ channelId: lucy });

    expect(texts(lucy)).toEqual([]);
    expect(world.reactions(asked)).toEqual(['👍']);
  });
});

describe('a voice message that is not heard', () => {
  /** What is said in place of an answer, without the model being asked. */
  const refusal = async (file: Partial<FakeFile> = {}, options: PostOptions = {}): Promise<string> => {
    const lucy = await makeLucy();
    await speak({ channelId: lucy, ...options }, file);
    const said = world.shown(lucy);
    expect(said).toHaveLength(1);
    expect(said[0]?.buttons).toEqual([]);
    expect(world.model.requests).toEqual([]);
    return said[0]?.content ?? '';
  };

  test('says so when the bot does not listen to any', async () => {
    await begin({ transcribe: undefined });

    expect(await refusal()).toBe('I cannot listen to voice messages here. Write it to me instead.');
  });

  test('says so to the owner with a Malachite agent, who gets nothing of it', async () => {
    const agent = fakeAgent();
    await begin({ transcribe: undefined, replyAgent: agent.options });

    expect(await refusal({}, { author: OWNER })).toContain('Write it to me instead.');
    expect(agent.runs()).toEqual([]);
  });

  test('names the permission that is missing, and fetches nothing', async () => {
    const files = vi.fn<typeof fetch>();
    await begin({ fetch: files });
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', withheld: ['files'] });

    expect(await refusal()).toContain('takes the permission "Files"');
    expect(files).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  test('says that it is too long, without paying for it', async () => {
    await begin();

    expect(await refusal({ seconds: 601 })).toContain('too long for me');
    expect(transcribe).not.toHaveBeenCalled();
  });

  test('says that there were no words in it', async () => {
    await begin();
    transcribe.mockResolvedValueOnce(' \n');

    expect(await refusal()).toContain('could not make out any words');
  });

  test('is not listened to when the questions of the day are used up', async () => {
    const files = vi.fn<typeof fetch>();
    await begin({ fetch: files });
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', dailyQuestions: 1 });
    await world.post('hello', { mention: true });
    const lucy = await makeLucy();

    await speak({ channelId: lucy });

    expect(texts(lucy)).toEqual([expect.stringContaining('used up for today')]);
    expect(files).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    expect(world.model.requests).toHaveLength(1);
  });

  test('has those after it not listened to either', async () => {
    await begin();
    transcribe.mockResolvedValueOnce('');

    const { replies } = await askWith({ spoken: [recordingOf(), 'and', recordingOf()] });

    expect(replies[0]?.content).toContain('could not make out any words');
    expect(transcribe).toHaveBeenCalledOnce();
  });

  test('tells a member to write instead when the model for it fails, and can be tried again', async () => {
    await begin();
    quiet();
    const lucy = await makeLucy();
    transcribe.mockRejectedValueOnce(new GatewayError('key sk-123 is over its limit', 429));

    await speak({ channelId: lucy });

    expect(texts(lucy)).toEqual([
      'I could not listen to your voice message. Try again in a moment, or write it to me instead.',
    ]);
    expect(world.model.requests).toEqual([]);

    await world.as(ALICE, { channelId: lucy }).press('Try again');
    expect(texts(lucy)).toEqual([`${HEARD}\n${ANSWER}`]);
  });

  test.each(['gateway', 'agent'] as const)(
    'tells the owner to look at the model that listens, not at the one that answers (REPLY_MODE=%s)',
    async (mode) => {
      const agent = fakeAgent();
      await begin({ replyAgent: mode === 'agent' ? agent.options : undefined });
      quiet();
      const lucy = await makeLucy();
      transcribe.mockRejectedValueOnce(new GatewayError('no such model', 404));

      await speak({ channelId: lucy, author: OWNER });

      const [said = ''] = texts(lucy);
      expect(said).toMatch(/^I could not listen to your voice message\. .*\bTRANSCRIBE_MODEL_ID\b/);
      expect(said).not.toMatch(/\bMODEL_ID\b/);
      expect(world.model.requests).toEqual([]);
      expect(agent.runs()).toEqual([]);
    },
  );
});

describe('while the bot listens', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  });

  /** Lets the time pass until a status is shown, and then the button under it. */
  const stopButton = async (channelId: string): Promise<ShownMessage> => {
    for (const ms of [700, 1_100]) {
      await vi.advanceTimersByTimeAsync(ms);
      for (let i = 0; i < 30; i++) await new Promise<void>((done: () => void): void => void setImmediate(done));
    }
    const message = world.shown(channelId).find(({ buttons }) => buttons.some(({ label }) => label === 'Stop'));
    return message ?? expect.fail('There is no Stop button.');
  };

  test.each(['gateway', 'agent'] as const)('it can be stopped, and nobody is asked then (REPLY_MODE=%s)', async (mode) => {
    const agent = fakeAgent();
    await begin({ replyAgent: mode === 'agent' ? agent.options : undefined });
    const lucy = await makeLucy();
    const { reached, release } = holdHearing();
    const spoken = speak({ channelId: lucy, author: OWNER });
    await reached;
    expect((await stopButton(lucy)).content).toBe('-# listening');

    await world.as(OWNER, { channelId: lucy }).press('Stop');
    await spoken;

    expect(texts(lucy)).toEqual(['-# Stopped.']);
    expect(world.shown(lucy)[0]?.buttons).toEqual([]);
    release(WORDS);
    expect(world.model.requests).toEqual([]);
    expect(agent.runs()).toEqual([]);
  });

  test.each(['gateway', 'agent'] as const)('and is itself stopped, it says no more than that (REPLY_MODE=%s)', async (mode) => {
    const agent = fakeAgent();
    await begin({ replyAgent: mode === 'agent' ? agent.options : undefined });
    const lucy = await makeLucy();
    const { reached } = holdHearing();
    const spoken = speak({ channelId: lucy, author: OWNER });
    await reached;

    await world.restart();
    await spoken;

    // The agent never got it, so it does not go on with it either.
    expect(texts(lucy)).toEqual(['-# Stopped.']);
    expect(agent.runs()).toEqual([]);
  });

  test('a stop is an answer and no failure, whoever asks for it', async () => {
    await begin();
    const stop = new AbortController();
    const { reached } = holdHearing();
    const asked = askWith({ spoken: [recordingOf()], signal: stop.signal });
    await reached;

    stop.abort();

    expect((await asked).replies.map(({ content }) => content)).toEqual(['-# Stopped.']);
    expect(world.model.requests).toEqual([]);
  });

  test('for the agent, the status is silent and goes, and the answer is a new message that notifies', async () => {
    await begin({ replyAgent: fakeAgent().options });
    const lucy = await makeLucy();
    const { reached, release } = holdHearing();
    const spoken = speak({ channelId: lucy, author: OWNER });
    await reached;
    const status = await stopButton(lucy);
    expect(status.flags & MessageFlags.SuppressNotifications).not.toBe(0);

    release(WORDS);
    await spoken;

    const [answer, ...more] = world.shown(lucy);
    expect(more).toEqual([]);
    expect(answer?.id).not.toBe(status.id);
    expect(answer?.content).toBe(`${HEARD}\nFixed it.`);
    expect(world.bot.restCalls(Routes.createMessage).at(-1)?.body).toMatchObject({
      allowed_mentions: { replied_user: true },
    });
  });

  test('someone who loses their access is answered nothing, and the model is not asked', async () => {
    await begin();
    const lucy = await makeLucy();
    const { reached, release } = holdHearing();
    const spoken = speak({ channelId: lucy });
    await reached;

    await world.services.access.remove(OWNER.id, { kind: 'user', id: ALICE.id });
    release(WORDS);
    await spoken;

    expect(texts(lucy)).toEqual([]);
    expect(world.model.requests).toEqual([]);
  });
});
