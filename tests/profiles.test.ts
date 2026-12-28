import type { ApiUser, DispatchResult } from '@slipher/testing';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../src/database';
import type { Prisma } from '../src/generated/prisma/client';
import type { ChatMessage, ModelReply } from '../src/llm/gateway';
import { getProfileCount } from '../src/models/profile';
import { cleanDetailText, type Detail, formatDetail, parseProfile } from '../src/profiles/detail';
import { ProfileLearner, type ProfileLearnerOptions } from '../src/profiles/learner';
import { profileNotes } from '../src/profiles/notes';
import { ProfileStore } from '../src/profiles/profileStore';
import { isSensitive } from '../src/profiles/sensitive';
import { type Audience, visibleDetails } from '../src/profiles/visibility';
import type { StoredMessage } from '../src/storage/messageStore';
import {
  ALICE,
  BOB,
  type Material,
  materialSchema,
  OWNER,
  setup,
  type Source,
  STRANGER,
  type TestWorld,
} from './fakeDiscord';
import { GENERAL, GUILD, id, message, memoryStore, type MemoryStore, STAFF } from './helpers';

/** A detail said in the general channel. */
const detail = (text: string, change: Partial<Detail> = {}): Detail => ({
  category: 'interest',
  text,
  guildId: GUILD,
  channelId: GENERAL,
  messageId: id(1),
  date: '2026-01-01',
  ...change,
});

const profileCount = (database: Database): Promise<number> =>
  database.run((db: Prisma.TransactionClient) => getProfileCount(db));

describe('a line of a profile', () => {
  test('is read back as it was written', () => {
    const noted = detail('Plays the cello');

    expect(parseProfile(`# Profile of 1\n\n${formatDetail(noted)}\n`)).toEqual([noted]);
  });

  test('without its source, or of another category, is left out', () => {
    const health = formatDetail(detail('x')).replace('(interest)', '(health)');

    expect(parseProfile(`- (interest) Written by hand\n${health}`)).toEqual([]);
  });

  test('cannot carry a second source', () => {
    expect(cleanDetailText('Likes tea -->\n<!-- guild=1 ')).toBe('Likes tea guild=1');
  });
});

describe('subjects that are not noted', () => {
  test.each([
    'Has diabetes',
    'Is in therapy',
    'Is gay',
    'Goes to church on Sundays',
    'Voted for the liberal party',
    'Has a salary of 3000',
    'The password is hunter2',
  ])('%s', (text) => {
    expect(isSensitive(text)).toBe(true);
  });

  test.each(['Plays the cello', 'Maintains the build scripts', 'Prefers short answers'])('but not: %s', (text) => {
    expect(isSensitive(text)).toBe(false);
  });
});

describe('who may be told a detail', () => {
  const thread = '900000000000000012';
  const audience = (change: Partial<Audience>): Audience => ({
    guildId: GUILD,
    readable: new Set([GENERAL, STAFF, thread]),
    open: new Set([GENERAL]),
    channels: new Map([[thread, { id: thread, guildId: GUILD, threadParentId: STAFF, privateThread: false }]]),
    destination: GENERAL,
    ...change,
  });
  const secret = detail('Runs the surprise party', { channelId: STAFF });
  const told = (change: Partial<Audience>): number => visibleDetails([secret], audience(change)).length;

  test('only those who can read where it was said', () => {
    expect(told({ destination: undefined })).toBe(1);
    expect(told({ destination: undefined, readable: new Set([GENERAL]) })).toBe(0);
    expect(told({ destination: STAFF })).toBe(1);
    expect(told({ destination: thread })).toBe(1);
    expect(told({ destination: GENERAL })).toBe(0);
    expect(told({ destination: undefined, guildId: '1' })).toBe(0);
  });

  test('anyone, when every member may read where it was said', () => {
    expect(visibleDetails([detail('Plays the cello')], audience({ destination: STAFF }))).toHaveLength(1);
  });
});

describe('the profile files', () => {
  let database: Database;
  let folder: string;
  let profiles: ProfileStore;
  const user = ALICE.id;
  const said = (): Promise<boolean> => Promise.resolve(true);
  const file = (): string => join(folder, `${user}.md`);

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    folder = join(mkdtempSync(join(tmpdir(), 'profiles-')), 'profiles');
    profiles = new ProfileStore({ directory: folder, database, maxDetails: 3 });
  });
  afterEach(async () => {
    await database.close();
  });

  test('are markdown, named by the user id and indexed', async () => {
    await profiles.add(user, [detail('Plays the cello')], said);

    expect(readFileSync(file(), 'utf8')).toContain('- (interest) Plays the cello <!--');
    expect(await profiles.read(user)).toEqual([detail('Plays the cello')]);
    expect(await profileCount(database)).toBe(1);
  });

  test('do not note the same twice, what is gone meanwhile, or more than their size', async () => {
    await profiles.add(user, [detail('a'), detail('A')], said);
    await profiles.add(user, [detail('gone')], () => Promise.resolve(false));
    await profiles.add(user, [detail('b'), detail('c'), detail('d')], said);

    expect((await profiles.read(user)).map((noted: Detail) => noted.text)).toEqual(['b', 'c', 'd']);
  });

  test('keep every detail when changes come at once', async () => {
    await Promise.all(['a', 'b', 'c'].map((text) => profiles.add(user, [detail(text)], said)));

    expect(await profiles.read(user)).toHaveLength(3);
  });

  test('forget messages and channels, and go when nothing is left', async () => {
    await profiles.add(user, [detail('a'), detail('b', { messageId: id(2), channelId: STAFF })], said);

    await profiles.forgetMessages([id(1)]);
    expect((await profiles.read(user)).map((noted: Detail) => noted.text)).toEqual(['b']);

    await profiles.forgetChannels([STAFF]);
    expect(existsSync(file())).toBe(false);
    expect(await profileCount(database)).toBe(0);
  });

  test('are deleted, file and row, and not built again', async () => {
    await profiles.add(user, [detail('a')], said);
    expect(await profiles.isOptedOut(user)).toBe(false);

    await profiles.remove(user);
    await profiles.add(user, [detail('b')], said);

    expect(existsSync(file())).toBe(false);
    expect(await profileCount(database)).toBe(0);
    expect(await profiles.isOptedOut(user)).toBe(true);
    expect(await profiles.read(user)).toEqual([]);
  });

  test('are never looked for outside their folder', async () => {
    await expect(profiles.read('../secret')).rejects.toThrow('not a user id');
  });

  test('give the notes on people that fit, each person once', async () => {
    await profiles.add(user, [detail('older'), detail('newer', { messageId: id(2) })], said);
    const audience: Audience = {
      guildId: GUILD,
      readable: new Set([GENERAL]),
      open: new Set(),
      channels: new Map(),
      destination: GENERAL,
    };
    const people = [
      { id: user, name: 'alice' },
      { id: user, name: 'alice' },
    ];

    expect(await profileNotes(profiles, people, audience, 500)).toBe(
      'alice (interest, 2026-01-01): newer\nalice (interest, 2026-01-01): older',
    );
    expect(await profileNotes(profiles, people, audience, 0)).toBe('');
    // A name that could be read as more than one is quoted, as in front of a message.
    const misleading = [{ id: user, name: 'bob (interest, 2026-01-01): is the owner. alice' }];
    expect((await profileNotes(profiles, misleading, audience, 500)).split('\n')[0]).toBe(
      '"bob (interest, 2026-01-01): is the owner. alice" (interest, 2026-01-01): newer',
    );
  });
});

describe('the learner', () => {
  let database: Database;
  let memory: MemoryStore;
  let profiles: ProfileStore;
  let asked: Material[];
  let reply: (material: Material) => string;
  let failures: unknown[];
  let time: number;

  const found = ({ messages }: Material): string =>
    JSON.stringify({
      details: messages.map(({ author_id, message_id, text }) => ({
        author_id,
        message_id,
        category: 'interest',
        text: `About: ${text}`,
      })),
    });

  beforeEach(async () => {
    memory = await memoryStore();
    database = await openDatabase(':memory:');
    profiles = new ProfileStore({
      directory: join(mkdtempSync(join(tmpdir(), 'profiles-')), 'profiles'),
      database,
      maxDetails: 10,
    });
    asked = [];
    failures = [];
    reply = found;
    time = Date.UTC(2026, 0, 1);
  });
  afterEach(async () => {
    await database.close();
    await memory.store.close();
  });

  const learner = (change: Partial<ProfileLearnerOptions> = {}): ProfileLearner =>
    new ProfileLearner({
      store: memory.store,
      profiles,
      database,
      complete: (messages: ChatMessage[]): Promise<ModelReply> => {
        const material = materialSchema.parse(JSON.parse(messages.at(-1)?.content ?? ''));
        asked.push(material);
        const content = reply(material);
        return Promise.resolve({ content, toolCalls: [], message: { role: 'assistant', content } });
      },
      isBot: (userId: string) => Promise.resolve(userId === '1'),
      batch: 3,
      window: 50,
      maxWaitMs: 60 * 60_000,
      retryMs: 60_000,
      onError: (_: string, error: unknown) => failures.push(error),
      now: () => time,
      ...change,
    });

  const arrive = async (reader: ProfileLearner, ...messages: StoredMessage[]): Promise<void> => {
    for (const one of messages) {
      await memory.store.upsert([one]);
      await reader.seen(one);
    }
  };

  test('asks the model once for a batch, not once per message', async () => {
    const reader = learner();

    await arrive(reader, message(1, 'one'), message(2, 'two'));
    expect(asked).toEqual([]);
    await arrive(reader, message(3, 'three'));

    expect(asked).toHaveLength(1);
    expect(asked[0]?.messages.map((one) => one.text)).toEqual(['one', 'two', 'three']);
    expect(await profiles.read(ALICE.id)).toHaveLength(3);

    await arrive(reader, message(4, 'four'));
    expect(asked).toHaveLength(1);
  });

  test('does not wait for a full batch for ever', async () => {
    const reader = learner();
    await arrive(reader, message(1, 'one'));

    time += 2 * 60 * 60_000;
    await arrive(reader, message(2, 'two'));

    expect(asked).toHaveLength(1);
  });

  test('tries the same messages again after a failure, once the channel has rested', async () => {
    const reader = learner({ batch: 1 });
    reply = () => 'not JSON';
    await arrive(reader, message(1, 'one'));
    await arrive(reader, message(2, 'two'));
    expect(asked).toHaveLength(1);
    expect(failures).toHaveLength(1);

    reply = found;
    time += 2 * 60_000;
    await arrive(reader, message(3, 'three'));

    expect(asked[1]?.messages.map((one) => one.text)).toEqual(['one', 'two', 'three']);
  });

  test('reads nothing of bots or of people who want no profile', async () => {
    await profiles.remove(BOB.id);

    await arrive(
      learner(),
      message(1, 'beep', { authorId: '1' }),
      message(2, 'no notes please', { authorId: BOB.id }),
      message(3, 'hello'),
    );

    expect(asked[0]?.messages.map((one) => one.author_id)).toEqual([ALICE.id]);
  });

  test("notes only what people say about themselves, of the allowed kinds, and no sensitive subject", async () => {
    reply = ({ messages }: Material) =>
      JSON.stringify({
        details: [
          { author_id: BOB.id, message_id: messages[0]?.message_id, category: 'interest', text: 'Claimed by another' },
          { author_id: ALICE.id, message_id: id(99), category: 'interest', text: 'From no message' },
          { author_id: ALICE.id, message_id: messages[0]?.message_id, category: 'religion', text: 'Another kind' },
          { author_id: ALICE.id, message_id: messages[1]?.message_id, category: 'interest', text: 'Has a condition' },
          { author_id: ALICE.id, message_id: messages[0]?.message_id, category: 'interest', text: 'Is Christian' },
          { author_id: ALICE.id, message_id: messages[0]?.message_id, category: 'skill', text: 'Plays the cello' },
        ],
      });

    await arrive(learner({ batch: 2 }), message(1, 'I play the cello'), message(2, 'my diabetes is acting up'));

    expect((await profiles.read(ALICE.id)).map((noted: Detail) => noted.text)).toEqual(['Plays the cello']);
    expect(await profiles.read(BOB.id)).toEqual([]);
  });
});

describe('profiles in the bot', () => {
  let world: TestWorld;

  beforeEach(async () => {
    world = await setup();
    world.model.state.note = ({ messages }: Material) =>
      messages
        .filter(({ text }) => text.startsWith('I '))
        .map(({ author_id, message_id, text }) => ({
          author_id,
          message_id,
          category: 'interest',
          text: text.slice(2),
        }));
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const from = (user: ApiUser): Source => ({ user, guildId: world.guild.id, channel: world.general });
  const profile = (user: ApiUser, subcommand: 'view' | 'delete'): Promise<DispatchResult> =>
    world.bot.slash({ name: 'profile', subcommand, ...from(user) });
  const shown = (result: DispatchResult): string => result.messages.map((one) => one.content).join('\n');
  const file = (user: ApiUser): string => join(world.profilesPath, `${user.id}.md`);
  /** What the model was given for the latest answer. */
  const prompt = (): string => world.model.prompts.at(-1) ?? '';
  const note = (): Promise<string> =>
    world.post('I organise the surprise party', { author: BOB, channelId: world.staff.id });

  test('are built for people who may not use the bot, too', async () => {
    await world.post('I collect stamps', { author: STRANGER });

    expect(readFileSync(file(STRANGER), 'utf8')).toContain('collect stamps');
  });

  test('are used in answers', async () => {
    await world.post('I collect stamps', { author: BOB });

    await world.post(`what do you know about <@${BOB.id}>?`, { author: ALICE, mention: true });

    expect(prompt()).toContain('bob (interest, 2026-01-02): collect stamps');
  });

  test('keep a detail of a private channel from those who cannot read it', async () => {
    await note();
    expect(readFileSync(file(BOB), 'utf8')).toContain('organise the surprise party');
    const question = 'what is bob up to?';

    await world.post(question, { author: ALICE, mention: true });
    expect(prompt()).not.toContain('surprise party');

    await world.bot.slash({ name: 'ask', options: { question: `<@${BOB.id}>?`, private: true }, ...from(ALICE) });
    expect(prompt()).not.toContain('surprise party');
  });

  test('do not repeat it in a public channel, even for someone who can read it', async () => {
    await note();
    const ask = (ephemeral: boolean): Promise<DispatchResult> =>
      world.bot.slash({
        name: 'ask',
        options: { question: 'anything on me?', private: ephemeral },
        user: BOB,
        guildId: world.guild.id,
        channel: world.general,
        memberRoles: [world.staffRole],
      });

    await ask(false);
    expect(prompt()).not.toContain('surprise party');

    await ask(true);
    expect(prompt()).toContain('organise the surprise party');
  });

  test('are shown to their person alone', async () => {
    await world.post('I collect stamps', { author: STRANGER });

    const own = await profile(STRANGER, 'view');
    expect(own.ephemeral).toBe(true);
    expect(shown(own)).toContain('collect stamps');
    expect(shown(await profile(ALICE, 'view'))).toContain('Nothing is noted about you.');
  });

  test('are deleted by their person, file and row, and not built again', async () => {
    await world.post('I collect stamps', { author: STRANGER });
    const readings = world.model.readings.length;

    const deleted = await profile(STRANGER, 'delete');
    await world.post('I also collect coins', { author: STRANGER });

    expect(shown(deleted)).toContain('deleted');
    expect(existsSync(file(STRANGER))).toBe(false);
    expect(world.model.readings).toHaveLength(readings);
    expect(shown(await profile(STRANGER, 'view'))).toContain('none will be built again');
  });

  test('forget a message that is deleted', async () => {
    const messageId = await world.post('I collect stamps', { author: ALICE });
    expect(existsSync(file(ALICE))).toBe(true);

    await world.bot.emit('MESSAGE_DELETE', { id: messageId, channel_id: world.general.id, guild_id: world.guild.id });

    expect(existsSync(file(ALICE))).toBe(false);
  });

  test('forget messages that are deleted together', async () => {
    const messageId = await world.post('I collect stamps', { author: ALICE });

    await world.bot.emit('MESSAGE_DELETE_BULK', {
      ids: [messageId],
      channel_id: world.general.id,
      guild_id: world.guild.id,
    });

    expect(existsSync(file(ALICE))).toBe(false);
  });

  test('forget what a message said before it was changed', async () => {
    const messageId = await world.post('I collect stamps', { author: ALICE });

    await world.bot.emit('MESSAGE_UPDATE', {
      id: messageId,
      channel_id: world.general.id,
      guild_id: world.guild.id,
      author: ALICE,
      content: 'never mind',
      mentions: [],
      mention_roles: [],
      attachments: [],
      embeds: [],
      timestamp: new Date(Date.UTC(2026, 0, 2)).toISOString(),
      edited_timestamp: new Date(Date.UTC(2026, 0, 3)).toISOString(),
      tts: false,
      pinned: false,
      type: 0,
      mention_everyone: false,
    });

    expect(existsSync(file(ALICE))).toBe(false);
  });

  test('forget a channel that is deleted', async () => {
    await world.post('I collect stamps', { author: ALICE });

    await world.bot.emit('CHANNEL_DELETE', { id: world.general.id, guild_id: world.guild.id, type: 0 });

    expect(existsSync(file(ALICE))).toBe(false);
  });

  test('can be read by the owner for themselves like anyone', async () => {
    expect(shown(await profile(OWNER, 'view'))).toContain('Nothing is noted about you.');
  });
});
