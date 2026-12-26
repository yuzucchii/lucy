/** A Malachite agent the bot started for its owner. */
export interface SpawnedAgent {
  /** The name Malachite gave the agent, without the `@`. */
  readonly name: string;
  /** Milliseconds since 1970. */
  readonly startedAt: number;
}
