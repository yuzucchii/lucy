/** An agent that was just started. */
export interface RecordSpawnedAgentInput {
  /** The name Malachite gave the agent, without the `@`. */
  readonly name: string;
  /** Milliseconds since 1970. */
  readonly startedAt: number;
}

/** One agent by its name. */
export interface FindSpawnedAgentInput {
  /** The agent's name, without the `@`. */
  readonly name: string;
}

/** The agents started last. */
export interface FindLatestSpawnedAgentsInput {
  /** The most agents to return. */
  readonly limit: number;
}
