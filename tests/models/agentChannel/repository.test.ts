import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { AgentChannel } from '../../../src/models/agentChannel/domain';
import { toAgentChannel } from '../../../src/models/agentChannel/mapper';
import {
  countAgentChannels,
  deleteAgentChannelById,
  findAgentChannelById,
  findAgentChannels,
  updateAgentChannelCursor,
  upsertAgentChannel,
} from '../../../src/models/agentChannel/repository';
import { toAgentChannelPrisma } from '../../../src/models/agentChannel/reverseMapper';
import { makeAgentChannel } from '../../factories/agentChannel';

const BUILDER = makeAgentChannel();
const TESTER = makeAgentChannel({ channelId: '900000000000000002', agentName: 'tester', lastMessageId: '' });
const ROW = {
  channel_id: '900000000000000001',
  guild_id: '600000000000000001',
  agent_name: 'builder',
  last_message_id: null,
};

describe('agentChannel repository', () => {
  let database: Database;

  const all = (): Promise<AgentChannel[]> => database.run(findAgentChannels);
  const find = (channelId: string): Promise<AgentChannel | undefined> =>
    database.run((db: Prisma.TransactionClient) => findAgentChannelById(db, channelId));
  const store = (channel: AgentChannel): Promise<void> =>
    database.run((db: Prisma.TransactionClient) => upsertAgentChannel(db, channel));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    for (const channel of [TESTER, BUILDER]) await store(channel);
  });
  afterEach(() => database.close());

  test('toAgentChannel reads a row', () => {
    expect(toAgentChannel(ROW)).toEqual(BUILDER);
  });

  test('toAgentChannelPrisma gives the row', () => {
    expect(toAgentChannelPrisma(BUILDER)).toEqual(ROW);
  });

  test('upsertAgentChannel keeps one channel per agent and server', async () => {
    const moved = makeAgentChannel({ channelId: '900000000000000003' });
    await store(moved);
    expect(await all()).toEqual([moved, TESTER]);
    const elsewhere = makeAgentChannel({ channelId: '900000000000000004', guildId: '600000000000000002' });
    await store(elsewhere);
    expect(await all()).toEqual([moved, TESTER, elsewhere]);
  });

  test('findAgentChannelById reads a channel, or nothing', async () => {
    expect(await find(BUILDER.channelId)).toEqual(BUILDER);
    expect(await find('1')).toBeUndefined();
  });

  test('findAgentChannels orders by server and agent', async () => {
    expect(await all()).toEqual([BUILDER, TESTER]);
  });

  test('updateAgentChannelCursor writes the last reply of a stored channel only', async () => {
    const reply = 'msg_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    for (const channelId of [BUILDER.channelId, '1']) {
      await database.run((db: Prisma.TransactionClient) => updateAgentChannelCursor(db, channelId, reply));
    }
    expect(await all()).toEqual([{ ...BUILDER, lastMessageId: reply }, TESTER]);
  });

  test('deleteAgentChannelById says whether there was one', async () => {
    const remove = (): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => deleteAgentChannelById(db, BUILDER.channelId));
    expect(await remove()).toBe(true);
    expect(await remove()).toBe(false);
    expect(await all()).toEqual([TESTER]);
  });

  test('countAgentChannels counts them', async () => {
    expect(await database.run(countAgentChannels)).toBe(2);
  });
});
