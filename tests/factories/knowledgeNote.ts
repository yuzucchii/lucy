import type { KnowledgeNote } from '../../src/models/knowledgeNote/domain';
import type { SaveKnowledgeNoteInput } from '../../src/models/knowledgeNote/dto';

/**
 * The input that stores a note.
 *
 * @param overrides The fields that matter to the test.
 * @returns The input.
 */
export function makeSaveKnowledgeNoteInput(overrides: Partial<SaveKnowledgeNoteInput> = {}): SaveKnowledgeNoteInput {
  return {
    guildId: '900000000000000001',
    title: 'House rules',
    text: 'Be kind.',
    authorId: '800000000000000002',
    updatedAt: 1_767_225_600_000,
    ...overrides,
  };
}

/**
 * A note as the database gives it: the first one stored.
 *
 * @param overrides The fields that matter to the test.
 * @returns The note.
 */
export function makeKnowledgeNote(overrides: Partial<KnowledgeNote> = {}): KnowledgeNote {
  return { id: 1, ...makeSaveKnowledgeNoteInput(), ...overrides };
}
