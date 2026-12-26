/** A setting that FTS5 keeps for `vocab_fts`. */
export interface VocabFtsConfig {
  /** The name of the setting, such as `version`. */
  readonly key: string;
  /** What the setting is set to. */
  readonly value: number | null;
}
