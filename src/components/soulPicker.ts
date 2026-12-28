import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { characterCard, SOUL_PICKER } from '../discord/soulCards';
import { Refusal } from '../refusal';

/** What the menu sends: the one character that was chosen. */
const chosenSchema = z.tuple([z.string()]);

@Middlewares(['ownerOnly'])
/** The menu of characters. Choosing one shows it and changes nothing yet. */
export default class SoulPicker extends ComponentCommand {
  /** Only menus of texts come here. */
  componentType = 'StringSelect' as const;
  /** Which menu comes here. */
  override customId = SOUL_PICKER;

  /**
   * @param ctx The menu with what was chosen.
   * @returns Once the character is shown in the menu's place, or the owner was told why it is not.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    try {
      const chosen = chosenSchema.safeParse(ctx.interaction.values);
      if (!chosen.success) throw new Refusal('The menu did not say who you chose. Open it again with /soul presets.');
      await ctx.update(characterCard(await ctx.client.services.soul.character(ctx.author.id, chosen.data[0])));
    } catch (error) {
      const content = explain(ctx.client.logger, error);
      await ctx.write({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
