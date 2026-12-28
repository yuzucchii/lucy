import { type ComponentContext, MessageFlags } from 'seyfert';
import type { Actor } from '../access';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import type { PrivateAnswer } from './privateAnswer';

/**
 * Does what a button or a menu under a message about reminders is for, and changes the message to what came of it.
 * Discord is told at once that this will happen, because the database can have other work first. What the person may do
 * is asked again after each wait: who may no longer have reminders gets nothing done, and the message stays as it is.
 *
 * @param ctx The button or the menu.
 * @param actor Who used it.
 * @param work Does what was asked for and gives what the message says from then on. What it is refused is said to the
 *   person.
 * @returns Once the message is changed, or the person was told why not. Who may no longer use the bot by then is told
 *   nothing.
 */
export async function changeMessage(
  ctx: Pick<ComponentContext, 'client' | 'deferUpdate' | 'editResponse' | 'followup'>,
  actor: Actor,
  work: () => Promise<PrivateAnswer>,
): Promise<void> {
  const { logger, services } = ctx.client;
  const { access } = services;
  await ctx.deferUpdate();
  try {
    access.require(actor, 'reminders');
    const changed = await work();
    access.require(actor, 'reminders');
    await ctx.editResponse({ ...changed, allowed_mentions: NO_MENTIONS });
  } catch (error) {
    const reason = explain(logger, error);
    if (!access.can(actor, 'chat')) return;
    // What they lack counts more than why the work failed, which the log has.
    const content = access.refusal(actor, 'reminders') ?? reason;
    await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}
