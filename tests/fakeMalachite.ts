import { mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { Malachite } from '../src/malachite/client';

const FAKE = resolve(__dirname, 'fake-mlc.mts');

/** One line of the fake's log: how it was started, or a tool call. */
const entrySchema = z.object({
  call: z.string().optional(),
  arguments: z.unknown().optional(),
  started: z.array(z.string()).optional(),
  env: z.array(z.string()).optional(),
});
/** What reached the fake `mlc`. */
export type FakeEntry = z.infer<typeof entrySchema>;

/** A message in the room of a fake agent. */
export interface FakeRoomMessage {
  id: string;
  author: string;
  state: 'complete' | 'in progress' | 'failed' | 'cancelled';
  body: string;
}

/** An agent the fake Malachite has, with its own room. */
export interface FakeAgent {
  name: string;
  /** As `list_children` shows it. */
  status: string;
  messages: FakeRoomMessage[];
}

/** A Malachite message id for the `n`th second of 2026, in the order of `n`. */
export function messageId(n: number): string {
  const digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let time = Date.UTC(2026, 0, 1) + n * 1000;
  let written = '';
  for (let i = 0; i < 10; i++) {
    written = digits.charAt(time % 32) + written;
    time = Math.floor(time / 32);
  }
  return `msg_${written}${'0'.repeat(16)}`;
}

/** A client of the fake `mlc`, and what reached that program. */
export interface FakeMalachite {
  /** The bot's client, pointed at the fake. */
  client: Malachite;
  /** Every start and call, in order. */
  entries: () => FakeEntry[];
  /** The tool calls alone. */
  calls: () => FakeEntry[];
  /** The arguments of each `spawn_agent` call. */
  spawns: () => unknown[];
  /** The arguments of each `ask_child` call. */
  asked: () => unknown[];
  /** Says which agents there are from now on, and what is in their rooms. */
  holds: (agents: readonly FakeAgent[]) => void;
  /** How many sessions were opened. One that could not be, because the program was {@link FakeMalachite.gone}, is not counted. */
  sessions: () => number;
  /** Makes the fake behave as this agent id says, from the next session on. */
  becomes: (agentId: string) => void;
  /** Takes the program away, or puts it back, from the next session on. */
  gone: (isGone: boolean) => void;
}

const argumentsOf = (entries: readonly FakeEntry[], tool: string): unknown[] =>
  entries.filter((entry: FakeEntry) => entry.call === tool).map((entry: FakeEntry) => entry.arguments);

const buttonSchema = z.object({ custom_id: z.string() });
/** A confirmation card: one row with the confirm and the cancel button. */
const cardSchema = z.object({
  content: z.string(),
  components: z.tuple([z.object({ components: z.tuple([buttonSchema, buttonSchema]) })]),
});

/** A confirmation card as the fake Discord received it. */
export interface FakeCard {
  /** What it says. */
  content: string;
  /** The custom id of its confirm button. */
  confirm: string;
  /** The custom id of its cancel button. */
  cancel: string;
}

/**
 * Reads a confirmation card.
 *
 * @param message The message as sent. Throws when it is not a card.
 * @returns Its text and the ids of its buttons.
 */
export function readCard(message: unknown): FakeCard {
  const { content, components } = cardSchema.parse(message);
  const [confirm, cancel] = components[0].components;
  return { content, confirm: confirm.custom_id, cancel: cancel.custom_id };
}

/**
 * Starts a log for a fake `mlc` and makes a client of it.
 *
 * @param agentId Chooses how the fake behaves.
 * @param secrets What the client has to blank out of results.
 * @param now The client's clock; the system's when absent.
 * @returns The client and what reached the fake.
 */
export function fakeMalachite(
  agentId: string = 'ag_test',
  secrets: readonly string[] = [],
  now?: () => number,
): FakeMalachite {
  const folder = mkdtempSync(join(tmpdir(), 'fake-mlc-'));
  const log = join(folder, 'log.jsonl');
  writeFileSync(log, '');
  const entries = (): FakeEntry[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line: string): FakeEntry => entrySchema.parse(JSON.parse(line)));
  // The client reads these anew for every session, so a test can change them in between.
  const program = { command: process.execPath, commandArgs: [FAKE, log], agentId, secrets, now };
  return {
    client: new Malachite(program),
    entries,
    sessions: (): number => entries().filter((entry: FakeEntry) => entry.started).length,
    becomes: (id: string): void => {
      program.agentId = id;
    },
    gone: (isGone: boolean): void => {
      program.command = isGone ? join(folder, 'no-such-program') : process.execPath;
    },
    calls: (): FakeEntry[] => entries().filter((entry: FakeEntry) => entry.call),
    spawns: (): unknown[] => argumentsOf(entries(), 'spawn_agent'),
    asked: (): unknown[] => argumentsOf(entries(), 'ask_child'),
    holds: (agents: readonly FakeAgent[]): void => {
      // Renamed into place: the fake program never reads half a file.
      writeFileSync(join(folder, 'world.tmp'), JSON.stringify({ agents }));
      renameSync(join(folder, 'world.tmp'), join(folder, 'world.json'));
    },
  };
}
