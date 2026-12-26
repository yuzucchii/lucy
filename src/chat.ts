import type { UsingClient } from 'seyfert';
import type { AccessList } from './access';
import { LIMITS, SOUL_MAX_CHARS } from './config';
import { type Abilities, buildContext, type Context } from './context/buildContext';
import { type Asker, openChannelIds, readableChannelIds, rememberChannel } from './discord/channels';
import { callCard } from './discord/confirmCard';
import type { HistorySync } from './discord/history';
import { renderAnswer } from './discord/render';
import { NO_MENTIONS, type Reply } from './discord/reply';
import { splitMessage } from './discord/split';
import type { Complete, ReasoningEffort } from './llm/gateway';
import type { DiscoveredTool, ToolResult } from './malachite/client';
import type { Verdict } from './malachite/cliPolicy';
import type { MalachiteGate } from './malachite/gate';
import { type HeldCall, type LoopTurn, type ProposedCall, runToolLoop } from './malachite/toolLoop';
import { type Person, profileNotes } from './profiles/notes';
import type { ProfileStore } from './profiles/profileStore';
import { Refusal } from './refusal';
import type { MessageSearch, SearchHit } from './search/messageSearch';
import type { Soul } from './soul';
import type { ChannelInfo, MessageStore, StoredMessage } from './storage/messageStore';

/** One question put to the bot, however it was asked. */
export interface Invocation {
  /** The server the question is asked in. */
  guildId: string;
  /** The channel or thread the question is asked in. */
  channelId: string;
  /** Who asks: decides which channels may be quoted, and how they are addressed. */
  asker: Asker & { name: string };
  /** What is asked, as typed. */
  question: string;
  /** The message that asks, so that it is not offered as an answer to itself. */
  messageId?: string;
  /** The message the question replies to, when it is a reply. */
  replyToId?: string;
  /** People the question names, when their names are already in place of the mentions. */
  mentioned?: readonly Person[];
  /** Whether only the asker will see the answer. Unless it says so, everyone in the channel does. */
  private?: boolean;
}

/** What answering a question needs. */
export interface ChatDependencies {
  /** The stored messages and channels. */
  store: MessageStore;
  /** Finds stored messages that match a question. */
  search: MessageSearch;
  /** Reads a channel's older messages from Discord. */
  history: HistorySync;
  /** Asks the model. */
  complete: Complete;
  /** How long the model may think after a tool call. */
  toolReasoningEffort: ReasoningEffort;
  /** The bot's personality. */
  soul: Soul;
  /** The way to Malachite. */
  gate: MalachiteGate;
  /** Who may use the bot, and how far. */
  access: AccessList;
  /** What is noted about people. */
  profiles: ProfileStore;
  /** Whether what is noted about people is used in answers. */
  profilesOn: boolean;
}

/** What the model may use for this asker, decided here from their user id: a member gets no tools. */
async function toolsFor(
  gate: MalachiteGate,
  access: AccessList,
  userId: string,
): Promise<{ abilities: Abilities; tools: DiscoveredTool[]; notes: string[] }> {
  if (!access.has(userId, 'admin')) return { abilities: 'chat-only', tools: [], notes: [] };
  if (!gate.isSetUp()) return { abilities: 'not-set-up', tools: [], notes: [] };
  const tools: DiscoveredTool[] = [];
  const notes: string[] = [];
  // The command line and MCP are reached separately: when one fails, the other is still given.
  const offers = [
    async (): Promise<void> => {
      const commandLine = await gate.commandLineTool(userId);
      if (commandLine) tools.push(commandLine);
    },
    async (): Promise<void> => {
      tools.push(...(await gate.tools(userId)));
    },
    async (): Promise<void> => {
      const push = gate.pushTool(userId);
      if (push) tools.push(push);
    },
  ];
  for (const offer of offers) {
    try {
      await offer();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      notes.push(error.message);
    }
  }
  if (!tools.length) return { abilities: 'unreachable', tools, notes };
  return { abilities: access.has(userId, 'owner') ? 'tools' : 'admin-tools', tools, notes };
}

/** Whom an answer may be about: the asker, those the question names, and those whose messages the model reads. */
function peopleOf({ asker, question, mentioned = [] }: Invocation, messages: readonly StoredMessage[]): Person[] {
  const authors = messages.map(({ authorId, authorName }: StoredMessage): Person => ({ id: authorId, name: authorName }));
  // A mention still written as one in the question is how the model knows that person.
  const named = [...question.matchAll(/<@!?(\d+)>/g)].map(([mention, id]: RegExpExecArray): Person => ({
    id,
    name: authors.find((person: Person): boolean => person.id === id)?.name ?? mention,
  }));
  return [{ id: asker.id, name: asker.name }, ...mentioned, ...named, ...authors];
}

/** The messages that show what the model said, with the card of a call that waits last. */
function replies({ text, pending }: LoopTurn, refs: Context['refs']): Reply[] {
  const answer = renderAnswer(text, refs) || (pending ? '' : 'I have nothing to say to that.');
  const said = splitMessage(answer).map((content: string): Reply => ({ content, allowed_mentions: NO_MENTIONS }));
  return pending ? [...said, callCard(pending, pending.call)] : said;
}

/**
 * Answers one question from the stored chat history and, for the owner, with Malachite's tools.
 *
 * @param client The connected bot.
 * @param dependencies The history, the search, the model, the personality and the gate to Malachite.
 * @param invocation The question.
 * @returns The Discord messages to send.
 */
export async function answerQuestion(
  client: UsingClient,
  { store, search, history, complete, toolReasoningEffort, soul, gate, access, profiles, profilesOn }: ChatDependencies,
  invocation: Invocation,
): Promise<Reply[]> {
  const { guildId, channelId, asker } = invocation;
  const notes: string[] = [];

  try {
    await rememberChannel(client, store, guildId, channelId);
    const { complete: allRead } = await history.sync(channelId, guildId);
    if (!allRead) notes.push('Older messages of this channel are still being loaded, so search may miss some.');
  } catch (error) {
    client.logger.error(`Could not read the history of channel ${channelId}:`, error);
    notes.push("This channel's history could not be read, so only messages seen live are available.");
  }

  const channelIds = await readableChannelIds(client, store, guildId, asker);
  const readable = new Set(channelIds);
  const visible = (message: StoredMessage | undefined): StoredMessage | undefined =>
    message && message.guildId === guildId && readable.has(message.channelId) ? message : undefined;

  const replyTo = visible(invocation.replyToId ? await store.get(invocation.replyToId) : undefined);
  const excluded = [invocation.messageId, replyTo?.id].filter((id: string | undefined): id is string => id !== undefined);
  const hits = await search.search({
    guildId,
    channelIds,
    // A question such as "who wrote this?" is about the message replied to.
    query: [invocation.question, replyTo?.content.slice(0, 200)].filter(Boolean).join('\n'),
    limit: LIMITS.searchHits,
    excludeIds: excluded,
  });
  const latest = readable.has(channelId) ? await store.recent(channelId, LIMITS.recentMessages + 1) : [];
  const recent = latest.filter((message: StoredMessage): boolean => message.id !== invocation.messageId);

  const found = hits.map((hit: SearchHit): StoredMessage => hit.message);
  const mentioned = [...recent, ...found, replyTo].flatMap(
    (message: StoredMessage | undefined): string | string[] => message?.channelId ?? [],
  );
  const channelNames = new Map<string, string>();
  for (const id of new Set([channelId, ...mentioned])) {
    const channel = await client.cache.channels?.raw(id);
    channelNames.set(id, channel && 'name' in channel && channel.name ? channel.name : id);
  }

  const personality = await soul.personality();
  if (personality.cut) {
    client.logger.warn(`The personality file is over ${SOUL_MAX_CHARS} characters; only its start is used.`);
  }

  const { abilities, tools, notes: unavailable } = await toolsFor(gate, access, asker.id);
  notes.push(...unavailable);

  const people = profilesOn
    ? await profileNotes(
        profiles,
        peopleOf(invocation, [replyTo, ...[...recent].reverse(), ...found].filter((m) => m !== undefined)),
        {
          guildId,
          readable,
          open: new Set(await openChannelIds(client, store, guildId)),
          channels: new Map(
            (await store.channelsIn(guildId)).map((c: ChannelInfo): [string, ChannelInfo] => [c.id, c]),
          ),
          destination: invocation.private ? undefined : channelId,
        },
        LIMITS.profileTokens,
      )
    : '';

  const context = buildContext({
    abilities,
    personality: personality.text,
    askerName: asker.name,
    question: invocation.question,
    channelId,
    replyTo,
    people,
    searchHits: found,
    recent,
    channelName: (id: string): string => channelNames.get(id) ?? id,
    notes,
    now: new Date(),
    // Tool results come on top of the chat context: room for them is left free.
    tokenBudget: LIMITS.promptTokens - (tools.length ? LIMITS.toolResultTokens : 0),
  });
  if (!tools.length) {
    const { content } = await complete(context.messages);
    return replies({ text: content }, context.refs);
  }

  const turn = await runToolLoop(context.messages, {
    complete,
    tools,
    reasoningEffort: toolReasoningEffort,
    limits: {
      steps: LIMITS.toolSteps,
      calls: LIMITS.toolCalls,
      resultTokens: LIMITS.toolResultTokens,
      tokensPerResult: LIMITS.tokensPerToolResult,
    },
    judge: (call: ProposedCall): Verdict => gate.judge(asker.id, call),
    read: (call: ProposedCall): Promise<ToolResult> => gate.read(asker.id, call),
    propose: (call: ProposedCall, resume: (result: ToolResult) => Promise<LoopTurn>): Promise<HeldCall> =>
      gate.proposeCall(asker.id, call, async (result: ToolResult): Promise<Reply[]> =>
        replies(await resume(result), context.refs),
      ),
  });
  return replies(turn, context.refs);
}

/**
 * What to tell the user when answering failed. Details stay in the log.
 *
 * @param error What went wrong.
 * @returns The reply.
 */
export function failureMessage(error: unknown): string {
  const status = error instanceof Error && 'status' in error && error.status ? ` (HTTP ${String(error.status)})` : '';
  return `Sorry, I could not answer that${status}. The bot's log has the details.`;
}
