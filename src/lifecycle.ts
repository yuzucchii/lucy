import { STOP_WAIT_MS } from './config';
import type { Services } from './services';

/**
 * Starts what the bot does by itself, once it is connected to Discord: it puts right who sees its channels and keeps
 * that so when someone's access runs out, posts what agents say in their channels, and sends reminders.
 *
 * @param services The services.
 */
export function startServices({ lucy, agentChannels, access, reminders }: Services): void {
  lucy.start();
  agentChannels.start();
  access.start();
  reminders.start();
}

/** Waits for something, but no longer than the bot may take to end. */
async function briefly(work: Promise<void>): Promise<void> {
  const late = Promise.withResolvers<void>();
  const timer = setTimeout(late.resolve, STOP_WAIT_MS);
  try {
    await Promise.race([work, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ends everything {@link startServices} has started and every answer that is being written, and then closes the
 * database: what is being sent is noted as sent before that. An answer has {@link STOP_WAIT_MS} to say in Discord that
 * it was stopped. The services cannot be started again.
 *
 * @param services The services, started or not.
 * @returns Once the database is closed. Rejects with the first failure; the rest is ended all the same.
 */
export async function stopServices({
  running,
  access,
  expiry,
  reminders,
  agentChannels,
  store,
}: Services): Promise<void> {
  const answers = briefly(running.stopAll());
  access.stop();
  const ended = await Promise.allSettled([answers, expiry.stop(), reminders.stop(), agentChannels.stop()]);
  await store.close();
  for (const result of ended) if (result.status === 'rejected') throw result.reason;
}
