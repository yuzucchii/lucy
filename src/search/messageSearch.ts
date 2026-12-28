import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { type Channel, getChannelsByGuild } from '../models/channel';
import { getMessagesByIds, type Message } from '../models/message';
import { countMessageMatches, searchMessageIds } from '../models/messageFts';
import { getVocabByPrefix, getVocabByWords, type Vocab } from '../models/vocab';
import { getVocabDeletesByVariants, type VocabDeleteWithWord } from '../models/vocabDelete';
import { searchVocabFts, type VocabFts } from '../models/vocabFts';
import type { StoredMessage } from '../storage/messageStore';
import { deletions, editDistance, normalize, STOPWORDS, tokenize } from './text';

/** What to search for, and where. */
export interface SearchRequest {
  /** The server whose messages are searched. */
  guildId: string;
  /** Only messages of these channels are searched: the ones the asking user can read. */
  channelIds: readonly string[];
  /** The words to look for, as typed. */
  query: string;
  /** The most hits to give back. */
  limit: number;
  /** Only messages of these people and bots; left out: of anybody. */
  authorIds?: readonly string[];
  /** Only messages newer than this id, which need not be one of a stored message. */
  afterId?: string;
  /** Only messages older than this id. */
  beforeId?: string;
  /** Messages that are not to be found, such as the question itself. */
  excludeIds?: readonly string[];
}

/** A found message and how well it matches. */
export interface SearchHit {
  /** The found message. */
  message: StoredMessage;
  /** How well it matches: higher is better, and only comparable within one search. */
  score: number;
}

interface Term {
  word: string;
  /** Stored words that may stand for this term, with their similarity (1 is exact). */
  variants: Map<string, number>;
  weight: number;
  matches: number;
}

const MAX_TERMS = 8;
const MAX_VARIANTS = 10;
/** Counting stops here: a term this frequent is simply "common". */
const COUNT_CAP = 5_000;
const SINGLE_TERM_CANDIDATES = 500;
const COMBINED_CANDIDATES = 200;

/**
 * Typo-tolerant search. Each query word is first corrected against the vocabulary, then the full-text index
 * finds messages holding those words, and only these candidates are loaded and ranked.
 */
export class MessageSearch {
  /**
   * @param database The open database.
   */
  constructor(
    /** The open database. */
    private readonly database: Database,
  ) {}

  /**
   * Finds the messages that best match a query.
   *
   * @param request What to search for, and where.
   * @returns The hits, best first.
   */
  async search(request: SearchRequest): Promise<SearchHit[]> {
    if (!request.channelIds.length) return [];
    return this.database.run((db: Prisma.TransactionClient) => searchIn(db, request));
  }
}

async function searchIn(db: Prisma.TransactionClient, request: SearchRequest): Promise<SearchHit[]> {
  const terms = await findTerms(db, request.query);
  const quoted = [...request.query.matchAll(/["“«]([^"”»]{3,})["”»]/g)]
    .map((match: RegExpExecArray): string[] => tokenize(match[1] ?? ''))
    .filter((phrase: string[]): boolean => phrase.length > 0);
  if (!terms.length && !quoted.length) return [];

  const scoped = await scopedMatch(db, request.guildId, request.channelIds);
  const candidates = new Set<string>();
  const match = async (words: string, limit: number): Promise<string[]> =>
    searchMessageIds(db, {
      match: scoped(words),
      guildId: request.guildId,
      channelIds: request.channelIds,
      authorIds: request.authorIds,
      afterId: request.afterId,
      beforeId: request.beforeId,
      limit,
    });
  const collect = async (words: string, limit: number): Promise<void> => {
    for (const id of await match(words, limit)) candidates.add(id);
  };

  for (const phrase of quoted) await collect(`"${phrase.join(' ')}"`, COMBINED_CANDIDATES);
  // Rarest first: they say the most about which message is meant.
  const groups = terms.map((term: Term): string => `(${anyOf(term.variants.keys())})`);
  const isNarrowed = (request.authorIds ?? request.afterId ?? request.beforeId) !== undefined;
  // A person or a stretch of time leaves few messages as a rule. One query then finds all that hold any of the words.
  const few = isNarrowed && groups.length > 1 ? await match(groups.join(' OR '), SINGLE_TERM_CANDIDATES) : undefined;
  if (few && few.length < SINGLE_TERM_CANDIDATES) {
    for (const id of few) candidates.add(id);
  } else {
    if (groups.length > 1) await collect(groups.join(' AND '), COMBINED_CANDIDATES);
    if (groups.length > 2) {
      for (let i = 0; i < groups.length; i++) {
        for (let j = i + 1; j < groups.length; j++) {
          await collect(`${groups[i]} AND ${groups[j]}`, COMBINED_CANDIDATES / 2);
        }
      }
    }
    for (const group of groups) await collect(group, SINGLE_TERM_CANDIDATES);
  }

  for (const id of request.excludeIds ?? []) candidates.delete(id);
  if (!candidates.size) return [];

  const messages = await getMessagesByIds(db, { ids: [...candidates] });
  const order = tokenize(request.query);
  return messages
    .map((message: Message): SearchHit => {
      return { message: toHitMessage(message), score: score(message, terms, order, quoted) };
    })
    .sort(
      (a: SearchHit, b: SearchHit): number =>
        b.score - a.score || Number(BigInt(b.message.id) - BigInt(a.message.id)),
    )
    .slice(0, request.limit);
}

/**
 * Restricts a full-text query to the readable channels inside the index. It names whichever is shorter:
 * the channels that may be searched, or those of the server that may not.
 */
async function scopedMatch(
  db: Prisma.TransactionClient,
  guildId: string,
  channelIds: readonly string[],
): Promise<(words: string) => string> {
  const readable = new Set(channelIds);
  const hidden = (await getChannelsByGuild(db, { guildId }))
    .map((channel: Channel): string => channel.id)
    .filter((id: string): boolean => !readable.has(id));
  const channels = (ids: readonly string[]): string => `scope : (${anyOf(ids.map((id: string): string => `c${id}`))})`;

  if (channelIds.length <= hidden.length) {
    return (words: string): string => `search_text : (${words}) AND ${channels(channelIds)}`;
  }
  const server = `scope : "g${guildId}"`;
  if (!hidden.length) return (words: string): string => `search_text : (${words}) AND ${server}`;
  return (words: string): string => `(search_text : (${words}) AND ${server}) NOT ${channels(hidden)}`;
}

async function findTerms(db: Prisma.TransactionClient, query: string): Promise<Term[]> {
  const words = [...new Set(tokenize(query))];
  const meaningful = words.filter((word: string): boolean => !STOPWORDS.has(word));
  const terms: Term[] = [];
  for (const word of meaningful.length ? meaningful : words) {
    const variants = await findVariants(db, word);
    const match = `search_text : (${anyOf(variants.keys())})`;
    const matches = await countMessageMatches(db, { match, cap: COUNT_CAP });
    if (!matches) continue;
    terms.push({ word, variants, matches, weight: Math.log(1 + COUNT_CAP / (1 + matches)) });
  }
  return terms.sort((a: Term, b: Term): number => a.matches - b.matches).slice(0, MAX_TERMS);
}

/** The stored words a query word may mean: itself, typos of it, and longer words that contain it. */
async function findVariants(db: Prisma.TransactionClient, term: string): Promise<Map<string, number>> {
  const found = new Set<string>([term]);
  const add = (entries: readonly (Vocab | VocabFts)[]): void => {
    for (const entry of entries) found.add(entry.word);
  };
  const length = [...term].length;

  if (length >= 4) {
    const keys = [term, ...deletions(term)];
    // One typo: a missing, extra, wrong or swapped character.
    add(await getVocabByWords(db, { words: keys }));
    const deletes = await getVocabDeletesByVariants(db, { variants: keys, limit: 500 });
    add(deletes.flatMap((entry: VocabDeleteWithWord): Vocab[] => (entry.word.value ? [entry.word.value] : [])));
  }
  if (length >= 3) add(await getVocabByPrefix(db, { prefix: term, limit: 50 }));
  if (length >= 5) {
    // Two typos, and words that contain the term: candidates share trigrams with it.
    const characters = [...term];
    const trigrams = new Set(
      characters.slice(2).map((_: string, i: number): string => characters.slice(i, i + 3).join('')),
    );
    add(await searchVocabFts(db, { match: anyOf(trigrams), limit: 300 }));
  }

  const scored = [...found]
    .map((word: string): [string, number] => [word, similarity(term, word)])
    .filter(([, value]: [string, number]): boolean => value > 0)
    .sort((a: [string, number], b: [string, number]): number => b[1] - a[1])
    .slice(0, MAX_VARIANTS);
  return new Map(scored);
}

/** Drops what only the database needs. */
function toHitMessage(message: Message): StoredMessage {
  return {
    id: message.id,
    guildId: message.guildId,
    channelId: message.channelId,
    authorId: message.authorId,
    authorName: message.authorName,
    content: message.content,
    attachments: message.attachments,
    extraText: message.extraText,
    createdAt: message.createdAt,
    editedAt: message.editedAt,
    botExchange: message.botExchange,
  };
}

function anyOf(words: Iterable<string>): string {
  return [...words].map((word: string): string => `"${word.replaceAll('"', '""')}"`).join(' OR ');
}

function similarity(term: string, word: string): number {
  if (word === term) return 1;
  const length = [...term].length;
  if (STOPWORDS.has(word)) return 0;
  if (length >= 3 && word.startsWith(term)) return 0.85;
  if (length < 4) return 0;
  const distance = editDistance(term, word);
  if (distance === 1) return 0.75;
  if (word.includes(term)) return 0.6;
  return distance === 2 && length >= 7 ? 0.5 : 0;
}

function score(
  { searchText, botExchange }: Message,
  terms: readonly Term[],
  queryOrder: readonly string[],
  quoted: readonly string[][],
): number {
  const tokens = searchText.split(' ');
  const present = new Set(tokens);
  const padded = ` ${searchText} `;

  let total = 0;
  let matched = 0;
  for (const term of terms) {
    let best = 0;
    for (const [word, value] of term.variants) {
      if (value > best && present.has(word)) best = value;
    }
    if (best) matched++;
    total += term.weight * best;
  }
  // Holding all the words beats holding one rare word several times.
  if (terms.length) total *= 0.4 + 0.6 * (matched / terms.length) ** 2;

  for (let i = 1; i < queryOrder.length; i++) {
    const [first, second] = [queryOrder[i - 1], queryOrder[i]];
    if (!(STOPWORDS.has(first) && STOPWORDS.has(second)) && padded.includes(` ${first} ${second} `)) total += 0.5;
  }
  for (const phrase of quoted) {
    if (padded.includes(` ${normalize(phrase.join(' '))} `)) total += 20;
  }

  // Slightly prefer the message that is mostly about the query over a very long one.
  total /= 1 + 0.08 * Math.log(1 + tokens.length / 30);
  // Earlier questions to the bot and its answers repeat the words of the message actually wanted.
  return botExchange ? total * 0.4 : total;
}
