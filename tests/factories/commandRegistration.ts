import type { CommandRegistration } from '../../src/models/commandRegistration/domain';

/**
 * A server's command registration as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The registration.
 */
export function makeCommandRegistration(overrides: Partial<CommandRegistration> = {}): CommandRegistration {
  return {
    guildId: '600000000000000001',
    digest: 'a'.repeat(64),
    joinedAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}
