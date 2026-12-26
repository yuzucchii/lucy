import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
}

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
 * @returns The client and what reached the fake.
 */
export function fakeMalachite(agentId: string = 'ag_test', secrets: readonly string[] = []): FakeMalachite {
  const log = join(mkdtempSync(join(tmpdir(), 'fake-mlc-')), 'log.jsonl');
  writeFileSync(log, '');
  const entries = (): FakeEntry[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line: string): FakeEntry => entrySchema.parse(JSON.parse(line)));
  return {
    client: new Malachite({ command: process.execPath, commandArgs: [FAKE, log], agentId, secrets }),
    entries,
    calls: (): FakeEntry[] => entries().filter((entry: FakeEntry) => entry.call),
    spawns: (): unknown[] =>
      entries()
        .filter((entry: FakeEntry) => entry.call === 'spawn_agent')
        .map((entry: FakeEntry) => entry.arguments),
  };
}
