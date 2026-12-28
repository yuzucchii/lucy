import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readEnvFile, writeEnvFile } from '../src/setup/envFile';

vi.mock(import('node:fs'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, renameSync: vi.fn(original.renameSync) };
});

describe('writing .env', () => {
  let folder: string;

  beforeEach((): void => {
    folder = mkdtempSync(join(tmpdir(), 'chatbot-write-'));
    writeFileSync(join(folder, '.env'), 'OLD=1\n');
  });
  afterEach((): void => rmSync(folder, { recursive: true, force: true }));

  test('leaves no draft with the keys behind when the new file cannot take the place of the old one', () => {
    vi.mocked(renameSync).mockImplementationOnce((): never => {
      throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    });

    expect(() => writeEnvFile(readEnvFile(folder), 'NEW=1\n')).toThrow('EPERM');
    expect(readdirSync(folder)).toEqual(['.env']);
    expect(readFileSync(join(folder, '.env'), 'utf8')).toBe('OLD=1\n');
  });
});
