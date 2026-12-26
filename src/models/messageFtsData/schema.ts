import { z } from 'zod';

const id = z.int64().positive();
const limit = z.number().int().positive();

/** Validates {@link FindMessageFtsDataInput}. */
export const findMessageFtsDataInputSchema = z.strictObject({ id });

/** Validates {@link ListMessageFtsDatasInput}. */
export const listMessageFtsDatasInputSchema = z.strictObject({ limit });
