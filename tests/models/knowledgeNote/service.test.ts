import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { KnowledgeNote } from '../../../src/models/knowledgeNote/domain';
import type { SaveKnowledgeNoteInput } from '../../../src/models/knowledgeNote/dto';
import { KnowledgeNoteMissingError, KnowledgeNoteValidationError } from '../../../src/models/knowledgeNote/errors';
import {
  changeKnowledgeNote,
  getKnowledgeNote,
  getKnowledgeNoteCount,
  getKnowledgeNotes,
  removeKnowledgeNote,
  saveKnowledgeNote,
} from '../../../src/models/knowledgeNote/service';
import { makeKnowledgeNote, makeSaveKnowledgeNoteInput } from '../../factories/knowledgeNote';

const NOTE = makeKnowledgeNote();
const { guildId } = NOTE;
const OTHER_GUILD = '900000000000000002';

describe('knowledgeNote service', () => {
  let database: Database;

  const save = (overrides: Partial<SaveKnowledgeNoteInput> = {}): Promise<KnowledgeNote> =>
    database.run((db: Prisma.TransactionClient) => saveKnowledgeNote(db, makeSaveKnowledgeNoteInput(overrides)));
  const get = (title: string): Promise<KnowledgeNote | undefined> =>
    database.run((db: Prisma.TransactionClient) => getKnowledgeNote(db, { guildId, title }));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await save();
  });
  afterEach(() => database.close());

  test('saveKnowledgeNote replaces the note of the same title, whatever its capitals', async () => {
    const changed = await save({ title: 'HOUSE rules', text: 'Be kinder.', authorId: '800000000000000005', updatedAt: 9 });
    expect(changed).toEqual(
      makeKnowledgeNote({ title: 'HOUSE rules', text: 'Be kinder.', authorId: '800000000000000005', updatedAt: 9 }),
    );
    expect(await get('house rules')).toEqual(changed);

    await save({ title: 'Öffnungszeiten' });
    await save({ title: 'öffnungszeiten', text: 'Nine to five.' });
    expect((await get('ÖFFNUNGSZEITEN'))?.text).toBe('Nine to five.');
    expect(await database.run(getKnowledgeNoteCount)).toBe(2);
  });

  test('saveKnowledgeNote keeps the same title of another server apart', async () => {
    await save({ guildId: OTHER_GUILD, text: 'Anything goes.' });
    expect(await get('House rules')).toEqual(NOTE);
    expect(await database.run(getKnowledgeNoteCount)).toBe(2);
  });

  test('saveKnowledgeNote refuses bad input', async () => {
    for (const bad of [{ title: ' ' }, { text: '' }, { guildId: 'here' }, { authorId: '' }, { updatedAt: 0.5 }]) {
      await expect(save(bad)).rejects.toThrow(KnowledgeNoteValidationError);
    }
    expect(await database.run(getKnowledgeNoteCount)).toBe(1);
  });

  test('changeKnowledgeNote gives a note another title and removes the one that had it', async () => {
    const change = (overrides: Partial<KnowledgeNote>): Promise<KnowledgeNote> =>
      database.transaction((db: Prisma.TransactionClient) => changeKnowledgeNote(db, makeKnowledgeNote(overrides)));
    await save({ title: 'Öffnungszeiten' });

    expect(await change({ title: 'HOUSE rules' })).toEqual(makeKnowledgeNote({ title: 'HOUSE rules' }));
    expect(await database.run(getKnowledgeNoteCount)).toBe(2);
    const changed = makeKnowledgeNote({ title: 'öffnungszeiten', text: 'Nine to five.' });
    expect(await change(changed)).toEqual(changed);
    expect(await get('Öffnungszeiten')).toEqual(changed);
    expect(await get('house rules')).toBeUndefined();
    expect(await database.run(getKnowledgeNoteCount)).toBe(1);
  });

  test('changeKnowledgeNote refuses a note that server does not have, and bad input', async () => {
    const change = (overrides: Partial<KnowledgeNote>): Promise<KnowledgeNote> =>
      database.transaction((db: Prisma.TransactionClient) => changeKnowledgeNote(db, makeKnowledgeNote(overrides)));

    await expect(change({ id: 99 })).rejects.toThrow(KnowledgeNoteMissingError);
    await expect(change({ guildId: OTHER_GUILD })).rejects.toThrow(KnowledgeNoteMissingError);
    await expect(change({ id: 0 })).rejects.toThrow(KnowledgeNoteValidationError);
    expect(await get('house rules')).toEqual(NOTE);
  });

  test('getKnowledgeNotes lists the notes of one server by title', async () => {
    const first = await save({ title: 'arrival' });
    await save({ guildId: OTHER_GUILD });
    const list = (guild: string): Promise<KnowledgeNote[]> =>
      database.run((db: Prisma.TransactionClient) => getKnowledgeNotes(db, { guildId: guild }));
    expect(await list(guildId)).toEqual([first, NOTE]);
    await expect(list('')).rejects.toThrow(KnowledgeNoteValidationError);
  });

  test('getKnowledgeNote returns a note or nothing', async () => {
    expect(await get('house rules')).toEqual(NOTE);
    expect(await get('parking')).toBeUndefined();
    await expect(get('')).rejects.toThrow(KnowledgeNoteValidationError);
  });

  test('removeKnowledgeNote says whether there was one', async () => {
    const remove = (title: string): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => removeKnowledgeNote(db, { guildId, title }));
    expect(await remove('HOUSE RULES')).toBe(true);
    expect(await remove('HOUSE RULES')).toBe(false);
    await expect(remove('')).rejects.toThrow(KnowledgeNoteValidationError);
  });

  test('getKnowledgeNoteCount counts the notes', async () => {
    expect(await database.run(getKnowledgeNoteCount)).toBe(1);
  });
});
