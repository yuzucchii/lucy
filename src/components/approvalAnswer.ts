import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { APPROVAL_BUTTON, decidedCard } from '../discord/approvalCard';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { Refusal } from '../refusal';

/** The parts of a button's custom id: what it belongs to, the answer it gives, and the request it answers. */
const customIdSchema = z.tuple([z.literal('approval'), z.enum(['allow', 'deny']), z.string().min(1)]);

@Middlewares(['ownerOnly'])
/** The buttons under a request of the Malachite agent. Only the owner's press answers it. */
export default class ApprovalAnswer extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = APPROVAL_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the request is answered and the message says so, or the owner was told why it is not.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    const { replyAgent } = ctx.client.services;
    // Answers Discord in time; `mlc` can take longer than it waits.
    await ctx.deferUpdate();
    const parts = customIdSchema.safeParse(ctx.customId.split(':'));
    try {
      if (!replyAgent || !parts.success) throw new Refusal('This button answers nothing any more. Look in Malachite.');
      const [, answer, id] = parts.data;
      const allow = answer === 'allow';
      const approval = await replyAgent.answer(ctx.author.id, id, allow);
      await ctx.editResponse(decidedCard(approval, allow));
    } catch (error) {
      const content = explain(ctx.client.logger, error);
      ctx.client.logger.warn(`Approval button: ${content}`);
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      // Buttons that can answer nothing any more are taken away.
      if (!(parts.success && replyAgent?.offers(parts.data[2]))) await ctx.editResponse({ components: [] });
    }
  }
}
