import { type AccessEntry, type EntryLevel, type Permission, PERMISSIONS } from '../models/accessEntry';
import { Refusal } from '../refusal';
import { PERMISSION_TEXTS, ROLE_PERMISSIONS } from './permissions';

/** Whom an entry is about: a person, wherever they are, or everyone who has a role of one server. */
export type AccessSubject =
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'role'; readonly id: string; readonly guildId: string };

/** What an entry says from now on. It takes the place of the earlier one: what is left out here is not kept from it. */
export interface AccessChange {
  /** What they may do before the two lists below. */
  readonly level: EntryLevel;
  /** Permissions added to those of the level; none when absent. */
  readonly granted?: readonly Permission[];
  /** Permissions taken from those of the level; none when absent. */
  readonly withheld?: readonly Permission[];
  /** The most questions they may ask in a day; no limit when absent or null. */
  readonly dailyQuestions?: number | null;
  /** When the entry ends, in milliseconds since 1970; never when absent or null. */
  readonly expiresAt?: number | null;
}

/** Who makes a change, and when. */
export interface ChangeOrigin {
  /** The Discord user who makes it. */
  readonly by: string;
  /** The time, in milliseconds since 1970. */
  readonly at: number;
}

function named(permissions: readonly Permission[]): string {
  return permissions.map((permission: Permission): string => PERMISSION_TEXTS[permission].name).join(', ');
}

/** Refuses what a role cannot have: anybody who may hand out roles in Discord would be giving it. */
function checkRole(guildId: string, roleId: string, level: EntryLevel, granted: readonly Permission[]): void {
  if (roleId === guildId) {
    throw new Refusal('The role @everyone is every member of the server. Choose a role that you hand out yourself.');
  }
  if (level === 'blocked') throw new Refusal('Only people can be blocked, not roles. Remove the role instead.');
  if (level !== 'member') throw new Refusal('A role can only have the level member. Make the person an admin instead.');
  const tooMuch = granted.filter((permission: Permission): boolean => !ROLE_PERMISSIONS.has(permission));
  if (tooMuch.length) {
    throw new Refusal(`A role cannot give this: ${named(tooMuch)}. Give it to the person instead.`);
  }
}

/** Refuses lists that say nothing sensible together. */
function checkLists(granted: readonly Permission[], withheld: readonly Permission[]): void {
  if (granted.includes('chat') || withheld.includes('chat')) {
    throw new Refusal(
      'Chat comes with every entry, so it can be neither added nor taken away. Block or remove who should not chat.',
    );
  }
  const both = granted.filter((permission: Permission): boolean => withheld.includes(permission));
  if (both.length) throw new Refusal(`This cannot be both added and taken away: ${named(both)}.`);
}

/** Each permission once, in the order everyone sees them in. */
function ordered(permissions: readonly Permission[]): Permission[] {
  return PERMISSIONS.filter((permission: Permission): boolean => permissions.includes(permission));
}

/**
 * Makes the entry a change asks for.
 *
 * @param subject Whom it is about.
 * @param change What it says.
 * @param origin Who makes it, and when.
 * @returns The entry. Throws a {@link Refusal} when there can be no such entry.
 */
export function entryFrom(subject: AccessSubject, change: AccessChange, { by, at }: ChangeOrigin): AccessEntry {
  const { level, dailyQuestions = null, expiresAt = null } = change;
  const granted = ordered(change.granted ?? []);
  const withheld = ordered(change.withheld ?? []);
  checkLists(granted, withheld);
  if (subject.kind === 'role') checkRole(subject.guildId, subject.id, level, granted);
  if (dailyQuestions !== null && dailyQuestions < 1) {
    throw new Refusal('A daily limit is at least 1 question. Block or remove who should ask none.');
  }
  if (expiresAt !== null && expiresAt <= at) throw new Refusal('That time is over already. Choose a later one.');
  return {
    subjectKind: subject.kind,
    subjectId: subject.id,
    guildId: subject.kind === 'role' ? subject.guildId : null,
    level,
    granted,
    withheld,
    dailyQuestions,
    expiresAt,
    addedBy: by,
    addedAt: at,
  };
}

/**
 * Names whom an entry is about, as Discord shows it.
 *
 * @param subject The person or role.
 * @returns Its mention. Sent with `NO_MENTIONS` it pings nobody.
 */
export function mentionOf({ kind, id }: Pick<AccessSubject, 'kind' | 'id'>): string {
  return kind === 'role' ? `<@&${id}>` : `<@${id}>`;
}

/**
 * Says what an entry allows, for the record.
 *
 * @param entry The entry.
 * @returns It in one line, with a time that everyone sees in their own time zone.
 */
export function describeEntry({ level, granted, withheld, dailyQuestions, expiresAt }: AccessEntry): string {
  return [
    level,
    granted.length ? `added: ${named(granted)}` : '',
    withheld.length ? `taken away: ${named(withheld)}` : '',
    dailyQuestions === null ? '' : `questions a day: ${dailyQuestions}`,
    expiresAt === null ? '' : `until <t:${Math.floor(expiresAt / 1000)}:F>`,
  ]
    .filter(Boolean)
    .join('; ');
}
