import { z } from 'zod';
import { inZone } from './zone';

/** How often something comes back; `weekdays` is Monday to Friday. */
export const REPEATS = ['daily', 'weekdays', 'weekly', 'monthly'] as const;

/** How often something comes back. */
export type Repeat = (typeof REPEATS)[number];

/** Reads how often something comes back. */
export const repeatSchema = z.enum(REPEATS);

/** Something that comes back, and the moment from which on it is looked for. */
export interface Repeating {
  /** When it was due the first time, in milliseconds since 1970. */
  firstDueAt: number;
  /** How often it comes back. */
  repeat: Repeat;
  /** The time zone whose clock it follows. */
  zone: string;
  /** The next occurrence is later than this moment, in milliseconds since 1970. */
  after: number;
}

/** The part of the calendar that lies between two occurrences. On weekdays the free days in between are left out. */
const STEPS: Readonly<Record<Repeat, 'days' | 'weeks' | 'months'>> = {
  daily: 'days',
  weekdays: 'days',
  weekly: 'weeks',
  monthly: 'months',
};

const SATURDAY = 6;

/**
 * Finds the next time something repeated is due. Every occurrence is counted from the first one, so the clock in the
 * zone shows the same time across clock changes, and what is due on the 31st falls on the last day of a shorter month
 * and on the 31st again after it. A time that a clock change skips moves forward for that day; of one that comes twice
 * it is the first.
 *
 * @param repeating What comes back, and after which moment to look.
 * @returns The first occurrence later than `after`, in milliseconds since 1970. The first one counts as it is, even if
 *   it is on a weekend and the rest on weekdays.
 */
export function nextOccurrence({ firstDueAt, repeat, zone, after }: Repeating): number {
  if (firstDueAt > after) return firstDueAt;
  const step = STEPS[repeat];
  const first = inZone(firstDueAt, zone);
  const passed = first.toPlainDate().until(inZone(after, zone).toPlainDate(), { largestUnit: step })[step];
  // The occurrence on the day of `after` itself may still be ahead.
  for (let count = Math.max(1, passed); ; count++) {
    const day = first.toPlainDate().add({ [step]: count });
    if (repeat === 'weekdays' && day.dayOfWeek >= SATURDAY) continue;
    const at = day.toZonedDateTime({ timeZone: zone, plainTime: first.toPlainTime() }).epochMilliseconds;
    if (at > after) return at;
  }
}
