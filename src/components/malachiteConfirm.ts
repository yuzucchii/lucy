import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import type { AnswerHooks } from '../answer';
import { actorOf } from '../discord/actor';
import { followupPlace, showAnswer } from '../discord/answering';
import { CONFIRM_BUTTON } from '../discord/confirmCard';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import type { Confirmed } from '../malachite/gate';
import { Refusal } from '../refusal';

/** The parts of a button's custom id: what it belongs to, what it does, and the proposal it is for. */
const customIdSchema = z.tuple([z.literal('malachite'), z.enum(['confirm', 'cancel']), z.uuid()]);

/** The most of a tool's answer shown on its card; the model's answer follows. */
const SHOWN_RESULT = 1500;

/** What the card says once its call has run. */
function outcomeOf(confirmed: Confirmed): string {
  if (confirmed.kind === 'spawned') return `Started **${confirmed.name}**. See how it is doing with /agents.`;
  const { tool, command, result } = confirmed;
  // The card stops showing what was asked, so a command is repeated above what it printed.
  const printed = command ? `$ ${command}\n${result.text}` : result.text;
  // Cut after quoting: the quote marks of many short lines count too.
  const quoted = printed.replace(/^/gm, '> ');
  const [start = '', ...more] = splitMessage(`\`${tool}\` ${result.isError ? 'failed' : 'ran'}.\n${quoted}`, SHOWN_RESULT);
  return more.length ? `${start}\n…` : start;
}

@Middlewares(['needsStatus'])
/** The buttons under a proposed agent task or tool call. */
export default class MalachiteConfirm extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = CONFIRM_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the proposal is run or dropped, the card says so, and what the model says to it stands below.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    const { client, channelId } = ctx;
    const { gate, access } = client.services;
    const actor = actorOf(ctx);
    // Who may no longer use the bot by the time something can be said is told nothing, as anywhere else.
    const isHeard = (): boolean => access.can(actor, 'chat');
    // As private as the card: an answer to `/ask private` stays so.
    const isPrivate = Boolean((ctx.interaction.message.flags ?? 0) & MessageFlags.Ephemeral);
    const place = followupPlace(ctx, isPrivate);
    // Answers Discord in time; a call can take longer than it waits.
    await ctx.deferUpdate();
    let confirmed: Confirmed;
    const parts = customIdSchema.safeParse(ctx.customId.split(':'));
    try {
      if (!parts.success) throw new Refusal('This button does not name a proposal. Ask again.');
      const [, action, id] = parts.data;
      if (action === 'cancel') {
        gate.cancel(ctx.author.id, id);
        await ctx.editResponse({ content: 'Cancelled. Nothing was run.', components: [], allowed_mentions: NO_MENTIONS });
        return;
      }
      confirmed = await gate.confirm(ctx.author.id, id);
    } catch (error) {
      const content = explain(client.logger, error);
      client.logger.warn(`Confirm button: ${content}`);
      if (isHeard()) await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      // A card whose proposal is gone has no use for its buttons. Anyone else's press leaves it as it was.
      if (!parts.success || !gate.isPending(parts.data[2])) await ctx.editResponse({ components: [] });
      return;
    }
    if (!isHeard()) {
      await ctx.editResponse({ components: [] });
      return;
    }
    await ctx.editResponse({ content: outcomeOf(confirmed), components: [], allowed_mentions: NO_MENTIONS });
    if (confirmed.kind === 'spawned') return;

    const { tool, result, resume } = confirmed;
    await showAnswer(client, {
      what: `the card of ${tool}`,
      asker: actor,
      place: { ...place, typing: isPrivate ? undefined : () => client.channels.typing(channelId) },
      give: (hooks: AnswerHooks) => resume(result, actor, hooks),
    });
  }
}
