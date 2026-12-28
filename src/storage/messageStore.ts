import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { type Channel, getChannelsByGuild, getThreadIds, hasChannel, removeChannels, saveChannel } from '../models/channel';
import {
  advanceChannelSync,
  type ChannelSync,
  getChannelSync,
  removeChannelSyncs,
  saveChannelSync,
  updateChannelSync,
} from '../models/channelSync';
import { getDeletedMessageIds, rememberDeletedMessages } from '../models/deletedMessage';
import {
  type FindMessagesAroundInput,
  getMessage,
  getMessageAuthorNames,
  getMessageCountOfAuthor,
  getMessageIdsOfAuthor,
  getMessagesAround,
  getRecentMessages,
  listMessages,
  type ListMessagesInput,
  type Message,
  type MessageAuthorName,
  removeChannelMessages,
  removeMessages,
  type SaveMessageInput,
  saveMessages,
} from '../models/message';
import { learnVocab, type Vocab } from '../models/vocab';
import { addVocabDeletes } from '../models/vocabDelete';
import { indexVocabWords } from '../models/vocabFts';
import { deletions } from '../search/text';

/** A message as the bot stores and reads it. */
export type StoredMessage = SaveMessageInput;

/** Which messages to list. Every filter but the channels may be left out, and all that are given must fit. */
export type MessageFilter = ListMessagesInput;

/** How far to read on each side of a message. */
export type AroundReach = Pick<FindMessagesAroundInput, 'before' | 'after'>;

/** What is new in some channels. */
export interface SinceRequest {
  /** The channels to read. None: nothing is found. */
  readonly channelIds: readonly string[];
  /** Only messages newer than this id, which need not be one of a stored message. */
  readonly afterId: string;
  /** The most messages to read; the latest are kept. */
  readonly limit: number;
}

/** The latest message of someone. */
export interface LatestOfRequest {
  /** The channels to look in. None: nothing is found. */
  readonly channelIds: readonly string[];
  /** Who wrote it. */
  readonly authorId: string;
  /** Only messages older than this id. */
  readonly beforeId?: string;
}

/** Someone who wrote stored messages. */
export interface MessageAuthor {
  /** Their Discord user id. */
  readonly id: string;
  /** The names they wrote under, the one they used last first. */
  readonly names: readonly string[];
  /** The latest of their messages. */
  readonly latestId: string;
}

/** How many messages of someone are stored. */
export interface AuthorTally {
  /** Those of the server asked about. */
  readonly here: number;
  /** Those of all other servers. */
  readonly elsewhere: number;
}

/** What came of removing all messages of someone. */
export interface AuthorRemoval {
  /** How many were removed. */
  readonly removed: number;
  /** Whether none is left. False when it was ended early. */
  readonly complete: boolean;
}

/** What is needed to check later who may read a channel. */
export interface ChannelInfo {
  /** The channel or thread. */
  readonly id: string;
  /** Its server. */
  readonly guildId: string;
  /** Set for threads: the channel whose permissions apply. */
  readonly threadParentId: string | null;
  /** Whether only the members of the thread may read it. */
  readonly privateThread: boolean;
}

/** The stretch of a channel's history that has been read without gaps. */
export interface SyncState {
  /** The latest message of the stretch. */
  readonly newestId: string;
  /** The earliest message of the stretch. */
  readonly oldestId: string;
  /** Whether the stretch begins at the channel's first message. */
  readonly reachedStart: boolean;
}

/** Longer words are hashes, URL parts and the like: still searchable, but not worth typo correction. */
const MAX_VOCABULARY_WORD = 32;
/** Shorter words have too many neighbours at one typo's distance for correction to help. */
const MIN_CORRECTABLE_WORD = 4;

/**
 * How many messages of someone are removed in one go. Everything else that needs the database waits for that long: about
 * a hundredth of a second.
 */
const REMOVED_AT_ONCE = 200;

/** Drops what only the database needs. */
function toStored(message: Message): StoredMessage {
  return {
    id: message.id,
    guildId: message.guildId,
    channelId: message.channelId,
    authorId: message.authorId,
    authorName: message.authorName,
    content: message.content,
    attachments: message.attachments,
    extraText: message.extraText,
    createdAt: message.createdAt,
    editedAt: message.editedAt,
    botExchange: message.botExchange,
  };
}

/** Adds the new words of stored messages to everything typo correction reads. */
async function learnWords(db: Prisma.TransactionClient, messages: readonly Message[]): Promise<void> {
  const words = [...new Set(messages.flatMap((message: Message): string[] => message.searchText.split(' ')))].filter(
    (word: string): boolean => word !== '' && word.length <= MAX_VOCABULARY_WORD && !/^\d+$/.test(word),
  );
  const added = await learnVocab(db, { words });
  if (!added.length) return;
  await indexVocabWords(db, { words: added.map(({ id, word }: Vocab) => ({ id, word })) });
  const entries = added
    .filter(({ word }: Vocab): boolean => word.length >= MIN_CORRECTABLE_WORD)
    .flatMap(({ id, word }: Vocab) => deletions(word).map((variant: string) => ({ variant, wordId: id })));
  if (entries.length) await addVocabDeletes(db, { entries });
}

/** The messages and channels the bot has read, as the chat, the history sync and the events use them. */
export class MessageStore {
  /**
   * @param database The open database.
   */
  constructor(
    /** The open database. */
    private readonly database: Database,
  ) {}

  /**
   * Inserts or updates. An older version of a message never replaces a newer one, and a deleted message never
   * comes back.
   *
   * @param messages The messages.
   * @returns Once they are stored.
   */
  async upsert(messages: readonly StoredMessage[]): Promise<void> {
    if (!messages.length) return;
    await this.database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
      const ids = messages.map((message: StoredMessage): string => message.id);
      const deleted = new Set(await getDeletedMessageIds(db, { ids }));
      const kept = messages.filter((message: StoredMessage): boolean => !deleted.has(message.id));
      if (kept.length) await learnWords(db, await saveMessages(db, kept));
    });
  }

  /**
   * Removes messages for good.
   *
   * @param ids Their ids.
   * @returns Once they are removed.
   */
  async delete(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
      await rememberDeletedMessages(db, { ids });
      await removeMessages(db, { ids });
    });
  }

  /**
   * Counts the messages someone wrote.
   *
   * @param authorId Who wrote them.
   * @param guildId The server that is counted by itself.
   * @returns How many of them are stored.
   */
  async tallyOf(authorId: string, guildId: string): Promise<AuthorTally> {
    return this.database.run(async (db: Prisma.TransactionClient): Promise<AuthorTally> => {
      const here = await getMessageCountOfAuthor(db, { authorId, guildId });
      return { here, elsewhere: (await getMessageCountOfAuthor(db, { authorId })) - here };
    });
  }

  /**
   * Removes everything someone wrote, in every server, for good. It goes in small parts, each written by itself, and
   * whoever else needs the database has their turn between them. What is removed stays so when a later part fails or the
   * bot ends, and removing again goes on with the rest.
   *
   * @param authorId Who wrote it.
   * @param signal Ends it early, after the part that is under way.
   * @returns What came of it. Rejects when a part cannot be removed.
   */
  async deleteAllOf(authorId: string, signal?: AbortSignal): Promise<AuthorRemoval> {
    let removed = 0;
    while (!signal?.aborted) {
      const count = await this.database.transaction(async (db: Prisma.TransactionClient): Promise<number> => {
        const ids = await getMessageIdsOfAuthor(db, { authorId, limit: REMOVED_AT_ONCE });
        await rememberDeletedMessages(db, { ids });
        return removeMessages(db, { ids });
      });
      if (!count) return { removed, complete: true };
      removed += count;
      // The database answers without leaving the thread, so that nothing else would be heard before the end.
      await nextTurn();
    }
    return { removed, complete: false };
  }

  /**
   * Removes a deleted channel, including the threads under it.
   *
   * @param channelId The channel.
   * @returns The ids removed: the channel and its threads.
   */
  async deleteChannel(channelId: string): Promise<string[]> {
    return this.database.transaction(async (db: Prisma.TransactionClient): Promise<string[]> => {
      const ids = [channelId, ...(await getThreadIds(db, { id: channelId }))];
      await removeChannelMessages(db, { channelIds: ids });
      await removeChannelSyncs(db, { channelIds: ids });
      await removeChannels(db, { ids });
      return ids;
    });
  }

  /**
   * Reads one message.
   *
   * @param id Its id.
   * @returns The message, or undefined.
   */
  async get(id: string): Promise<StoredMessage | undefined> {
    const message = await this.database.run((db: Prisma.TransactionClient) => getMessage(db, { id }));
    return message && toStored(message);
  }

  /**
   * Reads the latest messages of a channel.
   *
   * @param channelId The channel.
   * @param limit The most messages to read.
   * @returns The messages, oldest first.
   */
  async recent(channelId: string, limit: number): Promise<StoredMessage[]> {
    const messages = await this.database.run((db: Prisma.TransactionClient) =>
      getRecentMessages(db, { channelId, limit }),
    );
    return messages.map(toStored);
  }

  /**
   * Reads what was written around a message in its channel.
   *
   * @param messageId The message in the middle. Whoever is shown the result must be able to read its channel.
   * @param reach The most messages to read on each side of it.
   * @returns The messages and the one in the middle, oldest first. None when that one is not stored.
   */
  async around(messageId: string, { before, after }: AroundReach): Promise<StoredMessage[]> {
    const messages = await this.database.run((db: Prisma.TransactionClient) =>
      getMessagesAround(db, { id: messageId, before, after }),
    );
    return messages.map(toStored);
  }

  /**
   * Reads the latest messages of some channels that fit a filter, or the earliest.
   *
   * @param filter The channels, what else has to fit, and the most messages to read.
   * @returns The messages, oldest first.
   */
  async list(filter: MessageFilter): Promise<StoredMessage[]> {
    if (!filter.channelIds.length) return [];
    const messages = await this.database.run((db: Prisma.TransactionClient) => listMessages(db, filter));
    return messages.map(toStored);
  }

  /**
   * Lists everybody who wrote in some channels.
   *
   * @param channelIds The channels. None: nobody is found.
   * @returns Who they are, whoever wrote last first. What they wrote elsewhere is not looked at.
   */
  async authorsIn(channelIds: readonly string[]): Promise<MessageAuthor[]> {
    if (!channelIds.length) return [];
    const found = await this.database.run((db: Prisma.TransactionClient) => getMessageAuthorNames(db, { channelIds }));
    const byId = Map.groupBy(found, ({ authorId }: MessageAuthorName): string => authorId);
    return [...byId].map(([id, [latest, ...earlier]]: [string, MessageAuthorName[]]): MessageAuthor => ({
      id,
      names: [latest, ...earlier].map(({ authorName }: MessageAuthorName): string => authorName),
      latestId: latest.latestId,
    }));
  }

  /**
   * Reads what is new in some channels.
   *
   * @param request The channels, the message after which it is new, and the most messages to read.
   * @returns The latest of the new messages, oldest first.
   */
  async since({ channelIds, afterId, limit }: SinceRequest): Promise<StoredMessage[]> {
    return this.list({ channelIds, afterId, limit });
  }

  /**
   * Reads the latest message someone wrote in some channels.
   *
   * @param request The channels, the author and, if wanted, the message before which it was written.
   * @returns The message, or undefined.
   */
  async latestOf({ channelIds, authorId, beforeId }: LatestOfRequest): Promise<StoredMessage | undefined> {
    return (await this.list({ channelIds, authorIds: [authorId], beforeId, limit: 1 }))[0];
  }

  /**
   * Says whether a channel is recorded.
   *
   * @param channelId The channel.
   * @returns Whether it is.
   */
  async hasChannel(channelId: string): Promise<boolean> {
    return this.database.run((db: Prisma.TransactionClient) => hasChannel(db, { id: channelId }));
  }

  /**
   * Records a channel, replacing what was recorded about it.
   *
   * @param channel The channel.
   * @returns Once it is stored.
   */
  async saveChannel(channel: ChannelInfo): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => saveChannel(db, channel));
  }

  /**
   * Lists the recorded channels of a server.
   *
   * @param guildId The server.
   * @returns Its channels and threads.
   */
  async channelsIn(guildId: string): Promise<ChannelInfo[]> {
    const channels = await this.database.run((db: Prisma.TransactionClient) => getChannelsByGuild(db, { guildId }));
    return channels.map(({ id, guildId, threadParentId, privateThread }: Channel): ChannelInfo => {
      return { id, guildId, threadParentId, privateThread };
    });
  }

  /**
   * Reads how far a channel's history has been read.
   *
   * @param channelId The channel.
   * @returns The stretch, or undefined when nothing has been read.
   */
  async getSync(channelId: string): Promise<SyncState | undefined> {
    const sync: ChannelSync | undefined = await this.database.run((db: Prisma.TransactionClient) =>
      getChannelSync(db, { channelId }),
    );
    return sync && { newestId: sync.newestId, oldestId: sync.oldestId, reachedStart: sync.reachedStart };
  }

  /**
   * Records how far a channel's history has been read.
   *
   * @param channelId The channel.
   * @param state The stretch.
   * @returns Once it is stored.
   */
  async saveSync(channelId: string, state: SyncState): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => saveChannelSync(db, { channelId, ...state }));
  }

  /**
   * Changes parts of a recorded stretch and leaves the rest as it is. Nothing happens when none is recorded.
   *
   * @param channelId The channel.
   * @param change The parts to change.
   * @returns Once it is stored.
   */
  async updateSync(channelId: string, change: Partial<SyncState>): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => updateChannelSync(db, { channelId, ...change }));
  }

  /**
   * Moves the newest end of a recorded stretch forward to a message, never back.
   *
   * @param channelId The channel.
   * @param messageId The message.
   * @returns Once it is stored.
   */
  async advanceNewest(channelId: string, messageId: string): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => advanceChannelSync(db, { channelId, messageId }));
  }

  /**
   * Closes the database once the work asked for is done.
   *
   * @returns Once it is closed.
   */
  async close(): Promise<void> {
    await this.database.close();
  }
}
