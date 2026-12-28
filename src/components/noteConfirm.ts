import { ComponentCommand, type ComponentContext, MessageFlags, Middlewares } from 'seyfert';
import { z } from 'zod';
import type { Actor } from '../access';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { NOTE_BUTTON, saveNote } from '../discord/noteForm';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import type { Knowledge, WaitingChange } from '../knowledge/knowledge';
import { NOT_YOURS, NOTHING_CHANGED, removedText, TOO_LATE } from '../knowledge/noteTexts';

/** The parts of a button's custom id: what it belongs to, the answer it gives, and the question it answers. */
const customIdSchema = z.tuple([z.literal('note'), z.enum(['yes', 'no']), z.uuid()]);

/** A text that takes the place of a question and its buttons. */
function closing(content: string): Reply {
  return { content, components: [], allowed_mentions: NO_MENTIONS };
}

/** Does what somebody has answered. */
async function carryOut(knowledge: Knowledge, actor: Actor, answer: 'yes' | 'no', change: WaitingChange): Promise<Reply> {
  if (answer === 'no') return closing(NOTHING_CHANGED);
  if (change.kind === 'save') return saveNote(knowledge, actor, change.guildId, change.request);
  return closing(removedText(await knowledge.remove(actor, change.guildId, change.note), change.title));
}

@Middlewares(['needsKnowledge'])
/** The buttons under a question about a note: whether to save it all the same, or to remove it. */
export default class NoteConfirm extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = NOTE_BUTTON;

  /**
   * @param ctx The pressed button.
   * @returns Once the message says what became of it.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    const { client } = ctx;
    const { access, knowledge } = client.services;
    const actor = actorOf(ctx);
    // Answers Discord in time, also while the database is busy.
    await ctx.deferUpdate();
    // Both come after a wait, and who may no longer use the bot by then is told nothing.
    const show = async (reply: Reply): Promise<void> => {
      if (access.can(actor, 'chat')) await ctx.editResponse({ ...reply });
    };
    const tell = async (content: string): Promise<void> => {
      if (!access.can(actor, 'chat')) return;
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    };

    const parts = customIdSchema.safeParse(ctx.customId.split(':'));
    if (!parts.success) return show(closing(TOO_LATE));
    const [, answer, id] = parts.data;
    const question = knowledge.questions.answer(actor.id, id);
    switch (question.kind) {
      case 'at-work':
        return;
      case 'not-yours':
        return tell(NOT_YOURS);
      case 'too-late':
        return show(closing(TOO_LATE));
      case 'settled':
        // Discord did not change the message at the first press, or the buttons would be gone.
        return show(question.outcome);
      case 'open':
    }
    let reply: Reply;
    try {
      reply = await carryOut(knowledge, actor, answer, question.about);
    } catch (error) {
      // What they have written is not lost: the buttons stay, and can be pressed again.
      knowledge.questions.reopen(id);
      return tell(explain(client.logger, error));
    }
    // Kept before it is shown: when Discord refuses that, the next press shows it.
    knowledge.questions.settle(id, reply);
    await show(reply);
  }
}
