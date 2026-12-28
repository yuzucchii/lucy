import type { Database } from '../database';
import type { AccessEntry, EntryLevel, Permission } from '../models/accessEntry';
import { Refusal } from '../refusal';
import { type AccessChange, type AccessSubject, describeEntry, entryFrom, mentionOf } from './accessChange';
import { AuditLog } from './auditLog';
import { EntryBook } from './entryBook';
import type { ExpiryListener } from './expiryTimer';
import { type Level, PERMISSION_TEXTS } from './permissions';
import { type Actor, OWNER_STANDING, permissionsGivenBy, type Standing, standingFrom } from './standing';

/** What the list works with. */
export interface AccessListOptions {
  /** Where every change is recorded; a record of its own in the same database when absent. */
  readonly audit?: Pick<AuditLog, 'record'>;
  /** The clock, in milliseconds; the system's when absent. */
  readonly now?: () => number;
  /** Permissions that count for the owner alone, whatever an entry says; none when absent. */
  readonly ownersAlone?: readonly Permission[];
}

/** Who a private channel is for. */
export interface AccessAudience {
  /** The people who may see it by themselves, the owner first. */
  readonly users: readonly string[];
  /** The roles whose holders may see it. */
  readonly roles: readonly string[];
  /** The people who may not see it, whatever roles they have. */
  readonly shutOut: readonly string[];
}

const OWNER_ONLY = 'Only the owner of this bot may do that.';
/** The order in which the levels of entries are listed. */
const LISTED: readonly EntryLevel[] = ['admin', 'member', 'blocked'];

/** Whether a role's entry can allow anything: a role cannot be blocked, and `@everyone` is no role one is given. */
function isUsableRole({ subjectKind, level, subjectId, guildId }: AccessEntry): boolean {
  return subjectKind === 'role' && level !== 'blocked' && subjectId !== guildId;
}

/**
 * Who may use the bot, and for what. This is the only source of that: the owner comes from the host's environment,
 * everyone else from the entries the owner made for people and for roles. Nothing the model says, nothing written in a
 * chat or in a profile reaches it.
 *
 * It is asked at the time of every action and keeps what it knows in memory, so that a change holds at once.
 */
export class AccessList {
  /**
   * @param book The entries.
   * @param ownerId The owner; undefined: the bot has none, so nobody can be added.
   * @param audit Where every change is recorded.
   * @param now The clock, in milliseconds.
   * @param ownersAlone The permissions that count for the owner alone.
   */
  private constructor(
    /** The entries. */
    private readonly book: EntryBook,
    /** The owner, from the host's environment. */
    private readonly ownerId: string | undefined,
    /** Where every change is recorded. */
    private readonly audit: Pick<AuditLog, 'record'>,
    /** The clock, in milliseconds. */
    private readonly now: () => number,
    /** The permissions that count for the owner alone. */
    private readonly ownersAlone: ReadonlySet<Permission>,
  ) {}

  /**
   * Reads the entries.
   *
   * @param database The open database.
   * @param ownerId The owner; undefined: the bot has none.
   * @param options The record, the clock and what is the owner's alone.
   * @returns The list.
   */
  static async open(
    database: Database,
    ownerId: string | undefined,
    { now = Date.now, audit = new AuditLog(database, { now }), ownersAlone = [] }: AccessListOptions = {},
  ): Promise<AccessList> {
    return new AccessList(await EntryBook.open(database, now), ownerId, audit, now, new Set(ownersAlone));
  }

  /**
   * Says whether a Discord user is the owner.
   *
   * @param userId The user.
   * @returns Whether it is.
   */
  isOwner(userId: string): boolean {
    return this.ownerId !== undefined && userId === this.ownerId;
  }

  /**
   * Works out what someone may do at this moment. A person's own entry decides alone; without one, the entries of the
   * roles they have do, together.
   *
   * @param actor The person and their roles.
   * @returns Their standing, or undefined for someone who may not use the bot, blocked or never allowed.
   */
  standing({ id, roleIds }: Actor): Standing | undefined {
    if (this.isOwner(id)) return OWNER_STANDING;
    const own = this.book.find('user', id);
    if (own) return own.level === 'blocked' ? undefined : this.limited(standingFrom(own.level, [own]));
    const roles = [...new Set(roleIds)].flatMap((roleId: string): AccessEntry[] => {
      const entry = this.book.find('role', roleId);
      return entry && isUsableRole(entry) ? [entry] : [];
    });
    return this.limited(standingFrom('member', roles));
  }

  /**
   * The level a person has by themselves, without any role.
   *
   * @param userId The person.
   * @returns The level, or undefined for someone who is blocked or has no entry of their own.
   */
  levelOf(userId: string): Level | undefined {
    return this.standing({ id: userId, roleIds: [] })?.level;
  }

  /**
   * Says whether someone may do what a permission is for.
   *
   * @param actor The person and their roles.
   * @param permission The permission.
   * @returns Whether they may.
   */
  can(actor: Actor, permission: Permission): boolean {
    return this.standing(actor)?.permissions.has(permission) ?? false;
  }

  /**
   * Says what someone is told when they lack a permission.
   *
   * @param actor The person and their roles.
   * @param permission What it takes.
   * @returns The refusal, or undefined for someone who may.
   */
  refusal(actor: Actor, permission: Permission): string | undefined {
    if (this.can(actor, permission)) return undefined;
    if (this.ownersAlone.has(permission)) return OWNER_ONLY;
    if (permission === 'chat') return 'You may not use this bot. Only the owner of this bot can allow it.';
    return `That takes the permission "${PERMISSION_TEXTS[permission].name}". Only the owner of this bot can give it to you.`;
  }

  /**
   * Refuses whoever lacks a permission.
   *
   * @param actor The person and their roles.
   * @param permission What it takes.
   * @returns Nothing; throws a {@link Refusal} for who may not.
   */
  require(actor: Actor, permission: Permission): void {
    const reason = this.refusal(actor, permission);
    if (reason !== undefined) throw new Refusal(reason);
  }

  /**
   * Says what someone is told when something is the owner's alone.
   *
   * @param userId The user.
   * @returns The refusal, or undefined for the owner.
   */
  ownerRefusal(userId: string): string | undefined {
    return this.isOwner(userId) ? undefined : OWNER_ONLY;
  }

  /**
   * Refuses everyone but the owner.
   *
   * @param userId The user.
   * @returns Nothing; throws a {@link Refusal} for anyone else.
   */
  requireOwner(userId: string): void {
    const reason = this.ownerRefusal(userId);
    if (reason !== undefined) throw new Refusal(reason);
  }

  /**
   * Makes an entry for a person or a role, in place of the one they have. It counts from this moment on.
   *
   * @param actorId Who does it; the owner.
   * @param subject Whom it is about.
   * @param change What it says.
   * @returns The entry, once it is stored.
   */
  async save(actorId: string, subject: AccessSubject, change: AccessChange): Promise<AccessEntry> {
    this.requireOwner(actorId);
    this.refuseOwner(subject);
    const entry = entryFrom(subject, change, { by: actorId, at: this.now() });
    const action = this.book.find(subject.kind, subject.id) ? 'access-changed' : 'access-added';
    await this.book.save(entry);
    await this.audit.record({ actorId, action, subject: mentionOf(subject), detail: describeEntry(entry) });
    return entry;
  }

  /**
   * Removes the entry of a person or a role. From this moment on it allows nothing.
   *
   * @param actorId Who does it; the owner.
   * @param subject Whom it is about.
   * @returns Whether there was one that still counted.
   */
  async remove(actorId: string, subject: AccessSubject): Promise<boolean> {
    this.requireOwner(actorId);
    this.refuseOwner(subject);
    return this.takeOut(actorId, subject);
  }

  /**
   * Removes the entry of a role that was deleted in Discord. Nobody can have that role again, and Discord no longer
   * offers it to the owner to choose, so the bot does this by itself.
   *
   * @param botId The bot's user id, which the record names.
   * @param guildId The server the role was in.
   * @param roleId The role.
   * @returns Whether it had an entry that still counted.
   */
  async forgetRole(botId: string, guildId: string, roleId: string): Promise<boolean> {
    if (!this.book.rolesOf(guildId).includes(roleId)) return false;
    return this.takeOut(botId, { kind: 'role', id: roleId, guildId });
  }

  /**
   * Removes the entries of all roles of a server that were deleted in Discord, as {@link AccessList.forgetRole} does.
   *
   * @param botId The bot's user id, which the record names.
   * @param guildId The server.
   * @param rolesThere Looks up the ids of all roles the server has. It is asked only when a role of the server has an
   *   entry. When it finds none at all, nothing is removed: every server has `@everyone`, so that says nothing.
   * @returns Once they are gone. Rejects when the roles could not be looked up or an entry could not be removed.
   */
  async forgetGoneRoles(
    botId: string,
    guildId: string,
    rolesThere: () => Promise<readonly string[]>,
  ): Promise<void> {
    // Read before asking: a role that is made and given an entry meanwhile may be missing from the answer.
    const known = this.book.rolesOf(guildId);
    if (!known.length) return;
    const there = new Set(await rolesThere());
    if (!there.size) return;
    for (const roleId of known) if (!there.has(roleId)) await this.forgetRole(botId, guildId, roleId);
  }

  /**
   * The entries that count at this moment.
   *
   * @param actorId Who asks; the owner.
   * @returns They, admins first and blocks last, each group in the order they were made.
   */
  list(actorId: string): AccessEntry[] {
    this.requireOwner(actorId);
    return this.counting().sort(
      (a: AccessEntry, b: AccessEntry): number =>
        LISTED.indexOf(a.level) - LISTED.indexOf(b.level) || a.addedAt - b.addedAt,
    );
  }

  /**
   * Whom a private channel is for that takes a permission to see.
   *
   * @param guildId The channel's server: only its own roles count.
   * @param permission What it takes.
   * @returns Who is let in, and who is kept out even if a role of theirs is let in.
   */
  audience(guildId: string, permission: Permission): AccessAudience {
    const users: string[] = this.ownerId === undefined ? [] : [this.ownerId];
    const roles: string[] = [];
    const shutOut: string[] = [];
    for (const entry of this.counting()) {
      const gives = !this.ownersAlone.has(permission) && permissionsGivenBy(entry).has(permission);
      if (entry.subjectKind === 'user') (gives ? users : shutOut).push(entry.subjectId);
      else if (gives && entry.guildId === guildId && isUsableRole(entry)) roles.push(entry.subjectId);
    }
    return { users, roles, shutOut };
  }

  /**
   * Has someone told when entries have run out, once {@link AccessList.start} was called.
   *
   * @param listener Whom to tell.
   * @returns Nothing.
   */
  onExpired(listener: ExpiryListener): void {
    this.book.onExpired(listener);
  }

  /** Begins to watch for entries that run out. */
  start(): void {
    this.book.start();
  }

  /** Ends the watching. */
  stop(): void {
    this.book.stop();
  }

  /** Removes an entry and records who did it. Whoever calls has made sure that they may. */
  private async takeOut(actorId: string, subject: AccessSubject): Promise<boolean> {
    const before = this.book.find(subject.kind, subject.id);
    await this.book.remove(subject.kind, subject.id);
    if (!before) return false;
    const detail = describeEntry(before);
    await this.audit.record({ actorId, action: 'access-removed', subject: mentionOf(subject), detail });
    return true;
  }

  /** The entries that count. One about the owner, made while somebody else was the owner, does not. */
  private counting(): AccessEntry[] {
    return this.book
      .all()
      .filter(({ subjectKind, subjectId }: AccessEntry): boolean => subjectKind === 'role' || !this.isOwner(subjectId));
  }

  /** A standing without what is the owner's alone. */
  private limited(standing: Standing | undefined): Standing | undefined {
    if (!standing || !this.ownersAlone.size) return standing;
    const permissions = [...standing.permissions].filter(
      (permission: Permission): boolean => !this.ownersAlone.has(permission),
    );
    return { ...standing, permissions: new Set(permissions) };
  }

  /** What the owner may do is the host's to set. */
  private refuseOwner({ kind, id }: AccessSubject): void {
    if (kind === 'user' && this.isOwner(id)) {
      throw new Refusal('The owner is set with DISCORD_OWNER_ID on the server, not with /access.');
    }
  }
}
