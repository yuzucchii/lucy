import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { getPersonSetting, removePersonSetting, savePersonSetting } from '../models/personSetting';
import { Refusal } from '../refusal';
import { findTimeZone, suggestTimeZones } from '../time';

/** What the settings of people work with. */
export interface PeopleSettingsOptions {
  /** Where they are kept. */
  readonly database: Database;
  /** The bot's time zone, for whoever has set none, such as `Europe/Berlin`. */
  readonly timeZone: string;
}

/** The time zone someone's times are read and written in. */
export interface PersonTimeZone {
  /** Its name, such as `Europe/Berlin`, or an offset such as `+02:00`. */
  readonly zone: string;
  /** Whether they set it themselves; otherwise it is the bot's. */
  readonly own: boolean;
}

/** The most time zones named to someone who has to say which one they mean. */
const MOST_NAMED = 7;

const either = new Intl.ListFormat('en-GB', { type: 'disjunction' });

/** What to answer when words name no time zone, or leave open which one. */
function whichTimeZone(text: string): string {
  const possible = suggestTimeZones(text, MOST_NAMED);
  if (possible.length > 0) return `I am not sure which time zone you mean. Is it ${either.format(possible)}?`;
  return 'I do not know that place. Try a larger city near you, or a name such as Europe/Berlin or America/New_York.';
}

/** What people set for themselves. */
export class PeopleSettings {
  /**
   * @param options The database and the bot's time zone.
   */
  constructor(
    /** The database and the bot's time zone. */
    private readonly options: PeopleSettingsOptions,
  ) {}

  /**
   * Says in which time zone someone's times are meant.
   *
   * @param userId The person.
   * @returns Their own time zone, or the bot's while they have set none.
   */
  async timeZoneOf(userId: string): Promise<PersonTimeZone> {
    const { database, timeZone } = this.options;
    const setting = await database.run((db: Prisma.TransactionClient) => getPersonSetting(db, { userId }));
    return setting ? { zone: setting.timeZone, own: true } : { zone: timeZone, own: false };
  }

  /**
   * Keeps someone's time zone, in place of the one they set before.
   *
   * @param userId The person.
   * @param zone The time zone or the place as people write it, such as `Berlin`, `new york` or `UTC+2`.
   * @returns The name it is kept under. Rejects with a {@link Refusal} when no time zone is meant, or when it is open
   *   which one: then the refusal names those it could be.
   */
  async setTimeZone(userId: string, zone: string): Promise<string> {
    const timeZone = findTimeZone(zone);
    if (timeZone === undefined) throw new Refusal(whichTimeZone(zone));
    await this.options.database.run((db: Prisma.TransactionClient) => savePersonSetting(db, { userId, timeZone }));
    return timeZone;
  }

  /**
   * Forgets all that someone set.
   *
   * @param userId The person.
   * @returns Whether they had set anything.
   */
  async forget(userId: string): Promise<boolean> {
    return this.options.database.run((db: Prisma.TransactionClient) => removePersonSetting(db, { userId }));
  }
}
