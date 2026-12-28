import type { ApiUser } from '@slipher/testing';
import { vi } from 'vitest';
import type { Answer } from '../../src/answer';
import { answerQuestion, type Invocation } from '../../src/chat';
import { buildContext, type ContextInput } from '../../src/context/buildContext';
import { ALICE, type TestWorld } from '../fakeDiscord';

/**
 * Has someone ask a question in the general channel, with what no command gives yet, such as a signal to stop it.
 *
 * @param world The fake server with the bot.
 * @param question The question.
 * @param more What else the question comes with.
 * @param user Who asks; Alice when absent.
 * @returns The answer.
 */
export function ask(
  world: TestWorld,
  question: string,
  more: Partial<Invocation> = {},
  user: ApiUser = ALICE,
): Promise<Answer> {
  return answerQuestion(world.client, world.services, {
    guildId: world.guild.id,
    channelId: world.general.id,
    asker: { id: user.id, roleIds: [], name: user.username },
    question,
    ...more,
  });
}

/**
 * Gives the text of an answer.
 *
 * @param answer The answer.
 * @returns The texts of its messages, a line each.
 */
export function textOf({ replies }: Answer): string {
  return replies.map(({ content }: { content?: string }): string => content ?? '').join('\n');
}

/**
 * Gives what the last prompt was built from, whatever that makes of it. The test file has to spy on it:
 * `vi.mock('../../src/context/buildContext', { spy: true })`.
 *
 * @returns What it was given. Throws when no prompt was built.
 */
export function given(): ContextInput {
  const input = vi.mocked(buildContext).mock.lastCall?.[0];
  if (!input) throw new Error('No prompt was built.');
  return input;
}
