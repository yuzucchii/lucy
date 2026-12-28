import { randomBytes } from 'node:crypto';
import { isMissing } from './privateChannels';
import { NO_MENTIONS, type Reply } from './reply';
import { closeCodeBlock, excerpt, splitMessage } from './split';

/** With this many characters the first text is worth a message. */
const FIRST_TEXT_CHARS = 24;
/** A first text that stays shorter is shown after this long. */
const FIRST_TEXT_MS = 400;
/** A status gets a message of its own only when no text comes for this long. */
const FIRST_STATUS_MS = 700;
/** Discord takes about five writes in five seconds, and an answer is not alone in its channel. */
const EVERY_MS = 1_100;
/** How often the pause after a refused write doubles at most: Discord blocks apps that keep sending what it refuses. */
const MOST_DOUBLINGS = 5;

/** A posted message of an answer. */
export interface LivePost {
  /** Replaces what it says. */
  edit(reply: Reply): Promise<unknown>;
  /** Deletes it. */
  remove(): Promise<unknown>;
}

/** What is in a message. */
export interface Contents {
  /** Its text. */
  readonly content: string;
  /** Whether there are buttons under it. */
  readonly buttons: boolean;
  /** Whether it has files. */
  readonly files: boolean;
}

/** A message of an answer that was just posted. */
export interface NewPost extends LivePost {
  /** What is in it, where Discord was given the nonce, so that it can be the message of an earlier try. */
  readonly holds?: Contents;
}

/** What a live reply needs. */
export interface LiveReplyOptions {
  /**
   * Posts the next message of the answer; the one with index 0 notifies whoever asked. The nonce is the same for each
   * try to post that message: Discord may have posted it although the request failed, and by the nonce it finds it. A
   * message that is tried only once has none.
   */
  post(reply: Reply, index: number, nonce?: string): Promise<NewPost>;
  /**
   * A message that stands there before the answer, such as the failure of an earlier try. The first message of the
   * answer is written over it, and it is taken away when there is none.
   */
  over?: LivePost;
  /**
   * Asked before every write. Once it says no, nothing more is written, and all that is shown is taken away. It may
   * always write when absent.
   */
  mayWrite?(): boolean;
  /** Told once, when the first words of the answer stand in Discord. The final messages do not count. */
  begun?(): void;
  /** What stands under the newest message while the answer is written, such as a Stop button. */
  controls?: Reply['components'];
  /** Told when Discord refused a write that is not the final one; the answer does not depend on any of them. */
  failed(error: unknown): void;
  /** The least time between two writes, in milliseconds. The final ones do not wait for it. */
  everyMs?: number;
}

/** An answer that grows in Discord while it is written. */
export interface LiveReply {
  /**
   * Shows in one line what the bot is doing, under the text if there is one. Without effect once `finish` was called.
   */
  status(line: string): void;
  /**
   * Shows the whole text so far, in place of the text and the status before it. Without effect once `finish` was
   * called.
   */
  text(whole: string): void;
  /**
   * Writes the final messages over what is shown, after which nothing is written any more. It fails when Discord
   * refuses one of them or the removal of a surplus one, of which each is tried once all the same. A call that failed
   * has not ended the reply: `finish` and `discard` may be called again, for example with the text of a failure.
   */
  finish(replies: readonly Reply[]): Promise<void>;
  /**
   * Takes away what is shown, after which nothing is written any more. It fails, and may be tried again, as `finish`.
   */
  discard(): Promise<void>;
}

/** A message as it was last written. */
interface Shown {
  post: LivePost;
  /** Its text; undefined once a write failed, because Discord may have carried it out all the same. */
  content: string | undefined;
  /** Whether there are buttons under it. */
  buttons: boolean;
  /** Whether it has files, which no edit takes away. */
  files: boolean;
  /** Whether it stood there before the answer, and nothing has been written over it yet. */
  before: boolean;
}

const hasButtons = (reply: Reply): boolean => Boolean(reply.components?.length);
const hasFiles = (reply: Reply): boolean => Boolean(reply.files?.length);

/** A name for a message that no other has. Discord takes 25 characters. */
const newNonce = (): string => randomBytes(12).toString('hex');

/**
 * Shows an answer while it is written. Only the newest state counts: what comes in between two writes is never sent.
 *
 * @param options How messages are posted, and how often.
 * @returns The live reply.
 */
export function liveReply(options: LiveReplyOptions): LiveReply {
  const { post, over, mayWrite = (): boolean => true, begun, controls, failed, everyMs = EVERY_MS } = options;
  let text = '';
  let status = '';
  /** Since when there is a text, or only a status. */
  let since = 0;
  /** Whether the text has been long enough, or there for long enough, to be shown. */
  let textBegun = false;

  /** The messages of the answer, in order. */
  const shown: Shown[] = over
    ? [{ post: over, content: undefined, buttons: true, files: false, before: true }]
    : [];
  /** Messages that are no part of the answer any more. */
  const leftovers: Shown[] = [];
  /** Whether Discord took a write yet. */
  let written = false;
  /** Whether words of the answer stand in Discord. */
  let hasWords = false;
  let refusals = 0;
  let notBefore = 0;
  /** What names the next message for Discord, until that is posted. */
  let nonce = newNonce();
  /** Whether it was tried to post that message already. */
  let tried = false;

  let timer: { id: NodeJS.Timeout; at: number } | undefined;
  let writing = false;
  let underWay: Promise<void> = Promise.resolve();
  /** Whether the final messages are being written or have been, so that no interim state is any more. */
  let closed = false;
  /** Whether the final messages stand. */
  let ended = false;
  /** The last call that ends the reply; the next one waits for it. */
  let ending: Promise<void> = Promise.resolve();

  const kind = (): 'text' | 'status' | 'nothing' => (text ? 'text' : status ? 'status' : 'nothing');

  /** When the present state may be written; undefined when there is nothing to show. */
  const dueAt = (): number | undefined => {
    switch (kind()) {
      case 'nothing':
        return undefined;
      case 'text':
        return Math.max(notBefore, textBegun || text.length >= FIRST_TEXT_CHARS ? 0 : since + FIRST_TEXT_MS);
      case 'status':
        return Math.max(notBefore, written ? 0 : since + FIRST_STATUS_MS);
    }
  };

  /** Posts the next message, and returns whether `reply` is in it: after a failed try it can be the message of that. */
  const postNext = async (reply: Reply): Promise<boolean> => {
    const wanted: Contents = { content: reply.content, buttons: hasButtons(reply), files: hasFiles(reply) };
    const again = tried;
    tried = true;
    const posted = await post(reply, shown.length, nonce);
    nonce = newNonce();
    tried = false;
    const { content, buttons, files } = (again && posted.holds) || wanted;
    shown.push({ post: posted, content, buttons, files, before: false });
    return content === wanted.content && buttons === wanted.buttons && files === wanted.files;
  };

  const rewrite = async (index: number, reply: Reply): Promise<void> => {
    const message = shown[index];
    try {
      await message.post.edit({ ...reply, components: reply.components ?? [] });
    } catch (error) {
      // A message posted in place of one that is gone stands below those that followed it, so they are replaced too.
      if (isMissing(error)) leftovers.push(...shown.splice(index).slice(1));
      else message.content = undefined;
      throw error;
    }
    message.content = reply.content;
    message.buttons = hasButtons(reply);
    message.files ||= hasFiles(reply);
    message.before = false;
  };

  /** Deletes one of `messages`. */
  const remove = async (messages: Shown[], index: number): Promise<void> => {
    try {
      await messages[index].post.remove();
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    messages.splice(index, 1);
  };

  /** The one write that brings Discord closer to the present state; undefined when that is what is shown. */
  const nextWrite = (): (() => Promise<unknown>) | undefined => {
    const contents = splitMessage([closeCodeBlock(text), status && `-# ${status}`].filter(Boolean).join('\n'));
    for (const [index, content] of contents.entries()) {
      const withControls = written && index === contents.length - 1;
      const reply: Reply = { content, allowed_mentions: NO_MENTIONS, ...(withControls && { components: controls }) };
      if (index >= shown.length) return () => postNext(reply);
      if (shown[index].content !== content || shown[index].buttons !== hasButtons(reply)) {
        return () => rewrite(index, reply);
      }
    }
    if (leftovers.length) return () => remove(leftovers, leftovers.length - 1);
    return shown.length > contents.length ? () => remove(shown, shown.length - 1) : undefined;
  };

  const carryOut = async (write: () => Promise<unknown>, withWords: boolean): Promise<void> => {
    writing = true;
    let pause = everyMs;
    try {
      await write();
      written = true;
      refusals = 0;
      if (withWords && !hasWords) {
        hasWords = true;
        begun?.();
      }
    } catch (error) {
      pause *= 2 ** Math.min(refusals++, MOST_DOUBLINGS);
      failed(error);
    } finally {
      writing = false;
      notBefore = performance.now() + pause;
      plan();
    }
  };

  /** Sees to it that the present state is written when it is due. */
  const plan = (): void => {
    const at = dueAt();
    // An earlier timer looks again when it is due. Were it set anew each time, a flood of updates would put it off.
    if (closed || writing || at === undefined || (timer && timer.at <= at)) return;
    clearTimeout(timer?.id);
    timer = { id: setTimeout(wake, Math.max(0, at - performance.now())), at };
  };

  const wake = (): void => {
    timer = undefined;
    const at = dueAt();
    if (at === undefined) return;
    if (at > performance.now()) {
      plan();
      return;
    }
    textBegun ||= text !== '';
    const write = nextWrite();
    if (!write) return;
    if (mayWrite()) underWay = carryOut(write, text !== '');
    else finish([]).catch(failed);
  };

  const update = (change: () => void): void => {
    if (closed) return;
    const before = kind();
    change();
    if (kind() !== before) since = performance.now();
    plan();
  };

  /** Removes every leftover it can; those that Discord refuses to remove stay for another try. */
  const removeLeftovers = async (): Promise<void> => {
    const refused: unknown[] = [];
    for (let index = leftovers.length - 1; index >= 0; index--) {
      try {
        await remove(leftovers, index);
      } catch (error) {
        refused.push(error);
      }
    }
    if (refused.length) throw refused[0];
  };

  const writeFinal = async (replies: readonly Reply[]): Promise<void> => {
    if (ended) return;
    await underWay;

    /** Whether the message at `index` says what `reply` says, if need be after an edit. */
    const settled = async (index: number, reply: Reply): Promise<boolean> => {
      if (index >= shown.length) return false;
      const { content, buttons, files, before } = shown[index];
      // Files come with a message of their own, and go with it. One that stood there before the answer has none yet.
      if (files || (hasFiles(reply) && !before)) return false;
      if (content === reply.content && !buttons && !hasButtons(reply)) return true;
      try {
        await rewrite(index, reply);
        return true;
      } catch (error) {
        if (!isMissing(error)) throw error;
        return false;
      }
    };
    let index = 0;
    while (index < replies.length) {
      const reply = replies[index];
      if (mayWrite() && (await settled(index, reply))) {
        index++;
        continue;
      }
      // Asked again: looking for the message there took a moment.
      if (!mayWrite()) {
        leftovers.push(...shown.splice(0));
        break;
      }
      // What is posted now stands below all that is shown, so the rest of that cannot be used any more.
      leftovers.push(...shown.splice(index));
      // The message of an earlier try may say something else. Then it is looked at like any that is there.
      if (await postNext(reply)) index++;
    }
    leftovers.push(...shown.splice(replies.length));
    await removeLeftovers();
    ended = true;
  };

  const finish = (replies: readonly Reply[]): Promise<void> => {
    closed = true;
    clearTimeout(timer?.id);
    const write = (): Promise<void> => writeFinal(replies);
    // Whoever made the call before this one is told of its failure; here it only means that there is work left.
    ending = ending.then(write, write);
    return ending;
  };

  return {
    status(line: string): void {
      update((): void => {
        status = excerpt(line.replace(/\s+/g, ' ').trim());
      });
    },

    text(whole: string): void {
      update((): void => {
        text = whole.trim() ? whole : '';
        // A model's turn starts with an empty text: until there are words, what the bot is doing still holds.
        if (text) status = '';
      });
    },

    finish,

    discard: () => finish([]),
  };
}
