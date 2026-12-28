import { ApplicationCommandType, ContextMenuCommand, Declare, Middlewares } from 'seyfert';
import type { AnswerHooks } from '../answer';
import { answerAlone, type DigestRequest, type MessageMenuContext, targetLanguages, translateMessage } from '../digest';
import { toStoredMessage } from '../discord/record';

@Declare({
  name: 'Translate',
  type: ApplicationCommandType.Message,
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsChat'])
/** `Translate` in the menu of a message: translates it into the language someone has set in Discord, for them alone. */
export default class TranslateMenu extends ContextMenuCommand {
  /**
   * @param ctx The menu that was used, with the message.
   * @returns Once it is answered.
   */
  override async run(ctx: MessageMenuContext): Promise<void> {
    const { client, target, interaction } = ctx;
    const languages = targetLanguages(interaction.locale, interaction.guildLocale);
    await answerAlone(ctx, 'Translate', (request: DigestRequest, hooks: AnswerHooks) =>
      translateMessage(client, request, toStoredMessage(target, request.guildId, client.botId), languages, hooks),
    );
  }
}
