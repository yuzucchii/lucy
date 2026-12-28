import {
  type ActionRow,
  type Button,
  type CommandContext,
  type ComponentContext,
  type Embed,
  MessageFlags,
  type StringSelectMenu,
} from 'seyfert';
import { type AccessChange, type AccessSubject, standingFrom } from '../access';
import type { AccessEntry, GrantableLevel, SubjectKind } from '../models/accessEntry';
import { Refusal } from '../refusal';
import { controlsFor, type ControlUse, readControl } from './accessControls';
import { accessEmbed, type AccessView, standingSentence } from './accessTexts';
import { explain } from './explain';
import { isMissing, secureAll } from './privateChannels';
import { displayName } from './record';
import { NO_MENTIONS } from './reply';
import { splitMessage } from './split';

/** The use of a command, a menu or a control about access, once Discord was told that an answer follows. */
export type AccessContext = Pick<CommandContext, 'author' | 'client' | 'editResponse' | 'followup' | 'guildId'>;

/** Whom something is about, as Discord knows them at that moment. */
export interface Target extends Pick<AccessView, 'isHere' | 'name' | 'subject'> {
  /** The roles of a person; none for a role and for who is not in the server. */
  readonly roleIds: readonly string[];
}

/** Makes what an entry says from now on out of the one that counts, which is undefined for whoever has none. */
export type EntryChange = (entry: AccessEntry | undefined) => AccessChange | 'remove';

/** The same for a control of a panel, which knows what its panel showed. */
export type ControlChange = (entry: AccessEntry | undefined, use: ControlUse) => AccessChange | 'remove';

/** An entry that lets people in, unlike a block. */
export type AllowingEntry = AccessEntry & { readonly level: GrantableLevel };

/** What a private answer shows. */
export interface AccessAnswer {
  /** Its text; may be empty when there are embeds. */
  readonly content: string;
  /** Its embeds; none when absent. */
  readonly embeds?: Embed[];
  /** What there is to use under it; nothing when absent. */
  readonly components?: ActionRow<Button | StringSelectMenu>[];
}

/** Makes what is shown after a change out of how someone stands then, and of the entry that counted before it. */
export type ChangeAnswer = (view: AccessView, before: AccessEntry | undefined) => AccessAnswer;

/** What came of a change. */
interface Changed {
  /** The entry that counted before; undefined when there was none. */
  readonly before: AccessEntry | undefined;
  /** What to add about private channels that could not follow; empty when all could. It never rejects. */
  readonly following: Promise<string>;
}

/**
 * Names the server something was used in.
 *
 * @param ctx What was used.
 * @returns The server's id. Throws a {@link Refusal} outside of one.
 */
export function serverOf({ guildId }: Pick<AccessContext, 'guildId'>): string {
  if (guildId === undefined) throw new Refusal('This works only in a server.');
  return guildId;
}

/**
 * Writes the answer to what was used, in place of what it showed before.
 *
 * @param ctx What was used.
 * @param answer What it shows from now on. A text that is too long for a message goes on in further ones.
 * @returns Once it is shown.
 */
export async function answerWith(ctx: AccessContext, { content, embeds = [], components = [] }: AccessAnswer): Promise<void> {
  const [first = '', ...rest] = splitMessage(content);
  await ctx.editResponse({ content: first, embeds, components, allowed_mentions: NO_MENTIONS });
  for (const more of rest) await tellApart(ctx, more);
}

/** Says something in a message of its own, to nobody else. */
async function tellApart(ctx: AccessContext, content: string): Promise<void> {
  await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
}

/**
 * Says whom something is about.
 *
 * @param ctx What was used, in the server.
 * @param kind Whether it is a person or a role.
 * @param id Its Discord snowflake.
 * @returns They. Throws a {@link Refusal} for `@everyone`.
 */
export function subjectOf(ctx: Pick<AccessContext, 'guildId'>, kind: SubjectKind, id: string): AccessSubject {
  const guildId = serverOf(ctx);
  if (kind === 'user') return { kind, id };
  if (id === guildId) {
    throw new Refusal('@everyone is every member of the server, so it can have no entry. Choose a role you hand out yourself.');
  }
  return { kind, id, guildId };
}

/**
 * Finds out how the server knows a person or a role.
 *
 * @param ctx What was used, in the server.
 * @param subject The person or the role.
 * @returns What Discord says of them. Rejects with a {@link Refusal} for a person it does not know.
 */
export async function lookUp(ctx: AccessContext, subject: AccessSubject): Promise<Target> {
  const { client } = ctx;
  const { kind, id } = subject;
  const guildId = serverOf(ctx);
  if (kind === 'role') {
    const role = (await client.roles.list(guildId)).find((one: { id: string }): boolean => one.id === id);
    return { subject, name: role?.name, isHere: role !== undefined, roleIds: [] };
  }
  try {
    // Asks Discord and not the cache: what is said here has to hold for the roles of this moment.
    const member = await client.members.fetch(guildId, id, true);
    return { subject, name: member.displayName, isHere: true, roleIds: member.roles.keys };
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  try {
    return { subject, name: displayName(await client.users.fetch(id)), isHere: false, roleIds: [] };
  } catch (error) {
    if (isMissing(error)) throw new Refusal('Discord knows nobody with that id.');
    throw error;
  }
}

/** The entry that counts for a person or a role at this moment. */
function entryOf({ author, client }: AccessContext, { kind, id }: AccessSubject): AccessEntry | undefined {
  return client.services.access
    .list(author.id)
    .find(({ subjectKind, subjectId }: AccessEntry): boolean => subjectKind === kind && subjectId === id);
}

/**
 * Works out how someone stands now.
 *
 * @param ctx What was used.
 * @param target Whom it is about.
 * @returns How they stand.
 */
export async function viewOf(ctx: AccessContext, { subject, name, isHere, roleIds }: Target): Promise<AccessView> {
  const { access, replyAgent, usage } = ctx.client.services;
  const agentsForOwnerAlone = replyAgent !== undefined;
  if (subject.kind === 'role') {
    const entry = entryOf(ctx, subject);
    return { subject, name, isHere, entry, standing: standingFrom('member', entry ? [entry] : []), agentsForOwnerAlone };
  }
  const actor = { id: subject.id, roleIds };
  const { questions: usedToday } = await usage.today(actor);
  // Read after the wait, so that what is shown has not changed meanwhile.
  const [entry, standing] = [entryOf(ctx, subject), access.standing(actor)];
  return { subject, name, isHere, entry, standing, usedToday, agentsForOwnerAlone };
}

/**
 * Makes the panel of a person or a role.
 *
 * @param view How they stand.
 * @returns What it shows, without a text.
 */
export function panelOf(view: AccessView): Required<Omit<AccessAnswer, 'content'>> {
  return { embeds: [accessEmbed(view)], components: controlsFor(view) };
}

/**
 * Gives an entry as the change that would keep it as it is, for one thing of it to be changed.
 *
 * @param entry The entry.
 * @returns All it says.
 */
export function copyOf({ level, granted, withheld, dailyQuestions, expiresAt }: AccessEntry): Required<AccessChange> {
  return { level, granted, withheld, dailyQuestions, expiresAt };
}

/**
 * Refuses a change of something that only an entry which lets people in has.
 *
 * @param entry The entry that counts; undefined when there is none.
 * @returns The entry. Throws a {@link Refusal} when there is none or it is a block.
 */
export function requireAllowed(entry: AccessEntry | undefined): AllowingEntry {
  const found = requireEntry(entry);
  const { level } = found;
  if (level === 'blocked') throw new Refusal('They are blocked. Unblock them first.');
  return { ...found, level };
}

/**
 * Refuses a change of an entry where there is none.
 *
 * @param entry The entry that counts; undefined when there is none.
 * @returns The entry. Throws a {@link Refusal} when there is none.
 */
export function requireEntry(entry: AccessEntry | undefined): AccessEntry {
  if (!entry) throw new Refusal('There is no entry to change. Choose a level first.');
  return entry;
}

/** Lets the bot's private channels follow a change of the list, and says which could not. */
async function followInChannels({ client }: AccessContext): Promise<string> {
  const { agentChannels, lucy } = client.services;
  try {
    const outdated = await secureAll([lucy, agentChannels]);
    if (!outdated.length) return '';
    const channels = outdated.map((channelId: string): string => `<#${channelId}>`).join(' ');
    return `\nWho can see ${channels} has not changed: that takes the Manage Roles permission. Give the bot that and run /init or /spawned again, or change the channels' permissions yourself.`;
  } catch (error) {
    return `\nWho can see the bot's private channels could not be changed: ${explain(client.logger, error)}`;
  }
}

/**
 * Changes the entry of a person or a role. The change is made to the entry that counts at that moment, with nothing to
 * wait for between reading and saving it, so that two changes at once never undo each other. What follows from it begins
 * here and not with its answer: Discord not showing that is no reason for a channel to stay open.
 */
async function changeEntry(ctx: AccessContext, subject: AccessSubject, next: EntryChange): Promise<Changed> {
  const { access, gate } = ctx.client.services;
  const before = entryOf(ctx, subject);
  const change = next(before);
  if (change === 'remove') await access.remove(ctx.author.id, subject);
  else await access.save(ctx.author.id, subject, change);
  // What they asked for before the change is no longer waiting for its button.
  if (subject.kind === 'user') gate.forget(subject.id);
  return { before, following: followInChannels(ctx) };
}

/** Shows what came of a change at once, and once more when channels could not follow, always as things stand then. */
async function showChange(
  ctx: AccessContext,
  subject: AccessSubject,
  { before, following }: Changed,
  answer: ChangeAnswer,
): Promise<void> {
  const target = await lookUp(ctx, subject);
  const show = async (note: string): Promise<void> => {
    const { content, ...rest } = answer(await viewOf(ctx, target), before);
    await answerWith(ctx, { ...rest, content: `${content}${note}` });
  };
  await show('');
  const note = await following;
  if (note) await show(note);
}

/** The panel, under a sentence that says how someone stands after a change. */
function panelAfter(view: AccessView): AccessAnswer {
  return { ...panelOf(view), content: standingSentence(view) };
}

/**
 * Changes an entry, has the private channels follow and shows what came of it. The change waits for nothing, also not
 * for Discord to say who it is about: only the answer needs that.
 *
 * @param ctx What was used.
 * @param subject Whom it is about.
 * @param next Makes the new entry.
 * @param answer Makes what is shown then; their panel when absent.
 * @returns Once all that is done. Rejects only when nothing was changed.
 */
export async function changeAndShow(
  ctx: AccessContext,
  subject: AccessSubject,
  next: EntryChange,
  answer: ChangeAnswer = panelAfter,
): Promise<void> {
  const { logger } = ctx.client;
  const changed = await changeEntry(ctx, subject, next);
  try {
    await showChange(ctx, subject, changed, answer);
  } catch (error) {
    logger.error('An entry was changed, but what came of it could not be shown:', error);
    const note = await changed.following;
    try {
      await tellApart(ctx, `That counts now, but I could not show it. Look with /access edit.${note}`);
    } catch (again) {
      // Whoever called would say that the change has failed, which is not so.
      logger.error('Nor could the owner be told that it counts:', again);
    }
  }
}

/**
 * Whether a change has to wait until Discord has said that there is such a person or role, so that nobody gets an entry
 * who does not exist. Whoever has one does, and what keeps somebody out waits for nothing.
 */
function isToBeFound({ kind, control }: ControlUse, entry: AccessEntry | undefined): boolean {
  if (control === 'block' || control === 'unblock' || control === 'remove') return false;
  return kind === 'role' || !entry;
}

/**
 * Does what a control of a panel is for, and shows the panel as things stand then, also when nothing could be changed.
 *
 * @param ctx The used control.
 * @param next Makes the new entry.
 * @returns Once it is done, or the owner was told why it is not.
 */
export async function useControl(
  ctx: ComponentContext<'Button'> | ComponentContext<'StringSelect'>,
  next: ControlChange,
): Promise<void> {
  await ctx.deferUpdate();
  const { logger } = ctx.client;
  let subject: AccessSubject | undefined;
  try {
    const use = readControl(ctx.customId);
    subject = subjectOf(ctx, use.kind, use.id);
    if (isToBeFound(use, entryOf(ctx, subject))) {
      const { isHere } = await lookUp(ctx, subject);
      if (use.kind === 'role' && !isHere) throw new Refusal('This server has no such role any more.');
    }
    await changeAndShow(ctx, subject, (entry: AccessEntry | undefined): AccessChange | 'remove' => next(entry, use));
  } catch (error) {
    await tellApart(ctx, explain(logger, error));
    if (!subject) return;
    try {
      await answerWith(ctx, { ...panelOf(await viewOf(ctx, await lookUp(ctx, subject))), content: '' });
    } catch (reason) {
      // Why nothing was changed is said already, and the panel stays as it was.
      logger.warn('An access panel could not be shown anew:', reason);
    }
  }
}

/**
 * Runs what answers a command or a menu, and says what went wrong in its place.
 *
 * @param ctx What was used.
 * @param answer What answers.
 * @returns Once it is answered.
 */
export async function answerOrExplain(ctx: AccessContext, answer: () => Promise<void>): Promise<void> {
  try {
    await answer();
  } catch (error) {
    await answerWith(ctx, { content: explain(ctx.client.logger, error) });
  }
}
