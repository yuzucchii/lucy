import type { Message, MessageAttachment } from './domain';
import type { MessagePrismaModel } from './prisma';

/**
 * Maps a message back to the row it is stored as. Loaded relations are rows of other tables and are left out.
 *
 * @param message The message.
 * @returns The row.
 */
export function toMessagePrisma(message: Message): MessagePrismaModel {
  return {
    id: BigInt(message.id),
    guild_id: message.guildId,
    channel_id: message.channelId,
    author_id: message.authorId,
    author_name: message.authorName,
    content: message.content,
    // Only these two keys: reading the column refuses any other.
    attachments: JSON.stringify(message.attachments.map(({ name, url }: MessageAttachment) => ({ name, url }))),
    extra_text: message.extraText,
    search_text: message.searchText,
    created_at: BigInt(message.createdAt),
    edited_at: message.editedAt === null ? null : BigInt(message.editedAt),
    bot_exchange: message.botExchange ? 1 : 0,
  };
}
