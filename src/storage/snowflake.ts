/** Discord counts the milliseconds of its ids from the start of 2015. */
const DISCORD_EPOCH = 1_420_070_400_000n;

/** The bits of an id below its time: which machine made it, and a counter. */
const BITS_BELOW_TIME = 22n;

/**
 * The smallest id Discord gives out at a time. Messages sent since then have this id or a higher one.
 *
 * @param milliseconds The time, in milliseconds since 1970. Before 2015 there were no ids: the answer is 0.
 * @returns The id.
 */
export function idAt(milliseconds: number): string {
  const time = BigInt(Math.floor(milliseconds)) - DISCORD_EPOCH;
  return (time > 0n ? time << BITS_BELOW_TIME : 0n).toString();
}

/**
 * The time at which Discord gave out an id.
 *
 * @param id The id.
 * @returns The time, in milliseconds since 1970.
 */
export function timeOf(id: string): number {
  return Number((BigInt(id) >> BITS_BELOW_TIME) + DISCORD_EPOCH);
}
