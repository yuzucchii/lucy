import type { CommandContext, MenuCommandContext, MessageCommandInteraction, ModalContext } from 'seyfert';
import type { Answer, AnswerHooks } from '../answer';
import { plainAnswer } from '../chat/plainAnswer';
import { actorOf } from '../discord/actor';
import { followupPlace, type LiveHooks, showAnswer } from '../discord/answering';
import type { LivePost } from '../discord/liveReply';
import { displayName } from '../discord/record';
import type { Reply } from '../discord/reply';
import { Refusal } from '../refusal';
import type { DigestRequest } from './request';

/** The menu of a message. */
export type MessageMenuContext = MenuCommandContext<MessageCommandInteraction>;

/**
 * Answers a command, a menu or a form for whoever used it alone, with an answer that grows while it is written. It is
 * never written by a Malachite agent, whoever asks: it is made of messages of other people.
 *
 * @param ctx The command, menu or form. It is acknowledged here.
 * @param what What is answered, for the log, such as `/catchup`.
 * @param give Gives the answer. A {@link Refusal} it rejects with is the answer, too.
 * @returns Once the last of it is written.
 */
export async function answerAlone(
  ctx: CommandContext | MessageMenuContext | ModalContext,
  what: string,
  give: (request: DigestRequest, hooks: AnswerHooks) => Promise<Answer>,
): Promise<void> {
  const { guildId, channelId, client } = ctx;
  if (!guildId) return;
  const asker = { ...actorOf(ctx), name: displayName(ctx.author) };
  const place = followupPlace(ctx, true);
  await ctx.deferReply(true);
  /** What Discord shows until something is written: the answer takes its place. */
  const over: LivePost = {
    edit: (reply: Reply) => ctx.editResponse({ ...reply }),
    remove: () => ctx.deleteResponse(),
  };
  await showAnswer(client, {
    what,
    asker,
    place: { ...place, over },
    give: async ({ onText, onStatus, signal }: LiveHooks): Promise<Answer> => {
      try {
        return await give({ guildId, channelId, asker }, { onText, onStatus, signal });
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return plainAnswer(error.message);
      }
    },
  });
}
