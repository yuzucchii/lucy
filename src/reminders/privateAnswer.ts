import { type ActionRow, type CommandContext, MessageFlags, type ModalContext, type StringSelectMenu } from 'seyfert';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';

/** A message about someone's reminders that only they see. */
export interface PrivateAnswer {
  /** Its text. */
  readonly content: string;
  /** The menu under it; none when absent. */
  readonly components?: ActionRow<StringSelectMenu>[];
}

/**
 * Answers a command or a form for its person alone. Discord is told at once that there will be an answer, because the
 * database can have other work first. What the person may do is asked again after each wait: who may no longer have
 * reminders gets nothing done, and is told so in place of what was found.
 *
 * @param ctx The command or the form.
 * @param work Does what was asked for and gives the messages to answer with. What it is refused is said to the person.
 * @returns Once it is answered. Who may no longer use the bot by then is told nothing.
 */
export async function answerPrivately(
  ctx: CommandContext | ModalContext,
  work: () => Promise<readonly PrivateAnswer[]>,
): Promise<void> {
  const { logger, services } = ctx.client;
  const { access } = services;
  const actor = actorOf(ctx);
  await ctx.deferReply(true);
  let answers: readonly PrivateAnswer[];
  try {
    access.require(actor, 'reminders');
    answers = await work();
  } catch (error) {
    answers = [{ content: explain(logger, error) }];
  }
  for (const [i, answer] of answers.entries()) {
    if (!access.can(actor, 'chat')) {
      if (!i) await ctx.deleteResponse();
      return;
    }
    const refusal = access.refusal(actor, 'reminders');
    const message = { ...(refusal === undefined ? answer : { content: refusal }), allowed_mentions: NO_MENTIONS };
    if (i) await ctx.followup({ ...message, flags: MessageFlags.Ephemeral });
    else await ctx.editOrReply(message);
    if (refusal !== undefined) return;
  }
}
