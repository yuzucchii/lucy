/** Why something was not done, in words that are safe to show and to log: no path, socket or setting. */
export class Refusal extends Error {
  /** Marks an error whose message may be shown as it is. */
  override name = 'Refusal';
}
