import { type ApiMessage, apiMessage, type ApiUser, mockId, timestampFrom, type WorldData } from '@slipher/testing';
import { MessageFlags } from 'seyfert';
import { z } from 'zod';
import { BOT, type FakeServer } from '../fakeServer';
import { readShown, type ShownMessage } from '../shownMessage';

/** The most characters Discord takes in one message. */
const LONGEST = 2000;

/** What Discord calls a message that is a reply. */
const REPLY = 19;

/** Why Discord refuses a request, as it says it. */
export class DiscordRefusal extends Error {
  /**
   * @param status The HTTP status.
   * @param code Discord's own number for it.
   * @param message Discord's words.
   */
  constructor(
    /** The HTTP status. */
    readonly status: number,
    /** Discord's own number for it. */
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const bodySchema = z.object({
  content: z.string().nullish(),
  embeds: z.array(z.unknown()).nullish(),
  components: z.array(z.unknown()).nullish(),
  flags: z.number().nullish(),
  allowed_mentions: z
    .object({
      parse: z.array(z.string()).default([]),
      users: z.array(z.string()).default([]),
      roles: z.array(z.string()).default([]),
      replied_user: z.boolean().default(false),
    })
    .nullish(),
  message_reference: z.object({ message_id: z.string() }).nullish(),
  nonce: z.string().max(25).nullish(),
  enforce_nonce: z.boolean().nullish(),
});

/** What the program sends to write or change a message. */
type Body = z.infer<typeof bodySchema>;

/** Throws what Discord answers to a message it does not take. */
function check({ content, embeds, components }: Pick<ApiMessage, 'content' | 'embeds' | 'components'>): void {
  if (content.length > LONGEST) {
    throw new DiscordRefusal(400, 50035, `Invalid Form Body: content must be ${LONGEST} or fewer in length.`);
  }
  if (!content && !embeds.length && !components.length) {
    throw new DiscordRefusal(400, 50006, 'Cannot send an empty message');
  }
}

/** Tells the program what happened with a message, as Discord's gateway does. */
export type Tell = (event: string, message: ApiMessage) => void;

/** The messages of the stand-in for Discord, with all that was ever written in them. */
export class Messages {
  /** What each message of the program said, from the first version to the latest. */
  private readonly versions = new Map<string, ShownMessage[]>();
  /** Whom each message of the program notified. */
  private readonly notified = new Map<string, string[]>();
  /** The messages that were posted with a nonce, by that. */
  private readonly named = new Map<string, ApiMessage>();
  /** How often a message was given back to the program instead of making another, because it knew the nonce. */
  givenBack = 0;

  /**
   * @param server The server the messages are in.
   * @param tell Tells the program of them.
   */
  constructor(
    /** The server the messages are in. */
    private readonly server: FakeServer,
    /** Tells the program of them. */
    private readonly tell: Tell,
  ) {}

  /**
   * Writes a message of the program.
   *
   * @param channelId Where.
   * @param input What the program sent.
   * @param isWaiting Whether it only says that an answer will come, and so may be empty.
   * @returns The message. Throws a {@link DiscordRefusal} when Discord would not take it.
   */
  create(channelId: string, input: unknown, isWaiting: boolean = false): ApiMessage {
    const body = bodySchema.parse(input ?? {});
    const known = body.enforce_nonce ? this.named.get(body.nonce ?? '') : undefined;
    if (known) {
      this.givenBack++;
      return known;
    }
    const { guild_id: guildId } = this.server.channel(channelId);
    const id = mockId({ at: Date.now() });
    const repliedTo = body.message_reference ? this.server.message(body.message_reference.message_id) : undefined;
    const pinged = this.pingedBy(body, repliedTo);
    const message: ApiMessage = {
      ...apiMessage({ id, channelId, guildId, author: this.server.world().botUser }),
      content: body.content ?? '',
      embeds: body.embeds ?? [],
      components: body.components ?? [],
      flags: (body.flags ?? 0) | (isWaiting ? MessageFlags.Loading : 0),
      timestamp: new Date(timestampFrom(id)).toISOString(),
      mentions: this.all().users.filter((user: ApiUser): boolean => pinged.includes(user.id)),
    };
    if (repliedTo) {
      Object.assign(message, {
        type: REPLY,
        message_reference: { type: 0, message_id: repliedTo.id, channel_id: channelId, guild_id: guildId },
        referenced_message: { ...repliedTo, referenced_message: undefined },
      });
    }
    if (!isWaiting) check(message);
    this.entries().push({ channelId, message, sequence: 0 });
    if (body.nonce) this.named.set(body.nonce, message);
    this.versions.set(id, [readShown(message)]);
    this.notified.set(id, pinged);
    this.announce('MESSAGE_CREATE', message);
    return message;
  }

  /**
   * Changes a message of the program.
   *
   * @param messageId The message.
   * @param input What the program sent.
   * @returns The message as it is now. Throws a {@link DiscordRefusal} when Discord would not take it.
   */
  edit(messageId: string, input: unknown): ApiMessage {
    const { content, embeds, components } = bodySchema.parse(input);
    const message = this.find(messageId);
    const next: ApiMessage = {
      ...message,
      // What is left out stays as it is, and null takes it away.
      content: content === undefined ? message.content : (content ?? ''),
      embeds: embeds === undefined ? message.embeds : (embeds ?? []),
      components: components === undefined ? message.components : (components ?? []),
      flags: message.flags & ~MessageFlags.Loading,
      edited_timestamp: new Date().toISOString(),
    };
    check(next);
    Object.assign(message, next);
    this.versions.get(messageId)?.push(readShown(message));
    this.announce('MESSAGE_UPDATE', message);
    return message;
  }

  /**
   * Finds a message.
   *
   * @param messageId Its id.
   * @returns The message. Throws a {@link DiscordRefusal} when it is not there.
   */
  find(messageId: string): ApiMessage {
    const found = this.entries().find(({ message }): boolean => message.id === messageId);
    if (!found) throw new DiscordRefusal(404, 10008, 'Unknown Message');
    return found.message;
  }

  /**
   * Gives the messages of a channel that everyone there sees.
   *
   * @param channelId The channel.
   * @returns The messages, the latest first, as Discord lists them.
   */
  in(channelId: string): ApiMessage[] {
    return this.entries()
      .map(({ message }): ApiMessage => message)
      .filter(({ channel_id: id, flags }: ApiMessage) => id === channelId && !(flags & MessageFlags.Ephemeral))
      .sort((a: ApiMessage, b: ApiMessage): number => (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
  }

  /**
   * Gives the program's messages in a channel.
   *
   * @param channelId The channel.
   * @returns The messages as people see them, the earliest first.
   */
  shown(channelId: string): ShownMessage[] {
    return this.in(channelId)
      .filter(({ author }: ApiMessage): boolean => author.id === BOT)
      .map(readShown)
      .reverse();
  }

  /**
   * Gives all that a message of the program has said.
   *
   * @param messageId The message.
   * @returns It as it was posted, and then after each edit.
   */
  edits(messageId: string): readonly ShownMessage[] {
    return this.versions.get(messageId) ?? [];
  }

  /**
   * Says whom a message of the program has notified. An edit notifies nobody.
   *
   * @param messageId The message.
   * @returns The ids of the people and roles, and `everyone`.
   */
  pings(messageId: string): readonly string[] {
    return this.notified.get(messageId) ?? [];
  }

  /** Whom a new message notifies: what is mentioned in it, as far as it may be, and whoever it replies to. */
  private pingedBy({ content, allowed_mentions: allowed }: Body, repliedTo: ApiMessage | undefined): string[] {
    const mentioned = (pattern: RegExp): string[] =>
      [...(content ?? '').matchAll(pattern)].map(([, id = 'everyone']: RegExpExecArray): string => id);
    const passed = (kind: 'users' | 'roles', ids: readonly string[]): string[] =>
      ids.filter((id: string) => !allowed || allowed.parse.includes(kind) || allowed[kind].includes(id));
    const pinged = [
      ...passed('users', mentioned(/<@!?(\d+)>/g)),
      ...passed('roles', mentioned(/<@&(\d+)>/g)),
      ...(!allowed || allowed.parse.includes('everyone') ? mentioned(/@(?:everyone|here)/g) : []),
      ...(repliedTo && (allowed?.replied_user ?? true) ? [repliedTo.author.id] : []),
    ];
    return [...new Set(pinged)];
  }

  /** Discord tells the program of its own messages as of all others, but for those that one person alone sees. */
  private announce(event: string, message: ApiMessage): void {
    if (!(message.flags & MessageFlags.Ephemeral)) this.tell(event, message);
  }

  private all(): WorldData {
    return this.server.world().world.build();
  }

  private entries(): WorldData['messages'] {
    return this.all().messages;
  }
}
