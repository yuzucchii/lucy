import { ActionRow, Button, ButtonStyle } from 'seyfert';
import type { Approval, ReplyProgress } from '../malachite/replyProgress';
import { serialQueue } from '../serialQueue';
import { approvalCard, decidedCard, withdrawnCard } from './approvalCard';
import { isMissing } from './privateChannels';
import { NO_MENTIONS, type Reply } from './reply';
import { closeCodeBlock, excerpt } from './split';

/** Matches the custom ids of the buttons that stop the Malachite agent. */
export const AGENT_STOP = /^agent:stop:/;

/** An agent that has done nothing that can be shown gets its status after this long; a quick answer needs none. */
const FIRST_STATUS_MS = 3_000;
/** The least time between two writes of the status. */
const EVERY_MS = 1_500;
/** The pause after Discord refused one: it blocks apps that keep sending what it refuses. */
const REFUSED_MS = 60_000;
const MINUTE_MS = 60_000;
/** The most that is shown of what the agent is writing. */
const PREVIEW_CHARS = 900;
/** Of that, what is kept free for opening a code block again and for closing it. */
const FENCE_CHARS = 12;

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

/** The button under the status while the agent works. It stops what it does for this one message, and nothing later. */
function stopButton(turn: string): ActionRow<Button>[] {
  return [
    new ActionRow<Button>().addComponents(
      new Button().setCustomId(`agent:stop:${turn}`).setLabel('Stop').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/** A time as people say it, in whole minutes; empty for less than one, and for a clock that was put back. */
function inMinutes(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / MINUTE_MS));
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');
}

/** The last lines of a text that is being written. A code block that goes through the cut is opened again. */
function lastLines(text: string): string {
  const written = text.trimEnd();
  const whole = closeCodeBlock(written);
  if (whole.length <= PREVIEW_CHARS) return whole;
  const end = written.slice(FENCE_CHARS - PREVIEW_CHARS);
  // A single line that is too long is cut between two words, or where it has to be, but never within an emoji.
  const cut = end.includes('\n') ? end.indexOf('\n') : end.indexOf(' ');
  const lines = end.slice(cut + 1).replace(/^[\uDC00-\uDFFF]/, '');
  const before = written.slice(0, written.length - lines.length);
  const isInCode = closeCodeBlock(before) !== before;
  return closeCodeBlock(`${isInCode ? '```\n' : ''}${lines}`);
}

/**
 * One silent status message that follows the agent's work: the step it is on, how long it has been at it, the last
 * lines of what it is writing, and a button that stops it. It is rewritten when one of them has changed, and collapses
 * to a line once the wait is over. For each thing the agent needs the owner for there is a message that notifies.
 *
 * @param post Posts a message.
 * @param failed Told when Discord refused one; the reply does not depend on any of them.
 * @param firstStatusMs How long the agent works without a step before the status comes; three seconds when absent.
 * @returns The display.
 */
export function progressDisplay(
  post: PostProgress,
  failed: (error: unknown) => void,
  firstStatusMs: number = FIRST_STATUS_MS,
): ProgressDisplay {
  const inOrder = serialQueue();
  const write = (work: () => Promise<void>): Promise<void> => inOrder(work).catch(failed);
  /** The open approvals that have their message. */
  const notices = new Map<string, { posted: Posted; progress: Approval }>();
  let status: Posted | undefined;
  /** What the status says, as far as Discord took it. */
  let written = '';
  let steps = 0;
  let doing = 'Working';
  let preview = '';
  /** What the agent is stopped by; undefined until it has begun. */
  let turn: string | undefined;
  /** When the agent began, in milliseconds since 1970. */
  let begunAt: number | undefined;
  let closed = false;
  /** Runs until the status may be written again. */
  let pause: NodeJS.Timeout | undefined;
  /** Whether a write of the status is on its way. */
  let writing = false;
  /** Runs until the next full minute of work. */
  let minute: NodeJS.Timeout | undefined;

  const time = (): string => inMinutes(Date.now() - (begunAt ?? Date.now()));

  const statusText = (): string => {
    const line = `-# ⚙ ${[doing, time()].filter(Boolean).join(' · ')}`;
    return [line, lastLines(preview)].filter(Boolean).join('\n');
  };

  /** Lets the status rest for a while, and then brings it up to date. */
  const rest = (ms: number): void => {
    clearTimeout(pause);
    pause = setTimeout((): void => {
      pause = undefined;
      update();
    }, ms);
  };

  /** Writes the status as it is when the write has its turn. */
  const writeStatus = async (): Promise<void> => {
    if (closed) return;
    const content = statusText();
    const reply: Reply = { ...say(content), components: turn === undefined ? [] : stopButton(turn) };
    try {
      if (status) await status.edit(reply);
      else status = await post(reply, false);
    } catch (error) {
      // One that was deleted is posted anew, or there would be no way to stop the agent from here.
      if (isMissing(error)) status = undefined;
      throw error;
    }
    written = content;
  };

  /** Writes the status if something has changed, unless it rests: then it is looked at again after that. */
  const update = (): void => {
    if (closed || writing || pause || statusText() === written) return;
    writing = true;
    let pauseMs = REFUSED_MS;
    void write(async (): Promise<void> => {
      await writeStatus();
      pauseMs = EVERY_MS;
    }).then((): void => {
      writing = false;
      if (!closed) rest(pauseMs);
    });
  };

  /** Brings the time in the status up to date with each full minute. */
  const nextMinute = (since: number): void => {
    const left = MINUTE_MS - ((Date.now() - since) % MINUTE_MS);
    minute = setTimeout((): void => {
      update();
      nextMinute(since);
    }, left);
  };

  const begin = (): void => {
    if (begunAt !== undefined || closed) return;
    begunAt = Date.now();
    nextMinute(begunAt);
    rest(firstStatusMs);
  };

  return {
    show(progress: ReplyProgress): void {
      begin();
      switch (progress.kind) {
        case 'begun':
          ({ turn } = progress);
          break;
        case 'step': {
          steps = progress.count;
          const about = progress.about ? ` · ${excerpt(progress.about.replace(/\s+/g, ' '))}` : '';
          doing = `Step ${steps}: \`${excerpt(progress.tool)}\`${about}`;
          // The first one is worth a message at once.
          if (!status && steps === 1) {
            clearTimeout(pause);
            pause = undefined;
          }
          update();
          break;
        }
        case 'text':
          preview = progress.text;
          update();
          break;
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
        case 'withdrawn':
          void write(async (): Promise<void> => {
            const notice = notices.get(progress.id);
            if (notice) await notice.posted.edit(withdrawnCard(notice.progress));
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
      closed = true;
      clearTimeout(pause);
      clearTimeout(minute);
      const taken = steps ? `${steps} ${steps === 1 ? 'step' : 'steps'}` : '';
      const summary = [taken, time() || (taken ? '' : 'under a minute')].filter(Boolean).join(' · ');
      await write(async (): Promise<void> => {
        if (!status && !steps) return;
        const reply: Reply = { ...say(`-# ⚙ ${summary}`), components: [] };
        if (status) await status.edit(reply);
        else await post(reply, false);
      });
    },
  };
}
