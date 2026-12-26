import type { Approval, ReplyProgress } from '../malachite/replyProgress';
import { serialQueue } from '../serialQueue';
import { approvalCard, decidedCard } from './approvalCard';
import { NO_MENTIONS, type Reply } from './reply';
import { excerpt } from './split';

/** A posted message that can be written anew. */
export interface Posted {
  /** Replaces what it says. */
  edit(reply: Reply): Promise<unknown>;
}

/** Posts a message about the agent's work; `ping` makes it notify whoever asked. */
export type PostProgress = (reply: Reply, ping: boolean) => Promise<Posted>;

/** Shows in Discord what the agent does while its reply is awaited. */
export interface ProgressDisplay {
  /** Shows one more thing it did or waits for. */
  show(progress: ReplyProgress): void;
  /** Settles what is shown, once the wait is over. */
  close(): Promise<void>;
}

function say(content: string): Reply {
  return { content, allowed_mentions: NO_MENTIONS };
}

/**
 * One status message that follows the agent's steps, rewritten and silent, and a message that notifies for each thing
 * it needs the owner for.
 *
 * @param post Posts a message.
 * @param failed Told when Discord refused one; the reply does not depend on any of them.
 * @returns The display.
 */
export function progressDisplay(post: PostProgress, failed: (error: unknown) => void): ProgressDisplay {
  const inOrder = serialQueue();
  const write = (work: () => Promise<void>): Promise<void> => inOrder(work).catch(failed);
  /** The open approvals that have their message. */
  const notices = new Map<string, { posted: Posted; progress: Approval }>();
  let status: Posted | undefined;
  let latest = '';
  let statusDue = false;
  let steps = 0;

  /** Writes the status; while Discord is busy with one write, only the newest text is kept for the next. */
  const setStatus = (content: string): void => {
    latest = content;
    if (statusDue) return;
    statusDue = true;
    void write(async (): Promise<void> => {
      statusDue = false;
      if (status) await status.edit(say(latest));
      else status = await post(say(latest), false);
    });
  };

  return {
    show(progress: ReplyProgress): void {
      switch (progress.kind) {
        case 'step': {
          steps = progress.count;
          const about = progress.about ? ` · ${excerpt(progress.about.replace(/\s+/g, ' '))}` : '';
          setStatus(`-# ⚙ Step ${steps}: \`${progress.tool}\`${about}`);
          break;
        }
        case 'approval':
          void write(async (): Promise<void> => {
            notices.set(progress.id, { posted: await post(approvalCard(progress), true), progress });
          });
          break;
        case 'decided':
          void write(async (): Promise<void> => {
            const notice = notices.get(progress.id);
            if (!notice) return;
            await notice.posted.edit(decidedCard(notice.progress, progress.allowed));
          });
          break;
        case 'card':
          void write(async (): Promise<void> => {
            await post(say(`🗂 **A card waits for you in Malachite:** ${excerpt(progress.title)}`), true);
          });
          break;
      }
    },

    async close(): Promise<void> {
      if (steps) setStatus(`-# ⚙ ${steps} ${steps === 1 ? 'step' : 'steps'}`);
      await write(async (): Promise<void> => {});
    },
  };
}
