import { ComponentCommand, type ComponentContext, MessageFlags } from 'seyfert';
import { z } from 'zod';
import { failureMessage } from '../chat';
import { CONFIRM_BUTTON } from '../discord/confirmCard';
import { explain } from '../discord/explain';
import { NO_MENTIONS, type Reply } from '../discord/reply';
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

/** The buttons under a proposed agent task or tool call. */
export default class MalachiteConfirm extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = CONFIRM_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the proposal is run or dropped, the card says so, and the model has gone on.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    const { gate, access } = ctx.client.services;
    // Someone who may not use the bot gets no answer.
    if (!access.has(ctx.author.id, 'member')) return;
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
      const content = explain(ctx.client.logger, error);
      ctx.client.logger.warn(`Confirm button: ${content}`);
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      // A card whose proposal is gone has no use for its buttons. Anyone else's press leaves it as it was.
      if (!parts.success || !gate.isPending(parts.data[2])) await ctx.editResponse({ components: [] });
      return;
    }
    await ctx.editResponse({ content: outcomeOf(confirmed), components: [], allowed_mentions: NO_MENTIONS });
    if (confirmed.kind === 'spawned') return;

    let replies: Reply[];
    try {
      replies = await confirmed.resume(confirmed.result);
    } catch (error) {
      ctx.client.logger.error(`Could not go on after ${confirmed.tool}:`, error);
      replies = [{ content: failureMessage(error), allowed_mentions: NO_MENTIONS }];
    }
    // As private as the card: an answer to `/ask private` stays so.
    const flags = (ctx.interaction.message.flags ?? 0) & MessageFlags.Ephemeral ? MessageFlags.Ephemeral : undefined;
    for (const reply of replies) await ctx.followup({ ...reply, flags });
  }
}
