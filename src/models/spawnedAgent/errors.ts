import type { z } from 'zod';

/** Input for a started agent operation did not pass validation. */
export class SpawnedAgentValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'SpawnedAgentValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid agent input: ${cause.message}`, { cause });
  }
}

/** A row of `spawned_agents` did not have the expected shape. */
export class SpawnedAgentDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'SpawnedAgentDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in spawned_agents: ${cause.message}`, { cause });
  }
}

/** The bot did not start an agent of the asked name. */
export class SpawnedAgentNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'SpawnedAgentNotFoundError';

  /**
   * Reports the unknown agent.
   *
   * @param agentName The name that was asked for.
   */
  constructor(
    /** The name no started agent has; `name` is taken by the error's own. */
    readonly agentName: string,
  ) {
    super(`No started agent named ${agentName}.`);
  }
}
