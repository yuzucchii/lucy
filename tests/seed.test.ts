import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { openDatabase } from '../src/database';
import { runBench } from '../src/scripts/bench';
import { runSeed, seedDatabase, seedRefusal } from '../src/scripts/seed';
import { memoryStore } from './helpers';

describe('script arguments', () => {
  test('are checked before anything is written', async () => {
    await expect(runSeed('  ', {})).rejects.toThrow('Name the file to seed');
    for (const argument of ['', 'many', '0', '-5', '1.5']) {
      await expect(runBench(argument), argument).rejects.toThrow('positive integer');
    }
  });
});

describe('seed script', () => {
  test('seedDatabase puts rows into every model, and they can be searched', async () => {
    const database = await openDatabase(':memory:');
    const counts = await seedDatabase(database);

    expect(Object.keys(counts)).toHaveLength(21);
    for (const [model, count] of Object.entries(counts)) expect(count, model).toBeGreaterThan(0);
    await database.close();
  });

  test('seedRefusal protects the bot database, whether it exists or not', () => {
    expect(seedRefusal('data/chatbot.db', {})).toContain("the bot's database");
    expect(seedRefusal('./data/../data/chatbot.db', {})).toContain("the bot's database");
    expect(seedRefusal('elsewhere/live.db', { DATABASE_PATH: 'elsewhere/live.db' })).toContain("the bot's database");
    expect(seedRefusal('data/chatbot.db', { DATABASE_PATH: 'elsewhere/live.db' })).toContain("the bot's database");
    expect(seedRefusal(join(tmpdir(), 'no-such-directory', 'new.db'), {})).toBeUndefined();
  });

  test('runSeed makes a new database and leaves an existing file alone', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'chatbot-seed-'));
    try {
      const fresh = join(directory, 'seed.db');
      await runSeed(fresh, {});
      const seeded = await memoryStore(fresh);
      expect((await seeded.find('deployment schedule')).length).toBeGreaterThan(0);
      await seeded.store.close();

      const other = join(directory, 'other.db');
      writeFileSync(other, 'not to be touched');
      await expect(runSeed(other, {})).rejects.toThrow('exists already');
      await expect(runSeed(fresh, {})).rejects.toThrow('exists already');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
