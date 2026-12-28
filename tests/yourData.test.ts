import type { ApiUser, DispatchResult } from '@slipher/testing';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Actor, UsageLog } from '../src/access';
import { type Database, openDatabase } from '../src/database';
import { rememberChannel } from '../src/discord/channels';
import type { Prisma } from '../src/generated/prisma/client';
import { countQuestion } from '../src/models/usageDay';
import type { SearchHit } from '../src/search/messageSearch';
import type { StoredMessage } from '../src/storage/messageStore';
import { ALICE, BOB, OWNER, setup, type SetupOptions, STRANGER, type TestWorld } from './fakeDiscord';
import { id, message } from './helpers';

const NOON = Date.UTC(2026, 5, 1, 12);
const DAY = 24 * 60 * 60_000;
/** When the day of {@link NOON} began and ends, as Discord is told a time. */
const TODAY = (NOON - DAY / 2) / 1000;
const MIDNIGHT = (NOON + DAY / 2) / 1000;
/** A server besides the one of the test world. */
const ELSEWHERE = '900000000000000077';

const EVERYTHING = { what: 'everything' };
const COUNT_STAYS = `- What I have counted for you today, because a daily limit would start over otherwise. To delete that too, run this again after <t:${MIDNIGHT}:f>.`;
const REST = [
  "- What belongs to the owner and the server: an entry in the access list, the record of what was done on the owner's computer, and the server's notes.",
  "- Copies that were made of this before, such as the owner's backups. Only the owner can delete those.",
  '- What others and I wrote, also where it quotes you.',
  '',
  'Nothing is noted about you any more. I do keep what you write from now on, and older messages of yours that I had not read yet, because I could not follow a conversation without them.',
];
const GO_ON = 'What is deleted stays deleted. Run `/profile delete what:everything` again, and I go on with the rest.';
const NOTHING_NOTED = 'Nothing is noted about you.';

describe('what somebody has the bot keep', () => {
  let world: TestWorld;
  let now: number;

  /** Starts the bot. It has read the general channel: what was said in one it has not read is shown to nobody. */
  const start = async (options: SetupOptions = {}): Promise<void> => {
    world = await setup({ now: () => now, ...options });
    await rememberChannel(world.client, world.services.store, world.guild.id, world.general.id);
  };

  beforeEach(async () => {
    now = NOON;
    await start();
    world.model.state.answer = 'Hello.';
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await world.close();
  });

  const view = (user: ApiUser): Promise<DispatchResult> => world.as(user).run('profile view');
  const deleteAll = (user: ApiUser): Promise<DispatchResult> => world.as(user).run('profile delete', EVERYTHING);
  const actor = ({ id: userId }: ApiUser): Actor => ({ id: userId, roleIds: [] });

  /** Notes something about a person that they said in the general channel. */
  const note = (user: ApiUser, text: string): Promise<void> =>
    world.services.profiles.add(
      user.id,
      [{ category: 'interest', text, guildId: world.guild.id, channelId: world.general.id, messageId: id(1), date: '2026-05-01' }],
      () => Promise.resolve(true),
    );
  const remind = (user: ApiUser): Promise<unknown> =>
    world.services.reminders.set({
      userId: user.id,
      guildId: world.guild.id,
      channelId: world.general.id,
      messageId: null,
      when: 'tomorrow 9:00',
      text: 'water the plants',
      repeat: 'none',
      private: false,
    });
  /** Stores messages of a person, the first with the number `from`. */
  const write = (user: ApiUser, from: number, count: number, content: string, guildId = world.guild.id): Promise<void> =>
    world.services.store.upsert(
      Array.from({ length: count }, (_: unknown, i: number): StoredMessage =>
        message(from + i, content, {
          guildId,
          channelId: guildId === ELSEWHERE ? '900000000000000078' : world.general.id,
          authorId: user.id,
          authorName: user.username,
        }),
      ),
    );
  /** Who wrote the messages that a search in the general channel finds. */
  const authorsOf = async (query: string): Promise<string[]> => {
    const { search } = world.services;
    const hits = await search.search({ guildId: world.guild.id, channelIds: [world.general.id], query, limit: 50 });
    return [...new Set(hits.map((hit: SearchHit): string => hit.message.authorId))];
  };
  /** Works on the database of the bot beside it. */
  const beside = async <T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
    const database: Database = await openDatabase(world.databasePath);
    try {
      return await database.run(work);
    } finally {
      await database.close();
    }
  };

  /**
   * Gives somebody some of everything: 2 questions yesterday, 1 today, and 302 messages in two servers, the first of
   * which has the number `from`.
   */
  const giveEverything = async (user: ApiUser, from = 1_000): Promise<void> => {
    await note(user, 'plays the cello');
    await remind(user);
    await remind(user);
    await world.services.people.setTimeZone(user.id, 'Tokyo');
    await beside(async (db: Prisma.TransactionClient): Promise<void> => {
      for (const day of ['2026-05-31', '2026-05-31', '2026-06-01']) {
        await countQuestion(db, { userId: user.id, day, limit: null });
      }
    });
    await write(user, from, 300, 'the lighthouse is mine');
    await write(user, from + 300, 2, 'the lighthouse elsewhere', ELSEWHERE);
  };

  describe('/profile view', () => {
    test('names each thing there is, for the person alone', async () => {
      await giveEverything(ALICE);

      const answer = await view(ALICE);

      expect(answer.ephemeral).toBe(true);
      expect(answer.content?.split('\n')).toEqual([
        'What is noted about you:',
        `- (interest) plays the cello (<#${world.general.id}>, 2026-05-01)`,
        '',
        'What else I keep about you:',
        '- Your time zone: Asia/Tokyo.',
        '- 2 open reminders. `/remind list` shows them.',
        `- 3 questions you asked me, counted since <t:${TODAY - DAY / 1000}:D>, and how much was read and written to answer them.`,
        '- What you wrote: 300 messages from this server and 2 messages from other servers. Whoever may use me and can read a channel can find what is written in it.',
        '',
        'To delete the notes and have nothing noted from now on: `/profile delete`',
        'To delete the rest as well, for good: `/profile delete what:everything`',
      ]);
    });

    test('leaves out what there is not', async () => {
      await giveEverything(BOB);
      expect((await view(ALICE)).content).toBe(NOTHING_NOTED);

      await write(ALICE, 3_000, 1, 'hello');
      expect((await view(ALICE)).content?.split('\n')).toEqual([
        NOTHING_NOTED,
        '',
        'What else I keep about you:',
        '- What you wrote: 1 message from this server. Whoever may use me and can read a channel can find what is written in it.',
        '',
        'To delete the rest as well, for good: `/profile delete what:everything`',
      ]);
    });

    test('is open to who may not use the bot, and names them no command that would not answer them', async () => {
      await giveEverything(STRANGER);

      const { content, ephemeral } = await view(STRANGER);

      expect(ephemeral).toBe(true);
      expect(content).toContain('- 2 open reminders.\n');
      expect(content).not.toContain('/remind');
      expect(content).toContain('300 messages from this server');
    });
  });

  describe('/profile delete', () => {
    test('deletes the notes alone unless everything is chosen', async () => {
      await giveEverything(ALICE);

      const answer = await world.as(ALICE).run('profile delete');

      expect(answer.ephemeral).toBe(true);
      expect(answer.content).toBe(
        'Your profile is deleted, and none will be built again. Your messages stay in the history I keep. One that you delete in Discord while I am running goes there too, and `/profile delete what:everything` deletes all of them.',
      );
      expect(existsSync(join(world.profilesPath, `${ALICE.id}.md`))).toBe(false);
      const { content } = await view(ALICE);
      expect(content).toContain('none will be built again');
      for (const kept of ['Asia/Tokyo', '2 open reminders', '3 questions', '300 messages']) expect(content).toContain(kept);
    });

    test('says before anybody chooses that everything cannot be undone', async () => {
      const commands = await world.bot.commandSchemas();
      const text = JSON.stringify(commands.find(({ name }) => name === 'profile'));

      expect(text).toContain('Only the notes, unless you choose everything, which cannot be undone');
      expect(text).toContain('Cannot be undone');
    });

    test('of everything takes all that is theirs in every server and nothing of anybody else', async () => {
      await giveEverything(ALICE);
      await giveEverything(BOB, 5_000);

      const answer = await deleteAll(ALICE);

      expect(answer.ephemeral).toBe(true);
      expect(answer.content?.split('\n')).toEqual([
        'Done. I deleted what I had noted about you, 2 reminders, your time zone, the counts of your questions before today and 302 messages of yours, from every server.',
        '',
        'What stays:',
        COUNT_STAYS,
        ...REST,
      ]);
      const { store, reminders, people, profiles, usage } = world.services;
      expect(await store.tallyOf(ALICE.id, world.guild.id)).toEqual({ here: 0, elsewhere: 0 });
      expect(await reminders.list(ALICE.id)).toEqual([]);
      expect((await people.timeZoneOf(ALICE.id)).own).toBe(false);
      expect(existsSync(join(world.profilesPath, `${ALICE.id}.md`))).toBe(false);
      expect(await profiles.isOptedOut(ALICE.id)).toBe(true);
      expect(await usage.countedFor(ALICE.id)).toEqual({ questions: 1, since: TODAY * 1000 });
      expect(await authorsOf('lighthouse')).toEqual([BOB.id]);
      const { content } = await view(BOB);
      for (const kept of ['plays the cello', 'Asia/Tokyo', '2 open reminders', '3 questions', '300 messages', '2 messages']) {
        expect(content).toContain(kept);
      }
    });

    test('of everything says so when there is nothing', async () => {
      const { content } = await deleteAll(ALICE);

      expect(content?.split('\n')).toEqual(['There was nothing left to delete.', '', 'What stays:', ...REST]);
    });

    test('of everything is open to who may not use the bot, and tells them alone', async () => {
      await giveEverything(STRANGER);

      const answer = await deleteAll(STRANGER);

      expect(answer.ephemeral).toBe(true);
      expect(answer.content).toContain('Done. I deleted what I had noted about you, 2 reminders,');
      expect(await world.services.store.tallyOf(STRANGER.id, world.guild.id)).toEqual({ here: 0, elsewhere: 0 });
      expect(world.sent()).toEqual([]);
    });

    test('has nothing noted from what is written afterwards, and keeps the new messages', async () => {
      world.model.state.note = ({ messages }) =>
        messages.map(({ author_id, message_id, text }) => ({ author_id, message_id, category: 'interest', text }));
      await deleteAll(STRANGER);

      const written = await world.post('I collect stamps', { author: STRANGER });

      expect((await world.services.store.get(written))?.content).toBe('I collect stamps');
      expect(existsSync(join(world.profilesPath, `${STRANGER.id}.md`))).toBe(false);
    });

    test('does not let a daily limit start over, also after a restart, and takes the count once the day is over', async () => {
      await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', dailyQuestions: 1 });
      const ask = async (): Promise<string | undefined> =>
        (await world.as(ALICE).run('ask', { question: 'hi', private: true })).content ?? undefined;
      expect(await ask()).toBe('Hello.');

      await deleteAll(ALICE);
      expect(await ask()).toContain('used up for today');
      await world.restart();
      expect(await ask()).toContain('used up for today');

      now += DAY;
      expect((await deleteAll(ALICE)).content).toContain('Done. I deleted the counts of your questions before today');
      expect(await world.services.usage.countedFor(ALICE.id)).toBeUndefined();
      expect(await ask()).toBe('Hello.');
    });

    test('keeps the messages away after a restart, another read of the history and an edit', async () => {
      const lost = await world.post('the lighthouse of alice', { author: ALICE });
      const kept = await world.post('the lighthouse of bob', { author: BOB });
      await deleteAll(ALICE);

      // The bot asks Discord for the channel anew after a restart, and Discord still has both messages.
      await world.restart();
      await world.as(BOB).run('ask', { question: 'where is the lighthouse?', private: true });
      await world.bot.emit('MESSAGE_UPDATE', {
        ...world.server.message(lost),
        guild_id: world.guild.id,
        content: 'the lighthouse of alice, edited',
        edited_timestamp: new Date(NOON).toISOString(),
      });

      const { store } = world.services;
      expect((await store.getSync(world.general.id))?.reachedStart).toBe(true);
      expect(await store.get(lost)).toBeUndefined();
      expect((await store.get(kept))?.content).toBe('the lighthouse of bob');
      expect(await authorsOf('lighthouse')).toEqual([BOB.id]);
    });

    test('says that it is not finished when it fails in the middle, and goes on with the rest', async () => {
      const failed = vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await write(ALICE, 1_000, 450, 'the lighthouse is mine');
      await write(BOB, 2_000, 1, 'the lighthouse is his');
      // The message is in the third part.
      await beside((db: Prisma.TransactionClient) =>
        db.$executeRawUnsafe(
          `CREATE TRIGGER broken BEFORE DELETE ON messages WHEN old.id = ${id(1_420)} BEGIN SELECT RAISE(ABORT, 'broken'); END`,
        ),
      );

      const { content } = await deleteAll(ALICE);

      expect(content).toBe(`That failed. The bot's log has the details. I am not finished. ${GO_ON}`);
      expect(failed).toHaveBeenCalledOnce();
      const { store } = world.services;
      expect(await store.tallyOf(ALICE.id, world.guild.id)).toEqual({ here: 50, elsewhere: 0 });
      expect(await store.get(id(1_000))).toBeUndefined();
      expect(await store.get(id(1_449))).toBeDefined();

      await beside((db: Prisma.TransactionClient) => db.$executeRawUnsafe('DROP TRIGGER broken'));
      expect((await deleteAll(ALICE)).content).toContain('Done. I deleted 50 messages of yours, from every server.');
      expect(await authorsOf('lighthouse')).toEqual([BOB.id]);
    });

    test('says that it is not finished when the bot ends meanwhile, and goes on once it is back', async () => {
      await write(ALICE, 1_000, 450, 'the lighthouse is mine');
      const { reminders } = world.services;
      let restarted: Promise<void> | undefined;
      vi.spyOn(reminders, 'removeAllOf').mockImplementationOnce((): Promise<number> => {
        restarted = world.restart();
        return Promise.resolve(0);
      });

      const { content } = await deleteAll(ALICE);
      await restarted;

      expect(content).toBe(`I was switched off in the middle of it, so I am not finished. ${GO_ON}`);
      const { here } = await world.services.store.tallyOf(ALICE.id, world.guild.id);
      expect(here).toBeGreaterThan(0);
      expect((await deleteAll(ALICE)).content).toContain(`Done. I deleted ${here} messages of yours, from every server.`);
    });

    test('says from the start what it means when it is never finished', async () => {
      const { store } = world.services;
      const { deleteAllOf } = store;
      let meanwhile: (string | undefined)[] = [];
      vi.spyOn(store, 'deleteAllOf').mockImplementation((authorId: string, signal?: AbortSignal) => {
        meanwhile = world.as(ALICE).sees().map(({ content }) => content);
        return deleteAllOf.call(store, authorId, signal);
      });

      await deleteAll(ALICE);

      expect(meanwhile.at(-1)).toBe(
        `-# Deleting. With many messages this takes a while. If this line is still here in a few minutes, I was cut off and am not finished. ${GO_ON}`,
      );
    });

    test('refuses a choice that Discord does not offer, and deletes nothing', async () => {
      await world.close();
      await start({ validateOptions: false });
      await note(ALICE, 'plays the cello');

      const { content } = await world.as(ALICE).run('profile delete', { what: 'the server' });

      expect(content).toBe('I could not read that command. Please pick it from the list and try again.');
      expect((await view(ALICE)).content).toContain('plays the cello');
    });
  });

  test('is counted from the first day in the time zone of the bot', async () => {
    const database = await openDatabase(':memory:');
    const { access } = world.services;
    // It is the 2nd of June already where this one is.
    const usage = new UsageLog(database, { access, timeZone: 'Pacific/Auckland', now: () => now, onError: vi.fn() });
    expect(await usage.countedFor(ALICE.id)).toBeUndefined();
    expect(await usage.forget(ALICE.id)).toEqual({ days: 0, countedUntil: undefined });

    await usage.begin(actor(ALICE));
    now += DAY;
    await usage.begin(actor(ALICE));
    await usage.begin(actor(BOB));

    const firstDay = Date.UTC(2026, 5, 1, 12);
    expect(await usage.countedFor(ALICE.id)).toEqual({ questions: 2, since: firstDay });
    expect(await usage.forget(ALICE.id)).toEqual({ days: 1, countedUntil: firstDay + 2 * DAY });
    expect(await usage.countedFor(ALICE.id)).toEqual({ questions: 1, since: firstDay + DAY });
    expect(await usage.countedFor(BOB.id)).toEqual({ questions: 1, since: firstDay + DAY });
    await database.close();
  });
});
