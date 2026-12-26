import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { VocabFtsConfig } from './domain';
import type { FindVocabFtsConfigInput, ListVocabFtsConfigsInput } from './dto';
import { VocabFtsConfigNotFoundError, VocabFtsConfigValidationError } from './errors';
import { countVocabFtsConfigs, findVocabFtsConfigByKey, findVocabFtsConfigs } from './repository';
import { findVocabFtsConfigInputSchema, listVocabFtsConfigsInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabFtsConfigValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabFtsConfigValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one setting, if there is one.
 *
 * @param db The connection.
 * @param input The name of the setting.
 * @returns The setting, or undefined.
 */
export async function getVocabFtsConfig(
  db: Prisma.TransactionClient,
  input: FindVocabFtsConfigInput,
): Promise<VocabFtsConfig | undefined> {
  const { key } = validate(findVocabFtsConfigInputSchema, input);
  return findVocabFtsConfigByKey(db, key);
}

/**
 * Reads one setting that must exist.
 *
 * @param db The connection.
 * @param input The name of the setting.
 * @returns The setting.
 */
export async function requireVocabFtsConfig(
  db: Prisma.TransactionClient,
  input: FindVocabFtsConfigInput,
): Promise<VocabFtsConfig> {
  const { key } = validate(findVocabFtsConfigInputSchema, input);
  const config = await findVocabFtsConfigByKey(db, key);
  if (!config) throw new VocabFtsConfigNotFoundError(key);
  return config;
}

/**
 * Lists the settings by ascending name.
 *
 * @param db The connection.
 * @param input The most settings to return.
 * @returns The settings.
 */
export async function listVocabFtsConfigs(
  db: Prisma.TransactionClient,
  input: ListVocabFtsConfigsInput,
): Promise<VocabFtsConfig[]> {
  const { limit } = validate(listVocabFtsConfigsInputSchema, input);
  return findVocabFtsConfigs(db, limit);
}

/**
 * Says how many settings there are.
 *
 * @param db The connection.
 * @returns The number of settings.
 */
export async function getVocabFtsConfigCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocabFtsConfigs(db);
}
