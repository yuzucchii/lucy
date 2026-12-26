import { z } from 'zod';

const rowid = z.number().int().positive();
const word = z.string().min(1);
const limit = z.number().int().positive();

/** A row of `vocab_fts`, from raw SQL or from Prisma with its rowid as a number. */
export const vocabFtsRowSchema = z.strictObject({ rowid, word });

/** Validates {@link IndexVocabWordsInput}. */
export const indexVocabWordsInputSchema = z.strictObject({ words: z.array(z.strictObject({ id: rowid, word })) });

/** Validates {@link SearchVocabFtsInput}. */
export const searchVocabFtsInputSchema = z.strictObject({ match: z.string().min(1), limit });

/** Validates {@link FindVocabFtsInput}. */
export const findVocabFtsInputSchema = z.strictObject({ rowid });
