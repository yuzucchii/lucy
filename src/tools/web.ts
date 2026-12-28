import { z } from 'zod';
import { type Complete, GatewayError, type ServerTool } from '../llm/gateway';
import { Refusal } from '../refusal';
import { defineTool, type OwnTool, type ToolScope } from './tool';
import { readWebAddress } from './webAddress';
import {
  fromTheWeb,
  holdsDiscordId,
  PAGE_INSTRUCTIONS,
  SEARCH_INSTRUCTIONS,
  WHOLE_PAGE,
  whyFailed,
  whyNoAnswer,
} from './webText';

/** What the web tools work with. */
export interface WebToolOptions {
  /** Gives what asks the model for a person, so that what a web search takes is booked to whoever asked for it. */
  readonly completeFor: (userId: string) => Complete;
  /** Told, for the log, why the gateway did not look something up: the model hears only what to do about it. */
  readonly onError: (message: string, error: unknown) => void;
}

/** The longest text that is searched for or asked of a page. */
const MOST_CHARS = 300;
/** The longest address that is read. */
const MOST_ADDRESS_CHARS = 2_000;
/** How many pages a search gives the model to read. */
const MOST_RESULTS = 6;

/** What is asked of the web in a request of its own, in which nothing of the conversation stands. */
interface Lookup {
  /** How to answer. */
  instructions: string;
  /** All that the model is told of the question. */
  request: string;
  /** What the gateway runs, with everything set that must not be left to the model. */
  serverTool: ServerTool;
  /** Who it is for, and what ends it. */
  scope: ToolScope;
}

/** Refuses a text that would tell the web who or what in the server it is about. */
function requireNoDiscordId(text: string, name: string): void {
  if (!holdsDiscordId(text)) return;
  throw new Refusal(
    `Not run: the ${name} holds a Discord mention or an id, and those do not leave the server. Write it without them.`,
  );
}

/** Has the gateway look something up, and gives what the model made of it. */
async function lookUp(
  { instructions, request, serverTool, scope }: Lookup,
  { completeFor, onError }: WebToolOptions,
): Promise<string> {
  let answer: string;
  try {
    const reply = await completeFor(scope.asker.id)(
      [
        { role: 'system', content: instructions },
        { role: 'user', content: request },
      ],
      { serverTools: [serverTool], toolChoice: 'required', signal: scope.signal },
    );
    answer = reply.content;
  } catch (cause) {
    if (!(cause instanceof GatewayError)) throw cause;
    onError('Could not look something up on the web:', cause);
    throw new Refusal(whyFailed(cause.kind), { cause });
  }
  const reason = whyNoAnswer(answer);
  if (reason !== undefined) throw new Refusal(reason);
  return answer;
}

/**
 * Makes the tools with which the model looks things up on the web: one that searches and one that reads a page. Each
 * asks the model anew, with only the query or the address, so no page can read or answer to what stands in the chat.
 *
 * @param options What they work with.
 * @returns The tools.
 */
export function createWebTools(options: WebToolOptions): OwnTool[] {
  const searchWeb = defineTool({
    name: 'search_web',
    description:
      'Searches the web and gives a short answer with its sources. Use it for what may have changed since you were trained, such as news, prices, versions and opening hours, and for facts you are not sure of. Do not use it for what was said in this server. The query leaves the server: never put names of members, ids or anything private from the chat into it.',
    input: z.object({
      query: z
        .string()
        .trim()
        .min(1)
        .max(MOST_CHARS)
        .describe('What to find out, complete in itself, with the year or place where that matters.'),
    }),
    // One that will be refused is not repeated to the channel.
    status: ({ query }): string =>
      holdsDiscordId(query) ? 'searching the web' : `searching the web for “${query}”`,
    run: async ({ query }, scope): Promise<string> => {
      requireNoDiscordId(query, 'query');
      const config = { mode: 'fast', objective: query, max_results: MOST_RESULTS };
      const answer = await lookUp(
        {
          instructions: SEARCH_INSTRUCTIONS,
          request: query,
          serverTool: { type: 'vercel:parallel_search', config },
          scope,
        },
        options,
      );
      return fromTheWeb('a web search', answer);
    },
  });

  const readPage = defineTool({
    name: 'read_page',
    description:
      'Reads one public web page and answers a question about it, or sums it up. Use it for an address that someone wrote or that a search gave. Never make up an address, and never put anything from the chat into one: the address and the question leave the server.',
    input: z.object({
      url: z.string().trim().min(1).max(MOST_ADDRESS_CHARS).describe('The whole address, with https:// or http://.'),
      question: z
        .string()
        .trim()
        .max(MOST_CHARS)
        .optional()
        .describe('What to find out on the page, complete in itself. Leave it out for a summary.'),
    }),
    status: ({ url }): string => {
      const address = readWebAddress(url);
      return 'url' in address ? `reading ${address.url.hostname}` : 'reading a web page';
    },
    run: async ({ url, question }, scope): Promise<string> => {
      const address = readWebAddress(url);
      if ('problem' in address) throw new Refusal(address.problem);
      requireNoDiscordId(question ?? '', 'question');
      const { href } = address.url;
      const answer = await lookUp(
        {
          instructions: PAGE_INSTRUCTIONS,
          request: `Address: ${href}\nAsked: ${question || WHOLE_PAGE}`,
          serverTool: { type: 'vercel:deepseek_fetch', config: { url: href } },
          scope,
        },
        options,
      );
      return fromTheWeb(`the web page ${href}`, answer);
    },
  });

  return [searchWeb, readPage];
}
