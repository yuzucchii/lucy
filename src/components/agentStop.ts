import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { AGENT_STOP } from '../discord/progress';
import { NO_MENTIONS } from '../discord/reply';

/** The parts of the button's custom id: what it belongs to, what it does, and the message it stops the agent for. */
const customIdSchema = z.tuple([z.literal('agent'), z.literal('stop'), z.uuid()]);

@Middlewares(['ownerOnly'])
/** The button under the status of the Malachite agent. Only the owner's press stops it. */
export default class AgentStop extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which button comes here. */
  override customId = AGENT_STOP;

  /**
   * @param ctx The pressed button.
   * @returns Once the agent is stopped, or the owner was told why it is not. What it had written is posted by whoever
   *   waits for its answer, and that also settles the status.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    const { logger, services } = ctx.client;
    const tell = async (content: string): Promise<void> => {
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    };
    // Answers Discord in time; `mlc` can take longer than it waits.
    await ctx.deferUpdate();
    const { data: [, , turn] = [] } = customIdSchema.safeParse(ctx.customId.split(':'));
    let stopped: boolean | undefined;
    try {
      stopped = turn === undefined ? false : await services.replyAgent?.stop(ctx.author.id, turn);
    } catch (error) {
      // What `mlc` said is for the log alone.
      logger.warn('Could not stop the agent:', error);
      await tell(explain(logger, error));
      return;
    }
    if (stopped) return;
    await tell('Your agent is not working on that message any more, so there is nothing to stop.');
    await ctx.editResponse({ components: [] });
  }
}
