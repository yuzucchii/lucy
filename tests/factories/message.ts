import type { Message } from '../../src/models/message/domain';
import type { SaveMessageInput } from '../../src/models/message/dto';

/**
 * A message as the database gives it. Its snowflake is beyond the safe integer range.
 *
 * @param overrides The fields that matter to the test.
 * @returns The message.
 */
export function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: '1100000000000000001',
    guildId: '900000000000000001',
    channelId: '900000000000000010',
    authorId: '800000000000000001',
    authorName: 'alice',
    content: 'the lighthouse is lit',
    attachments: [],
    extraText: '',
    searchText: 'alice the lighthouse is lit',
    createdAt: 1_767_225_600_000,
    editedAt: null,
    botExchange: false,
    channel: { loaded: false },
    fts: { loaded: false },
    docsize: { loaded: false },
    deletion: { loaded: false },
    ...overrides,
  };
}

/**
 * The input that stores the message of {@link makeMessage}.
 *
 * @param overrides The fields that matter to the test.
 * @returns The input.
 */
export function makeSaveMessageInput(overrides: Partial<SaveMessageInput> = {}): SaveMessageInput {
  return {
    id: '1100000000000000001',
    guildId: '900000000000000001',
    channelId: '900000000000000010',
    authorId: '800000000000000001',
    authorName: 'alice',
    content: 'the lighthouse is lit',
    attachments: [],
    extraText: '',
    createdAt: 1_767_225_600_000,
    editedAt: null,
    botExchange: false,
    ...overrides,
  };
}
