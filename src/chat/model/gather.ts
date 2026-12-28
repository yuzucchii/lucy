import type { UsingClient } from 'seyfert';
import { LIMITS } from '../../config';
import type { ContextInput } from '../../context/buildContext';
import { displayName } from '../../discord/record';
import type { Picture } from '../../llm/gateway';
import type { DiscoveredTool } from '../../malachite/client';
import { ownToolsFor } from '../../tools/ownToolsFor';
import type { OwnTool } from '../../tools/tool';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import { channelAccess, channelNames } from './channels';
import { askerTimeZone, botPersonality, serverNotes } from './circumstances';
import { questionFiles } from './files';
import { chatMessages } from './messages';
import { type Part, partReader } from './part';
import { peopleNotes } from './people';
import { malachiteTools, toolGuides } from './tools';

/** What the model is given to answer one question with. */
export interface Material {
  /** What the prompt is built from. */
  readonly input: ContextInput;
  /** The time zone in which the times of the person asking are meant. */
  readonly timeZone: string;
  /** The pictures sent with the question. */
  readonly pictures: readonly Picture[];
  /** The tools of Malachite. */
  readonly tools: readonly DiscoveredTool[];
  /** The bot's own tools. */
  readonly own: readonly OwnTool[];
  /** The channels whose messages the person asking may read. */
  readonly readable: ReadonlySet<string>;
}

/**
 * Gathers what the model is given for a question. All of it is read at the same time, but for what has to wait for
 * another part, so this takes as long as the slowest and not as all together. Each part only helps: what cannot be read
 * is left out.
 *
 * @param client The connected bot.
 * @param dependencies Where the parts come from.
 * @param invocation The question. Once its signal has fired nothing is waited for any more.
 * @returns What the prompt is built from, and the tools.
 */
export async function gather(
  client: UsingClient,
  dependencies: ChatDependencies,
  invocation: Invocation,
): Promise<Material> {
  const { channelId, asker, question, messageId, signal } = invocation;
  const read = partReader(client, signal);

  // All of it starts here. What needs another part waits for that one by itself.
  const access = channelAccess(client, dependencies, invocation, read);
  const chat = chatMessages(client, dependencies, invocation, access, read);
  const names = channelNames(client, invocation, chat, read);
  const people = peopleNotes(dependencies, invocation, access, chat, read);
  const offer = malachiteTools(client, dependencies, invocation, read);
  const guides = toolGuides(dependencies, invocation, offer, chat, read);
  const personality = botPersonality(client, dependencies, read);
  const zone = askerTimeZone(dependencies, invocation, read);
  const server = serverNotes(dependencies, invocation, read);
  const files = questionFiles(dependencies, invocation, read);

  // None of them rejects, so it does not matter in which order they are awaited.
  const parts: readonly Part<unknown>[] = await Promise.all([access, chat, people, offer, zone, server, files]);
  const { chain, recent, found } = (await chat).value;
  const { abilities, tools } = (await offer).value;
  const { pictures, texts } = (await files).value;
  const channelName = (await names).value;
  const timeZone = (await zone).value;

  const given = {
    guides: (await guides).value,
    personality: (await personality).value,
    people: (await people).value,
    serverNotes: (await server).value,
  };
  // What someone may use is looked up last: it can have changed while the rest was read.
  const own = ownToolsFor(dependencies, asker);
  const input: ContextInput = {
    ...given,
    abilities,
    askerName: asker.name,
    question,
    channelId,
    searchHits: found,
    recent,
    replyChain: chain.length ? chain : undefined,
    files: texts,
    channelName: (id: string): string => channelName.get(id) ?? id,
    // Two parts can miss the same for the same reason.
    notes: [...new Set(parts.flatMap(({ notes }: Part<unknown>): readonly string[] => notes))],
    now: new Date(dependencies.now()),
    tokenBudget: LIMITS.promptTokens,
    botId: client.botId,
    botName: displayName(client.me),
    timeZone,
    canReact: messageId !== undefined,
    webAvailable: dependencies.ownTools.web.length > 0 && dependencies.access.can(asker, 'web'),
    ownTools: own.map((tool: OwnTool): string => tool.definition.name),
  };
  return { input, timeZone, pictures, tools, own, readable: (await access).value.readable };
}
