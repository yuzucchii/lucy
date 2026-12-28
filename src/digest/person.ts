import type { UsingClient } from 'seyfert';
import { botPersonality } from '../chat/model/circumstances';
import { type Part, part, type ReadPart } from '../chat/model/part';

/**
 * Reads who the bot is, for a prompt.
 *
 * @param client The connected bot.
 * @param read Reads a part that only helps.
 * @returns The personality; empty when it cannot be read.
 */
export async function personalityFor(client: UsingClient, read: ReadPart): Promise<string> {
  return (await botPersonality(client, client.services, read)).value;
}

/**
 * Reads in which time zone someone means their times.
 *
 * @param client The connected bot.
 * @param userId The person.
 * @param read Reads a part that only helps.
 * @returns The name of the time zone; the bot's own when theirs cannot be read.
 */
export async function timeZoneFor(client: UsingClient, userId: string, read: ReadPart): Promise<string> {
  const { people, timeZone } = client.services;
  const zone = await read(
    'the time zone of whoever asks',
    async (): Promise<Part<string>> => part((await people.timeZoneOf(userId)).zone),
    part(timeZone),
  );
  return zone.value;
}
