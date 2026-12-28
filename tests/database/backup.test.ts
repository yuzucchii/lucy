import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type * as FileSystem from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { backUp } from '../../src/database/backup';
import { makeOldDatabase, readRows } from '../factories/oldDatabase';

// A disk without hard links, such as one with exFAT.
vi.mock('node:fs', async (importOriginal: <T>() => Promise<T>) => ({
  ...(await importOriginal<typeof FileSystem>()),
  linkSync: (): never => {
    throw Object.assign(new Error('ENOTSUP: operation not supported on socket, link'), { code: 'ENOTSUP' });
  },
}));

test('backUp gives the finished copy its name on a disk without hard links too', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'no-links-'));
  const path = join(folder, 'chatbot.db');
  makeOldDatabase(path, { laterTables: true, rows: "INSERT INTO spawned_agents VALUES ('kid', 1);" });

  const copy = await backUp(path, 0);

  expect(copy).toEqual({ path: join(folder, 'chatbot.v0-backup.db'), further: false });
  expect(readRows(copy.path, 'SELECT name FROM spawned_agents')).toEqual([{ name: 'kid' }]);
  expect(readdirSync(folder).filter((name: string): boolean => name.includes('partial'))).toEqual([]);
});

test('backUp replaces no copy from when the file was named with other capitals, which some disks do not tell apart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'capitals-'));
  const path = join(folder, 'chatbot.db');
  const earlier = join(folder, 'Chatbot.v0-backup.db');
  makeOldDatabase(path, { laterTables: true, rows: "INSERT INTO spawned_agents VALUES ('kid', 1);" });
  writeFileSync(earlier, 'an earlier copy');

  const copy = await backUp(path, 0);

  expect(copy).toEqual({ path: join(folder, 'chatbot.v0-backup-2.db'), further: true });
  expect(readFileSync(earlier, 'utf8')).toBe('an earlier copy');
});
