import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { changedCard, SOUL_UNDO_BUTTON } from '../discord/soulCards';
import { Refusal } from '../refusal';

/** The parts of the button's custom id: what it belongs to, what it does, and the change it takes back. */
const customIdSchema = z.tuple([z.literal('soul'), z.literal('undo'), z.uuid()]);

@Middlewares(['ownerOnly'])
/** The button under a change of the personality. It brings back the one from before that change, and no other. */
export default class SoulUndo extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = SOUL_UNDO_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the message says what is in use, or the owner was told why the change stays.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    try {
      const customId = customIdSchema.safeParse(ctx.customId.split(':'));
      if (!customId.success) {
        throw new Refusal('This button does not work any more. Use /soul undo to take back the last change.');
      }
      const [, , change] = customId.data;
      await ctx.update(changedCard('Undone.', await ctx.client.services.soul.undo(ctx.author.id, change)));
    } catch (error) {
      const content = explain(ctx.client.logger, error);
      await ctx.write({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
