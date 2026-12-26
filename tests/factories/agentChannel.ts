import type { AgentChannel } from '../../src/models/agentChannel/domain';

/**
 * An agent's channel as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The channel.
 */
export function makeAgentChannel(overrides: Partial<AgentChannel> = {}): AgentChannel {
  return {
    channelId: '900000000000000001',
    guildId: '600000000000000001',
    agentName: 'builder',
    lastMessageId: null,
    ...overrides,
  };
}
