import { ComponentCommand, type ComponentContext, Label, Middlewares, Modal, TextInput, TextInputStyle } from 'seyfert';

@Middlewares(['needsChat'])
/** The buttons of the panel: one changes the message it is on, one opens a form. */
export default class PanelButtons extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = /^panel:(?:count|write|off)$/;

  /**
   * @param ctx The pressed button.
   * @returns Once the message is changed or the form is open.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    if (ctx.customId === 'panel:write') {
      const input = new TextInput().setCustomId('text').setStyle(TextInputStyle.Short);
      const form = new Modal().setCustomId('panel:form').setTitle('Write');
      await ctx.interaction.modal(form.addComponents(new Label().setLabel('Text').setComponent(input)));
      return;
    }
    await ctx.update({ content: `${ctx.author.username} pressed ${ctx.customId}.` });
  }
}
