import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { KnowledgeNote } from '../../../src/models/knowledgeNote/domain';
import { toKnowledgeNote } from '../../../src/models/knowledgeNote/mapper';
import {
  countKnowledgeNotes,
  deleteKnowledgeNoteById,
  findKnowledgeNoteById,
  findKnowledgeNoteByTitle,
  findKnowledgeNotesByGuildId,
  insertKnowledgeNote,
  updateKnowledgeNote,
} from '../../../src/models/knowledgeNote/repository';
import { toNewKnowledgeNotePrisma } from '../../../src/models/knowledgeNote/reverseMapper';
import { makeKnowledgeNote, makeSaveKnowledgeNoteInput } from '../../factories/knowledgeNote';

const { guildId } = makeKnowledgeNote();
const OTHER_GUILD = '900000000000000002';
const NEW_ROW = {
  guild_id: '900000000000000001',
  title: 'House rules',
  text: 'Be kind.',
  author_id: '800000000000000002',
  updated_at: 1_767_225_600_000n,
};

describe('knowledgeNote repository', () => {
  let database: Database;

  const find = (title: string, guild: string = guildId): Promise<KnowledgeNote | undefined> =>
    database.run((db: Prisma.TransactionClient) => findKnowledgeNoteByTitle(db, guild, title));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await insertKnowledgeNote(db, makeSaveKnowledgeNoteInput());
      await insertKnowledgeNote(db, makeSaveKnowledgeNoteInput({ title: 'Öffnungszeiten' }));
      await insertKnowledgeNote(db, makeSaveKnowledgeNoteInput({ title: 'parking' }));
      await insertKnowledgeNote(db, makeSaveKnowledgeNoteInput({ guildId: OTHER_GUILD }));
    });
  });
  afterEach(() => database.close());

  test('toKnowledgeNote reads a row', () => {
    expect(toKnowledgeNote({ id: 1, ...NEW_ROW })).toEqual(makeKnowledgeNote());
  });

  test('toNewKnowledgeNotePrisma gives the row without a number', () => {
    expect(toNewKnowledgeNotePrisma(makeSaveKnowledgeNoteInput())).toEqual(NEW_ROW);
  });

  test('insertKnowledgeNote gives the note back with its number, and refuses a second one of the title', async () => {
    const input = makeSaveKnowledgeNoteInput({ title: 'Wifi' });
    expect(await database.run((db: Prisma.TransactionClient) => insertKnowledgeNote(db, input))).toEqual({
      id: 5,
      ...input,
    });
    await expect(
      database.run((db: Prisma.TransactionClient) => insertKnowledgeNote(db, { ...input, title: 'WIFI' })),
    ).rejects.toThrow('Unique constraint');
  });

  test('updateKnowledgeNote replaces everything the note says and keeps its number', async () => {
    const input = makeSaveKnowledgeNoteInput({ title: 'HOUSE RULES', text: 'Be kinder.', authorId: '5', updatedAt: 7 });
    expect(await database.run((db: Prisma.TransactionClient) => updateKnowledgeNote(db, 1, input))).toEqual({
      id: 1,
      ...input,
    });
    expect(await find('house rules')).toEqual({ id: 1, ...input });
  });

  test('findKnowledgeNotesByGuildId orders by title, whatever the capitals and accents', async () => {
    const notes = await database.run((db: Prisma.TransactionClient) => findKnowledgeNotesByGuildId(db, guildId));
    expect(notes.map((note: KnowledgeNote) => note.title)).toEqual(['House rules', 'Öffnungszeiten', 'parking']);
  });

  test('findKnowledgeNoteByTitle finds a title in any capitals, in that server only', async () => {
    expect(await find('hOUSE Rules')).toEqual(makeKnowledgeNote());
    expect((await find('house rules', OTHER_GUILD))?.id).toBe(4);
    expect((await find('ÖFFNUNGSZEITEN'))?.id).toBe(2);
    expect((await find('öffnungszeiten'))?.id).toBe(2);
    expect(await find('parking', OTHER_GUILD)).toBeUndefined();
    expect(await find('house')).toBeUndefined();
  });

  test('findKnowledgeNoteById gives the note of a number or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findKnowledgeNoteById(db, 1))).toEqual(makeKnowledgeNote());
    expect(await database.run((db: Prisma.TransactionClient) => findKnowledgeNoteById(db, 99))).toBeUndefined();
  });

  test('deleteKnowledgeNoteById says how many it removed', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => deleteKnowledgeNoteById(db, 1))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => deleteKnowledgeNoteById(db, 1))).toBe(0);
  });

  test('countKnowledgeNotes counts the notes of all servers', async () => {
    expect(await database.run(countKnowledgeNotes)).toBe(4);
  });
});
