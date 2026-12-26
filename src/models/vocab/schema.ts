import { z } from 'zod';

const id = z.number().int().positive();
const word = z.string().min(1);
const limit = z.number().int().positive();

/** A row of `vocab` returned by raw SQL. */
export const vocabRowSchema = z.strictObject({ id, word });

/** Validates {@link LearnVocabInput}. */
export const learnVocabInputSchema = z.strictObject({ words: z.array(word) });

/** Validates {@link FindVocabByWordsInput}. */
export const findVocabByWordsInputSchema = z.strictObject({ words: z.array(word) });

/** Validates {@link FindVocabByPrefixInput}. */
export const findVocabByPrefixInputSchema = z.strictObject({ prefix: word, limit });

/** Validates {@link FindVocabInput}. */
export const findVocabInputSchema = z.strictObject({ id });
