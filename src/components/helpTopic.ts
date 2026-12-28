import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { actorOf } from '../discord/actor';
import { chosenPage, HELP_MENU } from '../help';

@Middlewares(['needsChat'])
/** The menu of topics under every page of `/help`. */
export default class HelpTopic extends ComponentCommand {
  /** Only menus of texts come here. */
  componentType = 'StringSelect' as const;
  /** Which menu comes here. */
  override customId = HELP_MENU;

  /**
   * @param ctx The menu with what was chosen.
   * @returns Once the topic stands in the place of the page before.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    const { guildId, client, interaction } = ctx;
    await ctx.update(chosenPage(interaction.values, { services: client.services, actor: actorOf(ctx), guildId }));
  }
}
