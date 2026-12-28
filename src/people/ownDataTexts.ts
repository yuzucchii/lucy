import type { DeletedData, OwnData } from './ownData';

/** The command that deletes all of it, as people type it. */
const DELETE_EVERYTHING = '`/profile delete what:everything`';

/** How somebody gets the rest deleted once it was cut short, however that happened. */
const GO_ON = `What is deleted stays deleted. Run ${DELETE_EVERYTHING} again, and I go on with the rest.`;

/**
 * Stands there while everything is being deleted. When the bot is killed meanwhile nobody can change it any more, so it
 * says what that means.
 */
export const DELETING = `-# Deleting. With many messages this takes a while. If this line is still here in a few minutes, I was cut off and am not finished. ${GO_ON}`;

/** Said when the bot was told to end before everything was deleted. */
export const STOPPED_DELETING = `I was switched off in the middle of it, so I am not finished. ${GO_ON}`;

/** Follows the reason why not everything could be deleted. */
export const NOT_FINISHED = `I am not finished. ${GO_ON}`;

const lists = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** Counts things, such as `1 reminder` or `1,200 messages`. */
function amount(count: number, one: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : `${one}s`}`;
}

/** Writes a time so that everyone sees it in their own time zone: `D` as a day, `f` with the time. */
function timestamp(at: number, style: 'D' | 'f'): string {
  return `<t:${Math.floor(at / 1000)}:${style}>`;
}

/**
 * Tells a person what is kept about them besides the notes.
 *
 * @param data What there is.
 * @param mayRemind Whether they may use the command that lists their reminders.
 * @returns One line for each thing there is; none when there is nothing.
 */
export function keptLines({ timeZone, reminders, counted, messages }: OwnData, mayRemind: boolean): string[] {
  const { here, elsewhere } = messages;
  const places = [here && `${amount(here, 'message')} from this server`, elsewhere && `${amount(elsewhere, 'message')} from other servers`];
  return [
    timeZone !== undefined && `Your time zone: ${timeZone}`,
    reminders && `${amount(reminders, 'open reminder')}${mayRemind ? '. `/remind list` shows them' : ''}`,
    counted &&
      `${amount(counted.questions, 'question')} you asked me, counted since ${timestamp(counted.since, 'D')}, and how much was read and written to answer them`,
    (here || elsewhere) &&
      `What you wrote: ${places.filter(Boolean).join(' and ')}. Whoever may use me and can read a channel can find what is written in it`,
  ].flatMap((line: string | false | 0 | undefined): string[] => (line ? [`- ${line}.`] : []));
}

/**
 * Says how to have it deleted.
 *
 * @param isNoted Whether anything is noted about the person.
 * @param isMore Whether anything else is kept about them.
 * @returns The lines, none when there is nothing to delete.
 */
export function howToDelete(isNoted: boolean, isMore: boolean): string[] {
  return [
    ...(isNoted ? ['To delete the notes and have nothing noted from now on: `/profile delete`'] : []),
    ...(isMore ? [`To delete the rest as well, for good: ${DELETE_EVERYTHING}`] : []),
  ];
}

/** Said once the notes are deleted, and nothing else. */
export const NOTES_DELETED = `Your profile is deleted, and none will be built again. Your messages stay in the history I keep. One that you delete in Discord while I am running goes there too, and ${DELETE_EVERYTHING} deletes all of them.`;

/**
 * Says what was deleted when everything was asked for, what stays and what is kept from now on.
 *
 * @param deleted What was deleted.
 * @returns The answer.
 */
export function everythingDeleted(deleted: DeletedData): string {
  const { notes, reminders, timeZone, days, countedUntil, messages } = deleted;
  const gone = [
    notes && 'what I had noted about you',
    reminders && amount(reminders, 'reminder'),
    timeZone && 'your time zone',
    days && 'the counts of your questions before today',
    messages && `${amount(messages, 'message')} of yours, from every server`,
  ].filter((part: string | false | 0): part is string => Boolean(part));
  return [
    gone.length ? `Done. I deleted ${lists.format(gone)}.` : 'There was nothing left to delete.',
    '',
    'What stays:',
    ...(countedUntil === undefined
      ? []
      : [
          `- What I have counted for you today, because a daily limit would start over otherwise. To delete that too, run this again after ${timestamp(countedUntil, 'f')}.`,
        ]),
    "- What belongs to the owner and the server: an entry in the access list, the record of what was done on the owner's computer, and the server's notes.",
    "- Copies that were made of this before, such as the owner's backups. Only the owner can delete those.",
    '- What others and I wrote, also where it quotes you.',
    '',
    'Nothing is noted about you any more. I do keep what you write from now on, and older messages of yours that I had not read yet, because I could not follow a conversation without them.',
  ].join('\n');
}
