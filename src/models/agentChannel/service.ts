import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { AgentChannel } from './domain';
import type { AdvanceAgentChannelInput, FindAgentChannelInput, SaveAgentChannelInput } from './dto';
import { AgentChannelValidationError } from './errors';
import {
  countAgentChannels,
  deleteAgentChannelById,
  findAgentChannelById,
  findAgentChannels,
  updateAgentChannelCursor,
  upsertAgentChannel,
} from './repository';
import {
  advanceAgentChannelInputSchema,
  findAgentChannelInputSchema,
  saveAgentChannelInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link AgentChannelValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AgentChannelValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores the channel of an agent, in place of what was stored for that channel or for that agent in that server.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The stored channel.
 */
export async function saveAgentChannel(
  db: Prisma.TransactionClient,
  input: SaveAgentChannelInput,
): Promise<AgentChannel> {
  const channel = validate(saveAgentChannelInputSchema, input);
  await upsertAgentChannel(db, channel);
  return channel;
}

/**
 * Says which agent a Discord channel is for.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The agent's channel, or undefined for any other channel.
 */
export async function getAgentChannel(
  db: Prisma.TransactionClient,
  input: FindAgentChannelInput,
): Promise<AgentChannel | undefined> {
  const { channelId } = validate(findAgentChannelInputSchema, input);
  return findAgentChannelById(db, channelId);
}

/**
 * Lists every agent's channel.
 *
 * @param db The connection.
 * @returns The channels, ordered by server and agent name.
 */
export async function getAgentChannels(db: Prisma.TransactionClient): Promise<AgentChannel[]> {
  return findAgentChannels(db);
}

/**
 * Says how many agents' channels are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getAgentChannelCount(db: Prisma.TransactionClient): Promise<number> {
  return countAgentChannels(db);
}

/**
 * Notes that a channel's replies have been posted up to one of them.
 *
 * @param db The connection.
 * @param input The channel and the reply.
 * @returns Once it is stored.
 */
export async function advanceAgentChannel(
  db: Prisma.TransactionClient,
  input: AdvanceAgentChannelInput,
): Promise<void> {
  const { channelId, lastMessageId } = validate(advanceAgentChannelInputSchema, input);
  await updateAgentChannelCursor(db, channelId, lastMessageId);
}

/**
 * Forgets an agent's channel. The Discord channel itself is left alone.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns Whether it was one.
 */
export async function removeAgentChannel(
  db: Prisma.TransactionClient,
  input: FindAgentChannelInput,
): Promise<boolean> {
  const { channelId } = validate(findAgentChannelInputSchema, input);
  return deleteAgentChannelById(db, channelId);
}
