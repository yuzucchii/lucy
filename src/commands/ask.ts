import {
  Command,
  type CommandContext,
  createAttachmentOption,
  createBooleanOption,
  createStringOption,
  Declare,
  MessageFlags,
  Middlewares,
  Options,
} from 'seyfert';
import { z } from 'zod';
import { agentFor, answerQuestion } from '../chat';
import { ASK_REPLY_MINUTES } from '../config';
import { actorOf } from '../discord/actor';
import { type AnswerPlace, followupPlace, type LiveHooks, showAnswer } from '../discord/answering';
import type { LivePost } from '../discord/liveReply';
import type { Posted, PostProgress } from '../discord/progress';
import { displayName } from '../discord/record';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import { incomingFiles } from '../files';

const QUESTION_MAX = 2000;

const options = {
  question: createStringOption({
    description: 'What to ask, or which message to find',
    required: true,
    max_length: QUESTION_MAX,
  }),
  file: createAttachmentOption({ description: 'A picture or a document the question is about' }),
  think: createBooleanOption({ description: 'Take longer and think it through' }),
  quick: createBooleanOption({
    description: 'Answer from the chat history at once, without Malachite (makes a difference for the owner)',
  }),
  private: createBooleanOption({ description: 'Show the answer only to you' }),
};

const isTrue = (name: string) => z.boolean(`\`${name}\` is either true or false.`).default(false);

const inputSchema = z.object({
  question: z
    .string()
    .min(1, 'The question is empty.')
    .max(QUESTION_MAX, `The question may have at most ${QUESTION_MAX} characters.`),
  file: z
    .object({
      filename: z.string(),
      url: z.url(),
      size: z.number(),
      contentType: z.string().optional(),
      durationSecs: z.number().optional(),
      width: z.number().nullish(),
      height: z.number().nullish(),
    })
    .optional(),
  think: isTrue('think'),
  quick: isTrue('quick'),
  private: isTrue('private'),
});

/** Shows what a Malachite agent does in the response, where its answer comes later, and what it needs below that. */
function progressIn(response: LivePost, { post }: AnswerPlace): PostProgress {
  let written = false;
  const show = async (reply: Reply): Promise<LivePost> => {
    await response.edit(reply);
    written = true;
    return response;
  };
  return async (reply: Reply, ping: boolean): Promise<Posted> => {
    if (!ping) return show(reply);
    // What the owner is needed for is a message of its own: a later status must not take its place, least of all under
    // its buttons. Until something is written in the response, Discord would take the message for it.
    if (!written) await show({ content: '-# ⚙ Working…', allowed_mentions: NO_MENTIONS });
    return post(reply, 0);
  };
}

@Declare({
  name: 'ask',
  description: "Ask the bot about this server's chat history",
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['needsChat'])
/** `/ask`: a question about the server's chat history. */
export default class AskCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    const { guildId, channelId, client } = ctx;
    if (!guildId) return;
    const { question: asked, file: given, think: deep, quick: soon, private: hidden } = ctx.options;
    const input = inputSchema.safeParse({ question: asked, file: given, think: deep, quick: soon, private: hidden });
    if (!input.success) {
      const content = input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n');
      await ctx.write({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      return;
    }
    const { question, file, think, quick, private: isPrivate } = input.data;
    const actor = actorOf(ctx);
    const place = followupPlace(ctx, isPrivate);
    await ctx.deferReply(isPrivate);

    /** What Discord shows until something is written: the answer takes its place. */
    const response: LivePost = {
      edit: (reply: Reply) => ctx.editResponse({ ...reply }),
      remove: () => ctx.deleteResponse(),
    };
    const isForAgent = !quick && agentFor(client.services, actor.id) !== undefined;
    await showAnswer(client, {
      what: '/ask',
      asker: actor,
      place: { ...place, over: response, agent: isForAgent ? progressIn(response, place) : undefined },
      give: (hooks: LiveHooks) =>
        answerQuestion(client, client.services, {
          ...hooks,
          guildId,
          channelId,
          asker: { ...actor, name: displayName(ctx.author) },
          question,
          files: file && incomingFiles([file]),
          deep: think,
          quick,
          private: isPrivate,
          withinMinutes: ASK_REPLY_MINUTES,
        }),
    });
  }
}
