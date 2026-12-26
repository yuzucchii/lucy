import { z } from 'zod';

const key = z.string().min(1);
const limit = z.number().int().positive();

/** Validates {@link FindVocabFtsConfigInput}. */
export const findVocabFtsConfigInputSchema = z.strictObject({ key });

/** Validates {@link ListVocabFtsConfigsInput}. */
export const listVocabFtsConfigsInputSchema = z.strictObject({ limit });
