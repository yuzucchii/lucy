import { z } from 'zod';
import type { Permission } from '../models/accessEntry';
import type { Services } from '../services';

/** What `/help` explains, in the order in which people need it. */
export const TOPIC_IDS = [
  'asking',
  'files',
  'finding',
  'web',
  'reminders',
  'catching-up',
  'notes',
  'teaching',
  'your-data',
  'agents',
  'work',
  'people',
  'personality',
  'computer',
  'agent-channels',
  'malachite',
  'setting-up',
] as const;

/** One of {@link TOPIC_IDS}. */
export type TopicId = (typeof TOPIC_IDS)[number];

/** Accepts one of {@link TOPIC_IDS}. */
export const topicIdSchema = z.enum(TOPIC_IDS);

/** What says who may do what, and what of the bot is switched on. */
export type HelpServices = Pick<
  Services,
  'access' | 'gate' | 'ownTools' | 'profilesOn' | 'registrar' | 'replyAgent' | 'voice'
>;

/** Something people start by themselves: a command, or an entry of a menu. */
export interface Use {
  /** Its name as it is registered, with that of its part: `remind me`. */
  readonly name: string;
  /** What it does, to go on after the name. */
  readonly does: string;
}

/** One thing the bot does for people. */
export interface Topic {
  /** What names it in the menu. */
  readonly id: TopicId;
  /** The one emoji in front of its title. */
  readonly emoji: string;
  /** Its title. */
  readonly title: string;
  /** What it takes to use it: a permission, or being the owner. */
  readonly takes: Permission | 'owner';
  /**
   * Says whether the bot can do it at all; it always can when absent.
   *
   * @param services What is switched on.
   * @returns Whether it can.
   */
  readonly isThere?: (services: HelpServices) => boolean;
  /** What it brings, in one sentence. It has to fit into the menu too, which holds 100 characters. */
  readonly brings: string;
  /** Two or three things people really write, typed commands included. */
  readonly examples: readonly string[];
  /**
   * Gives what else is good to know; nothing when absent.
   *
   * @param services What is switched on: what is not is not mentioned.
   * @returns One sentence or two for each line.
   */
  readonly details?: (services: HelpServices) => readonly string[];
  /**
   * Says what is different for the owner when a Malachite agent answers what they write; nothing when absent.
   *
   * @param ask The command that asks the model instead, as it is shown.
   * @returns One line.
   */
  readonly byAgent?: (ask: string) => string;
  /** The commands that belong to it. Without any, it is asked for in the chat. */
  readonly commands: readonly Use[];
  /** The entries in the menu of a message that belong to it. */
  readonly onMessages?: readonly Use[];
  /** The entries in the menu of a person that belong to it. */
  readonly onPeople?: readonly Use[];
}
