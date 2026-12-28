import type { ApiUser } from '@slipher/testing';
import { Routes } from '@slipher/testing';
import { z } from 'zod';
import type { Reminder } from '../../src/models/reminder';
import type { NewReminder } from '../../src/reminders/reminders';
import { ALICE, OWNER, setup, type SetupOptions, type TestWorld } from '../fakeDiscord';

/** Sunday, 27 December 2026, 12:00 in UTC and 13:00 in Berlin. */
export const NOON = Date.UTC(2026, 11, 27, 12);
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A bot in Berlin whose clock the test sets. */
export interface ReminderWorld extends TestWorld {
  /** The clock. */
  clock: { now: number };
}

/**
 * Starts the bot with a clock under control.
 *
 * @param options What is to be different.
 * @returns The world.
 */
export async function reminderWorld(options: SetupOptions = {}): Promise<ReminderWorld> {
  const clock = { now: NOON };
  const world = await setup({ timeZone: 'Europe/Berlin', now: (): number => clock.now, ...options });
  return Object.assign(world, { clock });
}

/**
 * Sets a reminder of Alice's in the general channel, as a command would.
 *
 * @param world The world.
 * @param wanted What matters to the test.
 * @returns The reminder.
 */
export async function remind(world: TestWorld, wanted: Partial<NewReminder> = {}): Promise<Reminder> {
  const { reminder } = await world.services.reminders.set({
    userId: ALICE.id,
    guildId: world.guild.id,
    channelId: world.general.id,
    messageId: null,
    when: 'in 1 hour',
    text: 'water the plants',
    repeat: 'none',
    private: false,
    ...wanted,
  });
  return reminder;
}

/**
 * What someone still has open.
 *
 * @param world The world.
 * @param user The person.
 * @returns The texts of their reminders, soonest first.
 */
export async function openTexts(world: TestWorld, user: ApiUser = ALICE): Promise<string[]> {
  return (await world.services.reminders.list(user.id)).map(({ text }: Reminder): string => text);
}

/** What someone can lose: every use of the bot, or reminders alone. */
export type Lost = 'chat' | 'reminders';

/**
 * Has the owner take something from Alice.
 *
 * @param world The world.
 * @param lost What she may not do from now on.
 * @returns Once it counts.
 */
export async function takeFromAlice(world: TestWorld, lost: Lost): Promise<void> {
  const { access } = world.services;
  const alice = { kind: 'user', id: ALICE.id } as const;
  if (lost === 'chat') await access.remove(OWNER.id, alice);
  else await access.save(OWNER.id, alice, { level: 'member', withheld: ['reminders'] });
}

const pingSchema = z.object({ content: z.string(), allowed_mentions: z.unknown() });

/**
 * Whom the messages the bot has written since its start may ping.
 *
 * @param world The world.
 * @returns What each says of it, in the order they were sent.
 */
export function pings(world: TestWorld): unknown[] {
  return world.bot.restCalls(Routes.createMessage).map(({ body }) => pingSchema.parse(body).allowed_mentions);
}

/**
 * A moment as it is shown.
 *
 * @param at The moment.
 * @returns The two timestamps.
 */
export function stamp(at: number): string {
  return `<t:${at / 1000}:F> (<t:${at / 1000}:R>)`;
}
