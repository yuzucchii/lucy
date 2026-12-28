import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { actorOf } from '../discord/actor';
import { HELP_ALL, overviewPage } from '../help';

@Middlewares(['needsChat'])
/** The button under a topic of `/help` that goes back to all of them. */
export default class HelpBack extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which button comes here. */
  override customId = HELP_ALL;

  /**
   * @param ctx The pressed button.
   * @returns Once all topics they may use by now stand in the topic's place.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    const { guildId, client } = ctx;
    await ctx.update(overviewPage({ services: client.services, actor: actorOf(ctx), guildId }));
  }
}
