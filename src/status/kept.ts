import { z } from 'zod';
import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { getChannelCount } from '../models/channel';
import { getKnowledgeNoteCount } from '../models/knowledgeNote';
import { getMessageCount } from '../models/message';
import { getReminderCount } from '../models/reminder';

/** How much the bot keeps, of all servers together. */
export interface Kept {
  /** Stored messages. */
  readonly messages: number;
  /** Channels and threads they can be from. */
  readonly channels: number;
  /** Notes about servers. */
  readonly notes: number;
  /** Reminders that are still to come. */
  readonly reminders: number;
  /** The size of the database, in bytes. */
  readonly bytes: number;
}

const sizeSchema = z.tuple([z.object({ bytes: z.coerce.number().nonnegative() })]);

/** Asks SQLite itself, which knows its size wherever the database is, also in memory. */
async function sizeOf(db: Prisma.TransactionClient): Promise<number> {
  const rows: unknown = await db.$queryRaw`
    SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()`;
  return sizeSchema.parse(rows)[0].bytes;
}

/**
 * Counts what the bot keeps.
 *
 * @param database The open database.
 * @returns The numbers.
 */
export async function readKept(database: Database): Promise<Kept> {
  return database.run(async (db: Prisma.TransactionClient): Promise<Kept> => ({
    messages: await getMessageCount(db),
    channels: await getChannelCount(db),
    notes: await getKnowledgeNoteCount(db),
    reminders: await getReminderCount(db),
    bytes: await sizeOf(db),
  }));
}
