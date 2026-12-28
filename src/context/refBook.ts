import type { StoredMessage } from '../storage/messageStore';

/** The numbers under which the model can cite the messages it was shown while it answers one question. */
export class RefBook {
  private readonly byRef = new Map<number, StoredMessage>();
  private readonly refs = new Map<string, number>();

  /** The messages by number. It grows as more of them are numbered. */
  get messages(): ReadonlyMap<number, StoredMessage> {
    return this.byRef;
  }

  /**
   * Numbers a message. One that has a number keeps it, and is cited as it was read last.
   *
   * @param message The message.
   * @returns Its number; the first one is 1.
   */
  number(message: StoredMessage): number {
    const ref = this.refs.get(message.id) ?? this.refs.size + 1;
    this.refs.set(message.id, ref);
    this.byRef.set(ref, message);
    return ref;
  }

  /**
   * Looks up a number.
   *
   * @param ref The number.
   * @returns The message that has it, or nothing.
   */
  get(ref: number): StoredMessage | undefined {
    return this.byRef.get(ref);
  }
}
