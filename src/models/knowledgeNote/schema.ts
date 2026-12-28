import { z } from 'zod';

const snowflake = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const text = z.string().regex(/\S/, 'Expected some text');

/** Validates {@link SaveKnowledgeNoteInput}. */
export const saveKnowledgeNoteInputSchema = z.strictObject({
  guildId: snowflake,
  title: text,
  text,
  authorId: snowflake,
  updatedAt: z.number().int(),
});

/** Validates {@link ChangeKnowledgeNoteInput}. */
export const changeKnowledgeNoteInputSchema = saveKnowledgeNoteInputSchema.extend({ id: z.number().int().positive() });

/** Validates {@link FindKnowledgeNotesInput}. */
export const findKnowledgeNotesInputSchema = z.strictObject({ guildId: snowflake });

/** Validates {@link FindKnowledgeNoteInput}. */
export const findKnowledgeNoteInputSchema = z.strictObject({ guildId: snowflake, title: text });
