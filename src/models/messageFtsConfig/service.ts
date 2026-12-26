import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { MessageFtsConfig } from './domain';
import type { FindMessageFtsConfigInput, ListMessageFtsConfigsInput } from './dto';
import { MessageFtsConfigNotFoundError, MessageFtsConfigValidationError } from './errors';
import { countMessageFtsConfigs, findMessageFtsConfigByKey, findMessageFtsConfigs } from './repository';
import { findMessageFtsConfigInputSchema, listMessageFtsConfigsInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link MessageFtsConfigValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new MessageFtsConfigValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one setting, if there is one.
 *
 * @param db The connection.
 * @param input The name of the setting.
 * @returns The setting, or undefined.
 */
export async function getMessageFtsConfig(
  db: Prisma.TransactionClient,
  input: FindMessageFtsConfigInput,
): Promise<MessageFtsConfig | undefined> {
  const { key } = validate(findMessageFtsConfigInputSchema, input);
  return findMessageFtsConfigByKey(db, key);
}

/**
 * Reads one setting that must exist.
 *
 * @param db The connection.
 * @param input The name of the setting.
 * @returns The setting.
 */
export async function requireMessageFtsConfig(
  db: Prisma.TransactionClient,
  input: FindMessageFtsConfigInput,
): Promise<MessageFtsConfig> {
  const { key } = validate(findMessageFtsConfigInputSchema, input);
  const config = await findMessageFtsConfigByKey(db, key);
  if (!config) throw new MessageFtsConfigNotFoundError(key);
  return config;
}

/**
 * Lists the settings by ascending name.
 *
 * @param db The connection.
 * @param input The most settings to return.
 * @returns The settings.
 */
export async function listMessageFtsConfigs(
  db: Prisma.TransactionClient,
  input: ListMessageFtsConfigsInput,
): Promise<MessageFtsConfig[]> {
  const { limit } = validate(listMessageFtsConfigsInputSchema, input);
  return findMessageFtsConfigs(db, limit);
}

/**
 * Says how many settings there are.
 *
 * @param db The connection.
 * @returns The number of settings.
 */
export async function getMessageFtsConfigCount(db: Prisma.TransactionClient): Promise<number> {
  return countMessageFtsConfigs(db);
}
