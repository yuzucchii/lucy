import type { Invocation } from '../chat';
import { displayName, questionText, type ReadableMessage } from '../discord/record';
import { type IncomingFile, incomingFiles } from '../files';
import type { Person } from '../profiles/notes';

/** What messages ask, as far as it stands in them. */
export type AskedInMessages = Pick<
  Invocation,
  'askedBefore' | 'question' | 'spoken' | 'files' | 'replyToId' | 'repliedFiles' | 'mentioned'
>;

/** Whether a file is a voice message: no other file says how long it is to listen to. */
const isSpoken = ({ seconds }: IncomingFile): boolean => seconds !== undefined;

/** The people a message mentions, but for the bot. */
function mentionedIn({ mentions }: ReadableMessage, botId: string): Person[] {
  return mentions.users.flatMap((user: ReadableMessage['mentions']['users'][number]): Person[] => {
    const person = 'user' in user ? user.user : user;
    return person.id === botId ? [] : [{ id: person.id, name: displayName(person) }];
  });
}

/**
 * Makes one question of what someone wrote, be it one message or several that are answered together.
 *
 * @param messages The messages, oldest first.
 * @param botId The bot's user id: its own mention is no part of the question.
 * @returns The question: the texts line by line, the voice messages in their places among them, and all the files.
 */
export function questionOf(messages: readonly ReadableMessage[], botId: string): AskedInMessages {
  const written = messages.map((message: ReadableMessage) => ({
    text: questionText(message, botId),
    files: incomingFiles(message.attachments),
  }));
  const parts = written.flatMap(({ text, files }: (typeof written)[number]): (string | IncomingFile)[] => [
    ...(text ? [text] : []),
    ...files.filter(isSpoken),
  ]);
  const texts = parts.filter((part: string | IncomingFile): part is string => typeof part === 'string');
  const people = messages.flatMap((message: ReadableMessage): Person[] => mentionedIn(message, botId));
  // By their ids: two messages can reply to the same one, whose files count once.
  const replied = new Map(
    messages.flatMap(({ referencedMessage: message }: ReadableMessage) =>
      message ? [[message.id, message] as const] : [],
    ),
  );
  return {
    askedBefore: messages.slice(0, -1).map(({ id }: ReadableMessage): string => id),
    question: texts.join('\n'),
    spoken: texts.length < parts.length ? parts : undefined,
    files: written.flatMap(({ files }: (typeof written)[number]): IncomingFile[] =>
      files.filter((file: IncomingFile): boolean => !isSpoken(file)),
    ),
    replyToId: messages.findLast(({ referencedMessage }: ReadableMessage): boolean => Boolean(referencedMessage))
      ?.referencedMessage?.id,
    // Where an event tells nothing of the files of the message replied to, they are taken as none.
    repliedFiles: [...replied.values()].flatMap(({ attachments }: Partial<Pick<ReadableMessage, 'attachments'>>) =>
      incomingFiles(attachments ?? []),
    ),
    mentioned: [...new Map(people.map((person: Person): [string, Person] => [person.id, person])).values()],
  };
}
