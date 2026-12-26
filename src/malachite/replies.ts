// Malachite's tools answer in text. These read the three answers the bot uses, and check every field they take from
// an answer before the bot uses it.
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
