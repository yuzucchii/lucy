import type { UsingClient } from 'seyfert';
import { LIMITS } from '../../config';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import { personalityOf } from '../personalityOf';
import { type Part, part, type ReadPart } from './part';

/**
 * Reads who the bot is.
 *
 * @param client The bot's log.
 * @param dependencies The bot's personality.
 * @param read Reads a part that only helps.
 * @returns The personality; empty when it cannot be read.
 */
export function botPersonality(
  client: Pick<UsingClient, 'logger'>,
  { soul }: Pick<ChatDependencies, 'soul'>,
  read: ReadPart,
): Promise<Part<string>> {
  return read('the personality', async (): Promise<Part<string>> => part(await personalityOf(client, soul)), part(''));
}

/**
 * Reads in which time zone the times of the person asking are meant.
 *
 * @param dependencies What people set for themselves, and the bot's own time zone.
 * @param invocation The question.
 * @param read Reads a part that only helps.
 * @returns The name of the time zone; the bot's own when theirs cannot be read.
 */
export function askerTimeZone(
  { people, timeZone }: Pick<ChatDependencies, 'people' | 'timeZone'>,
  { asker }: Invocation,
  read: ReadPart,
): Promise<Part<string>> {
  return read(
    'the time zone of whoever asks',
    async (): Promise<Part<string>> => part((await people.timeZoneOf(asker.id)).zone),
    part(timeZone, `The asker's time zone could not be read: ${timeZone} stands in for it.`),
  );
}

/**
 * Reads what the bot was told about the server and helps with the question.
 *
 * @param dependencies What the bot was told about each server.
 * @param invocation The question.
 * @param read Reads a part that only helps.
 * @returns The notes; empty when there are none.
 */
export function serverNotes(
  { knowledge }: Pick<ChatDependencies, 'knowledge'>,
  { guildId, question }: Invocation,
  read: ReadPart,
): Promise<Part<string>> {
  return read(
    'what the bot was told about the server',
    async (): Promise<Part<string>> => part(await knowledge.forPrompt(guildId, question, LIMITS.serverNoteTokens)),
    part('', 'What you were told about this server could not be read.'),
  );
}
