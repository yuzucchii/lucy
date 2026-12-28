/** Something that is dealt with once it is its turn. */
export interface Turn<T> {
  /** Names what waits for each other, such as all that one person writes in one channel. */
  readonly who: string;
  /** What is dealt with. */
  readonly item: T;
  /** Whether it has a turn of its own. Everything else that waits by the time of a turn is dealt with together. */
  readonly alone: boolean;
  /** Deals with the items of a turn, in the order they came. Of several, that of the last one does it for all. */
  readonly deal: (items: readonly T[]) => Promise<void>;
}

/** A turn that has not come yet, and how to tell whoever waits for it that it is over. */
interface Waiting<T> extends Turn<T> {
  /** Says that it is dealt with. */
  readonly resolve: () => void;
  /** Says that this failed, and why. */
  readonly reject: (error: unknown) => void;
}

/**
 * Has things dealt with one turn at a time for each name, and for different names at the same time. What comes while a
 * turn is taken waits, and then shares the next one.
 */
export class Turns<T> {
  /** What waits, by whose it is. A name is in here for as long as something of it is dealt with. */
  private readonly lines = new Map<string, readonly Waiting<T>[]>();

  /**
   * Says whether something would have to wait now.
   *
   * @param who Whose it is.
   * @returns Whether it would.
   */
  isTaken(who: string): boolean {
    return this.lines.has(who);
  }

  /**
   * Has something dealt with: at once, or when what came before it is done.
   *
   * @param turn What it is, whose it is and how it is dealt with.
   * @returns Once it is dealt with. Rejects when that failed, which holds up nothing that waits.
   */
  async take(turn: Turn<T>): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const line = this.lines.get(turn.who);
    this.lines.set(turn.who, [...(line ?? []), { ...turn, resolve, reject }]);
    if (!line) void this.work(turn.who);
    return promise;
  }

  /** Deals with all that waits, turn by turn, until nothing is left. */
  private async work(who: string): Promise<void> {
    for (let turn = this.next(who); turn.length; turn = this.next(who)) {
      try {
        await turn[turn.length - 1].deal(turn.map(({ item }: Waiting<T>): T => item));
        for (const { resolve } of turn) resolve();
      } catch (error) {
        for (const { reject } of turn) reject(error);
      }
    }
  }

  /** Takes what has the next turn out of the line; with nothing left, the name is free again. */
  private next(who: string): readonly Waiting<T>[] {
    const line = this.lines.get(who) ?? [];
    const turn = line[0]?.alone ? line.slice(0, 1) : line.filter(({ alone }: Waiting<T>): boolean => !alone);
    if (turn.length) {
      this.lines.set(who, line.filter((waiting: Waiting<T>): boolean => !turn.includes(waiting)));
    } else {
      this.lines.delete(who);
    }
    return turn;
  }
}
