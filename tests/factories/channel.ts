import type { Channel } from '../../src/models/channel/domain';

/**
 * A channel as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The channel.
 */
export function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: '900000000000000010',
    guildId: '900000000000000001',
    threadParentId: null,
    privateThread: false,
    threadParent: { loaded: false },
    threads: { loaded: false },
    sync: { loaded: false },
    messages: { loaded: false },
    ...overrides,
  };
}
