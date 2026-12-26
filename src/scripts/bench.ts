// Seeds a throwaway database and times searches. Usage: npm run bench -- [number of messages]
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { openDatabase } from '../database';
import { MessageSearch, type SearchHit } from '../search/messageSearch';
import { MessageStore, type StoredMessage } from '../storage/messageStore';

const GUILD_ID = '900000000000000001';
const BATCH = 1_000;
const RUNS = 30;
const DEFAULT_MESSAGES = 100_000;

const BAD_TOTAL = 'Give the number of messages as a positive integer.';
/** The first argument of the command line, which is text. */
const totalSchema = z.coerce.number(BAD_TOTAL).int(BAD_TOTAL).positive(BAD_TOTAL).default(DEFAULT_MESSAGES);

const SYLLABLES = 'ka lo mi ren tu sa vo pel dri on ast er in qua zo bre ni fol gam hu'.split(' ');
const FREQUENT = 'server build deploy meeting game update friday team code bug release patch test lunch music'.split(' ');

const QUERIES: Readonly<Record<string, string>> = {
  'rare words with typos': 'wfi pasword stagging ofice',
  'a whole question': 'can you find the message about the quarterly retrospective room?',
  'one common word': 'deploy',
  'five common words': 'server build deploy meeting update',
  'unseen words (near misses only)': 'xylophone zeppelin',
};

/** A repeatable random sequence in [0, 1), so that two runs seed the same database. */
function randomSequence(seed: number): () => number {
  let state = seed;
  return (): number => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/**
 * Stores generated messages in a temporary database, prints how long searches on it take, and removes it.
 *
 * @param argument How many messages to store, as typed on the command line.
 * @returns Once the timings are printed and the database is removed.
 */
export async function runBench(argument: string | undefined): Promise<void> {
  const read = totalSchema.safeParse(argument);
  if (!read.success) throw new Error(BAD_TOTAL);
  const total = read.data;

  const random = randomSequence(42);
  const chooseFrom = (words: readonly string[], position: number): string => words[Math.floor(position)] ?? '';
  const word = (): string =>
    Array.from({ length: 2 + Math.floor(random() * 3) }, (): string =>
      chooseFrom(SYLLABLES, random() * SYLLABLES.length),
    ).join('');
  const rare = Array.from({ length: 40_000 }, word);
  // Chat vocabulary is skewed: a few words are everywhere, most are seldom seen.
  const pick = (): string =>
    random() < 0.35 ? chooseFrom(FREQUENT, random() * FREQUENT.length) : chooseFrom(rare, rare.length * random() ** 3);

  const channelIds = Array.from({ length: 20 }, (_: unknown, i: number) => String(900000000000000100n + BigInt(i)));
  const needles = new Map<number, string>([
    [Math.floor(total * 0.01), 'The wifi password for the staging office is correct-horse-battery'],
    [Math.floor(total * 0.5), 'Remember that the quarterly retrospective moved to the lighthouse room'],
  ]);
  const generate = (n: number): StoredMessage => ({
    id: String(1_100_000_000_000_000_000n + BigInt(n)),
    guildId: GUILD_ID,
    channelId: channelIds[n % channelIds.length] ?? '',
    authorId: String(800000000000000000n + BigInt(n % 300)),
    authorName: `user${n % 300}`,
    content: needles.get(n) ?? Array.from({ length: 3 + Math.floor(random() * 20) }, pick).join(' '),
    attachments: [],
    extraText: '',
    createdAt: Date.UTC(2024, 0, 1) + n * 1_000,
    editedAt: null,
    botExchange: false,
  });

  const directory = mkdtempSync(join(tmpdir(), 'chatbot-bench-'));
  try {
    const path = join(directory, 'bench.db');
    const database = await openDatabase(path);
    const store = new MessageStore(database);
    const search = new MessageSearch(database);

    // The bot records every channel it stores messages for; search relies on that to exclude hidden ones.
    for (const id of channelIds) {
      await store.saveChannel({ id, guildId: GUILD_ID, threadParentId: null, privateThread: false });
    }

    let started = performance.now();
    for (let from = 0; from < total; from += BATCH) {
      await store.upsert(
        Array.from({ length: Math.min(BATCH, total - from) }, (_: unknown, i: number) => generate(from + i)),
      );
    }
    const seconds = (performance.now() - started) / 1000;
    const size = [path, `${path}-wal`].reduce(
      (sum: number, file: string): number => sum + (statSync(file, { throwIfNoEntry: false })?.size ?? 0),
      0,
    );
    console.log(
      `Seeded ${total.toLocaleString('en')} messages in ${seconds.toFixed(1)} s (${(size / 1e6).toFixed(0)} MB).`,
    );

    // Visibility filtering costs most when nearly every match is in a channel the user cannot read.
    const audiences: Readonly<Record<string, string[]>> = {
      'all 20 channels readable': channelIds,
      'one of 20 channels readable': channelIds.slice(0, 1),
      'no matching channel readable': ['900000000000000999'],
    };
    for (const [audience, readable] of Object.entries(audiences)) {
      console.log(`Search time over ${RUNS} runs, ${audience} (median / slowest):`);
      for (const [name, query] of Object.entries(QUERIES)) {
        const times: number[] = [];
        let hits: SearchHit[] = [];
        for (let run = 0; run < RUNS; run++) {
          started = performance.now();
          hits = await search.search({ guildId: GUILD_ID, channelIds: readable, query, limit: 40 });
          times.push(performance.now() - started);
        }
        times.sort((a: number, b: number): number => a - b);
        const first = hits[0]?.message.content;
        const top = first !== undefined && [...needles.values()].includes(first) ? ', planted message ranked first' : '';
        const median = (times[RUNS / 2] ?? 0).toFixed(1);
        const slowest = (times[RUNS - 1] ?? 0).toFixed(1);
        console.log(`  ${name}: ${median} ms / ${slowest} ms (${hits.length} hits${top})`);
      }
    }
    await store.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runBench(process.argv[2]).catch((error: unknown): void => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
