import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { GENERAL, id, memoryStore, message } from './helpers';

describe('message store', () => {
  test('returns a stored message exactly, with a snowflake beyond the safe integer range', async () => {
    const { store } = await memoryStore();
    const original = message(7, 'Line one\n\n  **two**  <@123> ```js\nx()\n```', {
      attachments: [{ name: 'plan.pdf', url: 'https://cdn.example/plan.pdf' }],
    });
    await store.upsert([original]);

    expect(await store.get(id(7))).toEqual(original);
    expect(await store.recent(GENERAL, 5)).toEqual([original]);
  });

  test('keeps the database across restarts', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'chatbot-'));
    try {
      const path = join(directory, 'nested', 'chat.db');
      const first = await memoryStore(path);
      await first.store.upsert([message(1, 'the launch code is swordfish')]);
      await first.store.close();

      const second = await memoryStore(path);
      expect(await second.find('swordfsh')).toEqual(['the launch code is swordfish']);
      await second.store.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('applies edits to the search index and ignores an older version arriving late', async () => {
    const { store, find } = await memoryStore();
    await store.upsert([message(1, 'we meet at the library')]);
    await store.upsert([message(1, 'we meet at the cafeteria', { editedAt: 5_000 })]);
    await store.upsert([message(1, 'we meet at the library')]);

    expect((await store.get(id(1)))?.content).toBe('we meet at the cafeteria');
    expect(await find('cafeteria')).toEqual(['we meet at the cafeteria']);
    expect(await find('library')).toEqual([]);
  });

  test('forgets deleted messages, also when a stale history page brings them again', async () => {
    const { store, find } = await memoryStore();
    await store.upsert([message(1, 'secret password hunter2'), message(2, 'hello there')]);
    await store.delete([id(1)]);
    await store.upsert([message(1, 'secret password hunter2')]);

    expect(await store.get(id(1))).toBeUndefined();
    expect(await find('password')).toEqual([]);
  });

  test('removes a deleted channel together with its threads', async () => {
    const { store, find } = await memoryStore();
    const thread = '900000000000000099';
    await store.saveChannel({ id: thread, guildId: '900000000000000001', threadParentId: GENERAL, privateThread: false });
    await store.upsert([message(1, 'penguin in the channel'), message(2, 'penguin in the thread', { channelId: thread })]);
    await store.deleteChannel(GENERAL);

    expect(await find('penguin', [GENERAL, thread])).toEqual([]);
    expect(await store.channelsIn('900000000000000001')).toEqual([]);
  });
});
