import { Command, type CommandContext, Declare, Embed, Middlewares } from 'seyfert';
import { type Actor, mentionOf, PERMISSION_TEXTS } from '../access';
import { questionsLine, timestamp } from '../discord/accessTexts';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { type Permission, PERMISSIONS } from '../models/accessEntry';
import type { UsageDay } from '../models/usageDay';

/** How many days the owner sees, today included. */
const DAYS = 7;
/** The most people the owner sees by name; the rest is summed up. */
const PEOPLE = 20;

/** What somebody used in some days. */
interface Total {
  questions: number;
  tokens: number;
}

function plus(total: Total, { questions, promptTokens, completionTokens }: UsageDay): Total {
  return { questions: total.questions + questions, tokens: total.tokens + promptTokens + completionTokens };
}

function amount(count: number, one: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : `${one}s`}`;
}

function usedText({ questions, tokens }: Total): string {
  return `${amount(questions, 'question')}, ${amount(tokens, 'token')}`;
}

/** What everybody used, whoever asked most first. */
function everybodyEmbed(days: readonly UsageDay[]): Embed {
  const nothing: Total = { questions: 0, tokens: 0 };
  const people = new Map<string, Total>();
  for (const day of days) people.set(day.userId, plus(people.get(day.userId) ?? nothing, day));
  const sorted = [...people].sort(
    ([, a]: [string, Total], [, b]: [string, Total]): number => b.questions - a.questions || b.tokens - a.tokens,
  );
  const lines = sorted
    .slice(0, PEOPLE)
    .map(([id, total]: [string, Total]): string => `${mentionOf({ kind: 'user', id })}: ${usedText(total)}`);
  const more = sorted.length - lines.length;
  if (more) lines.push(`and ${more} more ${more === 1 ? 'person' : 'people'}`);
  return new Embed()
    .setTitle(`The last ${DAYS} days`)
    .setDescription(lines.join('\n') || 'Nobody asked anything.')
    .addFields({ name: 'All together', value: usedText(days.reduce(plus, nothing)) });
}

/** What someone has used today and may do. Undefined for who may not use the bot any more. */
async function ownEmbed({ client }: CommandContext, actor: Actor): Promise<Embed | undefined> {
  const { access, usage } = client.services;
  const { questions, resetsAt } = await usage.today(actor);
  const standing = access.standing(actor);
  if (!standing?.permissions.has('chat')) return undefined;
  const allowed = PERMISSIONS.filter((permission: Permission): boolean => standing.permissions.has(permission));
  const embed = new Embed()
    .setTitle('Your usage')
    .addFields(
      { name: 'Questions a day', value: questionsLine(standing, questions) },
      { name: 'The count starts over', value: `${timestamp(resetsAt, 'F')}, ${timestamp(resetsAt, 'R')}` },
      {
        name: 'What you may do',
        value: allowed
          .map((permission: Permission): string => {
            const { name, sentence } = PERMISSION_TEXTS[permission];
            return `**${name}**: ${sentence}`;
          })
          .join('\n'),
      },
    );
  if (standing.expiresAt !== null) {
    embed.addFields({ name: 'Your access ends', value: `${timestamp(standing.expiresAt, 'F')}, ${timestamp(standing.expiresAt, 'R')}` });
  }
  return embed;
}

@Declare({
  name: 'usage',
  description: 'What you have asked today, and what you may do here',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsChat'])
/** `/usage`: everyone sees what they have used and may do; the owner also what everybody used in the last days. */
export default class UsageCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext): Promise<void> {
    const { access, usage } = ctx.client.services;
    const actor = actorOf(ctx);
    await ctx.deferReply(true);
    try {
      const everybody = access.isOwner(actor.id) ? [everybodyEmbed(await usage.since(DAYS))] : [];
      const own = await ownEmbed(ctx, actor);
      // Who may no longer use the bot by now gets no answer: what Discord shows meanwhile goes too.
      if (!own) return await ctx.deleteResponse();
      await ctx.editResponse({ embeds: [own, ...everybody], allowed_mentions: NO_MENTIONS });
    } catch (error) {
      if (!access.can(actor, 'chat')) return ctx.deleteResponse();
      await ctx.editResponse({ content: explain(ctx.client.logger, error), allowed_mentions: NO_MENTIONS });
    }
  }
}
