/** One setting by its name. */
export interface FindVocabFtsConfigInput {
  /** The name, matched exactly. */
  readonly key: string;
}

/** The first settings by name. */
export interface ListVocabFtsConfigsInput {
  /** The most settings to return. */
  readonly limit: number;
}
