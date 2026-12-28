import { createHash } from 'node:crypto';
import type { Actor } from '../access';
import { actorIn } from '../discord/actor';
import { readableChannelIds, rememberChannel } from '../discord/channels';
import type { Prisma } from '../generated/prisma/client';
import { changeReminderDue, getDueReminders, getRemindersOf, type Reminder, removeReminder } from '../models/reminder';
import { MessageStore } from '../storage/messageStore';
import { nextOccurrence } from '../time';
import { isRefusedForGood } from './discordRefusal';
import { type DueMessage, dueMessage, type DueReminders } from './dueMessage';
import type { RemindersOptions } from './reminders';
import { Retries } from './retries';

/** The most reminders one look takes, besides those that wait to be tried again. The next look takes the rest. */
const PER_LOOK = 500;

/** More than this many at once, for one person in one place, share a message. */
const MOST_APART = 5;

/** Reminders of one person that go to one place together. */
interface Parcel {
  /** They. */
  readonly reminders: DueReminders;
  /** The channel; undefined for a direct message. */
  readonly channelId: string | undefined;
}

function idsOf(reminders: readonly Reminder[]): number[] {
  return reminders.map(({ id }: Reminder): number => id);
}

function named(reminders: readonly Reminder[]): string {
  return `reminder ${idsOf(reminders).join(', ')}`;
}

/**
 * Names a message for Discord by all the reminders in it: sent again it is the same message, and with another reminder
 * in it, it is a new one. Discord takes 25 characters.
 */
function nonceOf(reminders: DueReminders): string {
  const all = reminders.map(({ id, dueAt }: Reminder): string => `${id}-${dueAt}`).join(' ');
  return createHash('sha256').update(all).digest('base64url').slice(0, 25);
}

/** The reminders there are, or undefined when there is none. */
function atLeastOne([first, ...rest]: readonly Reminder[]): DueReminders | undefined {
  return first && [first, ...rest];
}

/**
 * Sends the reminders whose time has come. Each is sent first and noted as sent after that: when the bot is cut off in
 * between it comes twice, and none is ever lost.
 */
export class Delivery {
  private readonly store: MessageStore;
  private readonly retries: Retries;
  /** What was sent and could not be noted, by number, with the time it was due. It must not be sent again. */
  private readonly sent = new Map<number, number>();

  /**
   * @param options The database, who may have reminders, Discord, the clock and the log.
   */
  constructor(
    /** The database, who may have reminders, Discord, the clock and the log. */
    private readonly options: Pick<RemindersOptions, 'database' | 'access' | 'client' | 'now' | 'onError'>,
  ) {
    this.store = new MessageStore(options.database);
    this.retries = new Retries(options.now);
  }

  /**
   * Sends everything that is due at this moment, the longest overdue first.
   *
   * @param isStopped Says whether to send no more. It is asked before each message.
   * @returns Once all is sent and noted, or put off because Discord does not take it now.
   */
  async sendDue(isStopped: () => boolean): Promise<void> {
    let left = atLeastOne(await this.due());
    while (left && !isStopped()) {
      const dealtWith = new Set(await this.next(left));
      left = atLeastOne(left.filter(({ id }: Reminder): boolean => !dealtWith.has(id)));
    }
  }

  /** Reads what is due and may be sent now. */
  private async due(): Promise<Reminder[]> {
    // Those that wait are among the due ones, and must not take the room of others.
    const limit = PER_LOOK + this.retries.size + this.sent.size;
    const now = this.options.now();
    const due = await this.options.database.run((db: Prisma.TransactionClient) => getDueReminders(db, { now, limit }));
    if (due.length < limit) this.retries.keep(new Set(idsOf(due)));
    const unnoted = due.filter(({ id, dueAt }: Reminder): boolean => this.sent.get(id) === dueAt);
    if (unnoted.length) await this.note(unnoted);
    return due.filter((reminder: Reminder): boolean => !unnoted.includes(reminder) && !this.retries.isWaiting(reminder));
  }

  /**
   * Deals with the first of the due reminders, and with those of its person that share its message or its fate.
   *
   * @param due What is due.
   * @returns The numbers of those that were dealt with, the first one among them.
   */
  private async next(due: DueReminders): Promise<number[]> {
    const [{ userId, guildId }] = due;
    const theirs = due.filter((other: Reminder): boolean => other.userId === userId && other.guildId === guildId);
    /** What it is about: until it is known what goes together, all that is due for this person in this server. */
    let concerned: readonly Reminder[] = theirs;
    try {
      const actor = await actorIn(this.options.client, guildId, userId);
      const readable = actor ? await this.readable(actor, guildId, theirs) : new Set<string>();
      const open = atLeastOne(await this.stillDue(userId, theirs));
      // Asked after all the waiting: their entry may have changed meanwhile.
      if (!actor || !open || !this.options.access.can(actor, 'reminders')) {
        await this.remove(open ?? []);
        return idsOf(theirs);
      }
      const parcel = this.parcel(open, readable);
      concerned = parcel.reminders;
      if (await this.post(actor, parcel)) await this.note(parcel.reminders);
      else await this.remove(parcel.reminders);
      const stillThere = new Set(idsOf(open));
      return [...idsOf(parcel.reminders), ...idsOf(theirs).filter((id: number): boolean => !stillThere.has(id))];
    } catch (error) {
      if (isRefusedForGood(error)) {
        this.options.onError(`Discord refuses to say who ${named(concerned)} is for, so I removed that:`, error);
        await this.remove(concerned);
      } else {
        await this.putOff(concerned, error);
      }
      return idsOf(concerned);
    }
  }

  /** The first reminder, with all others for the same place when they are too many to come one by one. */
  private parcel(open: DueReminders, readable: ReadonlySet<string>): Parcel {
    const placeOf = ({ private: alone, channelId }: Reminder): string | undefined =>
      !alone && readable.has(channelId) ? channelId : undefined;
    const [first] = open;
    const channelId = placeOf(first);
    const others = open.slice(1).filter((reminder: Reminder): boolean => placeOf(reminder) === channelId);
    return { reminders: others.length >= MOST_APART ? [first, ...others] : [first], channelId };
  }

  /** The channels a person can read now. Of those the reminders name, one that Discord does not have is left out. */
  private async readable(actor: Actor, guildId: string, reminders: readonly Reminder[]): Promise<ReadonlySet<string>> {
    const { client } = this.options;
    const wanted = new Set(
      reminders.flatMap(({ private: alone, channelId }: Reminder): string[] => (alone ? [] : [channelId])),
    );
    if (!wanted.size) return wanted;
    for (const channelId of wanted) {
      try {
        await rememberChannel(client, this.store, guildId, channelId);
      } catch (error) {
        if (!isRefusedForGood(error)) throw error;
      }
    }
    return new Set(await readableChannelIds(client, this.store, guildId, actor));
  }

  /** Those of some reminders that are still there for the same time: their person may have removed one meanwhile. */
  private async stillDue(userId: string, reminders: readonly Reminder[]): Promise<Reminder[]> {
    const times = new Map(reminders.map(({ id, dueAt }: Reminder): [number, number] => [id, dueAt]));
    const all = await this.options.database.run((db: Prisma.TransactionClient) => getRemindersOf(db, { userId }));
    return all.filter(({ id, dueAt }: Reminder): boolean => times.get(id) === dueAt);
  }

  /**
   * Sends reminders into their channel, or directly when that does not take them.
   *
   * @param actor The person.
   * @param parcel The reminders and their place.
   * @returns Whether they were sent. They are not when neither place takes them, or when the person has lost the
   *   permission meanwhile. Rejects when it may work later.
   */
  private async post(actor: Actor, { reminders, channelId }: Parcel): Promise<boolean> {
    const { client, access, now, onError } = this.options;
    const messageFor = (direct: boolean): DueMessage & { nonce: string; enforce_nonce: true } => ({
      ...dueMessage(reminders, { direct, now: now() }),
      // When the answer to a first try got lost, Discord gives back the message it has instead of making another.
      nonce: nonceOf(reminders),
      enforce_nonce: true,
    });
    if (channelId !== undefined) {
      try {
        await client.messages.write(channelId, messageFor(false));
        return true;
      } catch (error) {
        if (!isRefusedForGood(error)) throw error;
      }
      if (!access.can(actor, 'reminders')) return false;
    }
    try {
      await client.users.write(actor.id, messageFor(true));
      return true;
    } catch (error) {
      if (!isRefusedForGood(error)) throw error;
      onError(`Discord refused the direct message to user ${actor.id}, so I removed ${named(reminders)}:`, error);
      return false;
    }
  }

  /** Has reminders wait before they are tried again. After a day they are given up. */
  private async putOff(reminders: readonly Reminder[], error: unknown): Promise<void> {
    const fresh: Reminder[] = [];
    const over: Reminder[] = [];
    for (const reminder of reminders) {
      const { isFirst, isOver } = this.retries.fail(reminder);
      if (isFirst) fresh.push(reminder);
      if (isOver) over.push(reminder);
    }
    if (fresh.length) this.options.onError(`Could not send ${named(fresh)} yet, so I will try again:`, error);
    if (!over.length) return;
    this.options.onError(`Could not send ${named(over)} for a day, so I gave that up:`, error);
    await this.note(over);
  }

  /** Removes reminders that are done, and moves those that repeat to their next time from now. */
  private async note(reminders: readonly Reminder[]): Promise<void> {
    try {
      await this.options.database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
        for (const { id, repeat, firstDueAt, timeZone: zone, dueAt } of reminders) {
          if (repeat === 'none') {
            await removeReminder(db, { id });
            continue;
          }
          const after = Math.max(dueAt, this.options.now());
          await changeReminderDue(db, { id, dueAt: nextOccurrence({ firstDueAt, repeat, zone, after }) });
        }
      });
    } catch (error) {
      for (const { id, dueAt } of reminders) this.sent.set(id, dueAt);
      this.options.onError(`Could not note that ${named(reminders)} is done:`, error);
      return;
    }
    this.forget(reminders);
  }

  /** Removes reminders for good, also those that repeat. */
  private async remove(reminders: readonly Reminder[]): Promise<void> {
    await this.options.database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
      for (const { id } of reminders) await removeReminder(db, { id });
    });
    this.forget(reminders);
  }

  private forget(reminders: readonly Reminder[]): void {
    for (const { id } of reminders) {
      this.retries.forget(id);
      this.sent.delete(id);
    }
  }
}
