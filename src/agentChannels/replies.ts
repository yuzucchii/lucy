import type { RoomMessage } from '../malachite/replies';

/** One reply of an agent, ready to be posted. */
export interface AgentReply {
  /** The Malachite id of the message. */
  id: string;
  /** What the agent said. */
  text: string;
}

/** The lines `read_channel` writes for what a message did rather than said. */
const ACTIVITY: readonly RegExp[] = [
  /^\[used [^\]\s]+\]$/,
  /^\[committed cs_\w+ — .*\]$/,
  // Files sent: the line names a folder of the machine Malachite runs on.
  /^\[.* sent .* to .*, in .*: .*\]$/,
];

/** What an agent said in a message, without the lines about what it did. */
function said(body: string): string {
  return body
    .split('\n')
    .filter((line: string): boolean => !ACTIVITY.some((activity: RegExp): boolean => activity.test(line)))
    .join('\n')
    .trim();
}

/**
 * The replies of an agent that are still to be posted, oldest first. A message that is being written is waited for,
 * and so is everything begun after it, so that nothing is passed over.
 *
 * @param messages The parts of the messages in the agent's room.
 * @param agent The agent's name.
 * @param lastId The last reply posted: empty for none, null when the room has not been looked at, in which case only
 *   the latest reply counts.
 * @returns The replies.
 */
export function unposted(messages: readonly RoomMessage[], agent: string, lastId: string | null): AgentReply[] {
  const own = new Map<string, RoomMessage[]>();
  for (const message of messages) {
    if (message.author === agent) own.set(message.id, [...(own.get(message.id) ?? []), message]);
  }
  const replies: AgentReply[] = [];
  for (const [id, parts] of [...own].sort(([a]: [string, RoomMessage[]], [b]: [string, RoomMessage[]]): number =>
    a < b ? -1 : 1,
  )) {
    if (parts.some((part: RoomMessage): boolean => part.state === 'in progress')) break;
    const text = said(parts.map((part: RoomMessage): string => part.body).join('\n'));
    const failed = parts.some((part: RoomMessage): boolean => part.state === 'failed');
    const reply = failed ? `${text}\n-# This turn failed in Malachite.`.trim() : text;
    if (reply) replies.push({ id, text: reply });
  }
  return lastId === null ? replies.slice(-1) : replies.filter((reply: AgentReply): boolean => reply.id > lastId);
}

/**
 * The name an agent's webhook posts under. Discord refuses some words in it.
 *
 * @param agent The agent's name.
 * @returns The name.
 */
export function webhookName(agent: string): string {
  return agent
    .replace(/discord/gi, 'disc0rd')
    .replace(/clyde/gi, 'c1yde')
    .slice(0, 80);
}
