/** A question to count. */
export interface CountQuestionInput {
  /** The snowflake of the person who asks. */
  readonly userId: string;
  /** The day it counts for, as YYYY-MM-DD. */
  readonly day: string;
  /** The most questions that are counted on one day; null for no limit. */
  readonly limit: number | null;
}

/** Tokens a model call used. */
export interface AddUsageTokensInput {
  /** The snowflake of the person the call was made for. */
  readonly userId: string;
  /** The day they count for, as YYYY-MM-DD. */
  readonly day: string;
  /** How many tokens the model read. */
  readonly promptTokens: number;
  /** How many tokens the model wrote. */
  readonly completionTokens: number;
}

/** One person on one day. */
export interface FindUsageInput {
  /** The person's snowflake. */
  readonly userId: string;
  /** The day, as YYYY-MM-DD. */
  readonly day: string;
}

/** Everybody from a day on. */
export interface FindUsageSinceInput {
  /** The first day, as YYYY-MM-DD. */
  readonly day: string;
}

/** One person on all days. */
export interface FindUsageTotalInput {
  /** The person's snowflake. */
  readonly userId: string;
}

/** Someone whose usage is to be forgotten. */
export interface RemoveUsageInput {
  /** The person's snowflake. */
  readonly userId: string;
  /** Only the days before this one, as YYYY-MM-DD; left out: all days. */
  readonly before?: string;
}
