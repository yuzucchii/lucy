import { type ApiMessage, type ApiUser, mockId, timestampFrom } from '@slipher/testing';
import type { SentFile } from './fakeFiles';
import { ALICE, BOT, type FakeServer } from './fakeServer';

/** What Discord calls a message that is a reply, and one that is not. */
const REPLY = 19;
const PLAIN = 0;

/** Who writes a test message, where, and what comes with it. */
export interface PostOptions {
  /** Alice when absent. */
  author?: ApiUser;
  /** The general channel when absent. */
  channelId?: string;
  /** The roles the author has for this message; none when absent. */
  roles?: string[];
  /** Whether the message addresses the bot. */
  mention?: boolean;
  /** The files sent with it, from the test world's `file`. */
  attachments?: readonly SentFile[];
  /** The flags of the message, such as that of a voice message. */
  flags?: number;
  /** The id of the message it replies to, which still has to be there. */
  replyTo?: string;
  /** When it is written, in milliseconds since 1970; right after what was written last when absent. */
  at?: number;
  /** Its id, for a test that needs it before the bot is done with the message. */
  id?: string;
}

/** The roles and flags of a member, as Discord sends them with what that member does. */
function memberWith(roles: readonly string[]): object {
  return { roles, joined_at: new Date(0).toISOString(), deaf: false, mute: false, flags: 0 };
}

/**
 * Makes a message as Discord gives it when somebody has written it.
 *
 * @param server The server, which knows the channel and the message it replies to.
 * @param content What is written.
 * @param posted Who writes it, where, and what comes with it.
 * @returns The message, and the author's roles, which only the bot is told; those are absent in direct messages.
 */
export function writtenMessage(
  server: FakeServer,
  content: string,
  posted: PostOptions,
): { message: ApiMessage; member?: object } {
  const { author = ALICE, channelId = server.general.id, roles = [], mention = false, at, replyTo } = posted;
  const messageId = posted.id ?? (at === undefined ? mockId() : mockId({ at }));
  const guildId = server.channel(channelId).guild_id;
  const bot = { id: BOT, username: 'helper', discriminator: '0', global_name: 'helper', avatar: null, bot: true };
  // Discord names everybody whose mention stands in the text.
  const named = new Set([...content.matchAll(/<@!?(\d+)>/g)].map(([, id = '']: RegExpExecArray): string => id));
  const people = [...named].flatMap((id: string): ApiUser[] => {
    const person = id === BOT ? undefined : server.user(id);
    return person ? [person] : [];
  });
  const message: ApiMessage = {
    id: messageId,
    channel_id: channelId,
    ...(guildId === undefined ? {} : { guild_id: guildId }),
    author,
    content: mention ? `<@${BOT}> ${content}` : content,
    mentions: [...(mention ? [bot] : []), ...people],
    mention_roles: [],
    mention_everyone: false,
    attachments: [...(posted.attachments ?? [])],
    embeds: [],
    components: [],
    timestamp: new Date(timestampFrom(messageId)).toISOString(),
    edited_timestamp: null,
    tts: false,
    pinned: false,
    type: PLAIN,
    flags: posted.flags ?? 0,
  };
  if (replyTo !== undefined) {
    // Of the message replied to Discord tells what it is, but not again to what that one replies.
    const { referenced_message: _, ...repliedTo } = server.message(replyTo);
    Object.assign(message, {
      type: REPLY,
      // Whoever is replied to is mentioned, unless the writer switched that off.
      mentions: [
        ...(mention ? [bot] : []),
        ...people.filter(({ id }: ApiUser): boolean => id !== repliedTo.author.id),
        repliedTo.author,
      ],
      message_reference: { type: 0, message_id: replyTo, channel_id: channelId, guild_id: guildId },
      referenced_message: repliedTo,
    });
  }
  return { message, member: guildId === undefined ? undefined : memberWith(roles) };
}
