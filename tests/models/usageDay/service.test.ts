import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { QuestionCount } from '../../../src/models/usageDay/domain';
import type { CountQuestionInput } from '../../../src/models/usageDay/dto';
import { UsageDayValidationError } from '../../../src/models/usageDay/errors';
import {
  addUsageTokens,
  countQuestion,
  getUsageDayCount,
  getUsageOf,
  getUsageSince,
  getUsageTotalOf,
  removeUsageOf,
} from '../../../src/models/usageDay/service';
import { makeUsageDay } from '../../factories/usageDay';

const { userId, day, promptTokens, completionTokens } = makeUsageDay();

/** Asks 50 times at once, and gives back the answers. */
function fiftyTimes(ask: (n: number) => Promise<QuestionCount>): Promise<QuestionCount[]> {
  return Promise.all(Array.from({ length: 50 }, (_: unknown, n: number) => ask(n)));
}

const counted = (answers: readonly QuestionCount[]): number[] =>
  answers.filter((answer: QuestionCount) => answer.counted).map((answer: QuestionCount) => answer.questions);

describe('usageDay service', () => {
  let database: Database;

  const count = (input: Partial<CountQuestionInput> = {}): Promise<QuestionCount> =>
    database.run((db: Prisma.TransactionClient) => countQuestion(db, { userId, day, limit: 3, ...input }));
  const usage = (): Promise<unknown> =>
    database.run((db: Prisma.TransactionClient) => getUsageOf(db, { userId, day }));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  test('countQuestion counts while there are fewer than the limit, and says how many there are', async () => {
    expect(await count({ limit: 2 })).toEqual({ counted: true, questions: 1 });
    expect(await count({ limit: 2 })).toEqual({ counted: true, questions: 2 });
    expect(await count({ limit: 2 })).toEqual({ counted: false, questions: 2 });
    expect(await count({ limit: null })).toEqual({ counted: true, questions: 3 });
    // A limit that was lowered since.
    expect(await count({ limit: 1 })).toEqual({ counted: false, questions: 3 });
    expect(await count({ day: '2026-01-02', limit: 1 })).toEqual({ counted: true, questions: 1 });
    expect(await count({ userId: '800000000000000002', limit: 0 })).toEqual({ counted: false, questions: 0 });
  });

  test('countQuestion never passes the limit when it is called 50 times at once', async () => {
    const answers = await fiftyTimes(() => count({ limit: 7 }));

    expect(counted(answers)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(await usage()).toMatchObject({ questions: 7 });
  });

  test('countQuestion never passes the limit when two connections call it 50 times at once', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'usage-')), 'bot.db');
    const both = [await openDatabase(path), await openDatabase(path)];
    const answers = await Promise.all(
      both.map((one: Database) =>
        fiftyTimes(() => one.run((db: Prisma.TransactionClient) => countQuestion(db, { userId, day, limit: 7 }))),
      ),
    );
    for (const one of both) await one.close();

    expect(counted(answers.flat()).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  test('countQuestion refuses bad input', async () => {
    for (const bad of [{ limit: -1 }, { limit: 1.5 }, { day: '2026-1-1' }, { day: '2026-02-30' }, { userId: 'alice' }]) {
      await expect(count(bad)).rejects.toThrow(UsageDayValidationError);
    }
  });

  test('addUsageTokens adds to a day, also when the person has none yet', async () => {
    const add = (tokens: number): Promise<void> =>
      database.run((db: Prisma.TransactionClient) =>
        addUsageTokens(db, { userId, day, promptTokens: tokens, completionTokens }),
      );
    await add(promptTokens);
    expect(await usage()).toEqual(makeUsageDay({ questions: 0 }));
    await count();
    await add(1);
    expect(await usage()).toEqual(
      makeUsageDay({ questions: 1, promptTokens: promptTokens + 1, completionTokens: 2 * completionTokens }),
    );
    await expect(add(-1)).rejects.toThrow(UsageDayValidationError);
  });

  test('getUsageOf returns nothing for a day without use', async () => {
    expect(await usage()).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getUsageOf(db, { userId, day: 'today' })),
    ).rejects.toThrow(UsageDayValidationError);
  });

  test('getUsageSince lists everybody from that day on', async () => {
    await count({ day: '2025-12-31' });
    await count();
    await count({ userId: '800000000000000002' });
    expect(await database.run((db: Prisma.TransactionClient) => getUsageSince(db, { day }))).toEqual([
      makeUsageDay({ promptTokens: 0, completionTokens: 0 }),
      makeUsageDay({ userId: '800000000000000002', promptTokens: 0, completionTokens: 0 }),
    ]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getUsageSince(db, { day: '' })),
    ).rejects.toThrow(UsageDayValidationError);
  });

  test('removeUsageOf says how many days it removed', async () => {
    await count();
    await count({ day: '2026-01-02' });
    await count({ userId: '800000000000000002' });
    expect(await database.run((db: Prisma.TransactionClient) => removeUsageOf(db, { userId }))).toBe(2);
    expect(await database.run(getUsageDayCount)).toBe(1);
    await expect(
      database.run((db: Prisma.TransactionClient) => removeUsageOf(db, { userId: 'x' })),
    ).rejects.toThrow(UsageDayValidationError);
  });

  test('removeUsageOf leaves the days from another on, and refuses what is no day', async () => {
    await count();
    await count({ day: '2026-01-02' });
    const remove = (before: string): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => removeUsageOf(db, { userId, before }));
    expect(await remove(day)).toBe(0);
    expect(await remove('2026-01-02')).toBe(1);
    expect(await usage()).toBeUndefined();
    expect(await database.run(getUsageDayCount)).toBe(1);
    await expect(remove('tomorrow')).rejects.toThrow(UsageDayValidationError);
  });

  test('getUsageTotalOf adds up all days of a person, or says that there are none', async () => {
    const total = (person: string): Promise<unknown> =>
      database.run((db: Prisma.TransactionClient) => getUsageTotalOf(db, { userId: person }));
    expect(await total(userId)).toBeUndefined();
    await count({ day: '2026-01-02' });
    await count();
    await count();
    expect(await total(userId)).toEqual({ questions: 3, firstDay: day });
    await expect(total('alice')).rejects.toThrow(UsageDayValidationError);
  });

  test('getUsageDayCount counts the days', async () => {
    expect(await database.run(getUsageDayCount)).toBe(0);
    await count();
    expect(await database.run(getUsageDayCount)).toBe(1);
  });
});
