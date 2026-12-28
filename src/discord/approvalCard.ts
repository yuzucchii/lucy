import { ActionRow, Button, ButtonStyle } from 'seyfert';
import { visible } from '../malachite/commandLine';
import type { Approval } from '../malachite/replyProgress';
import { type Card, shown } from './confirmCard';
import { NO_MENTIONS, type Reply } from './reply';
import { excerpt } from './split';

/** Matches the custom ids of the buttons that answer a request of the Malachite agent. */
export const APPROVAL_BUTTON = /^approval:(allow|deny):/;

/** What is asked for, under `heading`: in full, as a file when a message cannot hold it. */
function written(heading: string, { detail, reason }: Approval, note = ''): Pick<Card, 'content' | 'files'> {
  // The reason is Malachite's word on why it asks. A mark left open in it could hide part of what follows.
  const plain = visible(reason.replace(/`|\|\|/g, '').replace(/\s+/g, ' '));
  const why = plain ? `\n-# ${excerpt(plain)}` : '';
  return shown(`${heading}${why}${note}`, '', visible(detail), 'request.txt');
}

/** A request that waits for no answer any more, under what became of it. */
function settled(heading: string, approval: Approval): Reply {
  const { content } = written(heading, approval);
  return { content, components: [], allowed_mentions: NO_MENTIONS };
}

/**
 * Asks the owner to allow or deny what the agent wants to do. It has buttons only when the message shows all of it,
 * word for word; anything longer, or with a part blanked out, is left to be answered in Malachite.
 *
 * @param approval The request.
 * @returns The message.
 */
export function approvalCard(approval: Approval): Reply {
  const { id, action, exact } = approval;
  const here = written(
    `⏳ **Waiting for your approval** to ${action}:`,
    approval,
    '\n-# The buttons answer this one request, this once.',
  );
  if (exact && !here.files?.length) {
    const buttons = new ActionRow<Button>().addComponents(
      new Button().setCustomId(`approval:allow:${id}`).setLabel('Allow once').setStyle(ButtonStyle.Success),
      new Button().setCustomId(`approval:deny:${id}`).setLabel('Deny').setStyle(ButtonStyle.Danger),
    );
    return { content: here.content, components: [buttons], allowed_mentions: NO_MENTIONS };
  }
  const whyNot = exact
    ? 'It cannot be shown whole in a message, so answer it in Malachite.'
    : 'Part of it is blanked out here, so answer it in Malachite.';
  const elsewhere = written(`⏳ **Waiting for your approval in Malachite** to ${action}:`, approval, `\n-# ${whyNot}`);
  return { ...elsewhere, allowed_mentions: NO_MENTIONS };
}

/**
 * Writes a request anew once it is answered, without its buttons. An attached file stays.
 *
 * @param approval The request.
 * @param allowed Whether it was allowed.
 * @returns What the message now says.
 */
export function decidedCard(approval: Approval, allowed: boolean): Reply {
  return settled(`${allowed ? '✅ Allowed' : '❌ Denied'}: to ${approval.action}`, approval);
}

/**
 * Writes a request anew that waits for no answer any more, because the agent was stopped, without its buttons.
 *
 * @param approval The request.
 * @returns What the message now says.
 */
export function withdrawnCard(approval: Approval): Reply {
  return settled(`⏹ Stopped before you answered: to ${approval.action}`, approval);
}
