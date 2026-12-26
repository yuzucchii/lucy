import type { DeletedMessage } from '../../src/models/deletedMessage/domain';

/**
 * A deleted message as the database gives it. Its snowflake is beyond the safe integer range.
 *
 * @param overrides The fields that matter to the test.
 * @returns The deleted message.
 */
export function makeDeletedMessage(overrides: Partial<DeletedMessage> = {}): DeletedMessage {
  return { id: '1100000000000000001', message: { loaded: false }, ...overrides };
}
