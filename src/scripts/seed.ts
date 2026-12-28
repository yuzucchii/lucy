// Makes a new database with example rows for every model. Usage: npm run seed -- [file, default data/seed.db]
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { type Database, openDatabase } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  addAuditEvent,
  addReminder,
  addUsageTokens,
  countQuestion,
  getAccessEntryCount,
  getAgentChannelCount,
  getAuditEventCount,
  getChannelCount,
  getChannelSyncCount,
  getCommandRegistrationCount,
  getDeletedMessageCount,
  getKnowledgeNoteCount,
  getLucyChannelCount,
  getMessageCount,
  getMessageFtsConfigCount,
  getMessageFtsCount,
  getMessageFtsDataCount,
  getMessageFtsDocsizeCount,
  getMessageFtsIdxCount,
  getPersonSettingCount,
  getProfileCount,
  getProfileCursorCount,
  getProfileOptOutCount,
  getReminderCount,
  getSpawnedAgentCount,
  getUsageDayCount,
  getVocabCount,
  getVocabDeleteCount,
  getVocabFtsConfigCount,
  getVocabFtsCount,
  getVocabFtsDataCount,
  getVocabFtsDocsizeCount,
  getVocabFtsIdxCount,
  recordProfileOptOut,
  saveAccessEntry,
  saveAgentChannel,
  saveCommandRegistration,
  saveKnowledgeNote,
  saveLucyChannel,
  savePersonSetting,
  saveProfile,
  saveProfileCursor,
} from '../models';
import { MessageStore, type StoredMessage } from '../storage/messageStore';
import { SpawnLog } from '../storage/spawnLog';

/** Where the seed writes when no file is given. */
export const SEED_FILE = 'data/seed.db';
/** Where the bot keeps its database unless `DATABASE_PATH` says otherwise. */
const DEFAULT_LIVE_FILE = 'data/chatbot.db';

const GUILD_ID = '900000000000000001';
const GENERAL_ID = '900000000000000010';
const THREAD_ID = '900000000000000011';
const FIRST_MESSAGE = 1_100_000_000_000_000_000n;

/** The number of rows of every model. */
export interface SeedCounts {
  /** Channels made for agents. */
  readonly agent_channels: number;
  /** Channels where the bot answers without a mention. */
  readonly lucy_channels: number;
  /** People and roles with an entry about what they may do. */
  readonly access_entries: number;
  /** Recorded actions of the audit trail. */
  readonly audit_events: number;
  /** Days on which someone used the bot, each person's counted for itself. */
  readonly usage_days: number;
  /** Reminders that are still to come. */
  readonly reminders: number;
  /** Notes servers wrote down for the bot. */
  readonly knowledge_notes: number;
  /** People who set something for themselves. */
  readonly person_settings: number;
  /** Recorded channels and threads. */
  readonly channels: number;
  /** Channels with a recorded history position. */
  readonly channel_sync: number;
  /** Servers that were given the slash commands. */
  readonly command_registrations: number;
  /** Ids kept so that deleted messages do not come back. */
  readonly deleted_messages: number;
  /** Stored messages. */
  readonly messages: number;
  /** Messages the full-text index can return. */
  readonly messages_fts: number;
  /** Settings the message index keeps about itself. */
  readonly messages_fts_config: number;
  /** Blocks of the message index. */
  readonly messages_fts_data: number;
  /** Messages whose word count the message index records. */
  readonly messages_fts_docsize: number;
  /** Entries of the message index's page directory. */
  readonly messages_fts_idx: number;
  /** People with a profile file. */
  readonly profiles: number;
  /** People no profile is made of. */
  readonly profile_opt_outs: number;
  /** Channels profiles have been made from. */
  readonly profile_cursors: number;
  /** Agents the bot started. */
  readonly spawned_agents: number;
  /** Words seen in messages. */
  readonly vocab: number;
  /** Shortened spellings that find a word despite a typo. */
  readonly vocab_deletes: number;
  /** Words the trigram index can return. */
  readonly vocab_fts: number;
  /** Settings the word index keeps about itself. */
  readonly vocab_fts_config: number;
  /** Blocks of the word index. */
  readonly vocab_fts_data: number;
  /** Words whose length the word index records. */
  readonly vocab_fts_docsize: number;
  /** Entries of the word index's page directory. */
  readonly vocab_fts_idx: number;
}

const targetSchema = z.string().regex(/\S/, 'Name the file to seed.').default(SEED_FILE);
const databasePathSchema = z.string('DATABASE_PATH is not text.').trim().optional();

/**
 * Says why the seed may not write to a file. It only ever makes new databases, and never the bot's own, so that it
 * cannot add to real history or write to the search tables of a database in use.
 *
 * @param target The file the seed was asked to write.
 * @param env The environment, for `DATABASE_PATH`.
 * @returns The reason, or undefined when the file may be written.
 */
export function seedRefusal(target: string, env: NodeJS.ProcessEnv): string | undefined {
  const live = [DEFAULT_LIVE_FILE, databasePathSchema.parse(env.DATABASE_PATH) || DEFAULT_LIVE_FILE];
  if (live.some((path: string): boolean => resolve(path) === resolve(target))) {
    return `${target} is the bot's database. The seed never writes to it.`;
  }
  if (lstatSync(target, { throwIfNoEntry: false })) {
    return `${target} exists already. The seed only makes new databases: name a file that is not there.`;
  }
  return undefined;
}

function exampleMessage(n: number, content: string, overrides: Partial<StoredMessage> = {}): StoredMessage {
  return {
    id: String(FIRST_MESSAGE + BigInt(n)),
    guildId: GUILD_ID,
    channelId: GENERAL_ID,
    authorId: '800000000000000001',
    authorName: 'alice',
    content,
    attachments: [],
    extraText: '',
    createdAt: Date.UTC(2026, 0, 1) + n * 60_000,
    editedAt: null,
    botExchange: false,
    ...overrides,
  };
}

async function countRows(database: Database): Promise<SeedCounts> {
  return database.run(async (db: Prisma.TransactionClient): Promise<SeedCounts> => ({
    agent_channels: await getAgentChannelCount(db),
    lucy_channels: await getLucyChannelCount(db),
    access_entries: await getAccessEntryCount(db),
    audit_events: await getAuditEventCount(db),
    usage_days: await getUsageDayCount(db),
    reminders: await getReminderCount(db),
    knowledge_notes: await getKnowledgeNoteCount(db),
    person_settings: await getPersonSettingCount(db),
    channels: await getChannelCount(db),
    channel_sync: await getChannelSyncCount(db),
    command_registrations: await getCommandRegistrationCount(db),
    deleted_messages: await getDeletedMessageCount(db),
    messages: await getMessageCount(db),
    messages_fts: await getMessageFtsCount(db),
    messages_fts_config: await getMessageFtsConfigCount(db),
    messages_fts_data: await getMessageFtsDataCount(db),
    messages_fts_docsize: await getMessageFtsDocsizeCount(db),
    messages_fts_idx: await getMessageFtsIdxCount(db),
    profiles: await getProfileCount(db),
    profile_opt_outs: await getProfileOptOutCount(db),
    profile_cursors: await getProfileCursorCount(db),
    spawned_agents: await getSpawnedAgentCount(db),
    vocab: await getVocabCount(db),
    vocab_deletes: await getVocabDeleteCount(db),
    vocab_fts: await getVocabFtsCount(db),
    vocab_fts_config: await getVocabFtsConfigCount(db),
    vocab_fts_data: await getVocabFtsDataCount(db),
    vocab_fts_docsize: await getVocabFtsDocsizeCount(db),
    vocab_fts_idx: await getVocabFtsIdxCount(db),
  }));
}

/** Allows a person to use the bot, and stores what they and the owner then did with it. */
async function addExampleUse(db: Prisma.TransactionClient, at: number): Promise<void> {
  const userId = '800000000000000002';
  const ownerId = '800000000000000009';
  const timeZone = 'Europe/Berlin';
  await saveAccessEntry(db, {
    subjectKind: 'user',
    subjectId: userId,
    guildId: null,
    level: 'member',
    granted: ['knowledge'],
    withheld: [],
    dailyQuestions: 50,
    expiresAt: null,
    addedBy: ownerId,
    addedAt: at,
  });
  await addAuditEvent(db, { at, actorId: ownerId, action: 'access-added', subject: userId, detail: 'member' });
  await countQuestion(db, { userId, day: '2026-01-01', limit: 50 });
  await addUsageTokens(db, { userId, day: '2026-01-01', promptTokens: 1_200, completionTokens: 90 });
  await savePersonSetting(db, { userId, timeZone });
  await addReminder(db, {
    userId,
    guildId: GUILD_ID,
    channelId: GENERAL_ID,
    messageId: String(FIRST_MESSAGE + 1n),
    text: 'Check the new dashboard.',
    dueAt: at + 24 * 60 * 60_000,
    repeat: 'none',
    timeZone,
    private: false,
    createdAt: at,
  });
  await saveKnowledgeNote(db, {
    guildId: GUILD_ID,
    title: 'Deployments',
    text: 'We ship on Fridays.',
    authorId: ownerId,
    updatedAt: at,
  });
}

/**
 * Fills a new database the way the bot does, so that every table gets rows: the search tables are filled by the
 * bot's own triggers and word index, never written to directly.
 *
 * @param database The empty database.
 * @returns How many rows each model has afterwards.
 */
export async function seedDatabase(database: Database): Promise<SeedCounts> {
  const store = new MessageStore(database);
  await store.saveChannel({ id: GENERAL_ID, guildId: GUILD_ID, threadParentId: null, privateThread: false });
  await store.saveChannel({ id: THREAD_ID, guildId: GUILD_ID, threadParentId: GENERAL_ID, privateThread: true });

  const deleted = exampleMessage(4, 'This message gets deleted again.');
  await store.upsert([
    exampleMessage(1, 'The deployment schedule moved: we ship the new dashboard on Friday.'),
    exampleMessage(2, 'Meeting notes are attached.', {
      authorId: '800000000000000002',
      authorName: 'bob',
      attachments: [{ name: 'notes.pdf', url: 'https://cdn.example/notes.pdf' }],
    }),
    exampleMessage(3, 'Who wants pineapple on the pizza?', { channelId: THREAD_ID, editedAt: Date.UTC(2026, 0, 2) }),
    deleted,
    exampleMessage(5, 'where is the deployment message?', { botExchange: true }),
  ]);
  await store.delete([deleted.id]);
  await store.saveSync(GENERAL_ID, {
    newestId: String(FIRST_MESSAGE + 5n),
    oldestId: String(FIRST_MESSAGE + 1n),
    reachedStart: true,
  });
  await new SpawnLog(database).add('example-agent', Date.UTC(2026, 0, 1));
  await database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
    const addedAt = Date.UTC(2026, 0, 1);
    await saveAgentChannel(db, {
      channelId: '900000000000000020',
      guildId: GUILD_ID,
      agentName: 'example-agent',
      lastMessageId: null,
    });
    await saveLucyChannel(db, { guildId: GUILD_ID, channelId: '900000000000000021' });
    await saveCommandRegistration(db, { guildId: GUILD_ID, digest: '0'.repeat(64), joinedAt: addedAt });
    await addExampleUse(db, addedAt);
    await saveProfile(db, { userId: '800000000000000001', updatedAt: addedAt, detailCount: 2 });
    await recordProfileOptOut(db, { userId: '800000000000000003', optedOutAt: addedAt });
    await saveProfileCursor(db, { channelId: GENERAL_ID, messageId: String(FIRST_MESSAGE + 5n) });
  });

  return countRows(database);
}

/**
 * Seeds a new database file and prints the rows of each model.
 *
 * @param argument The file to make, as typed on the command line. Without one it is {@link SEED_FILE}.
 * @param env The environment, for `DATABASE_PATH`.
 * @returns Once the database is written and closed.
 */
export async function runSeed(argument: string | undefined, env: NodeJS.ProcessEnv): Promise<void> {
  const read = targetSchema.safeParse(argument);
  if (!read.success) {
    throw new Error(read.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
  }
  const target = read.data;
  const refusal = seedRefusal(target, env);
  if (refusal) throw new Error(refusal);
  const database = await openDatabase(target);
  try {
    const counts = await seedDatabase(database);
    console.log(`Seeded ${target}:`);
    console.table(counts);
  } finally {
    await database.close();
  }
}

if (require.main === module) {
  runSeed(process.argv[2], process.env).catch((error: unknown): void => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
