import { z } from 'zod';

/** What can be chosen under a reminder that has come. */
export const REMINDER_CHOICES = ['done', '10m', '1h', 'tomorrow'] as const;

/** One of {@link REMINDER_CHOICES}. */
export type ReminderChoice = (typeof REMINDER_CHOICES)[number];

/** Accepts one of {@link REMINDER_CHOICES}. */
export const reminderChoiceSchema = z.enum(REMINDER_CHOICES);

/** Matches the custom ids of the buttons under a reminder. */
export const REMINDER_BUTTON = /^reminder:(?:done|10m|1h|tomorrow):/;

/** What a button under a reminder says about itself. It has to do after a restart, so nothing of it is kept elsewhere. */
export interface ReminderButton {
  /** What it does. */
  readonly choice: ReminderChoice;
  /** The person the reminder is for. */
  readonly userId: string;
  /** The server it was made in. A direct message names none, and the person's roles are looked up there. */
  readonly guildId: string;
  /** The channel it was made in. */
  readonly channelId: string;
}

const snowflake = z.string().regex(/^\d{1,20}$/);

const buttonIdSchema = z
  .tuple([z.literal('reminder'), reminderChoiceSchema, snowflake, snowflake, snowflake])
  .transform(
    ([, choice, userId, guildId, channelId]: ['reminder', ReminderChoice, string, string, string]): ReminderButton => ({
      choice,
      userId,
      guildId,
      channelId,
    }),
  );

/**
 * Writes the custom id of a button under a reminder. It has at most 85 of the 100 characters Discord takes.
 *
 * @param button What the button does, for whom, and where the reminder was made.
 * @returns The custom id.
 */
export function reminderButtonId({ choice, userId, guildId, channelId }: ReminderButton): string {
  return ['reminder', choice, userId, guildId, channelId].join(':');
}

/**
 * Reads the custom id of a button under a reminder.
 *
 * @param customId The custom id, which can be anything.
 * @returns What it says, or undefined when it is none of these buttons.
 */
export function readReminderButton(customId: string): ReminderButton | undefined {
  return buttonIdSchema.safeParse(customId.split(':')).data;
}
