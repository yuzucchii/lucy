import type { Reply } from './discord/reply';

/** What the bot says to a question. */
export interface Answer {
  /** The messages to send, in order; none when the reactions say it all. */
  replies: Reply[];
  /** The emoji to put on the message that asked, in order; none when there is no such message. */
  reactions: string[];
}

/** What is told about an answer while it is being written, and what ends it early. */
export interface AnswerHooks {
  /**
   * Told the whole text so far, as it is to be shown, each time there is more of it. It starts over when the model goes
   * on after a tool.
   */
  onText?: (text: string) => void;
  /** Told, in one line, what is being done meanwhile, such as which tool runs. */
  onStatus?: (line: string) => void;
  /** Ends the answer when it fires: what was written by then is the answer, and it says that it was stopped. */
  signal?: AbortSignal;
}
