import { ApplicationCommandType, ContextMenuCommand, Declare, Middlewares } from 'seyfert';
import type { AnswerHooks } from '../answer';
import { answerAlone, type DigestRequest, type MessageMenuContext, sumUpFrom } from '../digest';
import { toStoredMessage } from '../discord/record';

@Declare({
  name: 'Summarize from here',
  type: ApplicationCommandType.Message,
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsChat'])
/** `Summarize from here` in the menu of a message: sums up what was said from it on, for whoever used it alone. */
export default class SummarizeFromMenu extends ContextMenuCommand {
  /**
   * @param ctx The menu that was used, with the message.
   * @returns Once it is answered.
   */
  override async run(ctx: MessageMenuContext): Promise<void> {
    const { client, target } = ctx;
    await answerAlone(ctx, 'Summarize from here', (request: DigestRequest, hooks: AnswerHooks) =>
      sumUpFrom(client, request, target.id, toStoredMessage(target, request.guildId, client.botId), hooks),
    );
  }
}
