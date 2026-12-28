import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { redactSecrets } from '../malachite/redact';
import { addAuditEvent, type AuditEvent, getLatestAuditEvents, removeAuditEventsBefore } from '../models/auditEvent';

/** The most characters kept of each text of a record. */
const MAX_CHARS = 500;
/** How long a record is kept: a year. */
const KEPT_MS = 365 * 24 * 60 * 60_000;

/** Something someone did just now. */
export type Deed = Omit<AuditEvent, 'id' | 'at'>;

/** What the record is made with. */
export interface AuditLogOptions {
  /** The bot's own keys. They are blanked out of what is recorded, like whatever looks like a credential. */
  readonly secrets?: readonly string[];
  /** The clock, in milliseconds; the system's when absent. */
  readonly now?: () => number;
  /** Told, for the log, when something could not be recorded. It goes to the console when absent. */
  readonly onError?: (message: string, error: unknown) => void;
}

/**
 * The record of what was allowed and what was done on the owner's computer from Discord: who, when and what. It says
 * what was asked for, not what came of it.
 */
export class AuditLog {
  private readonly now: () => number;

  /**
   * @param database Where the records are kept.
   * @param options The keys to blank out, the clock and the log.
   */
  constructor(
    /** Where the records are kept. */
    private readonly database: Database,
    /** The keys to blank out, the clock and the log. */
    private readonly options: AuditLogOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  /**
   * Records that someone does something at this moment. One that cannot be written is logged and nothing else: what is
   * done is done, and nobody is told that it failed.
   *
   * @param deed Who does what.
   * @returns Once it is written or logged. It never rejects, so it need not be waited for.
   */
  async record({ actorId, action, subject, detail }: Deed): Promise<void> {
    const event = { at: this.now(), actorId, action, subject: this.kept(subject), detail: this.kept(detail) };
    try {
      await this.database.run((db: Prisma.TransactionClient) => addAuditEvent(db, event));
    } catch (error) {
      const { onError = console.error } = this.options;
      onError(`Could not record that Discord user ${actorId} did this: ${action} ${event.subject}`, error);
    }
  }

  /**
   * Gives what was recorded last.
   *
   * @param limit The most records to give.
   * @returns The records, newest first.
   */
  async latest(limit: number): Promise<AuditEvent[]> {
    return this.database.run((db: Prisma.TransactionClient) => getLatestAuditEvents(db, { limit }));
  }

  /**
   * Removes the records that are older than a year.
   *
   * @returns How many there were.
   */
  async forgetOld(): Promise<number> {
    const at = this.now() - KEPT_MS;
    return this.database.run((db: Prisma.TransactionClient) => removeAuditEventsBefore(db, { at }));
  }

  /** A text as it is kept. It is cut last: half a key would no longer be known for one. */
  private kept(text: string): string {
    const clean = redactSecrets(text, this.options.secrets ?? []);
    return clean.length > MAX_CHARS ? `${clean.slice(0, MAX_CHARS - 1).toWellFormed()}…` : clean;
  }
}
