import { Middlewares, ModalCommand, type ModalContext } from 'seyfert';

@Middlewares(['needsChat'])
/** The form of the panel. */
export default class PanelForm extends ModalCommand {
  /** Which form comes here. */
  override customId = 'panel:form';

  /**
   * @param ctx The sent form.
   * @returns Once it is answered.
   */
  async run(ctx: ModalContext): Promise<void> {
    await ctx.write({ content: `${ctx.author.username} wrote: ${String(ctx.getInputValue('text', true))}` });
  }
}
