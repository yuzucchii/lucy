import type { Reminder } from '../../src/models/reminder/domain';
import type { AddReminderInput } from '../../src/models/reminder/dto';

/**
 * The input that stores a reminder.
 *
 * @param overrides The fields that matter to the test.
 * @returns The input.
 */
export function makeAddReminderInput(overrides: Partial<AddReminderInput> = {}): AddReminderInput {
  return {
    userId: '800000000000000001',
    guildId: '900000000000000001',
    channelId: '900000000000000010',
    messageId: null,
    text: 'water the plants',
    dueAt: 1_767_312_000_000,
    repeat: 'none',
    timeZone: 'Europe/Berlin',
    private: false,
    createdAt: 1_767_225_600_000,
    ...overrides,
  };
}

/**
 * A reminder as the database gives it: the first one stored, which has not come yet.
 *
 * @param overrides The fields that matter to the test.
 * @returns The reminder.
 */
export function makeReminder(overrides: Partial<Reminder> = {}): Reminder {
  const input = makeAddReminderInput();
  return { id: 1, ...input, firstDueAt: input.dueAt, ...overrides };
}
