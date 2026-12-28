import {
  ApplicationCommandType,
  ContextMenuCommand,
  Declare,
  type MenuCommandContext,
  type MessageCommandInteraction,
  MessageFlags,
  Middlewares,
} from 'seyfert';
import { actorOf } from '../discord/actor';
import { readableChannelIds } from '../discord/channels';
import { explain } from '../discord/explain';
import { isOpenChannel, messageNoteForm } from '../discord/noteForm';
import { toStoredMessage } from '../discord/record';
import { NO_MENTIONS } from '../discord/reply';
import { Refusal } from '../refusal';

type Context = MenuCommandContext<MessageCommandInteraction>;

/** Refuses a message of which it is not certain that whoever used the menu can read it. */
async function requireReadable({ client, channelId, author, member }: Context, guildId: string): Promise<void> {
  // Quicker to find out than what one person can read, and mostly enough.
  if (await isOpenChannel(client, guildId, channelId)) return;
  const readable = await readableChannelIds(client, client.services.store, guildId, actorOf({ author, member }));
  if (readable.includes(channelId)) return;
  throw new Refusal('I cannot see for sure that you can read that message. Write the note yourself with /know add.');
}

@Declare({
  name: 'Save as note',
  type: ApplicationCommandType.Message,
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsKnowledge'])
/** An entry in the menu of a message that makes a server note of it. */
export default class SaveNoteMenu extends ContextMenuCommand {
  /**
   * @param ctx The use of the menu.
   * @returns Once the form is open, or they were told why it is not.
   */
  async run(ctx: Context): Promise<void> {
    const { client, guildId } = ctx;
    if (!guildId) return;
    const { access, knowledge } = client.services;
    const actor = actorOf(ctx);
    try {
      await requireReadable(ctx, guildId);
      await knowledge.requireRoom(guildId);
      const { content = '', extraText = '' } = toStoredMessage(ctx.target, guildId, client.botId) ?? {};
      const text = [content, extraText].filter(Boolean).join('\n');
      if (!text.trim()) throw new Refusal('That message has no text to save. Write the note yourself with /know add.');
      access.require(actor, 'knowledge');
      await ctx.modal(messageNoteForm(text));
    } catch (error) {
      const reason = explain(client.logger, error);
      if (!access.can(actor, 'chat')) return;
      await ctx.editOrReply({ content: reason, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
