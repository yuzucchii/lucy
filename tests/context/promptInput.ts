import type { Context, ContextInput } from '../../src/context/buildContext';
import { estimateTokens } from '../../src/context/tokens';
import type { TextMessage } from '../../src/llm/gateway';
import { GENERAL } from '../helpers';

/** Every tool of the bot itself that a rule is about. */
export const OWN_TOOLS = [
  'think_it_through',
  'search_messages',
  'read_messages',
  'search_web',
  'read_page',
  'set_reminder',
  'list_reminders',
  'cancel_reminder',
  'set_time_zone',
] as const;

/**
 * What a prompt is built from: a short question of a member, and nothing else.
 *
 * @param overrides What is different.
 * @returns The input.
 */
export function promptInput(overrides: Partial<ContextInput> = {}): ContextInput {
  return {
    askerName: 'alice',
    question: 'what happened?',
    channelId: GENERAL,
    searchHits: [],
    recent: [],
    channelName: (): string => 'general',
    notes: [],
    abilities: 'chat-only',
    now: new Date(Date.UTC(2026, 11, 25)),
    tokenBudget: 2_000,
    ...overrides,
  };
}

/**
 * What a prompt takes.
 *
 * @param context The prompt.
 * @returns The estimated tokens of all its messages.
 */
export function promptTokens(context: Context): number {
  return context.messages.reduce((sum: number, m: TextMessage): number => sum + estimateTokens(m.content), 0);
}

/**
 * One message of a prompt.
 *
 * @param context The prompt.
 * @param role Whose message it is.
 * @returns Its text.
 */
export function textOf(context: Context, role: 'system' | 'user'): string {
  return context.messages.find((m: TextMessage): boolean => m.role === role)?.content ?? '';
}

/** The headings under which the app puts what it sends with a question. */
const HEADINGS =
  /^(?:Server notes|Notes about people here|Files sent with the question|Search results|Latest messages in |The question is a reply to)/;

/** What the app itself wrote around the material, and the numbers under which it shows messages. */
export interface PromptOutline {
  /** The headings, in order. */
  headings: string[];
  /** The numbers at the start of a line, in order. */
  numbers: number[];
  /** Every line that begins where only the app writes. */
  lines: string[];
}

/**
 * Reads the message of the user the way its marks are meant: what is indented or between fences is material, and every
 * other line is the app's. Lines end wherever a reader could take them to end.
 *
 * @param prompt The message.
 * @returns What the app wrote.
 */
export function outlineOf(prompt: string): PromptOutline {
  const lines: string[] = [];
  let fence: string | undefined;
  for (const line of prompt.split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/)) {
    if (fence !== undefined) {
      if (line === fence) fence = undefined;
    } else if (/^`{3,}$/.test(line)) {
      fence = line;
    } else if (line && !line.startsWith('    ')) {
      lines.push(line);
    }
  }
  return {
    lines,
    headings: lines.filter((line: string): boolean => HEADINGS.test(line)),
    numbers: lines.flatMap((line: string): number[] => {
      const number = /^\[#(\d+)\] /.exec(line)?.[1];
      return number === undefined ? [] : [Number(number)];
    }),
  };
}
