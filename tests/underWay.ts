/** How long the bot may still be busy when a test wants it to stop. After that it waits for what does not come. */
const PATIENCE_MS = 10_000;

/** What people have begun in a test and the bot is not done with. */
export class UnderWay {
  /** What each thing is, by the promise that ends with it. */
  private readonly begun = new Map<Promise<unknown>, string>();

  /**
   * Notes something that was begun, until it ends, whether well or not: that is for whoever began it to see.
   *
   * @param what What it is, for whoever has to find out why it does not end.
   * @param work What ends with it.
   * @returns The same promise.
   */
  add<T>(what: string, work: Promise<T>): Promise<T> {
    const end = (): void => void this.begun.delete(work);
    this.begun.set(work, what);
    void work.then(end, end);
    return work;
  }

  /**
   * Waits until the bot is done with everything.
   *
   * @returns Once it is. Rejects when something does not end, and says what.
   */
  async settle(): Promise<void> {
    if (!this.begun.size) return;
    const late = Promise.withResolvers<never>();
    const timer = setTimeout((): void => {
      const busy = [...this.begun.values()].join(', ');
      late.reject(new Error(`The bot cannot stop while it is busy with ${busy}. Has a held answer not been released?`));
    }, PATIENCE_MS);
    try {
      await Promise.race([Promise.allSettled(this.begun.keys()), late.promise]);
    } finally {
      clearTimeout(timer);
    }
  }
}
