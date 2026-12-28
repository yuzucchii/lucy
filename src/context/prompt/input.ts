import type { FileText } from '../../files/fileReader';
import type { StoredMessage } from '../../storage/messageStore';
import type { Abilities } from './abilities';

/** What an answer may be built from. */
export interface ContextInput {
  /** The name the asker goes by in the server. */
  askerName: string;
  /** What is asked. */
  question: string;
  /** The channel the question is asked in. */
  channelId: string;
  /** The messages the question replies to, oldest first and the direct one last. */
  replyChain?: readonly StoredMessage[];
  /** What is noted about people in this question, one line each. */
  people?: string;
  /** Best match first. */
  searchHits: readonly StoredMessage[];
  /** Latest messages of the channel, oldest first. */
  recent: readonly StoredMessage[];
  /** Gives the name under which a channel is shown in the prompt. */
  channelName: (channelId: string) => string;
  /** Things the model must know about this answer, such as history that is still being read. */
  notes: readonly string[];
  /** The time of the question. */
  now: Date;
  /** The most tokens the whole prompt may take. */
  tokenBudget: number;
  /** The owner's description of who the bot is. */
  personality?: string;
  /** What the model can do for this asker. */
  abilities: Abilities;
  /** The guides to the tools it is given; empty or absent when it has none. */
  guides?: string;
  /** The bot's own Discord user id, by which its messages in the history are known. */
  botId?: string;
  /** The name the bot goes by. */
  botName?: string;
  /** The time zone in which the asker's times are meant, such as `Europe/Berlin`; UTC when absent. */
  timeZone?: string;
  /** The texts of the files sent with the question. */
  files?: readonly FileText[];
  /** What the bot was told about the server; empty when nothing of it fits the question. */
  serverNotes?: string;
  /** Whether the answer may put reactions on the message that asks: there is none when a command asks. */
  canReact?: boolean;
  /** Whether the model can look things up on the web for this asker. When absent, its tools say so. */
  webAvailable?: boolean;
  /** The names of the bot's own tools it is given. */
  ownTools?: readonly string[];
}
