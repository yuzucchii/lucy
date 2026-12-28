import type { AccessEntry, SubjectKind } from './domain';

/** An entry to store, in place of what is stored for the same person or role. */
export type SaveAccessEntryInput = AccessEntry;

/** The person or role whose entry is to be removed. */
export interface RemoveAccessEntryInput {
  /** Whether it is a person or a role. */
  readonly subjectKind: SubjectKind;
  /** The Discord snowflake of the person or the role. */
  readonly subjectId: string;
}
