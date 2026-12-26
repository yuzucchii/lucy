import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { SaveAgentChannelInput } from '../../../src/models/agentChannel/dto';
import { AgentChannelValidationError } from '../../../src/models/agentChannel/errors';
import {
  advanceAgentChannel,
  getAgentChannel,
  getAgentChannelCount,
  getAgentChannels,
  removeAgentChannel,
  saveAgentChannel,
} from '../../../src/models/agentChannel/service';
import { makeAgentChannel } from '../../factories/agentChannel';

const BUILDER = makeAgentChannel();
const WHERE = { channelId: BUILDER.channelId };

describe('agentChannel service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveAgentChannel(db, BUILDER));
  });
  afterEach(() => database.close());

  test('saveAgentChannel refuses what is not a channel, an agent or a message', async () => {
    const bad: SaveAgentChannelInput[] = [
      { ...BUILDER, channelId: 'general' },
      { ...BUILDER, guildId: '' },
      { ...BUILDER, agentName: '@builder' },
      { ...BUILDER, lastMessageId: 'the last one' },
    ];
    for (const input of bad) {
      await expect(database.run((db: Prisma.TransactionClient) => saveAgentChannel(db, input))).rejects.toThrow(
        AgentChannelValidationError,
      );
    }
    expect(await database.run(getAgentChannels)).toEqual([BUILDER]);
  });

  test('getAgentChannel says which agent a channel is for', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getAgentChannel(db, WHERE))).toEqual(BUILDER);
    await expect(
      database.run((db: Prisma.TransactionClient) => getAgentChannel(db, { channelId: 'x' })),
    ).rejects.toThrow(AgentChannelValidationError);
  });

  test('getAgentChannels lists them', async () => {
    expect(await database.run(getAgentChannels)).toEqual([BUILDER]);
  });

  test('getAgentChannelCount counts them', async () => {
    expect(await database.run(getAgentChannelCount)).toBe(1);
  });

  test('advanceAgentChannel stores how far the channel is', async () => {
    await database.run((db: Prisma.TransactionClient) => advanceAgentChannel(db, { ...WHERE, lastMessageId: '' }));
    expect(await database.run(getAgentChannels)).toEqual([{ ...BUILDER, lastMessageId: '' }]);
    await expect(
      database.run((db: Prisma.TransactionClient) => advanceAgentChannel(db, { ...WHERE, lastMessageId: 'x' })),
    ).rejects.toThrow(AgentChannelValidationError);
  });

  test('removeAgentChannel forgets it', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => removeAgentChannel(db, WHERE))).toBe(true);
    expect(await database.run(getAgentChannels)).toEqual([]);
  });
});
