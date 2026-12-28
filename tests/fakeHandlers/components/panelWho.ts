import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';

@Middlewares(['needsChat'])
/** The menu of the panel in which people and roles are chosen. */
export default class PanelWho extends ComponentCommand {
  /** Only people and roles that are chosen come here. */
  componentType = 'MentionableSelect' as const;
  /** Which menu comes here. */
  override customId = 'panel:who';

  /**
   * @param ctx Who was chosen.
   * @returns Once the message says so.
   */
  async run(ctx: ComponentContext<'MentionableSelect'>): Promise<void> {
    const { users, roles } = ctx.interaction;
    const names = [...users.map(({ username }) => username), ...roles.map(({ name }) => name)];
    await ctx.update({ content: `Panel for ${names.join(' and ')}` });
  }
}
