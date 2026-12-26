import { z } from 'zod';

const key = z.string().min(1);
const limit = z.number().int().positive();

/** Validates {@link FindMessageFtsConfigInput}. */
export const findMessageFtsConfigInputSchema = z.strictObject({ key });

/** Validates {@link ListMessageFtsConfigsInput}. */
export const listMessageFtsConfigsInputSchema = z.strictObject({ limit });
