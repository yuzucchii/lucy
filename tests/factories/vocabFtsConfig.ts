import type { VocabFtsConfig } from '../../src/models/vocabFtsConfig/domain';

/**
 * A setting of `vocab_fts` as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The setting.
 */
export function makeVocabFtsConfig(overrides: Partial<VocabFtsConfig> = {}): VocabFtsConfig {
  return { key: 'version', value: 4, ...overrides };
}
