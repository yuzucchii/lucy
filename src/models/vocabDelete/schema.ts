import { z } from 'zod';

const variant = z.string().min(1);
const wordId = z.number().int().positive();
const limit = z.number().int().positive();

/** A row of `vocab_deletes` joined with its word, returned by raw SQL. */
export const vocabDeleteWithWordRowSchema = z.strictObject({ variant, word_id: wordId, word: z.string().min(1) });

/** Validates {@link AddVocabDeletesInput}. */
export const addVocabDeletesInputSchema = z.strictObject({ entries: z.array(z.strictObject({ variant, wordId })) });

/** Validates {@link FindVocabDeletesByVariantsInput}. */
export const findVocabDeletesByVariantsInputSchema = z.strictObject({ variants: z.array(variant), limit });

/** Validates {@link FindVocabDeleteInput}. */
export const findVocabDeleteInputSchema = z.strictObject({ variant, wordId });
