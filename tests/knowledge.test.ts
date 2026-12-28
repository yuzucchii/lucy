import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LIMITS } from '../src/config';
import type { Actor } from '../src/access';
import { estimateTokens } from '../src/context/tokens';
import type { Knowledge, SaveOutcome } from '../src/knowledge/knowledge';
import { versionOf } from '../src/knowledge/noteDraft';
import { openDatabase } from '../src/database';
import { NoteShelf } from '../src/knowledge/noteShelf';
import { OpenQuestions } from '../src/knowledge/openQuestions';
import { ALICE, BOB, OWNER, setup, type TestWorld } from './fakeDiscord';

const OTHER_GUILD = '900000000000000099';
const admin: Actor = { id: BOB.id, roleIds: [] };
const member: Actor = { id: ALICE.id, roleIds: [] };

let world: TestWorld;
let knowledge: Knowledge;
let guildId: string;

beforeEach(async () => {
  world = await setup({
    allowed: [
      [ALICE, 'member'],
      [BOB, 'admin'],
    ],
  });
  ({ knowledge } = world.services);
  guildId = world.guild.id;
});
afterEach(async () => {
  await world.close();
});

const save = (title: string, text: string, guild: string = guildId): Promise<SaveOutcome> =>
  knowledge.save(admin, guild, { title, text });

describe('an answer', () => {
  /** Asks as a member and gives back what the model was shown. */
  const prompt = async (question: string): Promise<string> => {
    await world.post(question, { author: ALICE, mention: true });
    return world.model.prompts.at(-1) ?? '';
  };

  test('is written with the note that fits the question, and only the titles of the others', async () => {
    await save('Parking', 'Behind the house, code 4711.');
    await save('Weekly meeting', 'Thursday at 19:00.');
    await save('Bank', 'Elsewhere.', OTHER_GUILD);

    const shown = await prompt('when is the next meating?');

    expect(shown).toContain('Server notes:\n    Weekly meeting: Thursday at 19:00.\n    Other notes');
    expect(shown).toContain('"Parking"');
    expect(shown).not.toContain('4711');
    expect(shown).not.toContain('Bank');
  });

  test('follows each change at once, and a restart', async () => {
    expect(await prompt('where is the parking?')).not.toContain('Server notes:');
    await save('Parking', 'Behind the house.');
    expect(await prompt('where is the parking?')).toContain('Parking: Behind the house.');

    const note = await knowledge.find(guildId, 'Parking');
    if (!note) throw new Error('There is no note.');
    await knowledge.save(admin, guildId, { title: 'Parking', text: 'In front.', edits: versionOf(note) });
    expect(await prompt('where is the parking?')).toContain('Parking: In front.');

    await world.restart();
    expect(await prompt('where is the parking?')).toContain('Parking: In front.');

    const changed = await world.services.knowledge.find(guildId, 'Parking');
    if (!changed) throw new Error('There is no note.');
    expect(await world.services.knowledge.remove(admin, guildId, versionOf(changed))).toBe('removed');
    expect(await prompt('where is the parking?')).not.toContain('Server notes:');
  });
});

describe('Knowledge', () => {
  test('saves and removes nothing for someone without the permission, whoever calls it', async () => {
    await save('Parking', 'Behind the house.');
    const [note] = await knowledge.list(guildId);
    if (!note) throw new Error('There is no note.');

    await expect(knowledge.save(member, guildId, { title: 'Bank', text: 'x' })).rejects.toThrow('"Knowledge"');
    await expect(knowledge.remove(member, guildId, versionOf(note))).rejects.toThrow('"Knowledge"');
    expect(await knowledge.list(guildId)).toEqual([note]);
  });

  test('writes nothing for someone who loses the permission while the database is busy', async () => {
    await knowledge.list(guildId);
    const saving = save('Parking', 'Behind the house.');
    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member' });

    await expect(saving).rejects.toThrow('"Knowledge"');
    expect(await knowledge.list(guildId)).toEqual([]);
  });

  test('takes two ways to write a title in Unicode for one', async () => {
    await save('Cafe\u0301', 'Open.');

    expect((await knowledge.list(guildId))[0]?.title).toBe('Caf\u00e9');
    expect((await knowledge.find(guildId, 'CAFE\u0301'))?.text).toBe('Open.');
    expect((await save('CAF\u00c9', 'Closed.')).kind).toBe('asked');
  });

  test('gives no more tokens of notes than asked for, and none for a server without notes', async () => {
    for (let i = 0; i < 20; i++) await save(`Room ${i}`, `garden ${'語'.repeat(200)}`);

    const text = await knowledge.forPrompt(guildId, 'garden', LIMITS.serverNoteTokens);
    expect(estimateTokens(text)).toBeLessThanOrEqual(LIMITS.serverNoteTokens);
    expect(text).toMatch(/^Room \d+: garden/);
    expect(await knowledge.forPrompt(OTHER_GUILD, 'garden', LIMITS.serverNoteTokens)).toBe('');
  });

  test('reads the notes again after the database could not be read', async () => {
    const database = await openDatabase(':memory:');
    try {
      const shelf = new NoteShelf(database);
      vi.spyOn(database, 'run').mockRejectedValueOnce(new Error('disk full'));

      await expect(shelf.of(guildId)).rejects.toThrow('disk full');
      expect(await shelf.of(guildId)).toEqual([]);
    } finally {
      await database.close();
    }
  });

  test('waits for the database only for the first question of a server', async () => {
    await save('Parking', 'Behind the house.');
    await knowledge.forPrompt(guildId, 'parking', 800);
    await world.services.store.close();

    expect(await knowledge.forPrompt(guildId, 'parking', 800)).toBe('Parking: Behind the house.');
  });
});

describe('a question that was asked back', () => {
  test('is not forgotten while its answer is at work, and has the full time once it is open again', () => {
    vi.useFakeTimers();
    try {
      const questions = new OpenQuestions<string, string>(Date.now);
      const id = questions.ask('1', 'what was written');
      vi.advanceTimersByTime(15 * 60_000 - 1);
      expect(questions.answer('1', id)).toEqual({ kind: 'open', about: 'what was written' });
      vi.advanceTimersByTime(60_000);
      expect(questions.answer('1', id)).toEqual({ kind: 'at-work' });

      questions.reopen(id);
      vi.advanceTimersByTime(15 * 60_000 - 1);
      expect(questions.answer('1', id).kind).toBe('open');
      questions.settle(id, 'saved');
      vi.advanceTimersByTime(15 * 60_000 - 1);
      expect(questions.answer('2', id).kind).toBe('not-yours');
      expect(questions.answer('1', id)).toEqual({ kind: 'settled', outcome: 'saved' });
      vi.advanceTimersByTime(1);
      expect(questions.answer('1', id).kind).toBe('too-late');
    } finally {
      vi.useRealTimers();
    }
  });

  test('is forgotten after 15 minutes, also when nobody asks anything else', () => {
    vi.useFakeTimers();
    try {
      const questions = new OpenQuestions<string, string>(() => 0);
      const id = questions.ask('1', 'what was written');
      vi.advanceTimersByTime(15 * 60_000 - 1);
      expect(questions.answer('2', id).kind).toBe('not-yours');
      vi.advanceTimersByTime(1);
      // The clock it is given stands still: it is the text itself that is gone.
      expect(questions.answer('1', id).kind).toBe('too-late');
    } finally {
      vi.useRealTimers();
    }
  });
});
