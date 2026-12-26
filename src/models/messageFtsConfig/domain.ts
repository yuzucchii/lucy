/** A setting that FTS5 keeps for `messages_fts`. */
export interface MessageFtsConfig {
  /** The name of the setting, such as `version`. */
  readonly key: string;
  /** What FTS5 has the setting at; null when it stores nothing. */
  readonly value: number | null;
}
