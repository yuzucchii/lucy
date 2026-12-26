import {
  Command,
  type CommandContext,
  createBooleanOption,
  createStringOption,
  Declare,
  MessageFlags,
  Options,
} from 'seyfert';
import { z } from 'zod';
import { answerQuestion, failureMessage } from '../chat';
import { ASK_REPLY_MINUTES } from '../config';
import { type Posted, progressDisplay } from '../discord/progress';
import { displayName } from '../discord/record';
import { NO_MENTIONS, type Reply } from '../discord/reply';

const QUESTION_MAX = 2000;

const options = {
  question: createStringOption({
    description: 'What to ask, or which message to find',
    required: true,
    max_length: QUESTION_MAX,
  }),
  private: createBooleanOption({ description: 'Show the answer only to you' }),
};

const inputSchema = z.object({
  question: z
    .string()
    .min(1, 'The question is empty.')
    .max(QUESTION_MAX, `The question may have at most ${QUESTION_MAX} characters.`),
  private: z.boolean('`private` is either true or false.').default(false),
});

@Declare({
  name: 'ask',
  description: "Ask the bot about this server's chat history",
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
/** `/ask`: a question about the server's chat history. */
export default class AskCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    const { guildId, client } = ctx;
    if (!guildId) return;
    const input = inputSchema.safeParse({ question: ctx.options.question, private: ctx.options.private });
    if (!input.success) {
      const content = input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n');
      await ctx.write({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      return;
    }
    const { question, private: ephemeral } = input.data;
    await ctx.deferReply(ephemeral);

    const flags = ephemeral ? MessageFlags.Ephemeral : undefined;
    // A command has one answer to write in: the status is shown there until the answer takes its place.
    let written = false;
    const shownInAnswer: Posted = {
      edit: (reply: Reply) => {
        written = true;
        return ctx.editOrReply({ ...reply });
      },
    };
    const progress = progressDisplay(
      async (reply: Reply, ping: boolean): Promise<Posted> => {
        if (!ping) {
          await shownInAnswer.edit(reply);
          return shownInAnswer;
        }
        // What the owner is needed for is a message of its own: a later status must not take its place, least of all
        // under its buttons. Until the answer is written in, Discord would take a follow-up for it.
        if (!written) await shownInAnswer.edit({ content: '-# ⚙ Working…', allowed_mentions: NO_MENTIONS });
        const notice = await ctx.followup({ ...reply, flags });
        return { edit: (next: Reply) => notice.edit(next) };
      },
      (error: unknown): void => client.logger.warn('Could not show progress on /ask:', error),
    );
    let answer: Reply[];
    try {
      answer = await answerQuestion(client, client.services, {
        guildId,
        channelId: ctx.channelId,
        asker: { id: ctx.author.id, name: displayName(ctx.author), roleIds: ctx.member?.roles.keys ?? [] },
        question,
        private: ephemeral,
        onProgress: progress.show,
        withinMinutes: ASK_REPLY_MINUTES,
      });
    } catch (error) {
      client.logger.error('Could not answer /ask:', error);
      answer = [{ content: failureMessage(error), allowed_mentions: NO_MENTIONS }];
    } finally {
      await progress.close();
    }

    const [first, ...rest] = answer;
    await ctx.editOrReply({ ...first });
    for (const reply of rest) await ctx.followup({ ...reply, flags });
  }
}
