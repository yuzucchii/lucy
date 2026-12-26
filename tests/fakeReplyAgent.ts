import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { ReplyAgentOptions } from '../src/malachite/replyAgent';

const FAKE = resolve(__dirname, 'fake-reply-mlc.mts');

/** The agent's id as the bot is given it. */
export const AGENT_ID = 'ag_01AAAAAAAAAAAAAAAAAAAAAAAA';
/** The agent's id as Malachite writes it in JSON. */
export const ITSELF = '01AAAAAAAAAAAAAAAAAAAAAAAA';
/** Another agent's. */
export const OTHER = '01BBBBBBBBBBBBBBBBBBBBBBBB';

const runSchema = z.object({ args: z.array(z.string()), input: z.string(), env: z.array(z.string()) });
/** One run of the stand-in: its arguments, what it read and the names of its variables. */
export type Run = z.infer<typeof runSchema>;

/** How the stand-in agent is to behave. */
export interface Behaviour {
  answer?: string;
  /** `held` waits for every request to be answered, then ends as `done` does. */
  ending?: 'done' | 'silent' | 'failed' | 'timeout' | 'broken' | 'held';
  on?: boolean;
  /** What `mlc` prints while the agent works. */
  events?: z.core.util.JSONType[];
  /** What `mlc perm` knows of. */
  requests?: z.core.util.JSONType[];
  replyMinutes?: number;
}

/** A stand-in `mlc` with an agent behind it, and what reached it. */
export interface FakeAgent {
  /** What a {@link ReplyAgentOptions} needs to reach it. */
  options: Omit<ReplyAgentOptions, 'access'>;
  /** Every run so far. */
  runs: () => Run[];
  /** What the agent was sent, one entry per message. */
  sent: () => string[];
  /** The arguments of the runs of `mlc perm`. */
  perms: () => string[][];
  /** Replaces what `mlc perm` knows of; a text is written as it is, to break it. */
  know: (requests: z.core.util.JSONType[] | string) => void;
}

/**
 * Makes a stand-in `mlc` with a folder of its own.
 *
 * @param behaviour How it behaves.
 * @returns It.
 */
export function fakeAgent({
  answer = 'Fixed it.',
  ending = 'done',
  on = true,
  events = [],
  requests = [],
  replyMinutes = 10,
}: Behaviour = {}): FakeAgent {
  const folder = mkdtempSync(join(tmpdir(), 'reply-agent-'));
  const know = (known: z.core.util.JSONType[] | string): void =>
    writeFileSync(join(folder, 'requests.json'), typeof known === 'string' ? known : JSON.stringify(known));
  writeFileSync(join(folder, 'state.json'), JSON.stringify({ answer, ending, on, events, room: [] }));
  writeFileSync(join(folder, 'log.jsonl'), '');
  know(requests);
  const runs = (): Run[] =>
    readFileSync(join(folder, 'log.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line: string): Run => runSchema.parse(JSON.parse(line)));
  const options = {
    command: process.execPath,
    commandArgs: [FAKE, folder],
    env: { PATH: process.env.PATH, DISCORD_API_KEY: 'the-discord-token' },
    agentId: AGENT_ID,
    secrets: ['the-discord-token'],
    replyMinutes,
  };
  const sent = (): string[] => runs().flatMap((run: Run): string | string[] => (run.args[0] === 'send' ? run.input : []));
  const perms = (): string[][] =>
    runs().flatMap((run: Run): string[][] => (run.args[0] === 'perm' ? [run.args] : []));
  return { options, runs, sent, perms, know };
}

/**
 * A request of the agent, as `mlc` writes it.
 *
 * @param id The request.
 * @param state Whether it is pending, allowed or denied.
 * @param command The command it is about.
 * @param agent Who asks.
 * @returns The request.
 */
export function request(
  id: string,
  state = 'pending',
  command = 'npm test',
  agent: string = ITSELF,
): z.core.util.JSONType {
  const subject = { type: 'command', command, cwd: '/work' };
  return { id, agent, reason: 'not on the allow list', subject, resolution: { state } };
}

/** The event that says a request waits, or was answered. */
export function permission(
  what: 'requested' | 'resolved',
  state: string,
  agent: string = ITSELF,
): z.core.util.JSONType {
  return { event: `permission_${what}`, data: request('p1', state, 'npm test', agent) };
}

/** The event that begins a message of an agent. */
export function began(id: string, agent: string = ITSELF): z.core.util.JSONType {
  return {
    event: 'message_created',
    data: { id, author: { type: 'agent', id: agent }, parts: [], status: { state: 'streaming' } },
  };
}

/** The event that adds a part to a message. */
export function pushed(id: string, part: z.core.util.JSONType): z.core.util.JSONType {
  return { event: 'message_delta', data: { id, delta: { type: 'push', part } } };
}
