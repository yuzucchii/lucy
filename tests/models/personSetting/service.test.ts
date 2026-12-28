import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { PersonSetting } from '../../../src/models/personSetting/domain';
import { PersonSettingValidationError } from '../../../src/models/personSetting/errors';
import {
  getPersonSetting,
  getPersonSettingCount,
  removePersonSetting,
  savePersonSetting,
} from '../../../src/models/personSetting/service';
import { makePersonSetting } from '../../factories/personSetting';

const ALICE = makePersonSetting();

describe('personSetting service', () => {
  let database: Database;

  const save = (overrides: Partial<PersonSetting> = {}): Promise<PersonSetting> =>
    database.run((db: Prisma.TransactionClient) => savePersonSetting(db, makePersonSetting(overrides)));
  const get = (userId: string): Promise<PersonSetting | undefined> =>
    database.run((db: Prisma.TransactionClient) => getPersonSetting(db, { userId }));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await save();
  });
  afterEach(() => database.close());

  test('savePersonSetting inserts or replaces and refuses bad input', async () => {
    const changed = await save({ timeZone: 'America/New_York' });
    expect(changed.timeZone).toBe('America/New_York');
    for (const bad of [{ userId: 'alice' }, { timeZone: '' }, { timeZone: 'Berlin time' }]) {
      await expect(save(bad)).rejects.toThrow(PersonSettingValidationError);
    }
    expect(await get(ALICE.userId)).toEqual(changed);
  });

  test('getPersonSetting returns the settings or nothing', async () => {
    expect(await get(ALICE.userId)).toEqual(ALICE);
    expect(await get('800000000000000002')).toBeUndefined();
    await expect(get('')).rejects.toThrow(PersonSettingValidationError);
  });

  test('removePersonSetting says whether there was something', async () => {
    const remove = (userId: string): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => removePersonSetting(db, { userId }));
    expect(await remove(ALICE.userId)).toBe(true);
    expect(await remove(ALICE.userId)).toBe(false);
    await expect(remove('x')).rejects.toThrow(PersonSettingValidationError);
  });

  test('getPersonSettingCount counts the people', async () => {
    expect(await database.run(getPersonSettingCount)).toBe(1);
  });
});
