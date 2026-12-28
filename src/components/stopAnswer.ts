import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { answerToStop, isStillThere, STOP_BUTTON, tellPresser } from '../discord/answerButtons';

@Middlewares(['needsChat'])
/** The button under an answer that is being written. It works for whoever the answer is for, and for the owner. */
export default class StopAnswer extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = STOP_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the answer is told to end. What was written of it is then shown by whoever writes it.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    await ctx.deferUpdate();
    const id = answerToStop(ctx.customId);
    const outcome = id === undefined ? 'gone' : ctx.client.services.running.stop(id, ctx.author.id);
    switch (outcome) {
      case 'stopped':
        return;
      case 'not-yours':
        await tellPresser(ctx, 'That answer is for someone else, so only they can stop it.');
        return;
      case 'gone':
        // By now the message can have the buttons of a card, which are not to go.
        if (await isStillThere(ctx)) await ctx.editResponse({ components: [] });
    }
  }
}
