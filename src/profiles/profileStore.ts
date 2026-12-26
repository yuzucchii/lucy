import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { getProfiles, removeProfile, saveProfile } from '../models/profile';
import { isProfileOptedOut, recordProfileOptOut } from '../models/profileOptOut';
import { type Detail, formatDetail, parseProfile } from './detail';

/** Where profiles are kept and how large one gets. */
export interface ProfileStoreOptions {
  /** The folder with one markdown file per person. It is made when the first file is written. */
  directory: string;
  /** The open database, which holds the index of the files and who wants none. */
  database: Database;
  /** The most details kept about one person; the oldest go first. */
  maxDetails: number;
  /** The clock, in milliseconds; the system's when absent. */
  now?: () => number;
}

/**
 * What is noted about people: a markdown file each, named by their user id, and an index of the files in the
 * database. Changes run one after another, so that none undoes another.
 */
export class ProfileStore {
  /** Settles when the changes asked for so far are done. */
  private queue: Promise<void> = Promise.resolve();

  /**
   * @param options Where the files and the index are.
   */
  constructor(
    /** Where the files and the index are. */
    private readonly options: ProfileStoreOptions,
  ) {}

  /**
   * Reads what is noted about a person.
   *
   * @param userId The person.
   * @returns The details, oldest first; none when there is no profile.
   */
  async read(userId: string): Promise<Detail[]> {
    try {
      return parseProfile(await readFile(this.path(userId), 'utf8'));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
  }

  /**
   * Says whether a person had their profile deleted and wants none.
   *
   * @param userId The person.
   * @returns Whether they did.
   */
  async isOptedOut(userId: string): Promise<boolean> {
    return this.options.database.run((db: Prisma.TransactionClient) => isProfileOptedOut(db, { userId }));
  }

  /**
   * Notes new details about a person, unless they want no profile. What is already noted from the same channel is
   * not noted twice.
   *
   * @param userId The person.
   * @param details What to note.
   * @param stillSaid Asked just before writing: whether the message a detail comes from is still there as it was.
   * @returns Once they are written.
   */
  async add(
    userId: string,
    details: readonly Detail[],
    stillSaid: (detail: Detail) => Promise<boolean>,
  ): Promise<void> {
    await this.inTurn(async (): Promise<void> => {
      if (await this.isOptedOut(userId)) return;
      const noted = await this.read(userId);
      const key = (detail: Detail): string => `${detail.channelId} ${detail.text.toLowerCase()}`;
      const known = new Set(noted.map(key));
      const added: Detail[] = [];
      for (const detail of details) {
        if (known.has(key(detail)) || !(await stillSaid(detail))) continue;
        known.add(key(detail));
        added.push(detail);
      }
      if (added.length) await this.write(userId, [...noted, ...added].slice(-this.options.maxDetails));
    });
  }

  /**
   * Forgets what was taken from messages that are gone or were changed.
   *
   * @param messageIds The messages.
   * @returns Once it is forgotten.
   */
  async forgetMessages(messageIds: readonly string[]): Promise<void> {
    const gone = new Set(messageIds);
    await this.forget((detail: Detail): boolean => gone.has(detail.messageId));
  }

  /**
   * Forgets what was said in channels that are gone.
   *
   * @param channelIds The channels and threads.
   * @returns Once it is forgotten.
   */
  async forgetChannels(channelIds: readonly string[]): Promise<void> {
    const gone = new Set(channelIds);
    await this.forget((detail: Detail): boolean => gone.has(detail.channelId));
  }

  /**
   * Deletes a person's profile, the file and the index entry, and keeps it from being built again.
   *
   * @param userId The person.
   * @returns Once it is deleted.
   */
  async remove(userId: string): Promise<void> {
    await this.inTurn(async (): Promise<void> => {
      await this.options.database.run((db: Prisma.TransactionClient) =>
        recordProfileOptOut(db, { userId, optedOutAt: this.time() }),
      );
      await this.erase(userId);
    });
  }

  private async forget(isGone: (detail: Detail) => boolean): Promise<void> {
    await this.inTurn(async (): Promise<void> => {
      const profiles = await this.options.database.run((db: Prisma.TransactionClient) => getProfiles(db));
      for (const { userId } of profiles) {
        const noted = await this.read(userId);
        const kept = noted.filter((detail: Detail): boolean => !isGone(detail));
        if (kept.length === noted.length) continue;
        if (kept.length) await this.write(userId, kept);
        else await this.erase(userId);
      }
    });
  }

  private async write(userId: string, details: readonly Detail[]): Promise<void> {
    // The index first: a file it does not know of could never be found again to forget from it.
    await this.options.database.run((db: Prisma.TransactionClient) =>
      saveProfile(db, { userId, updatedAt: this.time(), detailCount: details.length }),
    );
    await mkdir(this.options.directory, { recursive: true, mode: 0o700 });
    const file = [`# Profile of ${userId}`, '', ...details.map(formatDetail), ''].join('\n');
    const path = this.path(userId);
    // Written aside and renamed, so that a reader never sees half a file.
    await writeFile(`${path}.tmp`, file, { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }

  private async erase(userId: string): Promise<void> {
    await rm(this.path(userId), { force: true });
    await this.options.database.run((db: Prisma.TransactionClient) => removeProfile(db, { userId }));
  }

  private path(userId: string): string {
    // The id names a file: nothing but digits may reach the file system.
    if (!/^\d+$/.test(userId)) throw new Error('A profile was asked for under something that is not a user id.');
    return join(this.options.directory, `${userId}.md`);
  }

  private time(): number {
    return (this.options.now ?? Date.now)();
  }

  private inTurn(change: () => Promise<void>): Promise<void> {
    const done = this.queue.then(change);
    // The caller gets the failure; the next change must run all the same.
    this.queue = done.catch((): void => undefined);
    return done;
  }
}
