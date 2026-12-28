import { type AccessEntry, type Permission, PERMISSIONS } from '../models/accessEntry';
import { type Level, permissionsOf, ROLE_PERMISSIONS } from './permissions';

/** Who does something, as Discord names them with the message, command or button. */
export interface Actor {
  /** The Discord user. */
  readonly id: string;
  /** The roles they have at that moment in the server they do it in. Discord counts `@everyone` among them. */
  readonly roleIds: readonly string[];
}

/** What someone's standing comes from: being the owner, or the entries that decided. */
export type StandingSource = { readonly kind: 'owner' } | { readonly kind: 'entries'; readonly entries: readonly AccessEntry[] };

/** What someone may do with the bot at a moment. Who may do nothing has none. */
export interface Standing {
  /** The name people see for it. */
  readonly level: Level;
  /** Everything they may do that can be allowed at all. */
  readonly permissions: ReadonlySet<Permission>;
  /** The most questions they may ask in a day; null for no limit. */
  readonly dailyQuestions: number | null;
  /** When the last entry behind it ends, in milliseconds since 1970; null when one of them holds for good. */
  readonly expiresAt: number | null;
  /** What it comes from. */
  readonly source: StandingSource;
}

/**
 * What an entry allows. What a role can give is limited here too and not only where entries are made, so that no row
 * in the database, however it got there, turns a role into more.
 *
 * @param entry The entry.
 * @returns The permissions; none for a block.
 */
export function permissionsGivenBy({ subjectKind, level, granted, withheld }: AccessEntry): ReadonlySet<Permission> {
  if (level === 'blocked') return new Set();
  const ofLevel = permissionsOf(level);
  const given = PERMISSIONS.filter(
    (permission: Permission): boolean =>
      (ofLevel.has(permission) || granted.includes(permission)) &&
      !withheld.includes(permission) &&
      (subjectKind === 'user' || ROLE_PERMISSIONS.has(permission)),
  );
  return new Set(given);
}

/** The most generous of several limits, where null is none at all. */
function furthest(limits: readonly (number | null)[]): number | null {
  return limits.reduce((most: number | null, limit: number | null): number | null =>
    most === null || limit === null ? null : Math.max(most, limit),
  );
}

/**
 * The standing that entries give together: all their permissions, the most generous limit and the latest end.
 *
 * @param level The level people see for it.
 * @param entries The entries that decide; none of them a block.
 * @returns The standing, or undefined without any entry.
 */
export function standingFrom(level: Level, entries: readonly AccessEntry[]): Standing | undefined {
  if (!entries.length) return undefined;
  return {
    level,
    permissions: new Set(entries.flatMap((entry: AccessEntry): Permission[] => [...permissionsGivenBy(entry)])),
    dailyQuestions: furthest(entries.map((entry: AccessEntry): number | null => entry.dailyQuestions)),
    expiresAt: furthest(entries.map((entry: AccessEntry): number | null => entry.expiresAt)),
    source: { kind: 'entries', entries },
  };
}

/** The owner's standing: everything, without a limit or an end. */
export const OWNER_STANDING: Standing = {
  level: 'owner',
  permissions: permissionsOf('owner'),
  dailyQuestions: null,
  expiresAt: null,
  source: { kind: 'owner' },
};
