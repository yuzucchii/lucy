import type { Message, MessageAttachment } from './domain';
import { MessageDataError } from './errors';
import type { MessagePrismaModel } from './prisma';
import { messageAttachmentsSchema } from './schema';

function parseAttachments(column: string): MessageAttachment[] {
  let value: unknown;
  try {
    value = JSON.parse(column);
  } catch (error) {
    throw new MessageDataError(error instanceof Error ? error : new Error(String(error)));
  }
  const parsed = messageAttachmentsSchema.safeParse(value);
  if (!parsed.success) throw new MessageDataError(parsed.error);
  return parsed.data;
}

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The message.
 */
export function toMessage(row: MessagePrismaModel): Message {
  return {
    id: row.id.toString(),
    guildId: row.guild_id,
    channelId: row.channel_id,
    authorId: row.author_id,
    authorName: row.author_name,
    content: row.content,
    attachments: parseAttachments(row.attachments),
    extraText: row.extra_text,
    searchText: row.search_text,
    createdAt: Number(row.created_at),
    editedAt: row.edited_at === null ? null : Number(row.edited_at),
    botExchange: row.bot_exchange === 1,
    channel: { loaded: false },
    fts: { loaded: false },
    docsize: { loaded: false },
    deletion: { loaded: false },
  };
}
