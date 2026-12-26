import type { Message } from '../message/domain';

/** The message a deletion record is about, loaded or not. Normally undefined: deleted messages are not stored. */
export type DeletedMessageMessageRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Message | undefined };

/** A message that was deleted on Discord, remembered so that it is not stored again. */
export interface DeletedMessage {
  /** The Discord snowflake, in decimal. */
  readonly id: string;
  /** The stored message of that snowflake, once loaded. */
  readonly message: DeletedMessageMessageRelation;
}

/** A deletion record whose message has been looked for. */
export interface DeletedMessageWithMessage extends DeletedMessage {
  /** The stored message of that snowflake; undefined when it was removed or never stored. */
  readonly message: { readonly loaded: true; readonly value: Message | undefined };
}
