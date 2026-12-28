import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { changedCard, pickerCard, SOUL_BACK, SOUL_CARD_BUTTON, type SoulCard } from '../discord/soulCards';
import { Refusal } from '../refusal';
import { CHARACTER_GONE, type Soul, STARTER_ID } from '../soul';
import { CHARACTER_ID } from '../souls';

/** The parts of the custom id of "Use this": what it belongs to, what it does, and the character. */
const customIdSchema = z.tuple([
  z.literal('soul'),
  z.literal('use'),
  z.union([z.literal(STARTER_ID), z.string().regex(CHARACTER_ID)]),
]);

/** Does what a button under a character says, and gives what to show in the character's place. */
async function answerTo(customId: string, userId: string, soul: Soul): Promise<SoulCard> {
  if (customId === SOUL_BACK) return pickerCard(await soul.characters(userId), await soul.view(userId));
  const use = customIdSchema.safeParse(customId.split(':'));
  if (!use.success) throw new Refusal(CHARACTER_GONE);
  const [, , id] = use.data;
  return changedCard('Done.', await soul.use(userId, id));
}

@Middlewares(['ownerOnly'])
/** The buttons under a character: use it, or go back to the menu. */
export default class SoulUse extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = SOUL_CARD_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the message says what is in use or shows the menu, or the owner was told why it does not.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    try {
      await ctx.update(await answerTo(ctx.customId, ctx.author.id, ctx.client.services.soul));
    } catch (error) {
      const content = explain(ctx.client.logger, error);
      await ctx.write({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
