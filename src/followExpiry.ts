import type { UsingClient } from 'seyfert';
import type { AccessList } from './access';
import type { PrivateRooms } from './discord/privateChannels';
import type { MalachiteGate } from './malachite/gate';
import type { AccessEntry } from './models/accessEntry';

/** What has to follow when an entry of the access list runs out. */
export interface FollowExpiryOptions {
  /** Says when that happens. */
  readonly access: Pick<AccessList, 'onExpired'>;
  /** Holds the buttons that still wait for someone. */
  readonly gate: Pick<MalachiteGate, 'forget'>;
  /** What keeps the bot's private channels. */
  readonly rooms: readonly PrivateRooms[];
  /** The log. */
  readonly logger: Pick<UsingClient['logger'], 'error' | 'info' | 'warn'>;
}

/** What puts things right after entries have run out, as long as it is not stopped. */
export interface ExpiryFollower {
  /**
   * Ends it: no further attempt begins.
   *
   * @returns Once every attempt that is under way is over.
   */
  stop(): Promise<void>;
}

/** How long to wait before the private channels are tried again. */
const RETRY_MS = 60_000;

/**
 * Puts right, after entries of the access list have run out, what followed from them: the buttons that still wait for
 * someone, and who sees the bot's private channels. While Discord does not answer, someone whose access has ended would
 * go on seeing those, so they are tried again every minute until each could follow.
 *
 * @param options The access list, the buttons, the channels and the log.
 * @returns What ends it.
 */
export function followExpiry({ access, gate, rooms, logger }: FollowExpiryOptions): ExpiryFollower {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  /** Counts the attempts. A later one is made for everything that has run out by then, so it takes over. */
  let latest = 0;
  /** All attempts so far: one that was overtaken by a later one may still be busy. */
  let underWay: Promise<unknown> = Promise.resolve();

  const begin = (places: readonly PrivateRooms[], again: boolean): void => {
    underWay = Promise.all([underWay, attempt(places, again)]);
  };

  const attempt = async (places: readonly PrivateRooms[], again: boolean): Promise<void> => {
    const mine = ++latest;
    const results = await Promise.allSettled(places.map((place: PrivateRooms): Promise<string[]> => place.secure()));
    const outdated = results.flatMap((result): string[] => (result.status === 'fulfilled' ? result.value : []));
    if (outdated.length) {
      logger.warn(
        `Access ran out for someone, and who sees the channels ${outdated.join(', ')} could not follow: the bot needs Manage Roles to change that.`,
      );
    }
    const failed = results.flatMap((result, i): { place: PrivateRooms; reason: unknown }[] =>
      result.status === 'rejected' ? [{ place: places[i], reason: result.reason }] : [],
    );
    if (!failed.length) {
      if (again) logger.info('The private channels could follow now.');
      return;
    }
    if (!again) {
      logger.error(
        'Access ran out for someone, and the private channels could not follow. Trying again every minute:',
        failed[0].reason,
      );
    }
    if (stopped || mine !== latest) return;
    const left = failed.map(({ place }: { place: PrivateRooms }): PrivateRooms => place);
    timer = setTimeout((): void => begin(left, true), RETRY_MS);
    // It is no reason for the program to go on running.
    timer.unref();
  };

  access.onExpired((ended: readonly AccessEntry[]): void => {
    for (const { subjectKind, subjectId } of ended) if (subjectKind === 'user') gate.forget(subjectId);
    if (stopped) return;
    clearTimeout(timer);
    begin(rooms, false);
  });

  return {
    stop: async (): Promise<void> => {
      stopped = true;
      clearTimeout(timer);
      await underWay;
    },
  };
}
