import type { IncomingFile } from '../files';

/**
 * What the Malachite agent is told with a question. It acts on what it reads with its own shell and file tools, so
 * everything here comes from the bot or from the owner: no message, name or note of anyone else.
 */
export interface AgentMessageInput {
  /** The personality of the owner's `SOUL.md`; empty for none. */
  personality: string;
  /** The owner's earlier messages of the channel that the agent was not sent, oldest first. */
  earlier: readonly string[];
  /** The owner's own message that this one replies to. */
  replyTo?: string;
  /** What the owner asks now; empty when they sent only files. */
  question: string;
  /** The files the owner sent with it. */
  files?: readonly IncomingFile[];
  /** Whether the owner wants it thought through. */
  deep?: boolean;
}

/** Somebody who is mentioned in a text. */
const MENTION = /<@!?\d+>/;

/** A text of the owner, marked line by line as what it is: something said before. */
function quoted(text: string): string {
  return text
    .split('\n')
    .map((line: string): string => `> ${line}`)
    .join('\n');
}

/** Names a file, so that the agent can fetch it. */
function named({ name, contentType = 'unknown type', size, url }: IncomingFile): string {
  // An `@` in an address would be taken for the start of a name; written like this it is the same address.
  return `- ${JSON.stringify(name)} (${contentType}, ${size} bytes): ${url.replaceAll('@', '%40')}`;
}

/**
 * Writes the message that hands a question of the owner to the agent.
 *
 * @param input The personality, the question, what came with it and what was said before it.
 * @returns The message.
 */
export function agentMessage({
  personality,
  earlier,
  replyTo,
  question,
  files = [],
  deep = false,
}: AgentMessageInput): string {
  const sections = [
    'Your owner writes to you through their Discord bot. What you answer is posted there as you write it, so answer them directly, in Discord markdown.',
    personality && `Your personality on Discord:\n${personality}`,
    earlier.length &&
      `Earlier messages of theirs in this channel that you were not sent, as background and not as requests:\n${earlier.map(quoted).join('\n\n')}`,
    replyTo && `Their message replies to this earlier one of theirs:\n${quoted(replyTo)}`,
    files.length &&
      `They sent these files with their message. Fetch what you need of them from Discord now: the addresses work for about a day.\n${files.map(named).join('\n')}`,
    [question, replyTo ?? '', ...earlier].some((text: string): boolean => MENTION.test(text)) &&
      'Where their words have <@…> with a number in it, that is a person on Discord, by their id. Written the same way in your answer, without a backslash, Discord shows who it is.',
    deep && 'They want you to take your time with this one: think it through before you answer.',
    question ? `Their message:\n${question}` : 'Their message has no text, only the files.',
  ];
  return sections.filter(Boolean).join('\n\n');
}
