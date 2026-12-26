import { z } from 'zod';

const id = z.int64().positive();
const limit = z.number().int().positive();

/** Validates {@link FindVocabFtsDataInput}. */
export const findVocabFtsDataInputSchema = z.strictObject({ id });

/** Validates {@link ListVocabFtsDatasInput}. */
export const listVocabFtsDatasInputSchema = z.strictObject({ limit });
