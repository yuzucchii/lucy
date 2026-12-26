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
  getMessage,
  getRecentMessages,
  type Message,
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
