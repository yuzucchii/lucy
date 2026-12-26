import { MessageFlags, ModalCommand, type ModalContext } from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { SOUL_FIELD, SOUL_FORM } from '../discord/soulForm';
import { Refusal } from '../refusal';

/** The form's one field. How long the text may be is checked where it is saved, after the sender. */
const formSchema = z.object({ [SOUL_FIELD]: z.string() });

/** Saves the personality sent with the edit form. */
export default class SoulEdit extends ModalCommand {
  /** Which submitted forms come here. */
  override customId = SOUL_FORM;

  /**
   * @param ctx The sent form.
   * @returns Once it is answered.
   */
  async run(ctx: ModalContext): Promise<void> {
    let outcome: string;
    try {
      const form = formSchema.safeParse({ [SOUL_FIELD]: ctx.getInputValue(SOUL_FIELD, true) });
      if (!form.success) throw new Refusal('The form did not send a text. Open it again with /soul edit.');
      // The sender of the form is checked again: it need not be whoever opened it.
      await ctx.client.services.soul.save(ctx.author.id, form.data[SOUL_FIELD]);
      outcome = 'Saved. The next answer uses it.';
    } catch (error) {
      outcome = explain(ctx.client.logger, error);
    }
    await ctx.write({ content: outcome, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}
