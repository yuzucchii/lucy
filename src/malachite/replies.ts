// Malachite's tools answer in text. These read the answers the bot uses, and check every field they take from an
// answer before the bot uses it.
import { z } from 'zod';
import { Refusal } from '../refusal';

/** An agent in the list of children. */
export interface ChildAgent {
  /** What the agent is called, without the `@`. */
  name: string;
  /** What Malachite says it is doing. */
  status: string;
  /** The first words of its finish summary, once it has one. */
  summary?: string;
}

const NOT_UNDERSTOOD = 'Malachite answered in a format the bot does not understand.';

/** The characters of a Malachite agent name. */
const AGENT_NAME = /^[a-z0-9_-]+$/;

const spawnedNameSchema = z.string().regex(AGENT_NAME).optional();

const childSchema = z.object({
  name: z.string().regex(AGENT_NAME),
  status: z.string().min(1),
  summary: z.string().min(1).optional(),
});

const reportSchema = z.string().min(1).optional();

/**
 * Reads the answer to `spawn_agent`.
 *
 * @param reply The answer.
 * @returns The new agent's name, or undefined when the answer does not name one.
 */
export function parseSpawnedName(reply: string): string | undefined {
  return spawnedNameSchema.parse(/^Spawned @([a-z0-9_-]+),/.exec(reply)?.[1]);
}

/**
 * Reads the answer to `list_children`: a table with the columns NAME, MODEL, STATUS and SUMMARY, padded with spaces.
 *
 * @param reply The answer.
 * @returns The agents in it.
 * @throws {Refusal} When a row of the table has a name or a status the bot cannot read.
 */
export function parseChildren(reply: string): ChildAgent[] {
  const [head = '', ...rows] = reply.split('\n');
  const statusAt = head.indexOf('STATUS');
  const summaryAt = head.indexOf('SUMMARY');
  if (statusAt < 0 || summaryAt < 0) return [];
  return rows.flatMap((row: string): ChildAgent[] => {
    const name = /^@(\S+)/.exec(row)?.[1];
    if (!name) return [];
    const summary = row.slice(summaryAt).trim();
    const child = childSchema.safeParse({
      name,
      status: row.slice(statusAt, summaryAt).trim(),
      summary: summary === '-' || summary === '' ? undefined : summary,
    });
    if (!child.success) throw new Refusal(NOT_UNDERSTOOD);
    return [child.data];
  });
}

/** Where an agent's own conversation is. */
export interface AgentRoom {
  /** The channel or forum. */
  channel: string;
  /** The post's title, in a forum. */
  thread?: string;
}

/** One message of a room, as far as `read_channel` shows it. */
export interface RoomMessage {
  /** Its Malachite id. Ids sort by the time the message was begun. */
  id: string;
  /** Who wrote it: an agent's name, or `human`, `system` or `you`. */
  author: string;
  /** Whether it is still being written, or how writing it ended. */
  state: 'complete' | 'in progress' | 'failed' | 'cancelled';
  /** Its text, with a line for each tool used. */
  body: string;
}

const roomSchema = z.object({ channel: z.string().min(1), thread: z.string().optional() });

const roomMessageSchema = z.object({
  id: z.string().regex(/^msg_[0-9A-HJKMNP-TV-Z]{26}$/),
  author: z.string().min(1),
  state: z.enum(['complete', 'in progress', 'failed', 'cancelled']),
  body: z.string(),
});

/** An agent in the list of a room's agents, after its name `(you)` or its state. */
const ROOM_AGENT = /^([a-z0-9_-]+) (?:\(you\)|\[[a-z ]+\])$/;
const FORUM_LINE = /^▤ (.+) \(forum, \d+ posts\)/;
const POST_LINE = /^ {4}- "(.*)"(?: \(your room\))? — agents: (.*)$/;
const TEXT_LINE = /^#(\S+).* — agents: (.*)$/;

/**
 * Reads the answer to `list_channels`: which room each agent sits in.
 *
 * @param reply The answer.
 * @returns The rooms by agent name.
 */
export function parseRooms(reply: string): Map<string, AgentRoom> {
  const rooms = new Map<string, AgentRoom>();
  const seat = (agents: string, room: AgentRoom): void => {
    for (const listed of agents.split(', ')) {
      const name = ROOM_AGENT.exec(listed)?.[1];
      if (name) rooms.set(name, roomSchema.parse(room));
    }
  };
  let forum: string | undefined;
  for (const line of reply.split('\n')) {
    const heading = FORUM_LINE.exec(line);
    const post = POST_LINE.exec(line);
    const text = TEXT_LINE.exec(line);
    if (heading) {
      forum = heading[1];
    } else if (post && forum !== undefined) {
      seat(post[2] ?? '', { channel: forum, thread: post[1] });
    } else if (text) {
      seat(text[2] ?? '', { channel: text[1] ?? '' });
    }
  }
  return rooms;
}

/** How `read_channel` starts each message when asked for ids. */
const ROOM_MESSAGE =
  /^(msg_[0-9A-HJKMNP-TV-Z]{26}) \[\d+[smhd] ago\] (.+?)(?: \(continued\))?(?: \((in progress|failed|cancelled)\))?: (.*)$/;
/** The digits of a ULID, in order. */
const ULID_DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** How far Malachite's clock may be ahead of the bot's. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** When a message was begun: the first ten digits of its ULID. */
function begunAt(id: string): number {
  return [...id.slice(4, 14)].reduce((time: number, digit: string): number => time * 32 + ULID_DIGITS.indexOf(digit), 0);
}

/**
 * Reads the answer to `read_channel` with ids. A message cut by others comes in several parts with one id.
 *
 * A line in a message's text may look like the start of another. One that claims to be from the future is read as
 * text, so that nothing pasted into a room can make the bot skip the replies that are still to come.
 *
 * @param reply The answer.
 * @param now The time, in milliseconds since 1970.
 * @returns The parts, in the order they are shown.
 */
export function parseRoomMessages(reply: string, now: number): RoomMessage[] {
  const messages: RoomMessage[] = [];
  for (const line of reply.split('\n')) {
    const [, id, author, state = 'complete', body] = ROOM_MESSAGE.exec(line) ?? [];
    if (id !== undefined && begunAt(id) <= now + CLOCK_SKEW_MS) {
      messages.push(roomMessageSchema.parse({ id, author, state, body }));
    } else {
      const last = messages.at(-1);
      if (last) last.body += `\n${line}`;
    }
  }
  return messages.map((message: RoomMessage): RoomMessage => ({ ...message, body: message.body.trim() }));
}

/** How `read_channel` starts each message: its age, its author and at most two notes. */
const MESSAGE_START = /^\[\d+[smhd] ago\] (\S+)(?: \([a-z ]+\))*: /;

/**
 * The latest summary `child` sent back, in the output of `read_channel`: a message by the child that reads
 * "@parent your helper @child finished: ...", up to the next message.
 *
 * @param reply The answer to `read_channel`.
 * @param child The agent's name.
 * @returns The summary, or undefined when there is none.
 */
export function parseReport(reply: string, child: string): string | undefined {
  let report: string[] | undefined;
  let collecting = false;
  for (const line of reply.split('\n')) {
    const start = MESSAGE_START.exec(line);
    if (start) {
      const body = line.slice(start[0].length);
      const lead = `your helper @${child} finished: `;
      const at = body.indexOf(lead);
      collecting = start[1] === child && at >= 0;
      if (collecting) report = [body.slice(at + lead.length)];
    } else if (collecting) {
      report?.push(line);
    }
  }
  return reportSchema.parse(report?.join('\n').trim() || undefined);
}
