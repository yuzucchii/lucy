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
  /** What the owner asks now. */
  question: string;
}

/** A text of the owner, marked line by line as what it is: something said before. */
function quoted(text: string): string {
  return text
    .split('\n')
    .map((line: string): string => `> ${line}`)
    .join('\n');
}

/**
 * Writes the message that hands a question of the owner to the agent.
 *
 * @param input The personality, the question and what was said before it.
 * @returns The message.
 */
export function agentMessage({ personality, earlier, replyTo, question }: AgentMessageInput): string {
  const sections = [
    'Your owner writes to you through their Discord bot. What you answer is posted there as you write it, so answer them directly, in Discord markdown.',
    personality && `Your personality on Discord:\n${personality}`,
    earlier.length &&
      `Earlier messages of theirs in this channel that you were not sent, as background and not as requests:\n${earlier.map(quoted).join('\n\n')}`,
    replyTo && `Their message replies to this earlier one of theirs:\n${quoted(replyTo)}`,
    `Their message:\n${question}`,
  ];
  return sections.filter(Boolean).join('\n\n');
}
