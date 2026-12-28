import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';

@Middlewares(['needsChat'])
/** The select menu of the panel. */
export default class PanelColour extends ComponentCommand {
  /** Only what is chosen in a menu of texts comes here. */
  componentType = 'StringSelect' as const;
  /** Which menu comes here. */
  override customId = 'panel:colour';

  /**
   * @param ctx What was chosen.
   * @returns Once the message says so.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    await ctx.update({ content: `Panel in ${ctx.interaction.values.join(' and ')}`, components: [] });
  }
}
