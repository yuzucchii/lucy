import type { ApiChannel, ApiUser, DispatchResult } from '@slipher/testing';
import { CacheFrom } from 'seyfert';
import { ALICE, BOB, type Person, type PostOptions, type ShownMessage, type TestWorld } from '../fakeDiscord';

/** The time in the tests: a Friday evening, some hours after the first ids the fake Discord gives out. */
export const NOW = Date.UTC(2026, 0, 2, 20);
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/**
 * Has someone write messages, one a second.
 *
 * @param world The fake server with the bot.
 * @param texts What is written.
 * @param ago How long before {@link NOW} the first one is written, in milliseconds.
 * @param options Who writes, and where; Bob in the general channel when absent.
 * @returns The ids of the messages.
 */
export async function write(
  world: TestWorld,
  texts: readonly string[],
  ago: number,
  options: PostOptions = {},
): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, text] of texts.entries()) {
    ids.push(await world.post(text, { author: BOB, at: NOW - ago + i * 1_000, ...options }));
  }
  return ids;
}

/**
 * Makes texts that can be told apart.
 *
 * @param count How many.
 * @param about What they begin with.
 * @returns The texts, such as `plan 1.`.
 */
export function lines(count: number, about: string): string[] {
  return Array.from({ length: count }, (_: unknown, i: number): string => `${about} ${i + 1}.`);
}

/**
 * Gives a part of the latest prompt.
 *
 * @param world The fake server with the bot.
 * @param role Whether it is what the model is told or what it is given.
 * @returns Its text. Throws when the model was not asked.
 */
export function prompt(world: TestWorld, role: 'system' | 'user' = 'user'): string {
  const request = world.model.requests.at(-1);
  if (!request) throw new Error('The model was not asked.');
  return request.messages.find((message): boolean => message.role === role)?.content ?? '';
}

/**
 * Finds the number under which the model was given a message.
 *
 * @param world The fake server with the bot.
 * @param text Something that only this message says.
 * @returns The number. Throws when the message is not in the latest prompt.
 */
export function numberOf(world: TestWorld, text: string): number {
  const line = prompt(world)
    .split('\n')
    .find((one: string): boolean => one.startsWith('[#') && one.includes(text));
  if (!line) throw new Error(`The model was not given "${text}".`);
  return Number(/^\[#(\d+)\]/.exec(line)?.[1]);
}

/**
 * Gives the link to a message.
 *
 * @param world The fake server with the bot.
 * @param messageId The message.
 * @param channel Its channel; the general one when absent.
 * @returns The link.
 */
export function link(world: TestWorld, messageId: string, channel: ApiChannel = world.general): string {
  return `https://discord.com/channels/${world.guild.id}/${channel.id}/${messageId}`;
}

/**
 * Has someone do something, and gives what the bot answers them with in the end.
 *
 * @param person Who does it.
 * @param act What they do.
 * @returns The texts of the answer, one line apart.
 */
export async function answerOf(person: Person, act: (person: Person) => Promise<DispatchResult>): Promise<string> {
  const before = new Set(person.sees().map(({ id }: ShownMessage): string => id));
  await act(person);
  return person
    .sees()
    .filter(({ id }: ShownMessage): boolean => !before.has(id))
    .map(({ content }: ShownMessage): string => content)
    .join('\n');
}

/**
 * Has Discord name the latest message of a channel, as it does for every channel when the bot connects. The fake Discord
 * leaves that out, so without this the bot knows nothing of a channel, as of an archived thread.
 *
 * @param world The fake server with the bot.
 * @param channelId The channel.
 * @param messageId The message, which may be deleted by now; null when nobody ever wrote there.
 * @returns Once the bot knows it.
 */
export async function nameLatest(world: TestWorld, channelId: string, messageId: string | null): Promise<void> {
  const channel = { ...world.server.channel(channelId), last_message_id: messageId };
  await world.client.cache.channels?.set(CacheFrom.Gateway, channelId, world.guild.id, channel);
}

/** What Discord says about the languages of whoever uses a menu. */
export interface Languages {
  /** Theirs. */
  locale: string;
  /** That of the server. */
  guildLocale?: string;
}

/**
 * Has someone use a menu on a message with a language of their own, which the fake person has none of.
 *
 * @param world The fake server with the bot.
 * @param menu The name of the menu.
 * @param messageId The message, in the general channel.
 * @param languages The languages.
 * @param user Who uses it; Alice when absent.
 * @returns What the bot did.
 */
export async function useIn(
  world: TestWorld,
  menu: string,
  messageId: string,
  languages: Languages,
  user: ApiUser = ALICE,
): Promise<DispatchResult> {
  return world.bot
    .actor({ user, channel: world.general, guildId: world.guild.id, session: false, ...languages })
    .messageMenu({ name: menu, target: world.server.message(messageId) });
}
