import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { ChannelSync, ChannelSyncWithChannel } from './domain';
import type {
  AdvanceChannelSyncInput,
  FindChannelSyncInput,
  RemoveChannelSyncsInput,
  SaveChannelSyncInput,
  UpdateChannelSyncInput,
} from './dto';
import { ChannelSyncNotFoundError, ChannelSyncValidationError } from './errors';
import {
  advanceChannelSyncNewestId,
  countChannelSyncs,
  deleteChannelSyncsByChannelIds,
  findChannelSyncByChannelId,
  loadChannelSyncChannel,
  updateChannelSyncFields,
  upsertChannelSync,
} from './repository';
import {
  advanceChannelSyncInputSchema,
  findChannelSyncInputSchema,
  removeChannelSyncsInputSchema,
  saveChannelSyncInputSchema,
  updateChannelSyncInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link ChannelSyncValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ChannelSyncValidationError(parsed.error);
  return parsed.data;
}

/**
 * Writes the whole history state of a channel, replacing the stored one.
 *
 * @param db The connection.
 * @param input The state.
 * @returns The written state.
 */
export async function saveChannelSync(
  db: Prisma.TransactionClient,
  input: SaveChannelSyncInput,
): Promise<ChannelSync> {
  const sync: ChannelSync = { ...validate(saveChannelSyncInputSchema, input), channel: { loaded: false } };
  await upsertChannelSync(db, sync);
  return sync;
}

/**
 * Reads the history state of a channel.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The state, or undefined.
 */
export async function getChannelSync(
  db: Prisma.TransactionClient,
  input: FindChannelSyncInput,
): Promise<ChannelSync | undefined> {
  const { channelId } = validate(findChannelSyncInputSchema, input);
  return findChannelSyncByChannelId(db, channelId);
}

/**
 * Reads the history state of a channel that must have one.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The state.
 */
export async function requireChannelSync(
  db: Prisma.TransactionClient,
  input: FindChannelSyncInput,
): Promise<ChannelSync> {
  const { channelId } = validate(findChannelSyncInputSchema, input);
  const sync = await findChannelSyncByChannelId(db, channelId);
  if (!sync) throw new ChannelSyncNotFoundError(channelId);
  return sync;
}

/**
 * Changes parts of a stored history state. A channel without one is left without one.
 *
 * @param db The connection.
 * @param input The channel and the new values.
 * @returns How many states were written, 0 or 1.
 */
export async function updateChannelSync(
  db: Prisma.TransactionClient,
  input: UpdateChannelSyncInput,
): Promise<number> {
  const { channelId, ...changes } = validate(updateChannelSyncInputSchema, input);
  return updateChannelSyncFields(db, channelId, changes);
}

/**
 * Moves the newest end of a history state forward, never back.
 *
 * @param db The connection.
 * @param input The channel and the message that may be its newest now.
 * @returns Whether the state moved.
 */
export async function advanceChannelSync(
  db: Prisma.TransactionClient,
  input: AdvanceChannelSyncInput,
): Promise<boolean> {
  const { channelId, messageId } = validate(advanceChannelSyncInputSchema, input);
  return (await advanceChannelSyncNewestId(db, channelId, messageId)) > 0;
}

/**
 * Removes the history states of some channels.
 *
 * @param db The connection.
 * @param input The channels.
 * @returns How many states were removed.
 */
export async function removeChannelSyncs(
  db: Prisma.TransactionClient,
  input: RemoveChannelSyncsInput,
): Promise<number> {
  const { channelIds } = validate(removeChannelSyncsInputSchema, input);
  return deleteChannelSyncsByChannelIds(db, channelIds);
}

/**
 * Says how many history states are stored.
 *
 * @param db The connection.
 * @returns The number of states.
 */
export async function getChannelSyncCount(db: Prisma.TransactionClient): Promise<number> {
  return countChannelSyncs(db);
}

/**
 * Reads the history state of a channel together with the channel.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The state with its channel, or undefined when there is no state.
 */
export async function getChannelSyncWithChannel(
  db: Prisma.TransactionClient,
  input: FindChannelSyncInput,
): Promise<ChannelSyncWithChannel | undefined> {
  const sync = await getChannelSync(db, input);
  return sync && loadChannelSyncChannel(db, sync);
}
