import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { LucyChannel } from './domain';
import type { FindGuildLucyChannelInput, FindLucyChannelInput, SaveLucyChannelInput } from './dto';
import { LucyChannelValidationError } from './errors';
import {
  countLucyChannels,
  deleteLucyChannelById,
  findLucyChannelByGuildId,
  findLucyChannelById,
  findLucyChannels,
  upsertLucyChannel,
} from './repository';
import {
  findGuildLucyChannelInputSchema,
  findLucyChannelInputSchema,
  saveLucyChannelInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link LucyChannelValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new LucyChannelValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores the channel of a server, in place of the one stored before.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The stored channel.
 */
export async function saveLucyChannel(
  db: Prisma.TransactionClient,
  input: SaveLucyChannelInput,
): Promise<LucyChannel> {
  const channel = validate(saveLucyChannelInputSchema, input);
  await upsertLucyChannel(db, channel);
  return channel;
}

/**
 * Says which channel was made in a server.
 *
 * @param db The connection.
 * @param input The server.
 * @returns The channel, or undefined.
 */
export async function getGuildLucyChannel(
  db: Prisma.TransactionClient,
  input: FindGuildLucyChannelInput,
): Promise<LucyChannel | undefined> {
  const { guildId } = validate(findGuildLucyChannelInputSchema, input);
  return findLucyChannelByGuildId(db, guildId);
}

/**
 * Says whether a Discord channel is one made for a server.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The channel, or undefined for any other channel.
 */
export async function getLucyChannel(
  db: Prisma.TransactionClient,
  input: FindLucyChannelInput,
): Promise<LucyChannel | undefined> {
  const { channelId } = validate(findLucyChannelInputSchema, input);
  return findLucyChannelById(db, channelId);
}

/**
 * Lists every server's channel.
 *
 * @param db The connection.
 * @returns The channels, ordered by server.
 */
export async function getLucyChannels(db: Prisma.TransactionClient): Promise<LucyChannel[]> {
  return findLucyChannels(db);
}

/**
 * Forgets a server's channel. The Discord channel itself is left alone.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns Whether it was one.
 */
export async function removeLucyChannel(
  db: Prisma.TransactionClient,
  input: FindLucyChannelInput,
): Promise<boolean> {
  const { channelId } = validate(findLucyChannelInputSchema, input);
  return deleteLucyChannelById(db, channelId);
}

/**
 * Says how many channels are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getLucyChannelCount(db: Prisma.TransactionClient): Promise<number> {
  return countLucyChannels(db);
}
