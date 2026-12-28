/** What one person used on one day. */
export interface UsageDay {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** The day, as YYYY-MM-DD. */
  readonly day: string;
  /** How many questions they asked. */
  readonly questions: number;
  /** How many tokens the model read for them. */
  readonly promptTokens: number;
  /** How many tokens the model wrote for them. */
  readonly completionTokens: number;
}

/** What one person used on all stored days together. */
export interface UsageTotal {
  /** How many questions they asked. */
  readonly questions: number;
  /** The first day that is stored, as YYYY-MM-DD. */
  readonly firstDay: string;
}

/** What became of a question that was to be counted. */
export interface QuestionCount {
  /** Whether it was counted; false when the limit was reached already. */
  readonly counted: boolean;
  /** How many questions of that day are counted now. */
  readonly questions: number;
}
