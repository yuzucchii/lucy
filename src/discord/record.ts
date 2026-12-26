import type { Message } from 'seyfert';
import type { StoredMessage } from '../storage/messageStore';

/** The fields read here, so that live, edited and fetched messages all fit. */
export type ReadableMessage = Pick<
  Message,
  | 'id'
  | 'channelId'
  | 'content'
  | 'author'
  | 'timestamp'
  | 'editedTimestamp'
  | 'embeds'
  | 'attachments'
  | 'messageSnapshots'
  | 'stickerItems'
  | 'poll'
  | 'mentions'
  | 'referencedMessage'
>;

type User = Message['author'];
type MentionedUser = ReadableMessage['mentions']['users'][number];
type Embed = ReadableMessage['embeds'][number];
type EmbedField = NonNullable<Embed['fields']>[number];
type Snapshot = NonNullable<ReadableMessage['messageSnapshots']>[number];
type Sticker = NonNullable<ReadableMessage['stickerItems']>[number];
type PollAnswer = NonNullable<ReadableMessage['poll']>['answers'][number];
type Attachment = ReadableMessage['attachments'][number];

/**
 * The name a user is shown under.
 *
 * @param user The user.
 * @returns Their display name, or their user name.
 */
export function displayName(user: Pick<User, 'username' | 'globalName'>): string {
  return user.globalName || user.username;
}

/**
 * Says whether a message mentions a user.
 *
 * @param message The message.
 * @param userId The user.
 * @returns Whether it does.
 */
export function mentionsUser(message: ReadableMessage, userId: string): boolean {
  return (
    message.content.includes(`<@${userId}>`) ||
    message.content.includes(`<@!${userId}>`) ||
    !!message.mentions.users.some((user: MentionedUser): boolean => user.id === userId)
  );
}

/**
 * Whether the message is aimed at the bot: it mentions the bot or replies to one of its messages.
 *
 * @param message The message.
 * @param botId The bot's user id.
 * @returns Whether it is.
 */
export function addressesBot(message: ReadableMessage, botId: string): boolean {
  return message.referencedMessage?.author.id === botId || mentionsUser(message, botId);
}

/**
 * The text of a message addressed to the bot, without the bot's own mention and with other mentions named.
 *
 * @param message The message.
 * @param botId The bot's user id.
 * @returns The question.
 */
export function questionText(message: ReadableMessage, botId: string): string {
  return message.content
    .replace(new RegExp(`<@!?${botId}>`, 'g'), '')
    .replace(/<@!?(\d+)>/g, (mention: string, id: string): string => {
      const user = message.mentions.users.find((u: MentionedUser): boolean => u.id === id);
      if (!user) return mention;
      return `@${'user' in user ? displayName(user.user) : displayName(user)}`;
    })
    .trim();
}

/**
 * The row to store for a message.
 *
 * @param message The message.
 * @param guildId Its server, passed in because messages fetched from history do not carry it.
 * @param botId The bot's user id.
 * @returns The row, or undefined when the message holds nothing to read (join notices and the like).
 */
export function toStoredMessage(message: ReadableMessage, guildId: string, botId: string): StoredMessage | undefined {
  const embeds = message.embeds.map((embed: Embed): string => {
    const fields = (embed.fields ?? []).map((field: EmbedField): string => `${field.name}: ${field.value}`);
    return [embed.title, embed.description, ...fields].filter(Boolean).join('\n');
  });
  const forwarded = (message.messageSnapshots ?? []).map((snapshot: Snapshot): string => snapshot.message.content);
  const stickers = (message.stickerItems ?? []).map((sticker: Sticker): string => `(sticker: ${sticker.name})`);
  const poll = message.poll
    ? [message.poll.question.text, ...message.poll.answers.map((answer: PollAnswer) => answer.pollMedia.text)]
    : [];
  const extraText = [...embeds, ...forwarded, ...stickers, ...poll].filter(Boolean).join('\n');
  const attachments = message.attachments.map((file: Attachment) => ({ name: file.filename, url: file.url }));
  if (!message.content && !extraText && !attachments.length) return undefined;
  const createdAt = message.timestamp;
  if (createdAt === undefined) throw new Error(`Discord sent message ${message.id} without the time it was written.`);

  return {
    id: message.id,
    guildId,
    channelId: message.channelId,
    authorId: message.author.id,
    authorName: displayName(message.author),
    content: message.content,
    attachments,
    extraText,
    createdAt,
    editedAt: message.editedTimestamp ? Date.parse(message.editedTimestamp) : null,
    botExchange: message.author.id === botId || addressesBot(message, botId),
  };
}
