import { z } from 'zod';

const segid = z.number().int().positive();
const term = z.instanceof(Uint8Array);
const limit = z.number().int().positive();

/** A row of `vocab_fts_idx` returned by raw SQL, with `term` selected as hexadecimal. */
export const vocabFtsIdxRowSchema = z.strictObject({
  // The columns have no type, so SQLite's integers arrive as `bigint`.
  segid: z.bigint(),
  term: z.string().regex(/^(?:[0-9A-F]{2})*$/),
  pgno: z.bigint().nullable(),
});

/** Validates {@link FindVocabFtsIdxInput}. */
export const findVocabFtsIdxInputSchema = z.strictObject({ segid, term });

/** Validates {@link ListVocabFtsIdxsInput}. */
export const listVocabFtsIdxsInputSchema = z.strictObject({ limit });
