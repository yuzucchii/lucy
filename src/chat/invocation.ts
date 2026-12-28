import type { Actor } from '../access';
import type { AnswerHooks } from '../answer';
import type { IncomingFile } from '../files';
import type { AskOptions } from '../malachite/replyAgent';
import type { Person } from '../profiles/notes';

/** One question put to the bot, however it was asked, and who is told of the answer while it is written. */
export interface Invocation extends AnswerHooks {
  /** The server the question is asked in. */
  guildId: string;
  /** The channel or thread the question is asked in. */
  channelId: string;
  /** Who asks: decides which channels may be quoted, and how they are addressed. */
  asker: Actor & { name: string };
  /** What is asked, as typed: whoever it mentions stands in it as an id. */
  question: string;
  /**
   * What is asked, part by part, when some of it was spoken: the recordings of the voice messages, and what was typed
   * before and after them. Once they are heard, their words stand in their places in the `question`.
   */
  spoken?: readonly (string | IncomingFile)[];
  /** The message that asks, so that it is not offered as an answer to itself. Without one there is nothing to react to. */
  messageId?: string;
  /** The messages before that one, when several were asked as one question: they are no answer to it either. */
  askedBefore?: readonly string[];
  /** The message the question replies to, when it is a reply. */
  replyToId?: string;
  /**
   * The people the question mentions, as far as Discord says who they are. Their names are what they call themselves, so
   * a Malachite agent, which acts on what it reads, is not told them.
   */
  mentioned?: readonly Person[];
  /**
   * The files the asker sent with the question, but for what is `spoken`. They are looked at only for someone who may
   * have that done.
   */
  files?: readonly IncomingFile[];
  /**
   * The files of the message the question replies to. They can be somebody else's: a Malachite agent acts on what it is
   * given, so it gets them only when the owner wrote that message.
   */
  repliedFiles?: readonly IncomingFile[];
  /**
   * Whether the model at the gateway answers, without Malachite's tools, also where a Malachite agent answers the owner
   * otherwise.
   */
  quick?: boolean;
  /** Whether the question is to be thought through from the start. */
  deep?: boolean;
  /** Whether only the asker will see the answer. Unless it says so, everyone in the channel does. */
  private?: boolean;
  /** Told what a Malachite agent does and needs while it writes the reply. */
  onProgress?: AskOptions['onProgress'];
  /** The answer is of use only for this many minutes, for a Malachite agent that may take longer. */
  withinMinutes?: number;
}
