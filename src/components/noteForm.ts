import { MessageFlags, Middlewares, ModalCommand, type ModalContext } from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { isOpenChannel, NOTE_FORM, readNoteForm, saveNote, TEXT_FIELD, TITLE_FIELD } from '../discord/noteForm';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import { Refusal } from '../refusal';

/** The form's fields. What they may hold is checked where the note is saved. */
const fieldsSchema = z.object({ title: z.string(), text: z.string() });

/**
 * Shows what came of the form. When Discord refuses that, it comes as a message of its own: it can be a question whose
 * buttons are the only way to what somebody has typed.
 */
async function show(ctx: ModalContext, reply: Reply): Promise<void> {
  try {
    await ctx.editResponse({ ...reply });
  } catch (error) {
    ctx.client.logger.warn('Could not answer the form of a note, so I send the answer anew:', error);
    await ctx.followup({ ...reply, flags: MessageFlags.Ephemeral });
  }
}

@Middlewares(['needsKnowledge'])
/** Saves the note that was written in a form, or asks once more. */
export default class NoteForm extends ModalCommand {
  /** Which submitted forms come here. */
  override customId = NOTE_FORM;

  /**
   * @param ctx The sent form.
   * @returns Once it is answered.
   */
  async run(ctx: ModalContext): Promise<void> {
    const { client, guildId, channelId } = ctx;
    if (!guildId) return;
    const { access, knowledge } = client.services;
    const actor = actorOf(ctx);
    // Answers Discord in time, also while the database is busy.
    await ctx.deferReply(true);
    let reply: Reply;
    try {
      const source = readNoteForm(ctx.customId);
      const fields = fieldsSchema.safeParse({
        title: ctx.getInputValue(TITLE_FIELD),
        text: ctx.getInputValue(TEXT_FIELD),
      });
      if (!source || !fields.success) throw new Refusal('The form did not send a note. Open it again with /know.');
      reply = await saveNote(knowledge, actor, guildId, {
        ...fields.data,
        edits: source.kind === 'edit' ? source.note : undefined,
        // The channel is the one the form was opened in, and Discord says which: nobody can name another.
        fromClosedChannel: source.kind === 'message' && !(await isOpenChannel(client, guildId, channelId)),
      });
    } catch (error) {
      reply = { content: explain(client.logger, error), allowed_mentions: NO_MENTIONS };
    }
    // Who may no longer use the bot by now is told nothing, as anywhere else.
    await (access.can(actor, 'chat') ? show(ctx, reply) : ctx.deleteResponse());
  }
}
