import type { UsingClient } from 'seyfert';
import type { AccessList } from '../access';
import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  addReminder,
  type AddReminderInput,
  getRemindersOf,
  type Reminder,
  removeReminder,
  removeRemindersOf,
  type Repeat,
} from '../models/reminder';
import type { PeopleSettings } from '../people';
import { Refusal } from '../refusal';
import { type Moment, parseWhen, type WhenProblem } from '../time';
import { Delivery } from './delivery';
import { plainTime, type SetReminder } from './texts';

/** The most characters of what someone is to be reminded of. */
export const REMINDER_TEXT_MAX = 500;
/** The most reminders a person can have open. */
export const OPEN_REMINDERS_MAX = 50;
/** How often the bot looks for what is due. */
const LOOK_EVERY_MS = 10_000;

/**
 * The part of the bot reminders are sent through: into the channel they were set in or as a direct message, once it is
 * known who may still read that channel.
 */
export type ReminderClient = Pick<
  UsingClient,
  'botId' | 'cache' | 'channels' | 'logger' | 'members' | 'messages' | 'proxy' | 'threads' | 'users'
>;

/** What reminders work with. */
export interface RemindersOptions {
  /** Where they are kept. */
  readonly database: Database;
  /** Says at the moment one is due whether its person may still have reminders. */
  readonly access: AccessList;
  /** Says in which time zone a person's times are meant. */
  readonly people: PeopleSettings;
  /** Discord. */
  readonly client: ReminderClient;
  /** The clock, in milliseconds. */
  readonly now: () => number;
  /** Told, for the log, what could not be sent. */
  readonly onError: (message: string, error: unknown) => void;
}

/** What someone wants to be reminded of, where they said it, and whether only they are to see it. */
export interface ReminderWish extends Pick<Reminder, 'guildId' | 'channelId' | 'messageId' | 'private'> {
  /** What to remind them of. */
  readonly text: string;
}

/** Everything that makes a new reminder. */
export interface NewReminder extends ReminderWish {
  /** The person to remind. */
  readonly userId: string;
  /** When, as they said it, such as `tomorrow 9:00`. */
  readonly when: string;
  /** How often. */
  readonly repeat: Repeat;
  /** The time zone to take when they have set none; the bot's when absent. */
  readonly fallbackZone?: string;
}

/** When reminders come that were put off. */
export type PutOff = Pick<SetReminder, 'assumedZone'> & Pick<Moment, 'at'>;

/** A moment someone means, and the time zone it was read in. */
interface ReadTime extends Moment {
  readonly zone: string;
  readonly assumedZone?: string;
}

/** Two zones whose clocks never show the same time and never change. */
const FIXED_ZONES = ['+00:00', '+06:00'] as const;

/** Whether a text names a time of day, so that it means another moment in another time zone. */
function dependsOnZone(when: string, now: number): boolean {
  const [one, other] = FIXED_ZONES.map((zone: string): Moment | WhenProblem => parseWhen(when, { now, zone }));
  return !(one && other && 'at' in one && 'at' in other && one.at === other.at);
}

/** What people want to be reminded of, sent to them when it is due. */
export class Reminders {
  private readonly delivery: Delivery;
  private timer: NodeJS.Timeout | undefined;
  private started = false;
  private stopped = false;
  /** The look for due reminders that is under way. There is never more than one. */
  private looking: Promise<void> | undefined;

  /**
   * @param options The database, who may have reminders, their time zones, Discord, the clock and the log.
   */
  constructor(
    /** The database, who may have reminders, their time zones, Discord, the clock and the log. */
    private readonly options: RemindersOptions,
  ) {
    this.delivery = new Delivery(options);
  }

  /**
   * Begins to send what is due, first what became due while the bot was down. Starting twice changes nothing, and once
   * stopped it cannot start again.
   */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    void this.lookOn();
  }

  /**
   * Ends the sending.
   *
   * @returns Once what is being sent is sent and noted.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    // How a look ends is told to whoever began it.
    await Promise.allSettled([this.looking]);
  }

  /**
   * Sends what is due now. While that is under way already, it is waited for and nothing else is begun.
   *
   * @returns Once it is sent and noted. Rejects when the reminders cannot be read or changed.
   */
  sendDue(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.looking ??= this.delivery
      .sendDue((): boolean => this.stopped)
      .finally((): void => {
        this.looking = undefined;
      });
    return this.looking;
  }

  /**
   * Sets a reminder.
   *
   * @param wanted Whom to remind, when, of what, how often and where.
   * @returns The reminder and how its time was understood. Rejects with a {@link Refusal} that says what to change when
   *   the time cannot be read, the text is empty or too long, or the person has too many.
   */
  async set({ userId, when, repeat, fallbackZone, ...wish }: NewReminder): Promise<SetReminder> {
    const { at, note, zone, assumedZone } = await this.read(userId, when, repeat, fallbackZone);
    const [reminder] = await this.add([this.row(wish, { userId, dueAt: at, repeat, timeZone: zone })]);
    if (!reminder) throw new Error('The database gave nothing back for a new reminder.');
    return { reminder, note, assumedZone };
  }

  /**
   * Says how a time is understood, for someone who is still typing it.
   *
   * @param userId The person.
   * @param when What they have typed so far.
   * @returns The time in their time zone, such as `Mon 28 Dec 2026, 09:00`; undefined while it cannot be read.
   */
  async preview(userId: string, when: string): Promise<string | undefined> {
    const { zone } = await this.options.people.timeZoneOf(userId);
    const moment = parseWhen(when, { now: this.options.now(), zone });
    return 'problem' in moment ? undefined : plainTime(moment.at, zone);
  }

  /**
   * Sets anew, for once, what someone was reminded of. Those that repeat go on besides.
   *
   * @param userId The person.
   * @param wishes What they were reminded of.
   * @param when When to remind them again, such as `in 1 hour`.
   * @returns When that is. Rejects with a {@link Refusal} when they have too many reminders; none is set then.
   */
  async putOff(userId: string, wishes: readonly ReminderWish[], when: string): Promise<PutOff> {
    const { at, zone, assumedZone } = await this.read(userId, when, 'none');
    await this.add(
      wishes.map((wish: ReminderWish): AddReminderInput =>
        this.row(wish, { userId, dueAt: at, repeat: 'none', timeZone: zone }),
      ),
    );
    return { at, assumedZone };
  }

  /**
   * Lists what a person is going to be reminded of.
   *
   * @param userId The person.
   * @returns Their reminders, soonest first.
   */
  async list(userId: string): Promise<Reminder[]> {
    return this.options.database.run((db: Prisma.TransactionClient) => getRemindersOf(db, { userId }));
  }

  /**
   * Removes reminders of a person.
   *
   * @param userId The person.
   * @param ids The numbers of the reminders. One that is somebody else's is treated like one that does not exist.
   * @returns Those that were removed.
   */
  async cancel(userId: string, ids: readonly number[]): Promise<Reminder[]> {
    return this.options.database.transaction(async (db: Prisma.TransactionClient): Promise<Reminder[]> => {
      const own = await getRemindersOf(db, { userId });
      const wanted = own.filter(({ id }: Reminder): boolean => ids.includes(id));
      for (const { id } of wanted) await removeReminder(db, { id });
      return wanted;
    });
  }

  /**
   * Forgets all reminders of a person.
   *
   * @param userId The person.
   * @returns How many there were.
   */
  async removeAllOf(userId: string): Promise<number> {
    return this.options.database.run((db: Prisma.TransactionClient) => removeRemindersOf(db, { userId }));
  }

  /** Looks for what is due, and goes on doing that. */
  private async lookOn(): Promise<void> {
    const began = performance.now();
    try {
      await this.sendDue();
    } catch (error) {
      this.options.onError('Could not look for reminders that are due:', error);
    }
    if (this.stopped) return;
    const rest = Math.max(0, LOOK_EVERY_MS - (performance.now() - began));
    this.timer = setTimeout((): void => void this.lookOn(), rest);
    // It is no reason for the program to go on running.
    this.timer.unref();
  }

  /** Reads when a person means, in their time zone. */
  private async read(userId: string, when: string, repeat: Repeat, fallbackZone?: string): Promise<ReadTime> {
    const { people, now } = this.options;
    const { zone: known, own } = await people.timeZoneOf(userId);
    const zone = own ? known : (fallbackZone ?? known);
    const time = now();
    const moment = parseWhen(when, { now: time, zone });
    if ('problem' in moment) throw new Refusal(moment.problem);
    // One that repeats comes at the same time of day each time, however its first time was said.
    const isAssumed = !own && (repeat !== 'none' || dependsOnZone(when, time));
    return { ...moment, zone, ...(isAssumed ? { assumedZone: zone } : {}) };
  }

  /** Makes a row of a wish, once its text is fit for it. */
  private row(
    wish: ReminderWish,
    how: Pick<AddReminderInput, 'userId' | 'dueAt' | 'repeat' | 'timeZone'>,
  ): AddReminderInput {
    // One line: the text is read back out of the message it was sent in, line by line.
    const text = wish.text.replace(/\s+/g, ' ').trim();
    if (!text) throw new Refusal('Tell me what to remind you of.');
    if (text.length > REMINDER_TEXT_MAX) {
      throw new Refusal(`That is too long for a reminder. Please keep it to ${REMINDER_TEXT_MAX} characters.`);
    }
    const { guildId, channelId, messageId, private: alone } = wish;
    return { guildId, channelId, messageId, private: alone, text, ...how, createdAt: this.options.now() };
  }

  /** Stores new reminders of one person, all or none. */
  private async add(rows: readonly AddReminderInput[]): Promise<Reminder[]> {
    return this.options.database.transaction(async (db: Prisma.TransactionClient): Promise<Reminder[]> => {
      const added: Reminder[] = [];
      for (const row of rows) {
        const { length } = await getRemindersOf(db, { userId: row.userId });
        if (length >= OPEN_REMINDERS_MAX) {
          throw new Refusal(
            `You already have ${OPEN_REMINDERS_MAX} reminders open, and that is the most. Remove some with /remind list.`,
          );
        }
        added.push(await addReminder(db, row));
      }
      return added;
    });
  }
}
