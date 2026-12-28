import type { PersonSetting } from './domain';

/** Settings to store, in place of what the person set before. */
export type SavePersonSettingInput = PersonSetting;

/** One person. */
export interface FindPersonSettingInput {
  /** The person's snowflake. */
  readonly userId: string;
}
