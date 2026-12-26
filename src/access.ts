import { z } from 'zod';
import type { Database } from './database';
import type { Prisma } from './generated/prisma/client';
import {
  type AllowedUser,
  getAllowedUsers,
  type GrantableLevel,
  removeAllowedUser,
  saveAllowedUser,
} from './models/allowedUser';
import { Refusal } from './refusal';

/** What a user may do with the bot, each level including those before it. */
export const LEVELS = ['member', 'admin', 'owner'] as const;

/** One of {@link LEVELS}. */
export type Level = (typeof LEVELS)[number];

/** Accepts one of {@link LEVELS}. */
export const levelSchema = z.enum(LEVELS);

/**
 * Says whether a level covers what another may do.
 *
 * @param level The user's level; undefined for someone who is not allowed at all.
 * @param needed The level something asks for.
 * @returns Whether it does.
 */
export function atLeast(level: Level | undefined, needed: Level): boolean {
  return level !== undefined && LEVELS.indexOf(level) >= LEVELS.indexOf(needed);
}

/** The one refusal for each level, told to someone who is allowed but not that far. */
const NEEDED: Record<Level, string> = {
  member: 'You may not use this bot.',
  admin: 'Only the owner and admins of this bot may do that.',
  owner: 'Only the owner of this bot may do that.',
};

/**
 * Who may use the bot, and how far. This is the only source of that: the owner comes from the host's environment,
 * everyone else from what the owner added with `/access`. Nothing the model says, nothing written in a chat or in a
 * profile reaches it.
 *
 * It is asked at the time of every action and keeps what it knows in memory, so that a removal holds at once.
 */
export class AccessList {
  /**
   * @param database Where the added users are kept.
   * @param ownerId The owner; undefined: the bot has none, so nobody can be added.
   * @param users The added users, as stored.
   */
  private constructor(
    /** Where the added users are kept. */
    private readonly database: Database,
    /** The owner, from the host's environment. */
    private readonly ownerId: string | undefined,
    /** The added users by id. */
    private readonly users: Map<string, AllowedUser>,
  ) {}

  /**
   * Reads the added users.
   *
   * @param database The open database.
   * @param ownerId The owner; undefined: the bot has none.
   * @returns The list.
   */
  static async open(database: Database, ownerId: string | undefined): Promise<AccessList> {
    const users = await database.run((db: Prisma.TransactionClient) => getAllowedUsers(db));
    const byId = new Map(users.map((user: AllowedUser): [string, AllowedUser] => [user.userId, user]));
    return new AccessList(database, ownerId, byId);
  }

  /**
   * The level of a Discord user.
   *
   * @param userId The user.
   * @returns The level, or undefined for someone who may not use the bot.
   */
  levelOf(userId: string): Level | undefined {
    if (this.ownerId !== undefined && userId === this.ownerId) return 'owner';
    return this.users.get(userId)?.level;
  }

  /**
   * Says whether a user may do what a level allows.
   *
   * @param userId The user.
   * @param needed The level it takes.
   * @returns Whether they may.
   */
  has(userId: string, needed: Level): boolean {
    return atLeast(this.levelOf(userId), needed);
  }

  /**
   * The users who have a level, for showing them what takes it.
   *
   * @param needed The level it takes.
   * @returns Their ids.
   */
  holders(needed: Level): string[] {
    const listed = [...this.users.keys()].filter((userId: string): boolean => this.has(userId, needed));
    return this.ownerId === undefined ? listed : [this.ownerId, ...listed];
  }

  /**
   * Says what a user is told when something takes a higher level than theirs.
   *
   * @param userId The user.
   * @param needed The level it takes.
   * @returns The refusal, or undefined for someone who may.
   */
  refusal(userId: string, needed: Level): string | undefined {
    return this.has(userId, needed) ? undefined : NEEDED[needed];
  }

  /**
   * Refuses whoever is below a level.
   *
   * @param userId The user.
   * @param needed The level it takes.
   * @returns Nothing; throws a {@link Refusal} for who may not.
   */
  require(userId: string, needed: Level): void {
    const reason = this.refusal(userId, needed);
    if (reason !== undefined) throw new Refusal(reason);
  }

  /**
   * Adds a user, or changes the level of an added one.
   *
   * @param actorId Who does it; the owner.
   * @param userId Whom it concerns.
   * @param level What they may do from now on.
   * @returns Once it is stored.
   */
  async add(actorId: string, userId: string, level: GrantableLevel): Promise<void> {
    this.require(actorId, 'owner');
    this.refuseOwner(userId);
    const addedAt = Date.now();
    const user = await this.database.run((db: Prisma.TransactionClient) =>
      saveAllowedUser(db, { userId, level, addedAt }),
    );
    this.users.set(userId, user);
  }

  /**
   * Takes a user off the list.
   *
   * @param actorId Who does it; the owner.
   * @param userId Whom it concerns.
   * @returns Whether they were on it.
   */
  async remove(actorId: string, userId: string): Promise<boolean> {
    this.require(actorId, 'owner');
    this.refuseOwner(userId);
    // Out of memory first: nothing may still be allowed while the database is busy.
    this.users.delete(userId);
    return this.database.run((db: Prisma.TransactionClient) => removeAllowedUser(db, { userId }));
  }

  /**
   * The added users.
   *
   * @param actorId Who asks; the owner.
   * @returns They, admins first, each group in the order they were added.
   */
  list(actorId: string): AllowedUser[] {
    this.require(actorId, 'owner');
    return [...this.users.values()].sort(
      (a: AllowedUser, b: AllowedUser): number =>
        LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) || a.addedAt - b.addedAt,
    );
  }

  /** The owner's level is the host's to set. */
  private refuseOwner(userId: string): void {
    if (userId === this.ownerId) {
      throw new Refusal('The owner is set with DISCORD_OWNER_ID on the server, not with /access.');
    }
  }
}
