import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { NOTE_PICKER } from '../discord/noteForm';
import { NO_MENTIONS } from '../discord/reply';
import { noteText } from '../knowledge/noteTexts';
import { Refusal } from '../refusal';

/** What is chosen: the number of one note. */
const chosenSchema = z.tuple([z.coerce.number().int().positive()]);

@Middlewares(['needsChat'])
/** The menus under the list of notes. Whoever chooses there reads the note alone, also under a list for everyone. */
export default class NotePicker extends ComponentCommand {
  /** Only what is chosen in a menu of texts comes here. */
  componentType = 'StringSelect' as const;
  /** Which menus come here. */
  override customId = NOTE_PICKER;

  /**
   * @param ctx What was chosen.
   * @returns Once they can read it.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    const { client, guildId } = ctx;
    if (!guildId) return;
    const { access, knowledge } = client.services;
    let content: string;
    try {
      const chosen = chosenSchema.safeParse(ctx.interaction.values);
      const note = chosen.success ? await knowledge.get(guildId, chosen.data[0]) : undefined;
      if (!note) throw new Refusal('That note is no longer there. /know list shows those there are now.');
      content = noteText(note);
    } catch (error) {
      content = explain(client.logger, error);
    }
    if (!access.can(actorOf(ctx), 'chat')) return;
    await ctx.write({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}
