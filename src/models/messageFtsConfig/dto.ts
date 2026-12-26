/** One setting by its name. */
export interface FindMessageFtsConfigInput {
  /** The name of the setting, such as `version`. */
  readonly key: string;
}

/** The first settings by name. */
export interface ListMessageFtsConfigsInput {
  /** The most settings to return. */
  readonly limit: number;
}
