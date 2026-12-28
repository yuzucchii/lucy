import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../src/database';
import type { Prisma } from '../src/generated/prisma/client';
import { addReminder, getReminderCount, getRemindersOf } from '../src/models/reminder';
import { createReminderTools, Reminders } from '../src/reminders';
import { makeAddReminderInput } from './factories/reminder';
import { ALICE, BOB, setup, type TestWorld } from './fakeDiscord';

describe('reminders', () => {
  let world: TestWorld;
  let database: Database;
  let reminders: Reminders;
  beforeEach(async () => {
    world = await setup();
    database = await openDatabase(world.databasePath);
    const { access, people, now } = world.services;
    reminders = new Reminders({
      database,
      access,
      people,
      client: world.client,
      now,
      onError: (_: string, error: unknown): void => {
        throw error;
      },
    });
  });
  afterEach(async () => {
    await reminders.stop();
    await database.close();
    await world.close();
  });

  const add = async (userId: string): Promise<unknown> =>
    database.run((db: Prisma.TransactionClient) => addReminder(db, makeAddReminderInput({ userId })));

  test('of one person are forgotten together, and those of others stay', async () => {
    await add(ALICE.id);
    await add(ALICE.id);
    await add(BOB.id);

    expect(await reminders.removeAllOf(ALICE.id)).toBe(2);
    expect(await reminders.removeAllOf(ALICE.id)).toBe(0);

    const left = await database.run((db: Prisma.TransactionClient) => getRemindersOf(db, { userId: BOB.id }));
    expect(left).toHaveLength(1);
    expect(await database.run(getReminderCount)).toBe(1);
  });

  test('can be started twice and stopped before they were started', async () => {
    await reminders.stop();
    reminders.start();
    reminders.start();
    await reminders.stop();

    expect(world.sent()).toEqual([]);
  });

  test('are offered to the model with four tools of its own', () => {
    const tools = createReminderTools({ reminders, people: world.services.people });

    expect(tools.map(({ definition }) => definition.name)).toEqual([
      'set_reminder',
      'list_reminders',
      'cancel_reminder',
      'set_time_zone',
    ]);
  });
});
