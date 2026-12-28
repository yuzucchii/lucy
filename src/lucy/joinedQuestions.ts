/** How many of the latest questions are remembered: the button that needs them is pressed soon or never. */
const MOST = 200;

/**
 * Remembers which messages were answered as one question. The Try again button under a failure names only the last of
 * them, and the same is to be asked again. After a restart that one is asked alone: the others are then only part of
 * the chat that the model is given.
 */
export class JoinedQuestions {
  /** The ids of the earlier messages, by that of the last one; the question asked last stands last. */
  private readonly earlier = new Map<string, readonly string[]>();

  /**
   * Remembers the messages of a question. One that is a single message needs no remembering.
   *
   * @param messageIds Their ids, oldest first.
   */
  add(messageIds: readonly string[]): void {
    const last = messageIds.at(-1);
    if (last === undefined || messageIds.length < 2) return;
    this.earlier.delete(last);
    this.earlier.set(last, messageIds.slice(0, -1));
    const [oldest] = this.earlier.keys();
    if (this.earlier.size > MOST && oldest !== undefined) this.earlier.delete(oldest);
  }

  /**
   * Gives the messages that were asked together with a later one.
   *
   * @param messageId The last message of the question.
   * @returns The ids of the others, oldest first; none when it was asked alone.
   */
  before(messageId: string): readonly string[] {
    return this.earlier.get(messageId) ?? [];
  }
}
