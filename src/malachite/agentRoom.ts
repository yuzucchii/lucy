import { z } from 'zod';
import { unposted } from '../agentChannels/replies';
import { MalachiteError } from './client';
import { redactSecrets } from './redact';
import type { RoomMessage } from './replies';
import { bareId, withoutCutOff } from './replyProgress';

/** What is read from the room of an agent. */
export interface RoomQuestion {
  /** The agent whose words are wanted, by its id in either form. */
  agentId: string;
  /** The message it answers, word for word as it was sent. */
  asked: string;
  /**
   * Whether the agent was stopped. A message it was still writing then counts as well, since nothing is added to it any
   * more.
   */
  stopped: boolean;
  /** Blanked out of what it wrote. */
  secrets: readonly string[];
}

/** What `mlc tail --json` prints, as far as it is read. */
const roomSchema = z.array(
  z.object({
    id: z.string().min(1),
    author: z.object({ type: z.string(), id: z.string().optional() }),
    parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    status: z.object({ state: z.enum(['streaming', 'complete', 'failed', 'cancelled']) }),
  }),
);

type Message = z.infer<typeof roomSchema>[number];

/** The author under which the agent's own messages are picked out of its room. */
const ITSELF = 'itself';

/** The text of a message, without what the agent thought and did. */
function textOf({ parts }: Message, between: string): string {
  return parts
    .flatMap((part: Message['parts'][number]): string | string[] => (part.type === 'text' && part.text) || [])
    .join(between);
}

/** A message as the reader of replies takes it. */
function asRoomMessage(message: Message, { agentId, stopped, secrets }: RoomQuestion): RoomMessage {
  const { id, author } = message;
  const { state } = message.status;
  const body = textOf(message, '\n\n');
  return {
    id,
    author: author.type === 'agent' && bareId(author.id ?? '') === bareId(agentId) ? ITSELF : 'another',
    // That it was stopped is said once, under all of it.
    state: stopped ? 'complete' : state === 'streaming' ? 'in progress' : state,
    body: stopped && state !== 'complete' ? withoutCutOff(body, secrets) : body,
  };
}

/**
 * Finds what an agent wrote in its room after a message.
 *
 * @param printed The latest messages of the room, as `mlc tail --json` prints them.
 * @param question The message, whose words are wanted, and what must not be shown.
 * @returns The text, or an empty one when it wrote nothing. Throws when the message is not in the room.
 */
export function repliesIn(printed: string, question: RoomQuestion): string {
  const room = roomSchema.parse(JSON.parse(printed));
  const asked = room.findLast(
    (message: Message): boolean => message.author.type === 'human' && textOf(message, '\n') === question.asked,
  );
  if (!asked) {
    throw new MalachiteError("I could not find your message in your agent's room in Malachite. Look there for the answer.");
  }
  const messages = room.map((message: Message): RoomMessage => asRoomMessage(message, question));
  const replies = unposted(messages, ITSELF, asked.id);
  return redactSecrets(replies.map((reply): string => reply.text).join('\n\n'), question.secrets);
}
