import type { AddReminderInput } from './dto';
import type { ReminderPrismaModel } from './prisma';

/**
 * Maps a new reminder to the row it is stored as. The database adds the number.
 *
 * @param reminder The reminder.
 * @returns The row without its id.
 */
export function toNewReminderPrisma(reminder: AddReminderInput): Omit<ReminderPrismaModel, 'id'> {
  return {
    user_id: reminder.userId,
    guild_id: reminder.guildId,
    channel_id: reminder.channelId,
    message_id: reminder.messageId,
    text: reminder.text,
    due_at: BigInt(reminder.dueAt),
    first_due_at: BigInt(reminder.dueAt),
    repeat: reminder.repeat,
    time_zone: reminder.timeZone,
    private: reminder.private ? 1 : 0,
    created_at: BigInt(reminder.createdAt),
  };
}
