import type { LucyChannel } from '../../src/models/lucyChannel/domain';

/**
 * A server's lucy channel as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The channel.
 */
export function makeLucyChannel(overrides: Partial<LucyChannel> = {}): LucyChannel {
  return { guildId: '600000000000000001', channelId: '900000000000000001', ...overrides };
}
