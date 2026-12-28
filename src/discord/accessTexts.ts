import { Embed } from 'seyfert';
import { z } from 'zod';
import {
  type AccessSubject,
  mentionOf,
  PERMISSION_TEXTS,
  permissionsGivenBy,
  permissionsOf,
  ROLE_PERMISSIONS,
  type Standing,
} from '../access';
import { type AccessEntry, type Permission, PERMISSIONS } from '../models/accessEntry';

/** How long an entry can be made to hold. */
export const DURATIONS = ['always', '1h', '1d', '7d', '30d'] as const;

/** One of {@link DURATIONS}. */
export type Duration = (typeof DURATIONS)[number];

/** Validates {@link Duration}. */
export const durationSchema = z.enum(DURATIONS);

const HOUR_MS = 60 * 60_000;

/** What each {@link Duration} is called, and how long it is; null for no end. */
export const DURATION_TEXTS: Readonly<Record<Duration, { readonly name: string; readonly ms: number | null }>> = {
  always: { name: 'always', ms: null },
  '1h': { name: '1 hour', ms: HOUR_MS },
  '1d': { name: '1 day', ms: 24 * HOUR_MS },
  '7d': { name: '7 days', ms: 7 * 24 * HOUR_MS },
  '30d': { name: '30 days', ms: 30 * 24 * HOUR_MS },
};

/**
 * Works out when something ends that begins now.
 *
 * @param duration How long it holds.
 * @param now The time, in milliseconds since 1970.
 * @returns When it ends, in the same way; null for never.
 */
export function endOf(duration: Duration, now: number): number | null {
  const { ms } = DURATION_TEXTS[duration];
  return ms === null ? null : now + ms;
}

/** How a person or a role stands at a moment, as far as the owner is shown it. */
export interface AccessView {
  /** Whom it is about. */
  readonly subject: AccessSubject;
  /** Their name in the server, or that of the role; absent for a role that is gone. */
  readonly name?: string;
  /** Whether they are in the server, or the server has the role. */
  readonly isHere: boolean;
  /** The entry that counts for them; for a person only their own. */
  readonly entry: AccessEntry | undefined;
  /** What a person may do now, or what a role gives; undefined for nothing at all. */
  readonly standing: Standing | undefined;
  /** How many questions a person has asked today; absent for a role. */
  readonly usedToday?: number;
  /** Whether agents are the owner's alone, whatever an entry says. */
  readonly agentsForOwnerAlone: boolean;
}

/** The most roles that are named in one place: someone can have hundreds. */
const NAMED_ROLES = 5;
/** The colours of the embed: for whoever may use the bot, whoever is blocked, and whoever nothing lets in. */
const COLOURS = { allowed: 0x57f287, blocked: 0xed4245, none: 0x99aab5 } as const;

const lists = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/**
 * Names permissions in a sentence.
 *
 * @param permissions The permissions.
 * @returns Such as `chat, files and reminders`.
 */
export function named(permissions: Iterable<Permission>): string {
  return lists.format([...permissions].map((one: Permission): string => PERMISSION_TEXTS[one].name.toLowerCase()));
}

/**
 * Writes a time so that everyone sees it in their own time zone.
 *
 * @param at The time, in milliseconds since 1970.
 * @param style How Discord writes it: `F` in full, `f` shorter, `R` as the time that is left.
 * @returns It.
 */
export function timestamp(at: number, style: 'F' | 'f' | 'R'): string {
  return `<t:${Math.floor(at / 1000)}:${style}>`;
}

/** The roles that let someone in, as the subject of a sentence. */
function rolesOf(entries: readonly AccessEntry[]): string {
  const mentions = entries.map(({ subjectId }: AccessEntry): string => mentionOf({ kind: 'role', id: subjectId }));
  const shown = mentions.slice(0, NAMED_ROLES);
  const more = mentions.length - shown.length;
  return `the role${mentions.length === 1 ? '' : 's'} ${lists.format(more ? [...shown, `${more} more`] : shown)}`;
}

/** The entries of roles that let someone in; none when something else does. */
function rolesBehind(standing: Standing | undefined): readonly AccessEntry[] {
  if (standing?.source.kind !== 'entries') return [];
  return standing.source.entries.filter(({ subjectKind }: AccessEntry): boolean => subjectKind === 'role');
}

/** Says that roles let someone in, such as `the role @staff lets them in`. */
function letIn(entries: readonly AccessEntry[], still: '' | 'still ' = ''): string {
  return `${rolesOf(entries)} ${still}${entries.length === 1 ? 'lets' : 'let'} them in`;
}

function untilText(expiresAt: number | null): string {
  return expiresAt === null ? '' : `, until ${timestamp(expiresAt, 'F')}`;
}

/** What a standing allows, after `is now`. */
function allowance({ level, permissions, dailyQuestions, expiresAt }: Standing): string {
  const limit = dailyQuestions === null ? '' : `, at most ${questionsText(dailyQuestions)} a day`;
  return `${level === 'admin' ? 'an admin' : `a ${level}`} and can use ${named(permissions)}${limit}${untilText(expiresAt)}`;
}

function questionsText(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'question' : 'questions'}`;
}

/**
 * Says in one sentence how someone stands after a change.
 *
 * @param view How they stand.
 * @returns The sentence.
 */
export function standingSentence({ subject, entry, standing }: AccessView): string {
  const who = mentionOf(subject);
  if (subject.kind === 'role') {
    return standing ? `Everyone with ${who} is now ${allowance(standing)}.` : `${who} lets nobody in now.`;
  }
  if (entry?.level === 'blocked') return `${who} is blocked now, whatever roles they have${untilText(entry.expiresAt)}.`;
  if (!standing) return `Nothing lets ${who} in now, so they may not use the bot.`;
  if (entry) return `${who} is now ${allowance(standing)}.`;
  return `${who} has no entry of their own now, but ${letIn(rolesBehind(standing), 'still ')}. Block them to keep them out.`;
}

/**
 * Says what removing an entry has changed, which can be less than one thinks.
 *
 * @param before The entry that was removed; undefined when there was none.
 * @param view How they stand without it.
 * @param rolesElsewhere Whether a role of another server has an entry: who has that one is let in there.
 * @returns The sentences.
 */
export function removedText(
  before: AccessEntry | undefined,
  { subject, standing }: AccessView,
  rolesElsewhere: boolean,
): string {
  const who = mentionOf(subject);
  if (subject.kind === 'role') {
    return before ? `${who} lets nobody in any more. Who has an entry of their own keeps it.` : `${who} had no entry.`;
  }
  const roles = rolesBehind(standing);
  const elsewhere = rolesElsewhere ? ' In another server, a role may still let them in.' : '';
  if (before?.level === 'blocked') {
    return roles.length
      ? `${who} is no longer blocked, and ${letIn(roles)}.`
      : `${who} is no longer blocked, but nothing lets them in either. Add them if they should use the bot.${elsewhere}`;
  }
  if (roles.length) {
    const had = before ? 'has no entry of their own any more' : 'had no entry of their own';
    return `${who} ${had}, but ${letIn(roles, 'still ')}. Block them to keep them out.`;
  }
  return `${before ? `${who} may no longer use the bot.` : `${who} was not on the list.`}${elsewhere}`;
}

/**
 * Names the level someone has.
 *
 * @param view How they stand.
 * @returns It, with where it comes from when that is not an entry of their own.
 */
export function levelText({ subject, entry, standing }: AccessView): string {
  if (entry?.level === 'blocked') return 'Blocked';
  if (!standing) return subject.kind === 'role' ? 'None: this role lets nobody in' : 'None: they may not use the bot';
  const level = `${standing.level.charAt(0).toUpperCase()}${standing.level.slice(1)}`;
  return subject.kind === 'user' && rolesBehind(standing).length ? `${level}, by role` : level;
}

/**
 * Lists every permission with whether someone has it, and with small print where that is not what their level says.
 *
 * @param view How they stand.
 * @returns A line for each, and one below it for small print.
 */
export function permissionLines({ standing, agentsForOwnerAlone }: AccessView): string {
  const ofLevel = standing ? permissionsOf(standing.level) : new Set<Permission>();
  return PERMISSIONS.map((permission: Permission): string => {
    const has = standing?.permissions.has(permission) ?? false;
    const line = `${has ? '✅' : '—'} ${PERMISSION_TEXTS[permission].name}`;
    if (!standing || has === ofLevel.has(permission)) return line;
    if (permission === 'agents' && agentsForOwnerAlone) return `${line}\n-# Yours alone while a Malachite agent answers you.`;
    return `${line}\n-# Not as their level: ${standing.level}s ${has ? 'do not have' : 'have'} this.`;
  }).join('\n');
}

/**
 * Says how many questions someone may ask and has asked.
 *
 * @param standing What they may do; undefined for nothing.
 * @param usedToday How many they have asked today; undefined for a role.
 * @returns It.
 */
export function questionsLine(standing: Standing | undefined, usedToday: number | undefined): string {
  const limit = standing?.dailyQuestions ?? null;
  const most = !standing ? 'None' : limit === null ? 'No limit' : limit.toLocaleString('en-US');
  if (usedToday !== undefined) return `${most}, ${usedToday.toLocaleString('en-US')} used today`;
  return limit === null ? most : `${most} for each person`;
}

/**
 * Says how long something holds.
 *
 * @param expiresAt When it ends, in milliseconds since 1970; null for never.
 * @returns It.
 */
export function endText(expiresAt: number | null): string {
  return expiresAt === null ? 'Always' : `Until ${timestamp(expiresAt, 'F')}, ${timestamp(expiresAt, 'R')}`;
}

/**
 * Says what decides about someone.
 *
 * @param view How they stand.
 * @returns It in a sentence or two.
 */
export function decidedBy({ subject, isHere, entry, standing }: AccessView): string {
  if (subject.kind === 'role') {
    if (!isHere) return 'This role is gone from the server. All that is left to do is to remove its entry.';
    return entry
      ? 'This entry, for everyone with the role who has no entry of their own.'
      : 'Nothing yet. Choose a level to let everyone with this role in.';
  }
  if (standing?.source.kind === 'owner') return 'You are the owner. DISCORD_OWNER_ID decides that, and nothing else.';
  const away = isHere ? '' : ' They are not in this server, so no role of it counts.';
  if (entry) return `Their own entry, whatever roles they have.${away}`;
  const roles = rolesBehind(standing);
  if (!roles.length) return `Nothing. Choose a level to let them in.${away}`;
  const together = roles.length === 1 ? '' : ' Together they give all their permissions and the highest limit.';
  const text = `Only ${rolesOf(roles)}.${together}`;
  return `${text} An entry of their own would decide instead.`;
}

/** Why a person whose own entry decides has a permission or lacks it. */
function reasonFromEntry(permission: Permission, has: boolean, entry: AccessEntry): string {
  const { level, granted, withheld } = entry;
  if (level === 'blocked') return 'they are blocked.';
  if (has && permission === 'chat') return 'every entry gives it.';
  if (has) {
    return permissionsOf(level).has(permission) || !granted.includes(permission)
      ? `their own entry makes them ${level === 'admin' ? 'an admin' : 'a member'}, and that includes it.`
      : 'it was added to their own entry.';
  }
  if (withheld.includes(permission)) return 'it was taken away in their own entry.';
  return `their own entry makes them a ${level}, and that does not include it.`;
}

/** Why a person without an entry of their own has a permission or lacks it. */
function reasonFromRoles(permission: Permission, roles: readonly AccessEntry[]): string {
  const giving = roles.filter((entry: AccessEntry): boolean => permissionsGivenBy(entry).has(permission));
  if (giving.length) return `${rolesOf(giving)} ${giving.length === 1 ? 'gives' : 'give'} it.`;
  if (!ROLE_PERMISSIONS.has(permission)) return 'no role can give it, only an entry of their own.';
  return roles.length ? `${rolesOf(roles)} ${roles.length === 1 ? 'does' : 'do'} not give it.` : 'nothing gives it to them.';
}

/**
 * Says for each thing why someone may or may not do it.
 *
 * @param view How they stand.
 * @returns A line for each permission.
 */
export function reasonLines({ entry, standing, agentsForOwnerAlone }: AccessView): string {
  const roles = rolesBehind(standing);
  return PERMISSIONS.map((permission: Permission): string => {
    const has = standing?.permissions.has(permission) ?? false;
    const because = (): string => {
      if (standing?.source.kind === 'owner') return 'you are the owner.';
      if (permission === 'agents' && agentsForOwnerAlone && entry?.level !== 'blocked') {
        return 'it is yours alone while a Malachite agent answers you.';
      }
      return entry ? reasonFromEntry(permission, has, entry) : reasonFromRoles(permission, roles);
    };
    return `${has ? '✅' : '—'} **${PERMISSION_TEXTS[permission].name}**: ${because()}`;
  }).join('\n');
}

/**
 * Shows how someone stands: who it is, their level, what they may do, how much, for how long and why.
 *
 * @param view How they stand.
 * @returns The embed.
 */
export function accessEmbed(view: AccessView): Embed {
  const { subject, name, entry, standing, usedToday } = view;
  const colour = entry?.level === 'blocked' ? COLOURS.blocked : standing ? COLOURS.allowed : COLOURS.none;
  const embed = new Embed()
    .setTitle('Access')
    .setColor(colour)
    .setDescription(mentionOf(subject))
    .addFields(
      { name: 'Level', value: levelText(view) },
      { name: 'What they may do', value: permissionLines(view) },
      { name: 'Questions a day', value: questionsLine(standing, usedToday) },
    );
  const lasting = entry ?? standing;
  if (lasting) embed.addFields({ name: 'How long', value: endText(lasting.expiresAt) });
  if (entry) {
    const by = entry.addedBy === null ? 'Nobody knows who' : mentionOf({ kind: 'user', id: entry.addedBy });
    embed.addFields({ name: 'Set by', value: `${by}, ${timestamp(entry.addedAt, 'f')}` });
  }
  embed.addFields({ name: 'What decides', value: decidedBy(view) });
  // Discord shows this as plain text, so a name formats nothing. The mention of who has left may show as a number.
  if (name) embed.setAuthor({ name });
  return embed;
}
