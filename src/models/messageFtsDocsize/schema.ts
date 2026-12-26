import { z } from 'zod';

/** The largest rowid SQLite can hold. */
const MAX_ROWID = 9_223_372_036_854_775_807n;

const id = z
  .string()
  // `abort`: the check below cannot read anything but digits.
  .regex(/^\d{1,19}$/, { abort: true })
  .refine((value: string) =>BigInt(value) <= MAX_ROWID, 'Larger than a rowid can be');
const limit = z.number().int().positive();

/** Validates {@link FindMessageFtsDocsizeInput}. */
export const findMessageFtsDocsizeInputSchema = z.strictObject({ id });

/** Validates {@link ListMessageFtsDocsizesInput}. */
export const listMessageFtsDocsizesInputSchema = z.strictObject({ limit });
