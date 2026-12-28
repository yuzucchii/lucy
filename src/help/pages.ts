import { ActionRow, Button, ButtonStyle, StringSelectMenu, StringSelectOption } from 'seyfert';
import { z } from 'zod';
import type { Actor } from '../access';
import { agentFor } from '../chat';
import { NO_MENTIONS } from '../discord/reply';
import { type HelpServices, type Topic, topicIdSchema, type Use } from './topic';
import { topicRefusal, TOPICS, topicsFor } from './topics';

/** The custom id of the menu of topics. */
export const HELP_MENU = 'help:topic';
/** The custom id of the button that goes back to all topics. */
export const HELP_ALL = 'help:all';

/** Who looks at the help, and where. */
export interface HelpReader {
  /** What says what they may do, what is switched on and how commands are shown. */
  readonly services: HelpServices;
  /** The person, with their roles of that moment. */
  readonly actor: Actor;
  /** The server they look at it in: each has its own ids for the commands. */
  readonly guildId: string | undefined;
}

/** A page of the help. It says of every part what it is: a page takes the place of the one before. */
export interface HelpPage {
  /** Its text. */
  content: string;
  /** The menu of topics, and the button back to all of them. */
  components: ActionRow<Button | StringSelectMenu>[];
  /** Keeps what is shown from pinging anyone. */
  allowed_mentions: typeof NO_MENTIONS;
}

/** What the menu sends: the one topic that was chosen. */
const chosenSchema = z.tuple([topicIdSchema]);

/** The menu with the topics somebody may use. */
function topicMenu(topics: readonly Topic[]): ActionRow<StringSelectMenu> {
  const options = topics.map(({ id, title, brings, emoji }: Topic): StringSelectOption =>
    new StringSelectOption().setValue(id).setLabel(title).setDescription(brings).setEmoji(emoji),
  );
  return new ActionRow<StringSelectMenu>().addComponents(
    new StringSelectMenu().setCustomId(HELP_MENU).setPlaceholder('Choose a topic').setOptions(options),
  );
}

/**
 * Shows everything somebody may use, one line for each topic.
 *
 * @param reader Who looks at it, and where.
 * @param note Something to tell them first; nothing when absent.
 * @returns The page.
 */
export function overviewPage({ services, actor }: HelpReader, note?: string): HelpPage {
  const topics = topicsFor(services, actor);
  const lines = topics.map(({ emoji, title, brings }: Topic): string => `${emoji} **${title}**: ${brings}`);
  return {
    content: [
      ...(note === undefined ? [] : [note]),
      '## What I can do for you',
      ...lines,
      '-# Choose a topic for examples and commands.',
    ].join('\n'),
    components: [topicMenu(topics)],
    allowed_mentions: NO_MENTIONS,
  };
}

/** One line for each entry of a menu, and how to get to them. */
function menuLines(uses: readonly Use[] = [], where: string): string[] {
  if (!uses.length) return [];
  return [
    ...uses.map(({ name, does }: Use): string => `- **${name}** ${does}.`),
    `-# In the menu of ${where}: right-click, or hold it on the phone, then **Apps**.`,
  ];
}

/** Shows one topic, with the ways to start what it is about. */
function topicPage(topic: Topic, { services, actor, guildId }: HelpReader): HelpPage {
  const { emoji, title, brings, examples, details, commands, onMessages, onPeople, byAgent } = topic;
  const mention = (command: string): string => services.registrar.mention(guildId, command);
  const forAgent = agentFor(services, actor.id) && byAgent?.(mention('ask'));
  const back = new Button().setCustomId(HELP_ALL).setLabel('All topics').setStyle(ButtonStyle.Secondary);
  return {
    content: [
      `## ${emoji} ${title}`,
      brings,
      ...examples.map((example: string): string => `> ${example}`),
      ...(details?.(services) ?? []),
      ...(commands.length ? [] : [`Just write to me, or use ${mention('ask')}.`]),
      ...commands.map(({ name, does }: Use): string => `- ${mention(name)} ${does}.`),
      ...menuLines(onMessages, 'a message'),
      ...menuLines(onPeople, 'a person'),
      ...(forAgent === undefined ? [] : [`-# ${forAgent}`]),
    ].join('\n'),
    components: [topicMenu(topicsFor(services, actor)), new ActionRow<Button>().addComponents(back)],
    allowed_mentions: NO_MENTIONS,
  };
}

/**
 * Shows the topic somebody chose, if they may use it at this moment. Otherwise they are told why not, above all that
 * they may use: the menu can be older than what they may do and what the bot can do.
 *
 * @param values What the menu sent.
 * @param reader Who chose, and where.
 * @returns The page.
 */
export function chosenPage(values: unknown, reader: HelpReader): HelpPage {
  const { data } = chosenSchema.safeParse(values);
  const topic = TOPICS.find(({ id }: Topic): boolean => id === data?.[0]);
  if (!topic) return overviewPage(reader, 'I do not have that topic any more. These are the ones I have.');
  const refusal = topicRefusal(topic, reader.services, reader.actor);
  if (refusal !== undefined) return overviewPage(reader, refusal);
  if (!(topic.isThere?.(reader.services) ?? true)) return overviewPage(reader, 'That is switched off by now.');
  return topicPage(topic, reader);
}
