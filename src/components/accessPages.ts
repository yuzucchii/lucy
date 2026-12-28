import { ActionRow, Button, ButtonStyle, ComponentCommand, type ComponentContext, Embed, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { mentionOf } from '../access';
import { OUT_OF_DATE } from '../discord/accessControls';
import { type AccessAnswer, type AccessContext, answerWith, serverOf } from '../discord/accessPanel';
import { named, timestamp } from '../discord/accessTexts';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import { CLI_TOOL } from '../malachite/cliTool';
import { visible } from '../malachite/commandLine';
import { SHELL_TOOL } from '../malachite/shell';
import type { AccessEntry } from '../models/accessEntry';
import type { AuditEvent } from '../models/auditEvent';
import type { UsageDay } from '../models/usageDay';
import { Refusal } from '../refusal';

/** What `/access` shows in pages. */
export const PAGED = ['list', 'log'] as const;

/** One of {@link PAGED}. */
export type Paged = (typeof PAGED)[number];

/** Validates {@link Paged}. */
export const pagedSchema = z.enum(PAGED);

/** The parts of a button's custom id: what it belongs to, what it turns the pages of, and the page it goes to. */
const customIdSchema = z.tuple([
  z.literal('access'),
  pagedSchema,
  z.string().regex(/^\d{1,5}$/).transform(Number),
]);

/** How many entries a page of the list has. */
const ENTRIES = 20;
/** How many records a page of the log has. */
const RECORDS = 25;
/** The most characters of one record, so that a page of them fits in what the embeds of a message hold together. */
const RECORD_CHARS = 230;
/** The most characters of the name of a tool, an agent or a project in a record. */
const RECORD_SUBJECT_CHARS = 60;
/** The most characters of the text of an embed. */
const EMBED_CHARS = 4096;

/** The buttons to the pages before and after one; none for a page that does not exist. */
function turning(
  paged: Paged,
  page: number,
  hasMore: boolean,
  [back, on]: readonly [string, string],
): NonNullable<AccessAnswer['components']> {
  const to = (target: number, label: string): Button =>
    new Button().setCustomId(`access:${paged}:${target}`).setLabel(label).setStyle(ButtonStyle.Secondary);
  const buttons = [...(page > 0 ? [to(page - 1, back)] : []), ...(hasMore ? [to(page + 1, on)] : [])];
  return buttons.length ? [new ActionRow<Button>().setComponents(buttons)] : [];
}

/** Under which heading an entry is listed. */
function groupOf({ level, subjectKind }: AccessEntry): string {
  if (level === 'blocked') return 'Blocked';
  if (subjectKind === 'role') return 'Roles';
  return level === 'admin' ? 'Admins' : 'Members';
}

/** The headings, in the order they are shown in. */
const GROUPS: readonly string[] = ['Admins', 'Members', 'Roles', 'Blocked'];

/** Says in one line what an entry is. A role of another server cannot be shown by its name. */
function entryLine(entry: AccessEntry, usedToday: number, guildId: string): string {
  const { subjectKind, subjectId, level, granted, withheld, dailyQuestions, expiresAt } = entry;
  const isBlocked = level === 'blocked';
  return [
    `${mentionOf({ kind: subjectKind, id: subjectId })}: ${level}`,
    entry.guildId !== null && entry.guildId !== guildId ? 'in another server' : '',
    !isBlocked && granted.length ? `with ${named(granted)}` : '',
    !isBlocked && withheld.length ? `without ${named(withheld)}` : '',
    isBlocked || dailyQuestions === null ? '' : `${dailyQuestions} a day`,
    usedToday ? `${usedToday} used today` : '',
    expiresAt === null ? '' : `until ${timestamp(expiresAt, 'f')}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Makes a page of who may use the bot and who is blocked.
 *
 * @param ctx What was used.
 * @param wanted Which page, from 0. The last one is given when there are fewer by now.
 * @returns The page.
 */
export async function listPage(ctx: AccessContext, wanted: number): Promise<AccessAnswer> {
  const { access, usage } = ctx.client.services;
  const guildId = serverOf(ctx);
  const used = new Map((await usage.since(1)).map((day: UsageDay): [string, number] => [day.userId, day.questions]));
  const entries = access
    .list(ctx.author.id)
    .sort((a: AccessEntry, b: AccessEntry): number => GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b)));
  if (!entries.length) return { content: 'Nobody but you. Add someone with /access add.' };
  const pages = Math.ceil(entries.length / ENTRIES);
  const page = Math.min(wanted, pages - 1);
  const lines = entries
    .slice(page * ENTRIES, (page + 1) * ENTRIES)
    .flatMap((entry: AccessEntry, i: number, shown: AccessEntry[]): string[] => {
      const group = groupOf(entry);
      const line = entryLine(entry, used.get(entry.subjectId) ?? 0, guildId);
      return i > 0 && groupOf(shown[i - 1]) === group ? [line] : [`**${group}**`, line];
    });
  const counted = entries.length === 1 ? '1 entry' : `${entries.length} entries`;
  const embed = new Embed()
    .setTitle('Who may use the bot')
    .setDescription(lines.join('\n'))
    .setFooter({ text: pages === 1 ? counted : `Page ${page + 1} of ${pages}, ${counted}` });
  return { content: '', embeds: [embed], components: turning('list', page, page + 1 < pages, ['Previous', 'Next']) };
}

/** What somebody typed or a tool was given, on one line that can neither ping nor format anything. */
function code(text: string, room: number): string {
  const plain = visible(text.replace(/\s+/g, ' ').trim()).replaceAll('`', "'");
  const most = room - 2;
  return `\`${plain.length > most ? `${plain.slice(0, most - 1).toWellFormed()}…` : plain}\``;
}

/** What a record says was done, without the detail. */
function deedOf({ action, subject }: AuditEvent): string {
  const what = (): string => code(subject, RECORD_SUBJECT_CHARS);
  switch (action) {
    case 'access-added':
      return `gave ${subject} an entry`;
    case 'access-changed':
      return `changed the entry of ${subject}`;
    case 'access-removed':
      return `removed the entry of ${subject}`;
    case 'ran':
      if (subject === SHELL_TOOL) return 'ran in the shell';
      return subject === CLI_TOOL ? 'ran a command of Malachite' : `used the tool ${what()}`;
    case 'started':
      return `started the agent ${what()}`;
    case 'pushed':
      return `pushed ${what()}`;
    case 'approved':
      return `allowed the agent to ${what()}`;
    case 'denied':
      return `did not allow the agent to ${what()}`;
  }
}

/** Says in one line who did what, and when. */
function recordLine(event: AuditEvent): string {
  const { action, actorId, at, detail } = event;
  const start = `${timestamp(at, 'f')} ${mentionOf({ kind: 'user', id: actorId })} ${deedOf(event)}`;
  if (!detail) return `${start}.`;
  const room = RECORD_CHARS - start.length - 2;
  // What an entry said is the bot's own text. The time in it works only outside a code block, and only whole.
  return `${start}: ${action.startsWith('access-') && detail.length <= room ? detail : code(detail, room)}`;
}

/**
 * Makes a page of the record of what was allowed and done.
 *
 * @param ctx What was used.
 * @param page Which page, from 0, the one with the latest records.
 * @returns The page.
 */
export async function logPage(ctx: AccessContext, page: number): Promise<AccessAnswer> {
  ctx.client.services.access.requireOwner(ctx.author.id);
  const before = page * RECORDS;
  // One more than is shown says whether there are older ones.
  const events = (await ctx.client.services.audit.latest(before + RECORDS + 1)).slice(before);
  const components = turning('log', page, events.length > RECORDS, ['Newer', 'Older']);
  if (!events.length) return { content: page ? 'Nothing older is recorded.' : 'Nothing is recorded yet.', components };
  const lines = events.slice(0, RECORDS).map(recordLine);
  const embeds = splitMessage(lines.join('\n'), EMBED_CHARS).map((text: string): Embed => new Embed().setDescription(text));
  embeds[0]?.setTitle(page ? 'What was done before that' : 'What was done lately');
  return { content: '', embeds, components };
}

const PAGE_OF: Readonly<Record<Paged, typeof listPage>> = { list: listPage, log: logPage };

@Middlewares(['ownerOnly'])
/** The buttons that turn the pages of `/access list` and `/access log`. */
export default class AccessPages extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = /^access:(?:list|log):/;

  /**
   * @param ctx The pressed button.
   * @returns Once the other page is shown, or the owner was told why it is not.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    await ctx.deferUpdate();
    try {
      const { data } = customIdSchema.safeParse(ctx.customId.split(':'));
      if (!data) throw new Refusal(OUT_OF_DATE);
      const [, paged, page] = data;
      await answerWith(ctx, await PAGE_OF[paged](ctx, page));
    } catch (error) {
      const content = explain(ctx.client.logger, error);
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
