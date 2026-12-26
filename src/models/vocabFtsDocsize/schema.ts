import { z } from 'zod';

const id = z.number().int().positive();
const limit = z.number().int().positive();

/** A row of `vocab_fts_docsize`, with its id as a number. */
export const vocabFtsDocsizeRowSchema = z.strictObject({ id, sz: z.instanceof(Uint8Array).nullable() });

/** Validates {@link FindVocabFtsDocsizeInput}. */
export const findVocabFtsDocsizeInputSchema = z.strictObject({ id });

/** Validates {@link ListVocabFtsDocsizesInput}. */
export const listVocabFtsDocsizesInputSchema = z.strictObject({ limit });
