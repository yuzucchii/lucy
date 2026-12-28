import type { CountedUsage, UsageLog } from '../access';
import type { ProfileStore } from '../profiles/profileStore';
import type { Reminders } from '../reminders';
import type { AuthorTally, MessageStore } from '../storage/messageStore';
import type { PeopleSettings } from './peopleSettings';

/** Everything that keeps something about a person that is theirs to delete. */
export interface OwnDataServices {
  /** What is noted about them. */
  readonly profiles: ProfileStore;
  /** What they are going to be reminded of. */
  readonly reminders: Reminders;
  /** Their time zone. */
  readonly people: PeopleSettings;
  /** How much they have asked. */
  readonly usage: UsageLog;
  /** What they wrote. */
  readonly store: MessageStore;
}

/** What is kept about a person besides the notes. */
export interface OwnData {
  /** The time zone they set; undefined when they have set none. */
  readonly timeZone: string | undefined;
  /** How many reminders they have open. */
  readonly reminders: number;
  /** What they have asked; undefined when nothing is counted. */
  readonly counted: CountedUsage | undefined;
  /** How many messages of theirs are stored. */
  readonly messages: AuthorTally;
}

/** What was deleted of a person's data. */
export interface DeletedData {
  /** Whether anything was noted about them. */
  readonly notes: boolean;
  /** How many reminders there were. */
  readonly reminders: number;
  /** Whether they had set a time zone. */
  readonly timeZone: boolean;
  /** For how many days before today something was counted. */
  readonly days: number;
  /** When the count of today, which stays, can be deleted as well; undefined when nothing is counted today. */
  readonly countedUntil: number | undefined;
  /** How many messages were deleted. */
  readonly messages: number;
  /** Whether all of their messages are deleted. False when it was ended early. */
  readonly complete: boolean;
}

/**
 * Looks up what is kept about a person besides the notes.
 *
 * @param services What keeps it.
 * @param userId The person.
 * @param guildId The server whose messages are counted by themselves.
 * @returns What there is.
 */
export async function readOwnData(
  { reminders, people, usage, store }: OwnDataServices,
  userId: string,
  guildId: string,
): Promise<OwnData> {
  const { zone, own } = await people.timeZoneOf(userId);
  return {
    timeZone: own ? zone : undefined,
    reminders: (await reminders.list(userId)).length,
    counted: await usage.countedFor(userId),
    messages: await store.tallyOf(userId, guildId),
  };
}

/**
 * Deletes everything about a person that is theirs, in every server, and has nothing noted about them from now on. Each
 * step counts by itself: when a later one fails or it is ended early, doing it again goes on with the rest.
 *
 * @param services What keeps it.
 * @param userId The person.
 * @param signal Ends it early. That matters for the messages alone: there can be very many of them.
 * @returns What was deleted. Rejects when a step fails.
 */
export async function deleteOwnData(
  { profiles, reminders, people, usage, store }: OwnDataServices,
  userId: string,
  signal: AbortSignal,
): Promise<DeletedData> {
  // First, so that nothing is noted meanwhile from the messages that are still there.
  const notes = await profiles.remove(userId);
  const removedReminders = await reminders.removeAllOf(userId);
  const timeZone = await people.forget(userId);
  const { days, countedUntil } = await usage.forget(userId);
  const { removed, complete } = await store.deleteAllOf(userId, signal);
  return { notes, reminders: removedReminders, timeZone, days, countedUntil, messages: removed, complete };
}
