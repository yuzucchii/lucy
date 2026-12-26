import type { MessageFtsConfig } from '../../src/models/messageFtsConfig/domain';

/**
 * A setting of `messages_fts` as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The setting.
 */
export function makeMessageFtsConfig(overrides: Partial<MessageFtsConfig> = {}): MessageFtsConfig {
  return { key: 'version', value: 4, ...overrides };
}
