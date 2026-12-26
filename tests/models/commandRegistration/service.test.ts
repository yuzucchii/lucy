import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { SaveCommandRegistrationInput } from '../../../src/models/commandRegistration/dto';
import { CommandRegistrationValidationError } from '../../../src/models/commandRegistration/errors';
import {
  getCommandRegistration,
  getCommandRegistrationCount,
  saveCommandRegistration,
} from '../../../src/models/commandRegistration/service';
import { makeCommandRegistration } from '../../factories/commandRegistration';

const HERE = makeCommandRegistration();
const WHERE = { guildId: HERE.guildId };

describe('commandRegistration service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveCommandRegistration(db, HERE));
  });
  afterEach(() => database.close());

  test('saveCommandRegistration refuses what is not a server, a digest or a time', async () => {
    const bad: SaveCommandRegistrationInput[] = [
      { ...HERE, guildId: 'here' },
      { ...HERE, digest: 'abc' },
      { ...HERE, joinedAt: Number.NaN },
    ];
    for (const input of bad) {
      await expect(database.run((db: Prisma.TransactionClient) => saveCommandRegistration(db, input))).rejects.toThrow(
        CommandRegistrationValidationError,
      );
    }
    expect(await database.run((db: Prisma.TransactionClient) => getCommandRegistration(db, WHERE))).toEqual(HERE);
  });

  test('getCommandRegistration says what a server was given, or nothing', async () => {
    const find = (guildId: string) =>
      database.run((db: Prisma.TransactionClient) => getCommandRegistration(db, { guildId }));
    expect(await find(HERE.guildId)).toEqual(HERE);
    expect(await find('1')).toBeUndefined();
    await expect(find('')).rejects.toThrow(CommandRegistrationValidationError);
  });

  test('getCommandRegistrationCount counts them', async () => {
    expect(await database.run(getCommandRegistrationCount)).toBe(1);
  });
});
