import type { AccessList, UsageLog } from '../access';
import type { ThreadMembers } from '../discord/channels';
import type { HistorySync } from '../discord/history';
import type { FileReader, VoiceReader } from '../files';
import type { Knowledge } from '../knowledge';
import type { Complete, ReasoningEffort } from '../llm/gateway';
import type { LucyRoom } from '../lucy';
import type { MalachiteGate } from '../malachite/gate';
import type { ReplyAgent } from '../malachite/replyAgent';
import type { PeopleSettings } from '../people';
import type { ProfileStore } from '../profiles/profileStore';
import type { MessageSearch } from '../search/messageSearch';
import type { Skill } from '../skills';
import type { Soul } from '../soul';
import type { MessageStore } from '../storage/messageStore';
import type { Timings } from '../timings';
import type { OwnToolServices } from '../tools/ownToolsFor';

/** A model the bot asks itself, with the server's history and, for those who may, Malachite's tools. */
export interface GatewayModel {
  /** Asks the model. */
  complete: Complete;
  /** How long the model may think after a tool call. */
  toolReasoningEffort: ReasoningEffort;
  /** The model for questions that take thinking; the usual one when absent. */
  deepModel?: string;
}

/** What answering a question needs. */
export interface ChatDependencies extends OwnToolServices {
  /** The stored messages and channels. */
  store: MessageStore;
  /** Finds stored messages that match a question. */
  search: MessageSearch;
  /** Reads a channel's older messages from Discord. */
  history: HistorySync;
  /** Who is in which private thread, as Discord said within the last minute. */
  threadMembers: ThreadMembers;
  /** The model at the gateway. */
  model: GatewayModel;
  /** The Malachite agent that answers the owner in the model's place; absent when the model answers everyone. */
  replyAgent?: ReplyAgent;
  /** The channel where the bot answers without a mention. */
  lucy: Pick<LucyRoom, 'isLucy'>;
  /** The bot's personality. */
  soul: Soul;
  /** The guides to the tools the model is given. */
  skills: readonly Skill[];
  /** The way to Malachite. */
  gate: MalachiteGate;
  /** Who may use the bot, and for what. */
  access: AccessList;
  /** Counts what each person asks and what the model takes for it. */
  usage: UsageLog;
  /** What is noted about people. */
  profiles: ProfileStore;
  /** Whether what is noted about people is used in answers. */
  profilesOn: boolean;
  /** What people set for themselves, such as their time zone. */
  people: PeopleSettings;
  /** The bot's own time zone, such as `Europe/Berlin`, for when that of a person cannot be read. */
  timeZone: string;
  /** What the bot was told about each server. */
  knowledge: Knowledge;
  /** Reads the files sent with a question. */
  files: FileReader;
  /** Turns voice messages into text; absent while the host has set no model for it. */
  voice?: VoiceReader;
  /** How long the latest answers took. */
  timings: Timings;
  /** The clock, in milliseconds. */
  now: () => number;
}
