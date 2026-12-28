import type { Reminder } from './domain';
import { ReminderDataError } from './errors';
import type { ReminderPrismaModel } from './prisma';
import { repeatSchema } from './schema';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The reminder.
 */
export function toReminder(row: ReminderPrismaModel): Reminder {
  // Prisma types the column as any text.
  const repeat = repeatSchema.safeParse(row.repeat);
  if (!repeat.success) throw new ReminderDataError(repeat.error);
  return {
    id: Number(row.id),
    userId: row.user_id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    text: row.text,
    dueAt: Number(row.due_at),
    firstDueAt: Number(row.first_due_at),
    repeat: repeat.data,
    timeZone: row.time_zone,
    private: row.private === 1,
    createdAt: Number(row.created_at),
  };
}
