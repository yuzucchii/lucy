import { beforeEach, describe, expect, test } from 'vitest';
import type { SearchHit } from '../src/search/messageSearch';
import { GENERAL, GUILD, id, type MemoryStore, memoryStore, message, STAFF } from './helpers';

const DEPLOY = 'The deployment schedule moved: we ship the new dashboard on Friday at 5pm.';
const PIZZA = 'Who wants pineapple on the pizza tonight?';

describe('fuzzy search', () => {
  let db: MemoryStore;

  beforeEach(async () => {
    db = await memoryStore();
    await db.store.upsert([
      message(1, DEPLOY, { authorName: 'Bob' }),
      message(2, PIZZA, { authorName: 'Carol' }),
      message(3, 'Friday is fine for the offsite.'),
      message(4, 'I refactored the parser yesterday, the tests are green.'),
      ...Array.from({ length: 50 }, (_: unknown, i: number) => message(100 + i, `routine status update number ${i}`)),
    ]);
  });

  test.each([
    ['swapped letters', 'deplyoment scheduel'],
    ['missing letters', 'deploymnt schedle'],
    ['extra and wrong letters', 'deploymentt shcedule'],
    ['two typos in a long word', 'dshboad'],
    ['the start of a word', 'deploy dash'],
    ['a question around the words', 'can you find the message where someone talked about the deployment?'],
    ['other case and accents', 'DÉPLOYMENT'],
  ])('finds the message despite %s', async (_: string, query: string) => {
    expect((await db.find(query))[0]).toBe(DEPLOY);
  });

  test('corrects one typo in a short word', async () => {
    expect((await db.find('piza'))[0]).toBe(PIZZA);
    expect((await db.find('pzza'))[0]).toBe(PIZZA);
    expect((await db.find('pizaz'))[0]).toBe(PIZZA);
  });

  test('uses the author name', async () => {
    await db.store.upsert([message(5, 'pizza is overrated', { authorName: 'Dave' })]);
    expect((await db.find('what did carol say about pizza'))[0]).toBe(PIZZA);
  });

  test('prefers a quoted phrase over scattered words', async () => {
    await db.store.upsert([message(6, 'ship it on monday, not friday'), message(7, 'we ship on friday')]);
    expect((await db.find('who wrote "we ship on friday"?'))[0]).toBe('we ship on friday');
  });

  test('ranks questions to the bot below the message they ask about', async () => {
    await db.store.upsert([message(8, '@bot where is the pineapple pizza message', { botExchange: true })]);
    expect((await db.find('pineapple pizza'))[0]).toBe(PIZZA);
  });

  test('finds an old message behind thousands of newer ones holding the same common words', async () => {
    await db.store.upsert([message(9, 'the server migration is blocked by the firewall')]);
    await db.store.upsert(
      Array.from({ length: 2_000 }, (_: unknown, i: number) => message(1_000 + i, `server ping ${i}, migration later`)),
    );
    expect((await db.find('server migration firewal'))[0]).toBe('the server migration is blocked by the firewall');
    expect((await db.find('migration blocked'))[0]).toBe('the server migration is blocked by the firewall');
  });

  test('finds words in text without spaces', async () => {
    await db.store.upsert([message(10, '明日の会議は午後三時からです')]);
    expect(await db.find('会議')).toEqual(['明日の会議は午後三時からです']);
  });

  test('returns nothing for words nobody wrote, and survives query syntax', async () => {
    expect(await db.find('xylophone')).toEqual([]);
    expect(await db.find('"unbalanced AND OR NOT ( * : ^ -')).toEqual([]);
    expect(await db.find('')).toEqual([]);
  });

  test('finds attachments by file name and embeds by their text', async () => {
    await db.store.upsert([
      message(11, '', { attachments: [{ name: 'budget-2027.xlsx', url: 'https://cdn.example/b' }] }),
      message(12, '', { extraText: 'Release notes for version nine' }),
    ]);
    const first = async (query: string): Promise<SearchHit | undefined> =>
      (await db.search.search({ guildId: GUILD, channelIds: [GENERAL], query, limit: 5 }))[0];
    expect((await first('budget'))?.message.id).toBe(id(11));
    expect((await first('relese notes'))?.message.id).toBe(id(12));
  });

  describe('scoping', () => {
    beforeEach(async () => {
      await db.store.upsert([
        message(20, 'salary review for the deployment team', { channelId: STAFF }),
        message(21, 'deployment in another server', { guildId: '900000000000000002', channelId: GENERAL }),
      ]);
    });

    test('never returns channels that are not listed, or other servers', async () => {
      const found = await db.find('deployment salary', [GENERAL]);
      expect(found).toContain(DEPLOY);
      expect(found).not.toContain('salary review for the deployment team');
      expect(found).not.toContain('deployment in another server');
      expect(await db.find('deployment', [])).toEqual([]);
    });

    test('returns a listed private channel', async () => {
      expect(await db.find('salary', [GENERAL, STAFF])).toEqual(['salary review for the deployment team']);
    });

    test('leaves out excluded messages', async () => {
      const hits = await db.search.search({
        guildId: GUILD,
        channelIds: [GENERAL],
        query: 'pineapple',
        limit: 5,
        excludeIds: [id(2)],
      });
      expect(hits).toEqual([]);
    });
  });
});
