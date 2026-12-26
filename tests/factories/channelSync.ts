import type { ChannelSync } from '../../src/models/channelSync/domain';

/**
 * A history state as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The state.
 */
export function makeChannelSync(overrides: Partial<ChannelSync> = {}): ChannelSync {
  return {
    channelId: '900000000000000010',
    newestId: '1100000000000000005',
    oldestId: '1100000000000000002',
    reachedStart: false,
    channel: { loaded: false },
    ...overrides,
  };
}
